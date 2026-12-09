package com.siso.api.news

import com.google.gson.Gson
import com.google.gson.JsonElement
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class CachedNewsPage(
    val items: List<JsonElement>,
    val nextCursor: String?,
    val hasMore: Boolean,
)

interface NewsLocalDataSource {
    suspend fun cachePage(
        organizationId: String,
        pageOffset: Int,
        pageSize: Int,
        items: List<JsonElement>,
        nextCursor: String?,
        hasMore: Boolean,
    )

    suspend fun readPage(
        organizationId: String,
        pageOffset: Int,
        limit: Int,
    ): CachedNewsPage
}

class RoomNewsLocalDataSource(
    private val dao: NewsDao,
    private val gson: Gson = Gson(),
) : NewsLocalDataSource {
    override suspend fun cachePage(
        organizationId: String,
        pageOffset: Int,
        pageSize: Int,
        items: List<JsonElement>,
        nextCursor: String?,
        hasMore: Boolean,
    ) {
        val entities = items.mapIndexed { index, item ->
            val newsId = item.asJsonObject
                .get("id")
                ?.takeUnless(JsonElement::isJsonNull)
                ?.asString
                ?.takeIf(String::isNotBlank)
                ?: throw IllegalArgumentException("News response item is missing a non-empty id")
            NewsEntity().apply {
                this.organizationId = organizationId
                this.newsId = newsId
                this.payload = gson.toJson(item)
                this.sortPosition = pageOffset + index
            }
        }
        withContext(Dispatchers.IO) {
            dao.cachePage(
                organizationId,
                pageOffset,
                pageSize,
                entities,
                NewsPageEntity().apply {
                    this.organizationId = organizationId
                    this.pageOffset = pageOffset
                    this.nextCursor = nextCursor
                    this.hasMore = hasMore
                },
            )
        }
    }

    override suspend fun readPage(
        organizationId: String,
        pageOffset: Int,
        limit: Int,
    ): CachedNewsPage {
        val (entities, info) = withContext(Dispatchers.IO) {
            dao.readNewsPage(organizationId, pageOffset, limit) to
                dao.readPageInfo(organizationId, pageOffset)
        }
        return CachedNewsPage(
            items = entities.map { gson.fromJson(it.payload, JsonElement::class.java) },
            nextCursor = info?.nextCursor,
            hasMore = info?.hasMore == true,
        )
    }
}
