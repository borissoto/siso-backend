package com.siso.api.sync

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.siso.api.OrganizationContextManager
import com.siso.api.SisoApiClient
import com.siso.api.JwtTokenProvider
import java.io.File
import java.security.MessageDigest
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.QueueDispatcher
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SyncRepositoryTest {
    private val server = MockWebServer()
    private val cacheDirectory = File("build/sync-test-cache")
    private val organizationId = "00000000-0000-4000-8000-000000000001"
    private val store = MemorySyncLocalStore()
    private lateinit var repository: SyncRepository
    private lateinit var capturedPush: JsonObject

    @Before
    fun setUp() {
        server.start()
        server.dispatcher = object : Dispatcher() {
            private var syncedChanges = JsonArray()
            private var newsHash: String? = null

            override fun dispatch(request: RecordedRequest): MockResponse {
                if (
                    request.method == "GET" &&
                    request.path?.startsWith("/api/v1/news/") == true
                ) {
                    val newsId = request.path!!.substringAfterLast('/')
                    val change = syncedChanges.firstOrNull()?.asJsonObject
                    if (change?.get("entityId")?.asString != newsId) {
                        return MockResponse().setResponseCode(404)
                    }
                    return jsonResponse(
                        JsonObject().apply {
                            addProperty("id", newsId)
                            addProperty("hash", newsHash)
                        },
                    )
                }
                if (request.path?.startsWith("/api/v1/sync/changes") != true) {
                    return MockResponse().setResponseCode(404)
                }
                return when (request.method) {
                    "POST" -> {
                        capturedPush = JsonParser.parseString(
                            request.body.readUtf8(),
                        ).asJsonObject
                        val submitted = capturedPush.getAsJsonArray("changes")
                        val payload = submitted.first().asJsonObject.getAsJsonObject("payload")
                        newsHash = sha256(payload.toString())
                        syncedChanges = JsonArray()
                        val processedIds = JsonArray()
                        submitted.forEach { changeElement ->
                            val change = changeElement.asJsonObject
                            processedIds.add(change.get("operationId"))
                            syncedChanges.add(JsonObject().apply {
                                add("operationId", change.get("operationId"))
                                add("entityType", change.get("entityType"))
                                add("entityId", change.get("entityId"))
                                add("operation", change.get("operation"))
                                add("payload", change.get("payload"))
                                addProperty("timestamp", "2026-12-07T12:00:00Z")
                            })
                        }
                        jsonResponse(
                            JsonObject().apply {
                                add("processedOperationIds", processedIds)
                                add("failedOperationIds", JsonArray())
                                add("changes", syncedChanges)
                                add("nextCursor", null)
                                addProperty("hasMore", false)
                            },
                        )
                    }

                    "GET" -> {
                        val cursor = request.requestUrl?.queryParameter("cursor")
                        if (cursor == null) {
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
                        } else if (cursor == "cursor-1") {
                            jsonResponse(
                                JsonObject().apply {
                                    add(
                                        "items",
                                        JsonArray().apply {
                                            syncedChanges.forEach(::add)
                                        },
                                    )
                                    add("nextCursor", null)
                                    addProperty("hasMore", false)
                                },
                            )
                        } else {
                            MockResponse().setResponseCode(400)
                        }
                    }

                    else -> MockResponse().setResponseCode(405)
                }
            }
        }

        val api = SisoApiClient.create(
            baseUrl = server.url("/").toString(),
            cacheDirectory = cacheDirectory,
            jwtTokenProvider = JwtTokenProvider { "test-access-token" },
            organizationContextManager = OrganizationContextManager { organizationId },
        )
        repository = SyncRepository(
            api = api,
            localStore = store,
            organizationContextManager = OrganizationContextManager { organizationId },
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
        cacheDirectory.deleteRecursively()
    }

    @Test
    fun `creates news offline then pushes and pulls it through sync endpoints`() =
        runBlocking {
            val draft = repository.createNewsOffline(
                organizacionId = organizationId,
                tipo = "COMUNICADO",
                titulo = "Asamblea",
                contenido = "La asamblea inicia a las 10.",
                categoria = "Institucional",
            )

            assertEquals(0, server.requestCount)
            assertEquals(draft, store.offlineNews[draft.id])
            assertEquals(1, store.pending.size)

            val pushed = repository.syncChanges(organizationId)
            assertEquals(1, pushed.processedOperationIds.size)
            assertTrue(pushed.failedOperationIds.isEmpty())
            assertEquals(0, store.pending.size)
            assertEquals(1, pushed.pulledChanges)
            assertEquals(organizationId, capturedPush.get("organizacionId").asString)
            assertEquals("1970-01-01T00:00:00Z", capturedPush.get("lastSyncTimestamp").asString)
            val submitted = capturedPush.getAsJsonArray("changes").single().asJsonObject
            assertEquals("NOTICIA", submitted.get("entityType").asString)
            assertEquals(draft.id, submitted.get("entityId").asString)
            assertEquals("CREATE", submitted.get("operation").asString)
            assertEquals("Asamblea", submitted.getAsJsonObject("payload").get("titulo").asString)

            val pull = repository.pullChanges(organizationId)
            assertEquals(2, pull.items.size)
            assertEquals(
                submitted.get("operationId").asString,
                pull.items.single { it.entityId == draft.id }.operationId,
            )
            assertEquals(
                "2026-12-07T12:00:00Z",
                store.lastSyncTimestamp(organizationId),
            )

            val pushRequest = server.takeRequest()
            assertEquals("POST", pushRequest.method)
            assertEquals("Bearer test-access-token", pushRequest.getHeader("Authorization"))
            assertEquals(organizationId, pushRequest.getHeader("X-Organization-Id"))
            assertNotNull(pushRequest.getHeader("Idempotency-Key"))
            val pullRequest = server.takeRequest()
            assertEquals("GET", pullRequest.method)
            assertTrue(pullRequest.path.orEmpty().startsWith("/api/v1/sync/changes?"))
            assertTrue(pullRequest.path.orEmpty().contains("orgId=$organizationId"))
            assertTrue(pullRequest.path.orEmpty().contains("limit=100"))
            val firstDeviceContinuation = server.takeRequest()
            assertTrue(firstDeviceContinuation.path.orEmpty().contains("cursor=cursor-1"))

            val secondStore = MemorySyncLocalStore()
            val secondDeviceApi = SisoApiClient.create(
                baseUrl = server.url("/").toString(),
                cacheDirectory = cacheDirectory,
                jwtTokenProvider = JwtTokenProvider { "second-device-token" },
                organizationContextManager = OrganizationContextManager { organizationId },
            )
            val secondDevice = SyncRepository(
                api = secondDeviceApi,
                localStore = secondStore,
                organizationContextManager = OrganizationContextManager { organizationId },
            )
            val secondPull = secondDevice.pullChanges(organizationId)
            assertEquals(2, secondPull.items.size)
            val pulledNews = secondPull.items.single { it.entityId == draft.id }
            assertEquals("Asamblea", pulledNews.payload?.asJsonObject?.get("titulo")?.asString)
            val locallyPulledNews = secondStore.pulled.values.single { it.entityId == draft.id }
            assertEquals(
                "Asamblea",
                locallyPulledNews.payload?.asJsonObject?.get("titulo")?.asString,
            )

            val secondDeviceFirstPage = server.takeRequest()
            val secondDeviceContinuation = server.takeRequest()
            assertTrue(secondDeviceFirstPage.path.orEmpty().startsWith("/api/v1/sync/changes?"))
            assertFalse(secondDeviceFirstPage.path.orEmpty().contains("cursor=cursor-1"))
            assertTrue(secondDeviceContinuation.path.orEmpty().contains("cursor=cursor-1"))

            val downloadedNews = secondDeviceApi.getNews(id = draft.id)
            val expectedHash = sha256(submitted.getAsJsonObject("payload").toString())
            assertEquals(
                expectedHash,
                downloadedNews.body()?.asJsonObject?.get("hash")?.asString,
            )
        }

    @Test
    fun `delta pull follows every cursor page and advances the stored timestamp`() =
        runBlocking {
            server.dispatcher = QueueDispatcher()
            server.enqueue(pullPage("change-1", "2026-12-07T12:00:00Z", "cursor-1", true))
            server.enqueue(pullPage("change-2", "2026-12-07T12:01:00Z", null, false))
            val manager = DeltaPullManager(
                api = SisoApiClient.create(
                    baseUrl = server.url("/").toString(),
                    cacheDirectory = cacheDirectory,
                    jwtTokenProvider = JwtTokenProvider { null },
                    organizationContextManager = OrganizationContextManager { organizationId },
                ),
                localStore = store,
            )

            val result = manager.pull(organizationId, "2026-12-07T00:00:00Z")

            assertEquals(listOf("change-1", "change-2"), result.items.map { it.operationId })
            assertEquals("2026-12-07T12:01:00Z", result.nextSince)
            assertEquals(result.nextSince, store.lastSyncTimestamp(organizationId))
            assertEquals(2, server.requestCount)
            val firstRequest = server.takeRequest()
            val secondRequest = server.takeRequest()
            assertTrue(firstRequest.path.orEmpty().contains("since=2026-12-07T00%3A00%3A00Z"))
            assertTrue(secondRequest.path.orEmpty().contains("cursor=cursor-1"))
            assertFalse(secondRequest.path.orEmpty().contains("cursor=null"))
        }

    private fun earlierChange(): JsonObject = JsonObject().apply {
        addProperty("operationId", "earlier-operation")
        addProperty("entityType", "NOTICIA")
        addProperty("entityId", "earlier-news")
        addProperty("operation", "CREATE")
        add("payload", JsonObject().apply { addProperty("titulo", "Earlier news") })
        addProperty("timestamp", "2026-12-07T11:59:00Z")
    }

    private fun pullPage(
        operationId: String,
        timestamp: String,
        nextCursor: String?,
        hasMore: Boolean,
    ): MockResponse {
        val item = JsonObject().apply {
            addProperty("operationId", operationId)
            addProperty("entityType", "NOTICIA")
            addProperty("entityId", "news-$operationId")
            addProperty("operation", "CREATE")
            add("payload", JsonObject().apply { addProperty("titulo", operationId) })
            addProperty("timestamp", timestamp)
        }

        return jsonResponse(JsonObject().apply {
            add("items", JsonArray().apply { add(item) })
            if (nextCursor == null) add("nextCursor", null)
            else addProperty("nextCursor", nextCursor)
            addProperty("hasMore", hasMore)
        })
    }

    private fun jsonResponse(body: JsonObject): MockResponse =
        MockResponse()
            .setHeader("Cache-Control", "no-store")
            .setHeader("Content-Type", "application/json")
            .setBody(body.toString())

    private fun sha256(value: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(value.toByteArray(Charsets.UTF_8))
            .joinToString("") { byte -> "%02x".format(byte) }
}

private class MemorySyncLocalStore : SyncLocalStore {
    val offlineNews = mutableMapOf<String, OfflineNewsDraft>()
    val pending = linkedMapOf<String, SyncChange>()
    val pulled = mutableMapOf<String, SyncChangeRecord>()
    private val timestamps = mutableMapOf<String, String>()

    override suspend fun saveOfflineNews(draft: OfflineNewsDraft, change: SyncChange) {
        offlineNews[draft.id] = draft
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

    override suspend fun lastSyncTimestamp(organizacionId: String): String? =
        timestamps[organizacionId]

    override suspend fun saveLastSyncTimestamp(
        organizacionId: String,
        timestamp: String,
    ) {
        timestamps[organizacionId] = timestamp
    }
}
