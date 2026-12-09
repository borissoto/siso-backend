package com.siso.api.elections

import android.content.Context
import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.siso.api.OrganizationContextManager
import com.siso.api.SisoApiService
import com.siso.api.storage.KeystoreEncryptedPreferences
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import retrofit2.HttpException

enum class VoteSyncPriority {
    URGENTE,
    NORMAL,
}

data class PendingOfflineVote(
    val id: String,
    val organizacionId: String,
    val electionId: String,
    val mesaId: String,
    val candidatoId: String,
    val priority: VoteSyncPriority,
    val idempotencyKey: String,
    val queuedAtEpochMillis: Long,
) {
    override fun toString(): String =
        "PendingOfflineVote(id=$id, organizacionId=[redacted], electionId=$electionId, " +
            "mesaId=[redacted], candidatoId=[redacted], priority=$priority, " +
            "idempotencyKey=$idempotencyKey, queuedAtEpochMillis=$queuedAtEpochMillis)"
}

data class OfflineVoteSyncResult(
    val voteId: String,
    val idempotencyKey: String,
    val receipt: JsonElement,
)

interface OfflineVoteStore {
    suspend fun enqueue(vote: PendingOfflineVote)

    suspend fun loadPending(): List<PendingOfflineVote>

    suspend fun remove(voteId: String)
}

class OfflineVoteSyncManager(
    private val api: SisoApiService,
    private val store: OfflineVoteStore,
    private val organizationContextManager: OrganizationContextManager,
) {
    suspend fun queueVote(
        organizacionId: String,
        electionId: String,
        mesaId: String,
        candidatoId: String,
        priority: VoteSyncPriority = VoteSyncPriority.URGENTE,
    ): PendingOfflineVote {
        require(organizacionId.isNotBlank()) { "organizacionId must not be blank" }
        require(electionId.isNotBlank()) { "electionId must not be blank" }
        require(mesaId.isNotBlank()) { "mesaId must not be blank" }
        require(candidatoId.isNotBlank() && candidatoId.length <= 128) {
            "candidatoId must contain between 1 and 128 characters"
        }
        require(organizationContextManager.currentOrganizationId() == organizacionId) {
            "organizacionId must match the active organization context"
        }

        val id = UUID.randomUUID().toString()
        val vote = PendingOfflineVote(
            id = id,
            organizacionId = organizacionId,
            electionId = electionId,
            mesaId = mesaId,
            candidatoId = candidatoId,
            priority = priority,
            idempotencyKey = "offline-vote-$id",
            queuedAtEpochMillis = System.currentTimeMillis(),
        )
        store.enqueue(vote)
        return vote
    }

    suspend fun syncPending(): List<OfflineVoteSyncResult> {
        val activeOrganizationId = organizationContextManager.currentOrganizationId()
            ?.takeIf(String::isNotBlank)
            ?: throw IllegalStateException("An active organization is required to sync votes")
        val pending = store.loadPending()
            .filter { it.organizacionId == activeOrganizationId }
            .sortedWith(
                compareBy<PendingOfflineVote> {
                    if (it.priority == VoteSyncPriority.URGENTE) 0 else 1
                }.thenBy(PendingOfflineVote::queuedAtEpochMillis)
                    .thenBy(PendingOfflineVote::id),
            )

        val synced = mutableListOf<OfflineVoteSyncResult>()
        for (vote in pending) {
            val response = api.castVote(
                electionId = vote.electionId,
                body = JsonObject().apply {
                    addProperty("mesaId", vote.mesaId)
                    addProperty("candidatoId", vote.candidatoId)
                },
                idempotencyKey = vote.idempotencyKey,
            )
            if (!response.isSuccessful) throw HttpException(response)
            val receipt = response.body()
                ?: throw IOException("Vote endpoint returned an empty response body")
            store.remove(vote.id)
            synced += OfflineVoteSyncResult(
                voteId = vote.id,
                idempotencyKey = vote.idempotencyKey,
                receipt = receipt,
            )
        }
        return synced
    }
}

class KeystoreOfflineVoteStore(
    context: Context,
    preferencesName: String = DEFAULT_PREFERENCES_NAME,
) : OfflineVoteStore {
    private val encryptedPreferences =
        KeystoreEncryptedPreferences(context, preferencesName)

    override suspend fun enqueue(vote: PendingOfflineVote) {
        withContext(Dispatchers.IO) {
            encryptedPreferences.update { serialized ->
                val current = decodeVotes(serialized)
                check(current.none { it.id == vote.id }) {
                    "Pending vote already exists"
                }
                encodeVotes(current + vote) to Unit
            }
        }
    }

    override suspend fun loadPending(): List<PendingOfflineVote> =
        withContext(Dispatchers.IO) { decodeVotes(encryptedPreferences.read()) }

    override suspend fun remove(voteId: String) {
        withContext(Dispatchers.IO) {
            encryptedPreferences.update { serialized ->
                decodeVotes(serialized)
                    .filterNot { it.id == voteId }
                    .let { remaining -> encodeVotes(remaining) to Unit }
            }
        }
    }

    private fun decodeVotes(serialized: String?): List<PendingOfflineVote> {
        if (serialized == null) return emptyList()
        return JsonParser.parseString(serialized).asJsonArray.map { element ->
            val value = element.asJsonObject
            PendingOfflineVote(
                id = value.get("id").asString,
                organizacionId = value.get("organizacionId").asString,
                electionId = value.get("electionId").asString,
                mesaId = value.get("mesaId").asString,
                candidatoId = value.get("candidatoId").asString,
                priority = VoteSyncPriority.valueOf(value.get("priority").asString),
                idempotencyKey = value.get("idempotencyKey").asString,
                queuedAtEpochMillis = value.get("queuedAtEpochMillis").asLong,
            )
        }
    }

    private fun encodeVotes(votes: List<PendingOfflineVote>): String? {
        if (votes.isEmpty()) return null
        return JsonArray().apply {
            votes.forEach { vote ->
                add(
                    JsonObject().apply {
                        addProperty("id", vote.id)
                        addProperty("organizacionId", vote.organizacionId)
                        addProperty("electionId", vote.electionId)
                        addProperty("mesaId", vote.mesaId)
                        addProperty("candidatoId", vote.candidatoId)
                        addProperty("priority", vote.priority.name)
                        addProperty("idempotencyKey", vote.idempotencyKey)
                        addProperty("queuedAtEpochMillis", vote.queuedAtEpochMillis)
                    },
                )
            }
        }.toString()
    }

    private companion object {
        const val DEFAULT_PREFERENCES_NAME = "siso_pending_votes"
    }
}
