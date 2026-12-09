package com.siso.api.sync

import com.siso.api.SisoApiService
import java.io.IOException
import java.time.Instant
import retrofit2.HttpException

class DeltaPullManager(
    private val api: SisoApiService,
    private val localStore: SyncLocalStore,
) {
    suspend fun pull(
        organizacionId: String,
        since: String,
    ): DeltaPullResult = pullFrom(organizacionId, since, null)

    suspend fun pullFrom(
        organizacionId: String,
        since: String,
        cursor: String?,
    ): DeltaPullResult {
        var nextCursor = cursor
        var hasMore = true
        var nextSince = since
        val pulled = mutableListOf<SyncChangeRecord>()
        val seenCursors = mutableSetOf<String>()
        cursor?.let(seenCursors::add)

        while (hasMore) {
            val response = api.pullSyncChanges(
                orgId = organizacionId,
                since = since,
                cursor = nextCursor,
                limit = MAX_PULL_PAGE_SIZE,
            )
            if (!response.isSuccessful) throw HttpException(response)
            val page = response.body()
                ?: throw IOException("Sync pull returned an empty response body")

            localStore.upsertPulledChanges(organizacionId, page.items)
            pulled += page.items
            nextSince = latestTimestamp(nextSince, page.items)
            if (page.hasMore) {
                val cursorValue = page.nextCursor
                    ?: throw IOException("Sync pull page is missing its next cursor")
                if (!seenCursors.add(cursorValue)) {
                    throw IOException("Sync pull returned a repeated cursor")
                }
                nextCursor = cursorValue
            } else {
                nextCursor = null
            }
            hasMore = page.hasMore
        }

        localStore.saveLastSyncTimestamp(organizacionId, nextSince)
        return DeltaPullResult(items = pulled, nextSince = nextSince)
    }

    private fun latestTimestamp(
        current: String,
        changes: List<SyncChangeRecord>,
    ): String {
        val currentInstant = Instant.parse(current)
        val latest = changes
            .asSequence()
            .map { Instant.parse(it.timestamp) }
            .maxOrNull()
            ?: return current
        return if (latest > currentInstant) latest.toString() else current
    }

    private companion object {
        const val MAX_PULL_PAGE_SIZE = 100
    }
}
