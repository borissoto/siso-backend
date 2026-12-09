package com.siso.api

data class PagedResponse<T>(
    val items: List<T>,
    val nextCursor: String?,
    val hasMore: Boolean,
)
