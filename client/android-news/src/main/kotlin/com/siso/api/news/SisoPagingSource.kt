package com.siso.api.news

import androidx.paging.PagingSource
import androidx.paging.PagingState
import androidx.paging.PagingSource.LoadResult.Page.Companion.COUNT_UNDEFINED
import com.google.gson.JsonElement
import com.siso.api.SisoApiService
import java.io.IOException
import kotlinx.coroutines.CancellationException
import retrofit2.HttpException

data class NewsPageKey(
    val cursor: String?,
    val offset: Int,
    val previousCursor: String? = null,
    val previousOffset: Int = 0,
)

class SisoPagingSource(
    private val api: SisoApiService,
    private val local: NewsLocalDataSource,
    private val organizationId: String,
    private val pageSize: Int,
) : PagingSource<NewsPageKey, JsonElement>() {
    override suspend fun load(
        params: LoadParams<NewsPageKey>,
    ): LoadResult<NewsPageKey, JsonElement> {
        val key = params.key ?: NewsPageKey(cursor = null, offset = 0)
        val requestedSize = params.loadSize.coerceAtLeast(1)
        return try {
            val response = api.getNews(
                cursor = key.cursor,
                limit = requestedSize,
                orgId = organizationId,
            )
            if (!response.isSuccessful) throw HttpException(response)
            val page = response.body()
                ?: throw IOException("News feed returned an empty response body")

            local.cachePage(
                organizationId = organizationId,
                pageOffset = key.offset,
                pageSize = requestedSize,
                items = page.items,
                nextCursor = page.nextCursor,
                hasMore = page.hasMore,
            )
            LoadResult.Page(
                data = page.items,
                prevKey = previousKey(key),
                nextKey = page.nextCursor
                    ?.takeIf { page.hasMore }
                    ?.let {
                        NewsPageKey(
                            cursor = it,
                            offset = key.offset + page.items.size,
                            previousCursor = key.cursor,
                            previousOffset = key.offset,
                        )
                    },
                itemsBefore = key.offset,
                itemsAfter = COUNT_UNDEFINED,
            )
        } catch (error: CancellationException) {
            throw error
        } catch (networkError: Exception) {
            try {
                val cached = local.readPage(
                    organizationId = organizationId,
                    pageOffset = key.offset,
                    limit = requestedSize,
                )
                if (cached.items.isEmpty()) {
                    return LoadResult.Error(
                        IOException("News network request failed and Room has no cached page", networkError),
                    )
                }
                LoadResult.Page(
                    data = cached.items,
                    prevKey = previousKey(key),
                    nextKey = cached.nextCursor
                        ?.takeIf { cached.hasMore }
                        ?.let {
                            NewsPageKey(
                                cursor = it,
                                offset = key.offset + cached.items.size,
                                previousCursor = key.cursor,
                                previousOffset = key.offset,
                            )
                        },
                    itemsBefore = key.offset,
                    itemsAfter = COUNT_UNDEFINED,
                )
            } catch (cacheError: CancellationException) {
                throw cacheError
            } catch (cacheError: Exception) {
                networkError.addSuppressed(cacheError)
                LoadResult.Error(networkError)
            }
        }
    }

    override fun getRefreshKey(state: PagingState<NewsPageKey, JsonElement>): NewsPageKey? {
        val anchorPosition = state.anchorPosition ?: return null
        val page = state.closestPageToPosition(anchorPosition) ?: return null
        val previous = page.prevKey ?: return null
        return previous.copy(offset = (anchorPosition - page.data.size).coerceAtLeast(0))
    }

    private fun previousKey(key: NewsPageKey): NewsPageKey? =
        if (key.offset == 0) {
            null
        } else {
            NewsPageKey(
                cursor = key.previousCursor,
                offset = key.previousOffset,
            )
        }
}
