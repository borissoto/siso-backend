package com.siso.api.members

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.siso.api.AuthTokenStore
import com.siso.api.AuthenticatedSisoApi
import com.siso.api.LoginNavigationHandler
import com.siso.api.OrganizationContextManager
import com.siso.api.SisoApiClient
import java.io.File
import java.security.MessageDigest
import java.util.UUID
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import retrofit2.Response

@RunWith(AndroidJUnit4::class)
class DeceasedMemberInstrumentedTest {
    @Test
    fun marksMembershipsInTwoOrganizationsAndVerifiesVoteAndNotificationHashes() = runBlocking {
        val baseUrl = InstrumentationRegistry.getArguments()
            .getString("sisoApiBaseUrl")
            ?.takeIf(String::isNotBlank)
        assumeTrue(
            "Set -PsisoApiBaseUrl to run the real backend deceased-member test",
            baseUrl != null,
        )

        val context = ApplicationProvider.getApplicationContext<Context>()
        val testId = UUID.randomUUID().toString()
        val cacheDirectory = File(context.cacheDir, "deceased-member-$testId")
        val password = "deceased-member-password-2026"
        val ownerCi = "DWO${testId.replace("-", "").take(20)}"
        val managerCi = "DWM${testId.replace("-", "").take(20)}"
        val deceasedCi = "DWD${testId.replace("-", "").take(20)}"
        var ownerOrganizationId: String? = null
        var secondOrganizationId: String? = null
        var activeOwnerOrganizationId: String? = null
        var activeManagerOrganizationId: String? = null
        var activeDeceasedOrganizationId: String? = null

        try {
            val owner = createClient(baseUrl!!, cacheDirectory, "owner") {
                activeOwnerOrganizationId
            }
            register(owner, ownerCi, "Death Test Owner", password)
            owner.authRepository.login(credentials(ownerCi, password))

            owner.authRepository.register(
                registration(managerCi, "Death Test Manager", password),
            )
            owner.authRepository.register(
                registration(deceasedCi, "Death Test Member", password),
            )

            ownerOrganizationId = success(
                owner.api.createOrganization(organizationPayload("Death Test One $testId")),
                "create first organization",
            ).get("id").asString
            secondOrganizationId = success(
                owner.api.createOrganization(organizationPayload("Death Test Two $testId")),
                "create second organization",
            ).get("id").asString

            activeOwnerOrganizationId = ownerOrganizationId
            val rootLevelOne = memberLevel(owner, ownerOrganizationId!!, ownerCi)
            val middleLevel = success(
                owner.api.createChildLevel(
                    ownerOrganizationId!!,
                    JsonObject().apply {
                        addProperty("padreId", rootLevelOne)
                        addProperty("nombreLocal", "Middle $testId")
                        addProperty("tipo", "COMITE")
                    },
                ),
                "create middle level",
            ).get("id").asString

            createMember(
                owner,
                ownerOrganizationId!!,
                managerCi,
                middleLevel,
                "AUTORIDAD",
            )
            val manager = createClient(baseUrl, cacheDirectory, "manager") {
                activeManagerOrganizationId
            }
            activeManagerOrganizationId = ownerOrganizationId
            manager.authRepository.login(credentials(managerCi, password))
            val leafLevel = success(
                owner.api.createChildLevel(
                    ownerOrganizationId!!,
                    JsonObject().apply {
                        addProperty("padreId", middleLevel)
                        addProperty("nombreLocal", "Leaf $testId")
                        addProperty("tipo", "COMISION")
                    },
                ),
                "create leaf level",
            ).get("id").asString
            val deceasedMembershipOne = createMember(
                owner,
                ownerOrganizationId!!,
                deceasedCi,
                leafLevel,
                "MIEMBRO",
            )

            activeOwnerOrganizationId = secondOrganizationId
            val rootLevelTwo = memberLevel(owner, secondOrganizationId!!, ownerCi)
            val deceasedMembershipTwo = createMember(
                owner,
                secondOrganizationId!!,
                deceasedCi,
                rootLevelTwo,
                "MIEMBRO",
            )

            val deceased = createClient(baseUrl, cacheDirectory, "deceased") {
                activeDeceasedOrganizationId
            }
            deceased.authRepository.login(credentials(deceasedCi, password))

            activeOwnerOrganizationId = ownerOrganizationId
            val evidence = MultipartBody.Part.createFormData(
                "evidencia",
                "evidence.pdf",
                "instrumented death evidence".toByteArray()
                    .toRequestBody("application/pdf".toMediaType()),
            )
            val deathRequest = success(
                owner.api.requestMemberDeceased(
                    ownerOrganizationId!!,
                    deceasedMembershipOne,
                    evidence,
                ),
                "request deceased status",
            )
            val bajaId = deathRequest.get("id").asString

            val middleApproval = success(
                manager.api.approveMemberDeceased(bajaId),
                "approve by immediate superior",
            )
            assertEquals("NOTIFICADA", middleApproval.get("estado").asString)
            val rootApproval = success(
                owner.api.approveMemberDeceased(bajaId),
                "approve by next superior",
            )
            assertEquals("CERRADA", rootApproval.get("estado").asString)

            for ((organizationId, memberId) in listOf(
                ownerOrganizationId!! to deceasedMembershipOne,
                secondOrganizationId!! to deceasedMembershipTwo,
            )) {
                activeOwnerOrganizationId = organizationId
                val member = success(
                    owner.api.getMember(organizationId, memberId),
                    "read deceased membership",
                )
                assertEquals("FALLECIDO", member.get("estadoVida").asString)
            }

            activeOwnerOrganizationId = ownerOrganizationId
            val history = success(
                owner.api.getMemberDeceasedHistory(bajaId),
                "read death notification history",
            )
            assertEquals("CERRADA", history.get("estado").asString)
            verifyNotificationHashChain(history.getAsJsonArray("timeline"), history.get("hash").asString)

            for (organizationId in listOf(ownerOrganizationId!!, secondOrganizationId!!)) {
                activeOwnerOrganizationId = organizationId
                val election = success(
                    owner.api.createElection(
                        organizationId,
                        JsonObject().apply { addProperty("nombre", "Death vote $testId") },
                    ),
                    "create election",
                ).get("id").asString
                success(
                    owner.api.createConvocation(
                        election,
                        JsonObject().apply {
                            addProperty("titulo", "Death vote candidates")
                            add("candidatos", JsonArray().apply { add("candidate-death-test") })
                        },
                    ),
                    "create election convocation",
                )
                val table = success(
                    owner.api.openElectionTable(
                        election,
                        JsonObject().apply { addProperty("nombre", "Death vote table") },
                    ),
                    "open election table",
                ).get("id").asString

                activeDeceasedOrganizationId = organizationId
                val vote = deceased.api.castVote(
                    election,
                    JsonObject().apply {
                        addProperty("mesaId", table)
                        addProperty("candidatoId", "candidate-death-test")
                    },
                    "deceased-vote-$testId-$organizationId",
                )
                assertEquals(
                    "FALLECIDO membership must not be allowed to vote in $organizationId",
                    410,
                    vote.code(),
                )
            }
        } finally {
            cacheDirectory.deleteRecursively()
        }
    }

