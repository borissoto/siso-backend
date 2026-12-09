package com.siso.api.auth

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.gson.JsonObject
import com.siso.api.AuthTokenStore
import com.siso.api.LocalRateLimiter
import com.siso.api.LoginNavigationHandler
import com.siso.api.OrganizationContextManager
import com.siso.api.SisoApiClient
import java.io.File
import java.util.UUID
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OfflineRegistrationInstrumentedTest {
    @Test
    fun queuesRegistrationOfflineAndSynchronizesAfterNetworkReturns() = runBlocking {
        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                when (request.path) {
                    "/api/v1/auth/register" ->
                        jsonResponse(
                            """{"id":"offline-user-1","ci":"7654321","nombreCompleto":"Offline Test","estado":"ACTIVO"}""",
                            code = 201,
                        )

                    "/api/v1/auth/login" ->
                        jsonResponse(
                            """{"accessToken":"test-access","refreshToken":"test-refresh"}""",
                        )

                    else -> MockResponse().setResponseCode(404)
                }
        }
        server.start()

        val context = ApplicationProvider.getApplicationContext<Context>()
        val preferencesName = "offline-registration-instrumented-test"
        context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
            .edit()
            .clear()
            .commit()
        val tokenStore = TestAuthTokenStore()
        val cacheDirectory = File(context.cacheDir, preferencesName)

        try {
            val client = SisoApiClient.createAuthenticated(
                baseUrl = server.url("/").toString(),
                cacheDirectory = cacheDirectory,
                authTokenStore = tokenStore,
                organizationContextManager = OrganizationContextManager { null },
                loginNavigationHandler = LoginNavigationHandler {},
                rateLimiter = LocalRateLimiter(),
            )
            val store = KeystorePendingRegistrationStore(context, preferencesName)
            val manager = OfflineRegistrationManager(client.authRepository, store)
            val password = "correct-horse-battery-staple"
            val registrationId = manager.queueRegistration(
                ci = "7654321",
                nombreCompleto = "Offline Test",
                password = password,
            )

            assertEquals(0, server.requestCount)
            val persistedCiphertext = context
                .getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
                .getString("payload", null)
            assertNotNull(persistedCiphertext)
            assertFalse(persistedCiphertext!!.contains(password))
            assertEquals(
                password,
                KeystorePendingRegistrationStore(context, preferencesName)
                    .loadPending()
                    .single()
                    .password,
            )

            val synced = manager.syncPending()

            assertEquals(registrationId, synced.single().registrationId)
            assertEquals("offline-user-1", synced.single().userId)
            assertTrue(store.loadPending().isEmpty())
            assertEquals("test-access", tokenStore.accessToken())
            assertEquals("test-refresh", tokenStore.refreshToken())
            assertEquals("/api/v1/auth/register", server.takeRequest().path)
            assertEquals("/api/v1/auth/login", server.takeRequest().path)
        } finally {
            context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
                .edit()
                .clear()
                .commit()
            cacheDirectory.deleteRecursively()
            server.shutdown()
        }
    }

    @Test
    fun synchronizesOfflineRegistrationAgainstConfiguredBackend() = runBlocking {
        val baseUrl = InstrumentationRegistry.getArguments()
            .getString("sisoApiBaseUrl")
            ?.takeIf(String::isNotBlank)
        assumeTrue(
            "Set -PsisoApiBaseUrl to run the real backend instrumentation test",
            baseUrl != null,
        )

        val context = ApplicationProvider.getApplicationContext<Context>()
        val preferencesName = "offline-registration-backend-test"
        context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
            .edit()
            .clear()
            .commit()
        val tokenStore = TestAuthTokenStore()
        val cacheDirectory = File(context.cacheDir, preferencesName)

        try {
            val client = SisoApiClient.createAuthenticated(
                baseUrl = baseUrl!!.ensureTrailingSlash(),
                cacheDirectory = cacheDirectory,
                authTokenStore = tokenStore,
                organizationContextManager = OrganizationContextManager { null },
                loginNavigationHandler = LoginNavigationHandler {},
                rateLimiter = LocalRateLimiter(),
            )
            val manager = OfflineRegistrationManager(
                client.authRepository,
                KeystorePendingRegistrationStore(context, preferencesName),
            )
            val ci = "E2E" + UUID.randomUUID().toString().replace("-", "").take(24)
            val password = "offline-sync-password-2026"
            val registrationId = manager.queueRegistration(
                ci = ci,
                nombreCompleto = "Offline Android E2E",
                password = password,
            )

            val result = manager.syncPending().single()

            assertEquals(registrationId, result.registrationId)
            assertNotNull(result.userId)
            assertTrue(result.userId!!.isNotBlank())
            assertNotNull(tokenStore.accessToken())
            assertNotNull(tokenStore.refreshToken())
            assertTrue(
                "Successful login confirms the backend accepted the registered password",
                tokenStore.accessToken()!!.isNotBlank(),
            )
        } finally {
            context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
                .edit()
                .clear()
                .commit()
            cacheDirectory.deleteRecursively()
        }
    }

    private fun jsonResponse(body: String, code: Int = 200): MockResponse =
        MockResponse()
            .setResponseCode(code)
            .setHeader("Cache-Control", "no-store")
            .setHeader("Content-Type", "application/json")
            .setBody(body)

    private fun String.ensureTrailingSlash(): String =
        if (endsWith('/')) this else "$this/"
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
