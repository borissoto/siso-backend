package com.siso.api

import java.io.IOException
import java.net.SocketTimeoutException
import java.time.Duration
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.runBlocking
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response

class NetworkErrorHandlerTest {
    @Test
    fun `maps connection timeout and HTTP errors`() {
        val loginNavigations = AtomicInteger()
        val handler = NetworkErrorHandler(
            onSessionExpired = { loginNavigations.incrementAndGet() },
            waitBeforeRetry = {},
        )

        assertTrue(handler.map(IOException("offline")) is SisoError.NoConnection)
        assertTrue(handler.map(SocketTimeoutException("timed out")) is SisoError.Timeout)
        assertTrue(handler.map(TimeoutException("timed out")) is SisoError.Timeout)
        assertTrue(handler.map(httpException(401)) is SisoError.SessionExpired)
        assertTrue(handler.map(httpException(403)) is SisoError.Forbidden)
        assertTrue(handler.map(httpException(409)) is SisoError.Conflict)
        assertTrue(handler.map(httpException(410)) is SisoError.Gone)
        assertTrue(handler.map(httpException(422)) is SisoError.ValidationError)
        assertTrue(handler.map(httpException(500)) is SisoError.ServerError)
        assertEquals(1, loginNavigations.get())
    }

    @Test
    fun `parses retry after and retries rate limits and server errors`() = runBlocking {
        val waits = mutableListOf<Duration>()
        val handler = NetworkErrorHandler(
            onSessionExpired = {},
            waitBeforeRetry = { waits.add(it) },
        )
        val rateLimit = handler.map(httpException(429, "2")) as SisoError.RateLimited
        assertEquals(Duration.ofSeconds(2), rateLimit.retryAfter)

        var calls = 0
        val result = handler.executeWithRetry {
            calls++
            when (calls) {
                1 -> throw httpException(429, "2")
                2 -> throw httpException(500)
                else -> "complete"
            }
        }

        assertEquals("complete", result)
        assertEquals(3, calls)
        assertEquals(listOf(Duration.ofSeconds(2), Duration.ofSeconds(2)), waits)
    }

    @Test
    fun `caps retry waits and stops after the configured retry count`() = runBlocking {
        val waits = mutableListOf<Duration>()
        val handler = NetworkErrorHandler(
            onSessionExpired = {},
            waitBeforeRetry = { waits.add(it) },
        )
        var calls = 0

        val error = runCatching {
            handler.executeWithRetry(maxRetries = 2) {
                calls++
                throw httpException(429, "120")
            }
        }.exceptionOrNull()

        assertTrue(error is HttpException)
        assertEquals(3, calls)
        assertEquals(
            listOf(Duration.ofSeconds(30), Duration.ofSeconds(30)),
            waits,
        )
    }

    private fun httpException(code: Int, retryAfter: String? = null): HttpException {
        val request = Request.Builder().url("https://api.example/test").build()
        val responseBuilder = okhttp3.Response.Builder()
            .request(request)
            .protocol(Protocol.HTTP_1_1)
            .code(code)
            .message("test response")
        if (retryAfter != null) responseBuilder.header("Retry-After", retryAfter)
        val rawResponse = responseBuilder
            .body("response body".toResponseBody())
            .build()
        return HttpException(Response.error<Any>(rawResponse.body!!, rawResponse))
    }
}
