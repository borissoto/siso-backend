package com.siso.api.news

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.siso.api.AuthTokenStore
import com.siso.api.AuthenticatedSisoApi
import com.siso.api.LoginNavigationHandler
import com.siso.api.OrganizationContextManager
import com.siso.api.SisoApiClient
import com.siso.api.sync.OfflineNewsDraft
import com.siso.api.sync.SyncChange
import com.siso.api.sync.SyncChangeRecord
import com.siso.api.sync.SyncLocalStore
import com.siso.api.sync.SyncRepository
import java.io.File
import java.security.MessageDigest
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ClientSyncInstrumentedE2ETest {
    @Test
    fun registerCreateOrganizationSyncAndPullOnSecondDeviceVerifiesHash() = runBlocking {
        val server = MockWebServer()
        val organizationId = "00000000-0000-4000-8000-000000000001"
        var storedChange: JsonObject? = null
        var expectedHash: String? = null
        val timestamp = "2026-12-08T12:00:00Z"

        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                when {
                    request.path == "/api/v1/auth/register" ->
                        jsonResponse(
                            JsonObject().apply {
                                addProperty("id", "user-1")
                                addProperty("ci", "7654321")
                                addProperty("nombreCompleto", "Test User")
                                addProperty("estado", "ACTIVO")
                            },
                            code = 201,
                        )

                    request.path == "/api/v1/auth/login" ->
                        jsonResponse(
                            JsonObject().apply {
                                addProperty("accessToken", "test-access-token")
                                addProperty("refreshToken", "test-refresh-token")
                            },
                        )

                    request.path == "/api/v1/organizations" && request.method == "POST" ->
                        jsonResponse(
                            JsonObject().apply {
                                addProperty("id", organizationId)
                                addProperty("nombre", "Test Organization")
                                addProperty("estado", "BORRADOR")
                            },
                            code = 201,
                        )

                    request.path == "/api/v1/sync/changes" && request.method == "POST" -> {
                        val body = JsonParser.parseString(request.body.readUtf8()).asJsonObject
                        val submitted = body.getAsJsonArray("changes").single().asJsonObject
                        val payload = submitted.getAsJsonObject("payload")
                        storedChange = syncRecord(submitted, payload, timestamp)
                        expectedHash = sha256(payload.toString())
                        jsonResponse(
                            JsonObject().apply {
                                add(
                                    "processedOperationIds",
                                    JsonArray().apply { add(submitted.get("operationId")) },
                                )
                                add("failedOperationIds", JsonArray())
                                add(
                                    "changes",
                                    JsonArray().apply { add(storedChange) },
                                )
                                add("nextCursor", null)
                                addProperty("hasMore", false)
                            },
                        )
                    }

                    request.path?.startsWith("/api/v1/sync/changes?") == true &&
                        request.method == "GET" -> {
                        if (request.requestUrl?.queryParameter("cursor") == null) {
                            jsonResponse(
                                JsonObject().apply {
                                    add(
                                        "items",
                                        JsonArray().apply { add(earlierChange()) },
                                    )
                                    addProperty("nextCursor", "cursor-1")
                                    addProperty("hasMore", true)
                                },
                            )
                        } else {
                            jsonResponse(
                                JsonObject().apply {
                                    add(
                                        "items",
                                        JsonArray().apply {
                                            storedChange?.let(::add)
                                        },
                                    )
                                    add("nextCursor", null)
                                    addProperty("hasMore", false)
                                },
                            )
                        }
                    }

                    request.path == "/api/v1/news/${storedChange?.get("entityId")?.asString}" ->
                        jsonResponse(
                            JsonObject().apply {
                                addProperty(
                                    "id",
                                    storedChange?.get("entityId")?.asString,
                                )
                                addProperty("hash", expectedHash)
                            },
                        )

                    else -> MockResponse().setResponseCode(404)
                }
        }

        server.start()
        val cacheDirectory = File(
            ApplicationProvider.getApplicationContext<android.content.Context>().cacheDir,
            "siso-e2e-cache",
        )
        val firstTokenStore = TestAuthTokenStore()
        var activeOrganizationId: String? = null

        try {
            val firstDevice = createClient(
                server = server,
                cacheDirectory = cacheDirectory,
                tokenStore = firstTokenStore,
                organizationContextManager = OrganizationContextManager {
                    activeOrganizationId
                },
            )
            val registration = firstDevice.authRepository.register(
                JsonObject().apply {
                    addProperty("ci", "7654321")
                    addProperty("nombreCompleto", "Test User")
                    addProperty("password", "correct-horse-battery-staple")
                },
            )
            assertNotNull(registration)
            firstDevice.authRepository.login(
                JsonObject().apply {
                    addProperty("ci", "7654321")
                    addProperty("password", "correct-horse-battery-staple")
                },
            )

            val organization = firstDevice.api.createOrganization(
                JsonObject().apply {
                    addProperty("nombre", "Test Organization")
                    addProperty("sigla", "TEST")
                    addProperty("tipo", "ASOCIACION")
                    addProperty("departamento", "La Paz")
                    addProperty("municipio", "La Paz")
                    addProperty("personeriaUrl", "https://example.test/personeria.pdf")
                    addProperty("estatutoUrl", "https://example.test/estatuto.pdf")
                    addProperty("reglamentoUrl", "https://example.test/reglamento.pdf")
                },
            )
            assertTrue(organization.isSuccessful)
            activeOrganizationId = organizationId

            val firstStore = MemorySyncLocalStore()
            val firstSync = SyncRepository(
                api = firstDevice.api,
                localStore = firstStore,
                organizationContextManager = OrganizationContextManager {
                    activeOrganizationId
                },
            )
            val draft = firstSync.createNewsOffline(
                organizacionId = organizationId,
                tipo = "COMUNICADO",
                titulo = "Offline assembly notice",
                contenido = "Created before reconnecting.",
                categoria = "Institucional",
            )
            assertTrue(firstStore.pending.isNotEmpty())

            val syncResult = firstSync.syncChanges(organizationId)
            assertEquals(1, syncResult.processedOperationIds.size)
            assertTrue(firstStore.pending.isEmpty())

            val secondTokenStore = TestAuthTokenStore()
            val secondDevice = createClient(
                server = server,
                cacheDirectory = File(cacheDirectory, "second-device"),
                tokenStore = secondTokenStore,
                organizationContextManager = OrganizationContextManager {
                    organizationId
                },
            )
            secondDevice.authRepository.login(
                JsonObject().apply {
                    addProperty("ci", "7654321")
                    addProperty("password", "correct-horse-battery-staple")
                },
            )
            val secondStore = MemorySyncLocalStore()
            val secondSync = SyncRepository(
                api = secondDevice.api,
                localStore = secondStore,
                organizationContextManager = OrganizationContextManager {
                    organizationId
                },
            )
            val requestsBeforePull = server.requestCount
            val pulled = secondSync.pullChanges(organizationId)

            assertEquals(2, pulled.items.size)
            val pulledNews = pulled.items.single { it.entityId == draft.id }
            assertEquals(
                draft.titulo,
                requireNotNull(pulledNews.payload).asJsonObject.get("titulo").asString,
            )
            assertEquals(
                draft.id,
                secondStore.pulled.values.single { it.entityId == draft.id }.entityId,
            )
            assertEquals(requestsBeforePull + 2, server.requestCount)
            repeat(requestsBeforePull) { server.takeRequest() }
            val secondDeviceFirstPage = server.takeRequest()
            val secondDeviceNextPage = server.takeRequest()
            assertTrue(secondDeviceFirstPage.path.orEmpty().startsWith("/api/v1/sync/changes?"))
            assertFalse(secondDeviceFirstPage.path.orEmpty().contains("cursor="))
            assertTrue(secondDeviceNextPage.path.orEmpty().contains("cursor=cursor-1"))
            val serverNews = secondDevice.api.getNews(id = draft.id)
            assertTrue(serverNews.isSuccessful)
            assertEquals(expectedHash, serverNews.body()
                ?.asJsonObject?.get("hash")?.asString)
            assertNotNull(firstTokenStore.refreshToken())
            assertNotNull(secondTokenStore.refreshToken())
        } finally {
            server.shutdown()
            cacheDirectory.deleteRecursively()
        }
    }

    private fun createClient(
        server: MockWebServer,
        cacheDirectory: File,
        tokenStore: AuthTokenStore,
        organizationContextManager: OrganizationContextManager,
    ): AuthenticatedSisoApi =
        SisoApiClient.createAuthenticated(
            baseUrl = server.url("/").toString(),
            cacheDirectory = cacheDirectory,
            authTokenStore = tokenStore,
            organizationContextManager = organizationContextManager,
            loginNavigationHandler = LoginNavigationHandler {},
        )

    private fun syncRecord(
        change: JsonObject,
        payload: JsonObject,
        timestamp: String,
    ): JsonObject = JsonObject().apply {
        add("operationId", change.get("operationId"))
        add("entityType", change.get("entityType"))
        add("entityId", change.get("entityId"))
        add("operation", change.get("operation"))
        add("payload", payload)
        addProperty("timestamp", timestamp)
    }

    private fun earlierChange(): JsonObject = JsonObject().apply {
        addProperty("operationId", "earlier-operation")
        addProperty("entityType", "NOTICIA")
        addProperty("entityId", "earlier-news")
        addProperty("operation", "CREATE")
        add("payload", JsonObject().apply { addProperty("titulo", "Earlier news") })
        addProperty("timestamp", "2026-12-08T11:59:00Z")
    }

    private fun sha256(value: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(value.toByteArray(Charsets.UTF_8))
            .joinToString("") { byte -> "%02x".format(byte) }

    private fun jsonResponse(body: JsonObject, code: Int = 200): MockResponse =
        MockResponse()
            .setResponseCode(code)
            .setHeader("Cache-Control", "no-store")
            .setHeader("Content-Type", "application/json")
            .setBody(body.toString())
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

private class MemorySyncLocalStore : SyncLocalStore {
    val pending = linkedMapOf<String, SyncChange>()
    val pulled = linkedMapOf<String, SyncChangeRecord>()
    private var timestamp: String? = null

    override suspend fun saveOfflineNews(draft: OfflineNewsDraft, change: SyncChange) {
        pending[change.operationId] = change
    }

    override suspend fun loadPendingChanges(
        organizacionId: String,
        limit: Int,
    ): List<SyncChange> = pending.values.take(limit)

    override suspend fun markProcessed(operationIds: List<String>) {
        operationIds.forEach(pending::remove)
    }

    override suspend fun markFailed(operationIds: List<String>) {
        operationIds.forEach(pending::remove)
    }

    override suspend fun upsertPulledChanges(
        organizacionId: String,
        changes: List<SyncChangeRecord>,
    ) {
        changes.forEach { pulled[it.operationId] = it }
    }

    override suspend fun lastSyncTimestamp(organizacionId: String): String? = timestamp

    override suspend fun saveLastSyncTimestamp(organizacionId: String, timestamp: String) {
        this.timestamp = timestamp
    }
}
