package com.siso.api

import java.io.File
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SisoApiClientTest {
    private val server = MockWebServer()
    private val cacheDirectory = File("build/test-http-cache")
    private lateinit var api: SisoApiService

    @Before
    fun setUp() {
        server.start()
        api = SisoApiClient.create(
            baseUrl = server.url("/").toString(),
            cacheDirectory = cacheDirectory,
            jwtTokenProvider = JwtTokenProvider { "access-token" },
            organizationContextManager = OrganizationContextManager { "org-123" },
            debugLogging = false,
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `adds auth and tenant headers and keeps tenant responses out of disk cache`() =
        runBlocking {
            server.enqueue(pagedResponse("first"))
            server.enqueue(pagedResponse("second"))

            val first = api.listOrganizations()
            val second = api.listOrganizations()

            assertEquals("first", first.body()?.items?.first()?.asJsonObject?.get("name")?.asString)
            assertEquals("second", second.body()?.items?.first()?.asJsonObject?.get("name")?.asString)
            repeat(2) {
                val request = server.takeRequest()
                assertEquals("Bearer access-token", request.getHeader("Authorization"))
                assertEquals("org-123", request.getHeader("X-Organization-Id"))
                assertEquals("no-store", request.getHeader("Cache-Control"))
                assertEquals("/api/v1/organizations?limit=20", request.path)
            }
        }

    @Test
    fun `registers FCM token on the authenticated user endpoint`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(204))

        val response = api.registerFcmToken(
            com.siso.api.notifications.FcmTokenRequest("fcm-registration-token"),
        )

        assertEquals(204, response.code())
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/v1/users/fcm-token", request.path)
        assertEquals("Bearer access-token", request.getHeader("Authorization"))
        assertEquals("org-123", request.getHeader("X-Organization-Id"))
        assertTrue(request.body.readUtf8().contains("\"token\":\"fcm-registration-token\""))
    }

    @Test
    fun `spaces backend requests according to the injected token bucket`() = runBlocking {
        repeat(3) { server.enqueue(pagedResponse("limited-$it")) }
        val limitedApi = SisoApiClient.create(
            baseUrl = server.url("/").toString(),
            cacheDirectory = cacheDirectory,
            jwtTokenProvider = JwtTokenProvider { null },
            organizationContextManager = OrganizationContextManager { null },
            rateLimiter = LocalRateLimiter(
                requestCapacity = 1,
                requestRefillTokens = 1,
                requestRefillPeriodNanos = java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(100),
            ),
        )

        val startedAt = System.nanoTime()
        repeat(3) {
            assertTrue(limitedApi.listOrganizations(cursor = "cursor-$it").isSuccessful)
        }
        val elapsedNanos = System.nanoTime() - startedAt

        assertTrue(elapsedNanos >= java.util.concurrent.TimeUnit.MILLISECONDS.toNanos(180))
        assertEquals(3, server.requestCount)
    }

    private fun pagedResponse(name: String): MockResponse =
        MockResponse()
            .setHeader("Cache-Control", "public, max-age=3600")
            .setHeader("Content-Type", "application/json")
            .setBody(
                """{"items":[{"name":"$name"}],"nextCursor":null,"hasMore":false}""",
            )
}
