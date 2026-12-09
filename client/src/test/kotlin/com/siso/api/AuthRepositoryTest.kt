package com.siso.api

import com.google.gson.JsonObject
import java.io.File
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class AuthRepositoryTest {
    private val server = MockWebServer()
    private val cacheDirectory = File("build/auth-test-cache")
    private val tokens = TestAuthTokenStore()
    private val navigation = RecordingLoginNavigation()
    private lateinit var client: AuthenticatedSisoApi

    @Before
    fun setUp() {
        server.start()
        client = SisoApiClient.createAuthenticated(
            baseUrl = server.url("/").toString(),
            cacheDirectory = cacheDirectory,
            authTokenStore = tokens,
            organizationContextManager = OrganizationContextManager { "org-1" },
            loginNavigationHandler = navigation,
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
        cacheDirectory.deleteRecursively()
    }

    @Test
    fun `login saves the returned access and refresh tokens`() = runBlocking {
        server.enqueue(tokenResponse("access-1", "refresh-1"))

        val result = client.authRepository.login(JsonObject().apply {
            addProperty("ci", "1234567")
            addProperty("password", "secret")
        })

        assertEquals("access-1", tokens.accessToken())
        assertEquals("refresh-1", tokens.refreshToken())
        assertEquals(result.accessToken, tokens.accessToken())
        val request = server.takeRequest()
        assertEquals("/api/v1/auth/login", request.path)
        assertNull(request.getHeader("Authorization"))
    }

    @Test
    fun `register recover and explicit refresh use their corresponding auth routes`() =
        runBlocking {
            tokens.saveTokens("old-access", "old-refresh")
            server.enqueue(jsonResponse("""{"registered":true}"""))
            server.enqueue(jsonResponse("""{"recoverySent":true}"""))
            server.enqueue(tokenResponse("rotated-access", "rotated-refresh"))

            val registration = client.authRepository.register(JsonObject())
            val recovery = client.authRepository.recover(JsonObject())
            val refreshed = client.authRepository.refreshToken()

            assertNotNull(registration)
            assertNotNull(recovery)
            assertEquals("rotated-access", refreshed.accessToken)
            assertEquals("rotated-access", tokens.accessToken())
            assertEquals("rotated-refresh", tokens.refreshToken())
            assertEquals("/api/v1/auth/register", server.takeRequest().path)
            assertEquals("/api/v1/auth/recover", server.takeRequest().path)
            val refreshRequest = server.takeRequest()
            assertEquals("/api/v1/auth/refresh", refreshRequest.path)
            assertEquals("""{"refreshToken":"old-refresh"}""", refreshRequest.body.readUtf8())
        }

    @Test
    fun `401 refreshes once and retries with the new access token`() {
        tokens.saveTokens("old-access", "refresh-current")
        server.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setHeader("Cache-Control", "no-store"),
        )
        server.enqueue(tokenResponse("new-access", "new-refresh"))
        server.enqueue(
            MockResponse()
                .setHeader("Cache-Control", "no-store")
                .setHeader("Content-Type", "application/json")
                .setBody("""{"items":[],"nextCursor":null,"hasMore":false}"""),
        )

        val response = runBlocking { client.api.listOrganizations() }

        assertEquals(200, response.code())
        assertEquals("new-access", tokens.accessToken())
        assertEquals("new-refresh", tokens.refreshToken())
        val unauthorizedRequest = server.takeRequest()
        assertEquals("Bearer old-access", unauthorizedRequest.getHeader("Authorization"))
        val refreshRequest = server.takeRequest()
        assertEquals("POST", refreshRequest.method)
        assertEquals("/api/v1/auth/refresh", refreshRequest.path)
        assertNull(refreshRequest.getHeader("Authorization"))
        assertEquals(
            """{"refreshToken":"refresh-current"}""",
            refreshRequest.body.readUtf8(),
        )
        val retryRequest = server.takeRequest()
        assertEquals("Bearer new-access", retryRequest.getHeader("Authorization"))
    }

    @Test
    fun `failed refresh clears tokens and navigates to login`() {
        tokens.saveTokens("expired-access", "expired-refresh")
        server.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setHeader("Cache-Control", "no-store"),
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setHeader("Cache-Control", "no-store")
                .setBody("""{"message":"refresh token expired"}"""),
        )

        val response = runBlocking { client.api.listOrganizations() }

        assertEquals(401, response.code())
        assertNull(tokens.accessToken())
        assertNull(tokens.refreshToken())
        assertEquals(1, navigation.navigationCount)
        assertFalse(response.isSuccessful)
    }

    @Test
    fun `login refuses a fourth attempt within the configured token bucket window`() {
        val limiter = LocalRateLimiter(
            loginCapacity = 3,
            loginRefillTokens = 3,
            loginRefillPeriodNanos = java.util.concurrent.TimeUnit.DAYS.toNanos(1),
        )
        val limitedClient = SisoApiClient.createAuthenticated(
            baseUrl = server.url("/").toString(),
            cacheDirectory = cacheDirectory,
            authTokenStore = TestAuthTokenStore(),
            organizationContextManager = OrganizationContextManager { "org-1" },
            loginNavigationHandler = RecordingLoginNavigation(),
            rateLimiter = limiter,
        )
        repeat(3) { server.enqueue(tokenResponse("access-$it", "refresh-$it")) }

        repeat(3) {
            runBlocking { limitedClient.authRepository.login(JsonObject()) }
        }
        val error = assertThrows(LoginRateLimitExceededException::class.java) {
            runBlocking { limitedClient.authRepository.login(JsonObject()) }
        }

        assertTrue(error.retryAfterNanos > 0)
        assertEquals(3, server.requestCount)
    }

    private fun tokenResponse(accessToken: String, refreshToken: String) =
        MockResponse()
            .setHeader("Content-Type", "application/json")
            .setBody(
                """{"accessToken":"$accessToken","refreshToken":"$refreshToken"}""",
            )

    private fun jsonResponse(body: String) =
        MockResponse()
            .setHeader("Content-Type", "application/json")
            .setBody(body)
}

private class TestAuthTokenStore : AuthTokenStore {
    private var access: String? = null
    private var refresh: String? = null

    override fun accessToken(): String? = access

    override fun refreshToken(): String? = refresh

    override fun saveTokens(accessToken: String, refreshToken: String) {
        access = accessToken
        refresh = refreshToken
    }

    override fun clearTokens() {
        access = null
        refresh = null
    }
}

private class RecordingLoginNavigation : LoginNavigationHandler {
    var navigationCount = 0
        private set

    override fun navigateToLogin() {
        navigationCount++
    }
}
