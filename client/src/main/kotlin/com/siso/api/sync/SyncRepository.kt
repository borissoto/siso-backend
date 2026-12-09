package com.siso.api.sync

import com.google.gson.JsonObject
import com.siso.api.OrganizationContextManager
import com.siso.api.SisoApiService
import java.io.IOException
import java.security.MessageDigest
import java.time.Instant
import java.util.UUID
import retrofit2.HttpException

class SyncRepository(
    private val api: SisoApiService,
    private val localStore: SyncLocalStore,
    private val organizationContextManager: OrganizationContextManager,
    private val deltaPullManager: DeltaPullManager = DeltaPullManager(api, localStore),
) {
    suspend fun createNewsOffline(
        organizacionId: String,
        tipo: String,
        titulo: String,
        contenido: String,
        categoria: String,
    ): OfflineNewsDraft {
        requireTenantOrganization(organizacionId)
        require(tipo.isNotBlank()) { "tipo must not be blank" }
        require(titulo.isNotBlank()) { "titulo must not be blank" }
        require(contenido.isNotBlank()) { "contenido must not be blank" }
        require(categoria.isNotBlank()) { "categoria must not be blank" }

        val newsId = UUID.randomUUID().toString()
        val draft = OfflineNewsDraft(
            id = newsId,
            organizacionId = organizacionId,
            tipo = tipo,
            titulo = titulo,
            contenido = contenido,
            categoria = categoria,
            createdAt = Instant.now().toString(),
        )
        val payload = JsonObject().apply {
            addProperty("tipo", tipo)
            addProperty("titulo", titulo)
            addProperty("contenido", contenido)
            addProperty("categoria", categoria)
        }
        val change = SyncChange(
            operationId = UUID.randomUUID().toString(),
            entityType = "NOTICIA",
            entityId = newsId,
            operation = "CREATE",
            payload = payload,
        )
        localStore.saveOfflineNews(draft, change)
        return draft
    }

    suspend fun syncChanges(
        organizacionId: String,
        batchSize: Int = MAX_PUSH_BATCH_SIZE,
    ): SyncRunResult {
        requireTenantOrganization(organizacionId)
        require(batchSize in 1..MAX_PUSH_BATCH_SIZE) {
            "batchSize must be between 1 and $MAX_PUSH_BATCH_SIZE"
        }

        val since = localStore.lastSyncTimestamp(organizacionId) ?: INITIAL_SYNC_TIMESTAMP
        val pending = localStore.loadPendingChanges(organizacionId, batchSize)
        if (pending.isEmpty()) {
            val pull = deltaPullManager.pull(organizacionId, since)
            return SyncRunResult(emptyList(), emptyList(), pull.items.size)
        }

        val request = DeltaSyncRequest(
            organizacionId = organizacionId,
            lastSyncTimestamp = since,
            changes = pending,
        )
        val response = api.syncChanges(
            request = request,
            idempotencyKey = createIdempotencyKey(organizacionId, pending),
        )
        if (!response.isSuccessful) throw HttpException(response)
        val result = response.body()
            ?: throw IOException("Sync push returned an empty response body")

        localStore.markProcessed(result.processedOperationIds)
        localStore.markFailed(result.failedOperationIds)
        localStore.upsertPulledChanges(organizacionId, result.changes)

        val nextSince = latestTimestamp(since, result.changes)
        if (result.hasMore) {
            val cursor = result.nextCursor
                ?: throw IOException("Sync push response is missing its next cursor")
            val pull = deltaPullManager.pullFrom(organizacionId, since, cursor)
            return SyncRunResult(
                processedOperationIds = result.processedOperationIds,
                failedOperationIds = result.failedOperationIds,
                pulledChanges = result.changes.size + pull.items.size,
            )
        }
        localStore.saveLastSyncTimestamp(organizacionId, nextSince)
        return SyncRunResult(
            processedOperationIds = result.processedOperationIds,
            failedOperationIds = result.failedOperationIds,
            pulledChanges = result.changes.size,
        )
    }

    suspend fun pullChanges(organizacionId: String): DeltaPullResult {
        requireTenantOrganization(organizacionId)
        val since = localStore.lastSyncTimestamp(organizacionId) ?: INITIAL_SYNC_TIMESTAMP
        return deltaPullManager.pull(organizacionId, since)
    }

    private fun requireTenantOrganization(organizacionId: String) {
        require(organizacionId.isNotBlank()) { "organizacionId must not be blank" }
        require(organizationContextManager.currentOrganizationId() == organizacionId) {
            "organizacionId must match the active organization context"
        }
    }

    private fun latestTimestamp(
        current: String,
        changes: List<SyncChangeRecord>,
    ): String {
        val latest = changes
            .asSequence()
            .map { Instant.parse(it.timestamp) }
            .maxOrNull()
            ?: return current
        return if (latest > Instant.parse(current)) latest.toString() else current
    }

    private fun createIdempotencyKey(
        organizacionId: String,
        changes: List<SyncChange>,
    ): String {
        val stableBatch = buildString {
            append(organizacionId)
            changes.forEach { append(':').append(it.operationId) }
        }
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(stableBatch.toByteArray(Charsets.UTF_8))
            .joinToString("") { byte -> "%02x".format(byte) }
        return "sync-$digest"
    }

    private companion object {
        const val MAX_PUSH_BATCH_SIZE = 100
        const val INITIAL_SYNC_TIMESTAMP = "1970-01-01T00:00:00Z"
    }
}
