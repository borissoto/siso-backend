package com.siso.api.sync

import com.google.gson.JsonElement

data class SyncChange(
    val operationId: String,
    val entityType: String,
    val entityId: String,
    val operation: String,
    val payload: JsonElement? = null,
)

data class DeltaSyncRequest(
    val organizacionId: String,
    val lastSyncTimestamp: String,
    val changes: List<SyncChange>,
)

data class SyncChangeRecord(
    val operationId: String,
    val entityType: String,
    val entityId: String,
    val operation: String,
    val payload: JsonElement?,
    val timestamp: String,
)

data class DeltaSyncResponse(
    val processedOperationIds: List<String>,
    val failedOperationIds: List<String>,
    val changes: List<SyncChangeRecord>,
    val nextCursor: String?,
    val hasMore: Boolean,
)

data class OfflineNewsDraft(
    val id: String,
    val organizacionId: String,
    val tipo: String,
    val titulo: String,
    val contenido: String,
    val categoria: String,
    val createdAt: String,
)

data class SyncRunResult(
    val processedOperationIds: List<String>,
    val failedOperationIds: List<String>,
    val pulledChanges: Int,
)

data class DeltaPullResult(
    val items: List<SyncChangeRecord>,
    val nextSince: String,
)
