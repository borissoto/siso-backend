package com.siso.api.media

import com.siso.api.OrganizationContextManager
import com.siso.api.SisoApiClient
import com.siso.api.JwtTokenProvider
import com.siso.api.LocalRateLimiter
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.File
import javax.imageio.ImageIO
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class MediaUploadManagerTest {
    private val server = MockWebServer()
    private val cacheDirectory = File("build/media-test-cache")
    private val organizationId = "00000000-0000-4000-8000-000000000001"

    @Before
    fun setUp() {
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
        cacheDirectory.deleteRecursively()
    }

    @Test
    fun `uploads files smaller than the threshold as direct multipart`() = runBlocking {
        server.enqueue(jsonResponse("""{"url":"https://storage.example/file"}"""))
        val source = tempFile("small.bin", byteArrayOf(1, 2, 3, 4))

        try {
            val progress = manager(directLimit = 5, chunkSize = 4)
                .upload(source, "application/octet-stream")
                .toList()

            val request = server.takeRequest()
            assertEquals("POST", request.method)
            assertEquals("/api/v1/documents/upload", request.path)
            assertTrue(request.getHeader("Content-Type").orEmpty().startsWith("multipart/form-data"))
            assertEquals(organizationId, request.getHeader("X-Organization-Id"))
            assertTrue(request.body.readUtf8().contains("name=\"file\""))
            assertEquals(UploadPhase.COMPLETE, progress.last().phase)
            assertEquals(100, progress.last().percent)
            assertEquals("https://storage.example/file", progress.last().response
                ?.asJsonObject?.get("url")?.asString)
        } finally {
            source.delete()
        }
    }

    @Test
    fun `uploads large files in numbered chunks and completes the session`() = runBlocking {
        server.enqueue(jsonResponse("""{"uploadId":"upload-1"}"""))
        repeat(3) { server.enqueue(jsonResponse("{}")) }
        server.enqueue(jsonResponse("""{"url":"https://storage.example/large"}"""))
        val source = tempFile("large.bin", "abcdefghij".toByteArray())

        try {
            val progress = manager(directLimit = 5, chunkSize = 4)
                .upload(source, "application/octet-stream")
                .toList()

            val init = server.takeRequest()
            assertEquals("POST", init.method)
            assertEquals("/api/v1/documents/init", init.path)
            assertTrue(init.body.readUtf8().contains("\"totalSize\":10"))

            val chunks = (0..2).map { chunkNumber ->
                server.takeRequest().also { request ->
                    assertEquals("PUT", request.method)
                    assertEquals(
                        "/api/v1/documents/upload-1/chunk?chunkNumber=$chunkNumber",
                        request.path,
                    )
                }
            }
            assertTrue(chunks[0].body.readUtf8().contains("abcd"))
            assertTrue(chunks[1].body.readUtf8().contains("efgh"))
            assertTrue(chunks[2].body.readUtf8().contains("ij"))

            val complete = server.takeRequest()
            assertEquals("POST", complete.method)
            assertEquals("/api/v1/documents/upload-1/complete", complete.path)
            assertTrue(complete.body.readUtf8().contains("\"totalChunks\":3"))
            assertTrue(progress.any { it.phase == UploadPhase.COMPLETING })
            assertEquals(UploadPhase.COMPLETE, progress.last().phase)
            assertTrue(
                progress.map { it.percent }.zipWithNext().all { (before, after) ->
                    before <= after
                },
            )
        } finally {
            source.delete()
        }
    }

    @Test
    fun `compresses images to bounded JPEG dimensions`() {
        val source = File.createTempFile("siso-image-input-", ".png")
        val image = BufferedImage(3000, 1000, BufferedImage.TYPE_INT_ARGB)
        image.createGraphics().apply {
            color = Color.BLUE
            fillRect(0, 0, image.width, image.height)
            dispose()
        }
        ImageIO.write(image, "png", source)

        try {
            val prepared = JvmMediaPreprocessor().prepare(source, "image/png")
            try {
                val compressed = ImageIO.read(prepared.file)
                assertEquals("image/jpeg", prepared.contentType)
                assertTrue(prepared.fileName.endsWith(".jpg"))
                assertEquals(1920, compressed.width)
                assertEquals(640, compressed.height)
            } finally {
                prepared.close()
            }
        } finally {
            source.delete()
        }
    }

    @Test
    fun `limits concurrent uploads across the manager`() = runBlocking {
        val active = AtomicInteger()
        val maximumObserved = AtomicInteger()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val current = active.incrementAndGet()
                maximumObserved.updateAndGet { previous -> maxOf(previous, current) }
                try {
                    Thread.sleep(100)
                    return jsonResponse("""{"uploaded":true}""")
                } finally {
                    active.decrementAndGet()
                }
            }
        }
        val limiter = LocalRateLimiter(maxConcurrentUploads = 2)
        val uploader = manager(
            directLimit = 5,
            chunkSize = 4,
            rateLimiter = limiter,
        )
        val source = tempFile("parallel.bin", byteArrayOf(1, 2, 3, 4))

        try {
            coroutineScope {
                (1..6).map {
                    async(Dispatchers.IO) { uploader.upload(source).toList() }
                }.awaitAll()
            }

            assertEquals(2, maximumObserved.get())
            assertEquals(6, server.requestCount)
        } finally {
            source.delete()
        }
    }

    private fun manager(
        directLimit: Long,
        chunkSize: Long,
        rateLimiter: LocalRateLimiter = LocalRateLimiter.shared,
    ): MediaUploadManager {
        val api = SisoApiClient.create(
            baseUrl = server.url("/").toString(),
            cacheDirectory = cacheDirectory,
            jwtTokenProvider = JwtTokenProvider { null },
            organizationContextManager = OrganizationContextManager { organizationId },
            rateLimiter = rateLimiter,
        )
        return MediaUploadManager(
            api = api,
            preprocessor = MediaPreprocessor { file, contentType ->
                PreparedMedia(file, file.name, contentType)
            },
            directUploadLimitBytes = directLimit,
            chunkSizeBytes = chunkSize,
            rateLimiter = rateLimiter,
        )
    }

    private fun tempFile(name: String, contents: ByteArray): File =
        File.createTempFile("siso-upload-", "-$name").apply {
            writeBytes(contents)
        }

    private fun jsonResponse(body: String): MockResponse =
        MockResponse()
            .setHeader("Content-Type", "application/json")
            .setBody(body)
}
