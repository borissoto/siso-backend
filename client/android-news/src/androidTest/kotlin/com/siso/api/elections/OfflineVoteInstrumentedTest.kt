package com.siso.api.elections

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.siso.api.AuthTokenStore
import com.siso.api.LocalRateLimiter
import com.siso.api.LoginNavigationHandler
import com.siso.api.OrganizationContextManager
import com.siso.api.SisoApiClient
import java.io.File
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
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
class OfflineVoteInstrumentedTest {
    @Test
    fun createsElectionQueuesUrgentVoteAndSyncsItFirstUnderFiveSeconds() = runBlocking {
        val server = MockWebServer()
        val receivedVotes = CopyOnWriteArrayList<RecordedRequest>()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.path.orEmpty()
                return when {
                    path == "/api/v1/organizations/org-1/elections" ->
                        jsonResponse("""{"id":"election-urgent","nombre":"Offline election"}""", 201)

                    path == "/api/v1/elections/election-urgent/convocation" ->
                        jsonResponse("""{"id":"convocation-1","hash":"convocation-hash"}""", 201)

                    path == "/api/v1/elections/election-urgent/tables" ->
                        jsonResponse("""{"id":"table-urgent","estado":"ABIERTA"}""", 201)

                    path.endsWith("/votes") -> {
                        receivedVotes += request
                        val voteNumber = receivedVotes.size
                        val receiptHash = if (voteNumber == 1) "a".repeat(64) else "b".repeat(64)
                        val responseBody = JsonObject().apply {
                            addProperty("id", "vote-$voteNumber")
                            addProperty("rvvCodigo", "00000$voteNumber")
                            addProperty("reciboHash", receiptHash)
                            addProperty("timestamp", "2026-12-08T12:00:00.000Z")
                        }
                        jsonResponse(responseBody.toString(), 201)
                    }

                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()

        val context = ApplicationProvider.getApplicationContext<Context>()
        val preferencesName = "offline-vote-instrumented-test"
        context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
            .edit()
            .clear()
            .commit()
        val cacheDirectory = File(context.cacheDir, preferencesName)
        val tokenStore = TestAuthTokenStore().apply {
            saveTokens("test-access", "test-refresh")
        }

        try {
            val client = SisoApiClient.createAuthenticated(
                baseUrl = server.url("/").toString(),
                cacheDirectory = cacheDirectory,
                authTokenStore = tokenStore,
                organizationContextManager = OrganizationContextManager { "org-1" },
                loginNavigationHandler = LoginNavigationHandler {},
                rateLimiter = LocalRateLimiter(),
            )
            val election = client.api.createElection("org-1", JsonObject().apply {
                addProperty("nombre", "Offline election")
            })
            assertTrue(election.isSuccessful)
            val convocation = client.api.createConvocation(
                "election-urgent",
                JsonObject().apply {
                    addProperty("titulo", "Offline election convocation")
                    add("candidatos", JsonArray().apply { add("candidate-1") })
                },
            )
            assertTrue(convocation.isSuccessful)
            val table = client.api.openElectionTable(
                "election-urgent",
                JsonObject().apply { addProperty("nombre", "Table 1") },
            )
            assertTrue(table.isSuccessful)

            val store = KeystoreOfflineVoteStore(context, preferencesName)
            val manager = OfflineVoteSyncManager(
                client.api,
                store,
                OrganizationContextManager { "org-1" },
            )
            val normalVote = manager.queueVote(
                organizacionId = "org-1",
                electionId = "election-normal",
                mesaId = "table-normal",
                candidatoId = "candidate-normal",
                priority = VoteSyncPriority.NORMAL,
            )
            val urgentVote = manager.queueVote(
                organizacionId = "org-1",
                electionId = "election-urgent",
                mesaId = "table-urgent",
                candidatoId = "candidate-1",
            )
            assertEquals(VoteSyncPriority.URGENTE, urgentVote.priority)
            assertEquals(3, server.requestCount)
            val encryptedQueue = context.getSharedPreferences(
                preferencesName,
                Context.MODE_PRIVATE,
            ).getString("payload", null)
            assertNotNull(encryptedQueue)
            assertFalse(encryptedQueue!!.contains("candidate-1"))
            assertEquals(
                VoteSyncPriority.URGENTE,
                KeystoreOfflineVoteStore(context, preferencesName)
                    .loadPending()
                    .single { it.id == urgentVote.id }
                    .priority,
            )

            repeat(3) { server.takeRequest() }
            val syncStartedAt = System.nanoTime()
            val results = manager.syncPending()
            val elapsedMillis = (System.nanoTime() - syncStartedAt) / 1_000_000

            assertTrue("Urgent vote sync took ${elapsedMillis}ms", elapsedMillis < 5_000)
            assertEquals(listOf(urgentVote.id, normalVote.id), results.map { it.voteId })
            assertEquals(urgentVote.idempotencyKey, results.first().idempotencyKey)
            assertEquals(
                "a".repeat(64),
                results.first().receipt.asJsonObject.get("reciboHash").asString,
            )
            assertTrue(store.loadPending().isEmpty())

            val urgentRequest = receivedVotes[0]
            assertEquals(
                urgentVote.idempotencyKey,
                urgentRequest.getHeader("Idempotency-Key"),
            )
            assertEquals(
                JsonObject().apply {
                    addProperty("mesaId", "table-urgent")
                    addProperty("candidatoId", "candidate-1")
                },
                JsonParser.parseString(urgentRequest.body.readUtf8()).asJsonObject,
            )
            assertEquals(normalVote.idempotencyKey, receivedVotes[1].getHeader("Idempotency-Key"))
            assertEquals(
                "/api/v1/elections/election-urgent/votes",
                urgentRequest.path,
            )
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
    fun syncsUrgentVoteAgainstConfiguredBackendAndReplaysSameHash() = runBlocking {
        val baseUrl = InstrumentationRegistry.getArguments()
            .getString("sisoApiBaseUrl")
            ?.takeIf(String::isNotBlank)
        assumeTrue(
            "Set -PsisoApiBaseUrl to run the real backend vote test",
            baseUrl != null,
        )

        val context = ApplicationProvider.getApplicationContext<Context>()
        val preferencesName = "offline-vote-backend-test"
        context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
            .edit()
            .clear()
            .commit()
        val tokenStore = TestAuthTokenStore()
        val cacheDirectory = File(context.cacheDir, preferencesName)
        var organizationId: String? = null

        try {
            val client = SisoApiClient.createAuthenticated(
                baseUrl = baseUrl!!.ensureTrailingSlash(),
                cacheDirectory = cacheDirectory,
                authTokenStore = tokenStore,
                organizationContextManager = OrganizationContextManager { organizationId },
                loginNavigationHandler = LoginNavigationHandler {},
                rateLimiter = LocalRateLimiter(),
            )
            val ci = "EVT" + UUID.randomUUID().toString().replace("-", "").take(24)
            val password = "offline-vote-password-2026"
            client.authRepository.register(JsonObject().apply {
                addProperty("ci", ci)
                addProperty("nombreCompleto", "Offline Vote E2E")
                addProperty("password", password)
            })
            client.authRepository.login(JsonObject().apply {
                addProperty("ci", ci)
                addProperty("password", password)
            })

            val organizationResponse = client.api.createOrganization(organizationPayload())
            assertTrue(organizationResponse.isSuccessful)
            organizationId = organizationResponse.body()
                ?.asJsonObject
                ?.get("id")
                ?.asString
                ?: error("Organization response did not contain an id")

            val electionResponse = client.api.createElection(
                organizationId!!,
                JsonObject().apply { addProperty("nombre", "Offline vote ${UUID.randomUUID()}") },
            )
            assertTrue(electionResponse.isSuccessful)
            val electionId = electionResponse.body()
                ?.asJsonObject
                ?.get("id")
                ?.asString
                ?: error("Election response did not contain an id")
            val candidateId = "candidate-offline"
            val convocationResponse = client.api.createConvocation(
                electionId,
                JsonObject().apply {
                    addProperty("titulo", "Offline vote candidates")
                    add("candidatos", JsonArray().apply { add(candidateId) })
                },
            )
            assertTrue(convocationResponse.isSuccessful)
            val tableResponse = client.api.openElectionTable(
                electionId,
                JsonObject().apply { addProperty("nombre", "Offline vote table") },
            )
            assertTrue(tableResponse.isSuccessful)
            val mesaId = tableResponse.body()
                ?.asJsonObject
                ?.get("id")
                ?.asString
                ?: error("Table response did not contain an id")

            val manager = OfflineVoteSyncManager(
                client.api,
                KeystoreOfflineVoteStore(context, preferencesName),
                OrganizationContextManager { organizationId },
            )
            val pendingVote = manager.queueVote(
                organizacionId = organizationId!!,
                electionId = electionId,
                mesaId = mesaId,
                candidatoId = candidateId,
                priority = VoteSyncPriority.URGENTE,
            )
            assertEquals(VoteSyncPriority.URGENTE, pendingVote.priority)
            val syncStartedAt = System.nanoTime()

            val syncedVote = manager.syncPending().single()
            val elapsedMillis = (System.nanoTime() - syncStartedAt) / 1_000_000

            assertTrue("Urgent vote sync took ${elapsedMillis}ms", elapsedMillis < 5_000)
            assertEquals(pendingVote.idempotencyKey, syncedVote.idempotencyKey)
            val receipt = syncedVote.receipt.asJsonObject
            val receiptHash = receipt.get("reciboHash").asString
            assertTrue(receiptHash.matches(Regex("^[a-f0-9]{64}$")))

            val replay = client.api.castVote(
                electionId,
                JsonObject().apply {
                    addProperty("mesaId", mesaId)
                    addProperty("candidatoId", candidateId)
                },
                pendingVote.idempotencyKey,
            )
            assertTrue(replay.isSuccessful)
            assertEquals(
                receiptHash,
                replay.body()?.asJsonObject?.get("reciboHash")?.asString,
            )
        } finally {
            context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
                .edit()
                .clear()
                .commit()
            cacheDirectory.deleteRecursively()
        }
    }

    private fun organizationPayload(): JsonObject = JsonObject().apply {
        addProperty("nombre", "Offline Vote Organization")
        addProperty("sigla", "OVT")
        addProperty("tipo", "ASOCIACION")
        addProperty("departamento", "La Paz")
        addProperty("municipio", "La Paz")
        addProperty("personeriaUrl", "https://example.test/personeria.pdf")
        addProperty("estatutoUrl", "https://example.test/estatuto.pdf")
        addProperty("reglamentoUrl", "https://example.test/reglamento.pdf")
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
