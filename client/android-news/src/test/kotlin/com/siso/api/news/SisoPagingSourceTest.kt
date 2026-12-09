package com.siso.api.news

import com.google.gson.JsonElement
import com.google.gson.JsonParser
import com.siso.api.JwtTokenProvider
import com.siso.api.OrganizationContextManager
import com.siso.api.SisoApiClient
import java.io.File
import androidx.paging.PagingSource.LoadResult
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class SisoPagingSourceTest {
    private val server = MockWebServer()
    private val cacheDirectory = File("build/news-test-cache")
    private val organizationId = "org-123"

    @Before
    fun setUp() {
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
        cacheDirectory.deleteRecursively()
    }

    @Test
    fun `successful feed response is persisted before returning the page`() = runBlocking {
        server.enqueue(
            jsonResponse(
                """{"items":[{"id":"news-1","titulo":"Aviso"}],"nextCursor":"next-1","hasMore":true}""",
            ),
        )
        val local = MemoryNewsLocalDataSource()

        val result = source(local).load(refreshParams()) as LoadResult.Page

        assertEquals(1, result.data.size)
        assertEquals("news-1", result.data.single().asJsonObject.get("id").asString)
        assertEquals("next-1", result.nextKey?.cursor)
        assertEquals("news-1", local.pages[organizationId to 0]?.items?.single()
            ?.asJsonObject?.get("id")?.asString)
        val request = server.takeRequest()
        assertEquals(
            "/api/v1/news?limit=2&organizacionId=$organizationId",
            request.path,
        )
    }

    @Test
    fun `failed network load serves the matching cached Room page`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(503))
        val local = MemoryNewsLocalDataSource().apply {
            pages[organizationId to 0] = CachedNewsPage(
                items = listOf(news("cached-1")),
                nextCursor = null,
                hasMore = false,
            )
        }

        val result = source(local).load(refreshParams()) as LoadResult.Page

        assertEquals("cached-1", result.data.single().asJsonObject.get("id").asString)
    }

    @Test
    fun `returns LoadResult Error when both network and Room fail`() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(503))
        val local = MemoryNewsLocalDataSource().apply {
            readFailure = IllegalStateException("Room is unavailable")
        }

        val result = source(local).load(refreshParams())

        assertTrue(result is LoadResult.Error)
        assertEquals(
            "Room is unavailable",
            (result as LoadResult.Error).throwable.suppressed.single().message,
        )
    }

    private fun source(local: NewsLocalDataSource): SisoPagingSource =
        SisoPagingSource(
            api = SisoApiClient.create(
                baseUrl = server.url("/").toString(),
                cacheDirectory = cacheDirectory,
                jwtTokenProvider = JwtTokenProvider { null },
                organizationContextManager = OrganizationContextManager { organizationId },
            ),
            local = local,
            organizationId = organizationId,
            pageSize = 2,
        )

    private fun refreshParams() =
        SisoPagingSource.LoadParams.Refresh<NewsPageKey>(
            key = null,
            loadSize = 2,
            placeholdersEnabled = false,
        )

    private fun news(id: String): JsonElement =
        JsonParser.parseString("""{"id":"$id","titulo":"Aviso"}""")

    private fun jsonResponse(json: String): MockResponse =
        MockResponse()
            .setHeader("Content-Type", "application/json")
            .setBody(json)
}

private class MemoryNewsLocalDataSource : NewsLocalDataSource {
    val pages = mutableMapOf<Pair<String, Int>, CachedNewsPage>()
    var readFailure: Exception? = null

    override suspend fun cachePage(
        organizationId: String,
        pageOffset: Int,
        pageSize: Int,
        items: List<JsonElement>,
        nextCursor: String?,
        hasMore: Boolean,
    ) {
        pages[organizationId to pageOffset] = CachedNewsPage(items, nextCursor, hasMore)
    }

    override suspend fun readPage(
        organizationId: String,
        pageOffset: Int,
        limit: Int,
    ): CachedNewsPage {
        readFailure?.let { throw it }
        return pages[organizationId to pageOffset] ?: CachedNewsPage(
            items = emptyList(),
            nextCursor = null,
            hasMore = false,
        )
    }
}
