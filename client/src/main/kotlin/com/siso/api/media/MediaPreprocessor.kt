package com.siso.api.media

import java.awt.Color
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import javax.imageio.IIOImage
import javax.imageio.ImageIO
import javax.imageio.ImageWriteParam
import kotlin.math.roundToInt

fun interface MediaPreprocessor {
    fun prepare(file: File, contentType: String): PreparedMedia
}

class PreparedMedia(
    val file: File,
    val fileName: String,
    val contentType: String,
    private val temporary: Boolean = false,
) : Closeable {
    override fun close() {
        if (temporary) Files.deleteIfExists(file.toPath())
    }
}

class JvmMediaPreprocessor(
    private val ffmpegExecutable: String = "ffmpeg",
    private val ffprobeExecutable: String = "ffprobe",
    private val processTimeoutSeconds: Long = 30 * 60,
) : MediaPreprocessor {
    override fun prepare(file: File, contentType: String): PreparedMedia = when {
        contentType.startsWith("image/") -> compressImage(file)
        contentType.startsWith("video/") -> compressLongVideo(file, contentType)
        else -> PreparedMedia(file, file.name, contentType)
    }

    private fun compressImage(source: File): PreparedMedia {
        val image = ImageIO.read(source)
            ?: throw IOException("Unsupported or invalid image: ${source.name}")
        val scale = minOf(
            1.0,
            MAX_IMAGE_DIMENSION.toDouble() / maxOf(image.width, image.height),
        )
        val width = (image.width * scale).roundToInt().coerceAtLeast(1)
        val height = (image.height * scale).roundToInt().coerceAtLeast(1)
        val resized = BufferedImage(width, height, BufferedImage.TYPE_INT_RGB)
        resized.createGraphics().run {
            color = Color.WHITE
            fillRect(0, 0, width, height)
            setRenderingHint(
                RenderingHints.KEY_INTERPOLATION,
                RenderingHints.VALUE_INTERPOLATION_BICUBIC,
            )
            setRenderingHint(
                RenderingHints.KEY_RENDERING,
                RenderingHints.VALUE_RENDER_QUALITY,
            )
            drawImage(image, 0, 0, width, height, null)
            dispose()
        }

        val output = Files.createTempFile("siso-image-", ".jpg").toFile()
        try {
            val writer = ImageIO.getImageWritersByFormatName("jpeg").asSequence().firstOrNull()
                ?: throw IOException("No JPEG writer is available")
            ImageIO.createImageOutputStream(output).use { imageOutput ->
                writer.output = imageOutput
                val parameters = writer.defaultWriteParam.apply {
                    compressionMode = ImageWriteParam.MODE_EXPLICIT
                    compressionQuality = JPEG_QUALITY
                }
                writer.write(null, IIOImage(resized, null, null), parameters)
            }
            writer.dispose()
        } catch (error: Exception) {
            Files.deleteIfExists(output.toPath())
            throw error
        }

        return PreparedMedia(
            file = output,
            fileName = "${source.nameWithoutExtension}.jpg",
            contentType = "image/jpeg",
            temporary = true,
        )
    }

    private fun compressLongVideo(source: File, contentType: String): PreparedMedia {
        val duration = runProcess(
            listOf(
                ffprobeExecutable,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                source.absolutePath,
            ),
            processTimeoutSeconds = PROBE_TIMEOUT_SECONDS,
        ).toDoubleOrNull()
            ?: throw IOException("FFprobe returned an invalid duration for ${source.name}")

        if (duration <= VIDEO_COMPRESSION_THRESHOLD_SECONDS) {
            return PreparedMedia(source, source.name, contentType)
        }

        val output = Files.createTempFile("siso-video-", ".mp4").toFile()
        try {
            runProcess(
                listOf(
                    ffmpegExecutable,
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-nostats",
                    "-i",
                    source.absolutePath,
                    "-vf",
                    "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "medium",
                    "-crf",
                    "23",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "128k",
                    "-movflags",
                    "+faststart",
                    "-y",
                    output.absolutePath,
                ),
                processTimeoutSeconds = processTimeoutSeconds,
            )
            if (!output.isFile || output.length() == 0L) {
                throw IOException("FFmpeg produced an empty video for ${source.name}")
            }
        } catch (error: Exception) {
            Files.deleteIfExists(output.toPath())
            throw error
        }

        return PreparedMedia(
            file = output,
            fileName = "${source.nameWithoutExtension}.mp4",
            contentType = "video/mp4",
            temporary = true,
        )
    }

    private fun runProcess(
        command: List<String>,
        processTimeoutSeconds: Long,
    ): String {
        val process = try {
            ProcessBuilder(command)
                .redirectErrorStream(true)
                .start()
        } catch (error: IOException) {
            val executable = command.first()
            throw IOException(
                "Required media tool '$executable' could not be started",
                error,
            )
        }
        val outputTask = FutureTask {
            process.inputStream.bufferedReader().use { it.readText() }
        }
        Thread(outputTask, "siso-media-tool-output").apply {
            isDaemon = true
            start()
        }
        process.outputStream.close()

        if (!process.waitFor(processTimeoutSeconds, TimeUnit.SECONDS)) {
            process.destroyForcibly()
            outputTask.cancel(true)
            throw IOException(
                "Media tool '${command.first()}' exceeded its timeout",
            )
        }
        val output = outputTask.get(OUTPUT_READ_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        if (process.exitValue() != 0) {
            throw IOException(
                "Media tool '${command.first()}' failed: ${output.trim()}",
            )
        }
        return output.trim()
    }

    private companion object {
        const val MAX_IMAGE_DIMENSION = 1920
        const val JPEG_QUALITY = 0.85f
        const val VIDEO_COMPRESSION_THRESHOLD_SECONDS = 30.0
        const val PROBE_TIMEOUT_SECONDS = 60L
        const val OUTPUT_READ_TIMEOUT_SECONDS = 10L
    }
}
