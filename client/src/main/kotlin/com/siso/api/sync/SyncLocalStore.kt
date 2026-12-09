package com.siso.api.sync

interface SyncLocalStore {
    suspend fun saveOfflineNews(draft: OfflineNewsDraft, change: SyncChange)

    suspend fun loadPendingChanges(
        organizacionId: String,
        limit: Int,
    ): List<SyncChange>

    suspend fun markProcessed(operationIds: List<String>)

    suspend fun markFailed(operationIds: List<String>)

    suspend fun upsertPulledChanges(
        organizacionId: String,
        changes: List<SyncChangeRecord>,
    )

    suspend fun lastSyncTimestamp(organizacionId: String): String?

    suspend fun saveLastSyncTimestamp(
        organizacionId: String,
        timestamp: String,
    )
}
