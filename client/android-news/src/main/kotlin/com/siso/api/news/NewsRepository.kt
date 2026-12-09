package com.siso.api.news

import androidx.paging.Pager
import androidx.paging.PagingConfig
import androidx.paging.PagingData
import com.google.gson.JsonElement
import com.siso.api.SisoApiService
import kotlinx.coroutines.flow.Flow

class NewsRepository(
    private val api: SisoApiService,
    private val local: NewsLocalDataSource,
    private val pageSize: Int = DEFAULT_PAGE_SIZE,
) {
    init {
        require(pageSize in 1..MAX_PAGE_SIZE) {
            "pageSize must be between 1 and $MAX_PAGE_SIZE"
        }
    }

    fun news(organizationId: String): Flow<PagingData<JsonElement>> {
        require(organizationId.isNotBlank()) { "organizationId must not be blank" }
        return Pager(
            config = PagingConfig(
                pageSize = pageSize,
                initialLoadSize = pageSize,
                enablePlaceholders = false,
            ),
            initialKey = NewsPageKey(cursor = null, offset = 0),
            pagingSourceFactory = {
                SisoPagingSource(
                    api = api,
                    local = local,
                    organizationId = organizationId,
                    pageSize = pageSize,
                )
            },
        ).flow
    }

    private companion object {
        const val DEFAULT_PAGE_SIZE = 20
        const val MAX_PAGE_SIZE = 100
    }
}
