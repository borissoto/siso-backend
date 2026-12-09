package com.siso.api.media

import com.google.gson.JsonElement

data class ChunkedUploadInitRequest(
    val fileName: String,
    val contentType: String,
    val totalSize: Long,
    val chunkSize: Long,
)

data class ChunkedUploadInitResponse(
    val uploadId: String,
)

data class ChunkedUploadCompleteRequest(
    val fileName: String,
    val contentType: String,
    val totalSize: Long,
    val totalChunks: Int,
)

enum class UploadPhase {
    PREPARING,
    UPLOADING,
    COMPLETING,
    COMPLETE,
}

data class UploadProgress(
    val phase: UploadPhase,
    val bytesUploaded: Long,
    val totalBytes: Long,
    val percent: Int,
    val response: JsonElement? = null,
)

internal fun uploadProgress(
    phase: UploadPhase,
    bytesUploaded: Long,
    totalBytes: Long,
    response: JsonElement? = null,
) = UploadProgress(
    phase = phase,
    bytesUploaded = bytesUploaded.coerceIn(0, totalBytes),
    totalBytes = totalBytes,
    percent = if (totalBytes == 0L) 100 else {
        ((bytesUploaded.coerceIn(0, totalBytes) * 100) / totalBytes).toInt()
    },
    response = response,
)