    private suspend fun register(
        client: AuthenticatedSisoApi,
        ci: String,
        name: String,
        password: String,
    ) {
        client.authRepository.register(registration(ci, name, password))
    }

    private fun registration(ci: String, name: String, password: String): JsonObject =
        JsonObject().apply {
            addProperty("ci", ci)
            addProperty("nombreCompleto", name)
            addProperty("password", password)
        }

    private fun credentials(ci: String, password: String): JsonObject =
        JsonObject().apply {
            addProperty("ci", ci)
            addProperty("password", password)
        }

    private fun organizationPayload(name: String): JsonObject = JsonObject().apply {
        addProperty("nombre", name)
        addProperty("sigla", "DTH")
        addProperty("tipo", "ASOCIACION")
        addProperty("departamento", "La Paz")
        addProperty("municipio", "La Paz")
        addProperty("personeriaUrl", "https://example.test/personeria.pdf")
        addProperty("estatutoUrl", "https://example.test/estatuto.pdf")
        addProperty("reglamentoUrl", "https://example.test/reglamento.pdf")
    }

    private suspend fun memberLevel(
        client: AuthenticatedSisoApi,
        organizationId: String,
        ci: String,
    ): String {
        val members = client.api.listMembers(organizationId, limit = 100)
        if (!members.isSuccessful) {
            error("List members failed: ${members.code()} ${members.errorBody()?.string()}")
        }
        return members.body()?.items
            ?.firstOrNull { it.asJsonObject.get("ci").asString == ci }
            ?.asJsonObject
            ?.get("nivelId")
            ?.asString
            ?: error("No root member level found for $ci in $organizationId")
    }

