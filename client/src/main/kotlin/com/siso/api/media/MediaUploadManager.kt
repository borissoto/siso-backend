package com.siso.api.media

import com.google.gson.JsonElement
import com.siso.api.LocalRateLimiter
import com.siso.api.SisoApiService
import java.io.File
import java.io.IOException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okio.BufferedSink
import okio.ForwardingSink
import okio.buffer
import okio.source
import retrofit2.HttpException
import retrofit2.Response

class MediaUploadManager(
    private val api: SisoApiService,
    private val preprocessor: MediaPreprocessor = JvmMediaPreprocessor(),
    private val directUploadLimitBytes: Long = DIRECT_UPLOAD_LIMIT_BYTES,
    private val chunkSizeBytes: Long = DEFAULT_CHUNK_SIZE_BYTES,
    private val rateLimiter: LocalRateLimiter = LocalRateLimiter.shared,
) {
    init {
        require(directUploadLimitBytes > 0) { "directUploadLimitBytes must be positive" }
        require(chunkSizeBytes > 0) { "chunkSizeBytes must be positive" }
    }

    fun upload(
        file: File,
        contentType: String = inferContentType(file),
    ): Flow<UploadProgress> = channelFlow {
        rateLimiter.withUploadPermit {
            require(file.isFile && file.canRead()) { "Upload file is not readable: $file" }
            require(file.length() > 0L) { "Upload file must not be empty" }
            require(contentType.isNotBlank()) { "contentType must not be blank" }

            val originalSize = file.length()
            send(uploadProgress(UploadPhase.PREPARING, 0, originalSize))
            val prepared = preprocessor.prepare(file, contentType)
            try {
                val totalBytes = prepared.file.length()
                check(totalBytes > 0L) { "Prepared upload file is empty: ${prepared.file}" }
                send(uploadProgress(UploadPhase.UPLOADING, 0, totalBytes))

                val response = if (totalBytes < directUploadLimitBytes) {
                    uploadDirect(prepared) { uploaded ->
                        trySend(uploadProgress(UploadPhase.UPLOADING, uploaded, totalBytes))
                    }
                } else {
                    uploadChunked(
                        media = prepared,
                        onProgress = { uploaded ->
                            trySend(uploadProgress(UploadPhase.UPLOADING, uploaded, totalBytes))
                        },
                        onCompleting = {
                            send(uploadProgress(UploadPhase.COMPLETING, totalBytes, totalBytes))
                        },
                    )
                }
                send(
                    uploadProgress(
                        UploadPhase.COMPLETE,
                        totalBytes,
                        totalBytes,
                        response,
                    ),
                )
            } finally {
                prepared.close()
            }
        }
    }

    private suspend fun uploadDirect(
        media: PreparedMedia,
        onProgress: (Long) -> Unit,
    ): JsonElement? {
        val body = media.file.asRequestBody(media.contentType.toMediaType())
        val part = MultipartBody.Part.createFormData(
            "file",
            media.fileName,
            ProgressRequestBody(body) { onProgress(it) },
        )
        return requireBody(api.uploadDocument(part), "direct media upload")
    }

    private suspend fun uploadChunked(
        media: PreparedMedia,
        onProgress: (Long) -> Unit,
        onCompleting: suspend () -> Unit,
    ): JsonElement? {
        val fileSize = media.file.length()
        val totalChunksLong = (fileSize - 1) / chunkSizeBytes + 1
        if (totalChunksLong > Int.MAX_VALUE) {
            throw IOException("Upload requires too many chunks: $totalChunksLong")
        }
        val totalChunks = totalChunksLong.toInt()
        val upload = requireBody(
            api.initiateDocumentUpload(
                ChunkedUploadInitRequest(
                    fileName = media.fileName,
                    contentType = media.contentType,
                    totalSize = fileSize,
                    chunkSize = chunkSizeBytes,
                ),
            ),
            "chunked upload initialization",
        )
        val uploadId = upload.uploadId.trim()
        if (uploadId.isEmpty()) {
            throw IOException("Chunked upload initialization returned an empty uploadId")
        }

        for (chunkNumber in 0 until totalChunks) {
            val offset = chunkNumber.toLong() * chunkSizeBytes
            val chunkLength = minOf(chunkSizeBytes, fileSize - offset)
            val body = FileChunkRequestBody(
                file = media.file,
                offset = offset,
                length = chunkLength,
                contentType = media.contentType.toMediaType(),
            ) { chunkBytesSent ->
                onProgress(offset + chunkBytesSent)
            }
            val part = MultipartBody.Part.createFormData(
                "chunk",
                media.fileName,
                body,
            )
            requireSuccessful(
                api.uploadDocumentChunk(uploadId, chunkNumber, part),
                "upload chunk $chunkNumber",
            )
        }

        val completion = ChunkedUploadCompleteRequest(
            fileName = media.fileName,
            contentType = media.contentType,
            totalSize = fileSize,
            totalChunks = totalChunks,
        )
        onCompleting()
        return requireBody(
            api.completeDocumentUpload(uploadId, completion),
            "chunked upload completion",
        )
    }

    private fun inferContentType(file: File): String =
        when (file.extension.lowercase()) {
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "gif" -> "image/gif"
            "webp" -> "image/webp"
            "mp4", "m4v" -> "video/mp4"
            "mov" -> "video/quicktime"
            "mkv" -> "video/x-matroska"
            "mp3" -> "audio/mpeg"
            "wav" -> "audio/wav"
            "pdf" -> "application/pdf"
            else -> "application/octet-stream"
        }

    private fun <T> requireBody(response: Response<T>, operation: String): T =
        requireSuccessful(response, operation)
            ?: throw IOException("$operation returned an empty response body")

    private fun <T> requireSuccessful(response: Response<T>, operation: String): T? {
        if (!response.isSuccessful) throw HttpException(response)
        return response.body()
    }

    private class ProgressRequestBody(
        private val delegate: RequestBody,
        private val onProgress: (Long) -> Unit,
    ) : RequestBody() {
        override fun contentType() = delegate.contentType()

        override fun contentLength() = delegate.contentLength()

        override fun writeTo(sink: BufferedSink) {
            var written = 0L
            val countingSink = object : ForwardingSink(sink) {
                override fun write(source: okio.Buffer, byteCount: Long) {
                    super.write(source, byteCount)
                    written += byteCount
                    onProgress(written)
                }
            }
            val bufferedSink = countingSink.buffer()
            delegate.writeTo(bufferedSink)
            bufferedSink.flush()
        }
    }

    private class FileChunkRequestBody(
        private val file: File,
        private val offset: Long,
        private val length: Long,
        private val contentType: okhttp3.MediaType,
        private val onProgress: (Long) -> Unit,
    ) : RequestBody() {
        override fun contentType() = contentType

        override fun contentLength() = length

        override fun writeTo(sink: BufferedSink) {
            file.source().buffer().use { source ->
                source.skip(offset)
                var written = 0L
                val buffer = okio.Buffer()
                while (written < length) {
                    val read = source.read(buffer, minOf(COPY_BUFFER_BYTES, length - written))
                    if (read == -1L) throw IOException("Upload file changed while being read")
                    sink.write(buffer, read)
                    written += read
                    onProgress(written)
                }
            }
        }
    }

    companion object {
        const val DIRECT_UPLOAD_LIMIT_BYTES = 5L * 1024L * 1024L
        const val DEFAULT_CHUNK_SIZE_BYTES = 1024L * 1024L
        private const val COPY_BUFFER_BYTES = 64L * 1024L
    }
}