    private suspend fun createMember(
        client: AuthenticatedSisoApi,
        organizationId: String,
        ci: String,
        levelId: String,
        role: String,
    ): String {
        val response = success(
            client.api.createMember(
                organizationId,
                JsonObject().apply {
                    addProperty("ci", ci)
                    addProperty("nivelId", levelId)
                    addProperty("rol", role)
                    addProperty("audioConsentimientoUrl", "https://example.test/audio-consent")
                },
            ),
            "create member $ci in $organizationId",
        )
        return response.get("id").asString
    }

    private fun createClient(
        baseUrl: String,
        cacheDirectory: File,
        name: String,
        organizationId: () -> String?,
    ): AuthenticatedSisoApi = SisoApiClient.createAuthenticated(
        baseUrl = baseUrl.ensureTrailingSlash(),
        cacheDirectory = File(cacheDirectory, name),
        authTokenStore = TestAuthTokenStore(),
        organizationContextManager = OrganizationContextManager(organizationId),
        loginNavigationHandler = LoginNavigationHandler {},
    )

    private fun success(
        response: Response<JsonElement>,
        action: String,
    ): JsonObject {
        if (!response.isSuccessful) {
            error("$action failed: ${response.code()} ${response.errorBody()?.string()}")
        }
        return response.body()?.asJsonObject ?: error("$action returned an empty body")
    }

    private fun verifyNotificationHashChain(events: JsonArray, finalHash: String) {
        assertEquals(3, events.size())
        var previousHash: String? = null
        events.forEach { element ->
            val event = element.asJsonObject
            val storedPreviousHash = event.get("hashAnterior")
            val actualPrevious = if (storedPreviousHash == null || storedPreviousHash.isJsonNull) {
                null
            } else {
                storedPreviousHash.asString
            }
            assertEquals(previousHash, actualPrevious)

            val canonical = JsonObject().apply {
                add("previousHash", storedPreviousHash ?: JsonNull.INSTANCE)
                val dataKeys = if (event.get("accion").asString == "SOLICITUD") {
                    listOf("accion", "actorId", "actorMiembroId", "nivelId", "fecha")
                } else {
                    listOf(
                        "accion",
                        "actorId",
                        "actorMiembroId",
                        "nivelId",
                        "siguienteNivelId",
                        "estado",
                        "fecha",
                    )
                }
                dataKeys.forEach { key -> add(key, event.get(key)) }
            }
            val hash = sha256(canonical.toString())
            assertEquals(hash, event.get("hash").asString)
            previousHash = hash
        }
        assertEquals(finalHash, previousHash)
    }

    private fun sha256(value: String): String =
        MessageDigest.getInstance("SHA-256")
            .digest(value.toByteArray(Charsets.UTF_8))
            .joinToString("") { byte -> "%02x".format(byte) }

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
