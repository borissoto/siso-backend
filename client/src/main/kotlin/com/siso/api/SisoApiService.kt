package com.siso.api

import com.google.gson.JsonElement
import com.siso.api.media.ChunkedUploadCompleteRequest
import com.siso.api.media.ChunkedUploadInitRequest
import com.siso.api.media.ChunkedUploadInitResponse
import com.siso.api.notifications.FcmTokenRequest
import com.siso.api.sync.DeltaSyncRequest
import com.siso.api.sync.DeltaSyncResponse
import com.siso.api.sync.SyncChangeRecord
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.Multipart
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query

interface SisoApiService {
    @POST("api/v1/organizations")
    suspend fun createOrganization(@Body body: JsonElement): Response<JsonElement>

    @POST("api/v1/organizations/{orgId}/levels")
    suspend fun createChildLevel(
        @Path("orgId") orgId: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @GET("api/v1/organizations")
    suspend fun listOrganizations(
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20,
    ): Response<PagedResponse<JsonElement>>

    @GET("api/v1/organizations/{id}/public")
    suspend fun getPublicOrganization(@Path("id") id: String): Response<JsonElement>

    @GET("api/v1/organizations/{orgId}/stats")
    suspend fun getOrganizationStats(@Path("orgId") orgId: String): Response<JsonElement>

    @POST("api/v1/organizations/{orgId}/consent")
    suspend fun setStatisticsConsent(
        @Path("orgId") orgId: String,
        @Body body: JsonElement,
    ): Response<ResponseBody>

    @GET("api/v1/organizations/{id}/transparency")
    suspend fun getOrganizationTransparency(@Path("id") id: String): Response<JsonElement>

    @GET("api/v1/organizations/{id}/directory")
    suspend fun listOrganizationDirectory(
        @Path("id") id: String,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20,
    ): Response<PagedResponse<JsonElement>>

    @GET("api/v1/organizations/{id}")
    suspend fun getOrganization(@Path("id") id: String): Response<JsonElement>

    @PUT("api/v1/organizations/{id}")
    suspend fun updateOrganization(
        @Path("id") id: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @GET("api/v1/organizations/{orgId}/members")
    suspend fun listMembers(
        @Path("orgId") orgId: String,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20,
        @Query("estadoVida") estadoVida: String? = null,
    ): Response<PagedResponse<JsonElement>>

    @POST("api/v1/organizations/{orgId}/members")
    suspend fun createMember(
        @Path("orgId") orgId: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @GET("api/v1/organizations/{orgId}/members/{id}")
    suspend fun getMember(
        @Path("orgId") orgId: String,
        @Path("id") id: String,
    ): Response<JsonElement>

    @PATCH("api/v1/organizations/{orgId}/members/{id}")
    suspend fun updateMember(
        @Path("orgId") orgId: String,
        @Path("id") id: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @DELETE("api/v1/organizations/{orgId}/members/{id}")
    suspend fun deleteMember(
        @Path("orgId") orgId: String,
        @Path("id") id: String,
    ): Response<JsonElement>

    @Multipart
    @POST("api/v1/organizations/{orgId}/members/{memberId}/deceased")
    suspend fun requestMemberDeceased(
        @Path("orgId") orgId: String,
        @Path("memberId") memberId: String,
        @Part evidencia: MultipartBody.Part,
    ): Response<JsonElement>

    @POST("api/v1/bajas/{id}/approve")
    suspend fun approveMemberDeceased(@Path("id") id: String): Response<JsonElement>

    @POST("api/v1/bajas/{id}/reject")
    suspend fun rejectMemberDeceased(
        @Path("id") id: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @GET("api/v1/bajas/{id}/history")
    suspend fun getMemberDeceasedHistory(@Path("id") id: String): Response<JsonElement>

    @POST("api/v1/organizations/{orgId}/news")
    suspend fun createNews(
        @Path("orgId") orgId: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @Multipart
    @POST("api/v1/organizations/{orgId}/news")
    suspend fun createNewsWithMedia(
        @Path("orgId") orgId: String,
        @Part("tipo") tipo: RequestBody,
        @Part("titulo") titulo: RequestBody,
        @Part("contenido") contenido: RequestBody,
        @Part("categoria") categoria: RequestBody,
        @Part("urgente") urgente: RequestBody?,
        @Part audioUrl: MultipartBody.Part?,
        @Part fotoUrl: MultipartBody.Part?,
        @Part videoUrl: MultipartBody.Part?,
    ): Response<JsonElement>

    @GET("api/v1/news")
    suspend fun getNews(
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20,
        @Query("organizacionId") orgId: String? = null,
    ): Response<PagedResponse<JsonElement>>

    @GET("api/v1/news")
    suspend fun listNews(
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20,
        @Query("tipo") tipo: String? = null,
        @Query("categoria") categoria: String? = null,
        @Query("organizacionId") organizacionId: String? = null,
        @Query("q") query: String? = null,
    ): Response<PagedResponse<JsonElement>>

    @GET("api/v1/news/search")
    suspend fun searchNews(
        @Query("q") query: String,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20,
    ): Response<PagedResponse<JsonElement>>

    @POST("api/v1/news/read-batch")
    suspend fun markNewsRead(@Body body: JsonElement): Response<JsonElement>

    @GET("api/v1/news/{id}/reactions")
    suspend fun getNewsReactions(@Path("id") id: String): Response<JsonElement>

    @POST("api/v1/news/{id}/reaction")
    suspend fun reactToNews(
        @Path("id") id: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @POST("api/v1/news/{id}/save")
    suspend fun saveNews(@Path("id") id: String): Response<JsonElement>

    @DELETE("api/v1/news/{id}/save")
    suspend fun unsaveNews(@Path("id") id: String): Response<JsonElement>

    @POST("api/v1/news/{id}/archive")
    suspend fun archiveNews(@Path("id") id: String): Response<JsonElement>

    @GET("api/v1/news/{id}")
    suspend fun getNews(@Path("id") id: String): Response<JsonElement>

    @PUT("api/v1/news/{id}")
    suspend fun updateNews(
        @Path("id") id: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @POST("api/v1/users/fcm-token")
    suspend fun registerFcmToken(
        @Body request: FcmTokenRequest,
    ): Response<ResponseBody>

    @Multipart
    @POST("api/v1/documents/upload")
    suspend fun uploadDocument(
        @Part file: MultipartBody.Part,
    ): Response<JsonElement>

    @POST("api/v1/documents/init")
    suspend fun initiateDocumentUpload(
        @Body request: ChunkedUploadInitRequest,
    ): Response<ChunkedUploadInitResponse>

    @Multipart
    @PUT("api/v1/documents/{uploadId}/chunk")
    suspend fun uploadDocumentChunk(
        @Path("uploadId") uploadId: String,
        @Query("chunkNumber") chunkNumber: Int,
        @Part chunk: MultipartBody.Part,
    ): Response<JsonElement>

    @POST("api/v1/documents/{uploadId}/complete")
    suspend fun completeDocumentUpload(
        @Path("uploadId") uploadId: String,
        @Body request: ChunkedUploadCompleteRequest,
    ): Response<JsonElement>

    @POST("api/v1/sync/changes")
    suspend fun syncChanges(
        @Body request: DeltaSyncRequest,
        @Header("Idempotency-Key") idempotencyKey: String,
    ): Response<DeltaSyncResponse>

    @GET("api/v1/sync/changes")
    suspend fun pullSyncChanges(
        @Query("orgId") orgId: String,
        @Query("since") since: String,
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20,
    ): Response<PagedResponse<SyncChangeRecord>>

    @POST("api/v1/blockchain/anchor-batch")
    suspend fun anchorBatch(@Body body: JsonElement): Response<JsonElement>

    @GET("api/v1/blockchain/anchor/{hash}")
    suspend fun getAnchorStatus(@Path("hash") hash: String): Response<JsonElement>

    @GET("api/v1/stats/state")
    suspend fun listStateStats(
        @Query("cursor") cursor: String? = null,
        @Query("limit") limit: Int = 20,
    ): Response<PagedResponse<JsonElement>>

    @POST("api/v1/organizations/{orgId}/elections")
    suspend fun createElection(
        @Path("orgId") orgId: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @POST("api/v1/elections/{id}/convocation")
    suspend fun createConvocation(
        @Path("id") electionId: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @POST("api/v1/elections/{id}/tables")
    suspend fun openElectionTable(
        @Path("id") electionId: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @POST("api/v1/elections/{id}/votes")
    suspend fun castVote(
        @Path("id") electionId: String,
        @Body body: JsonElement,
        @Header("Idempotency-Key") idempotencyKey: String,
    ): Response<JsonElement>

    @POST("api/v1/elections/{id}/close")
    suspend fun closeElection(
        @Path("id") electionId: String,
        @Body body: JsonElement,
    ): Response<JsonElement>

    @GET("api/v1/elections/{id}/results")
    suspend fun getElectionResults(@Path("id") electionId: String): Response<JsonElement>

    @GET("api/health")
    suspend fun getHealth(): Response<JsonElement>

    @GET("health/live")
    suspend fun getLiveness(): Response<JsonElement>

    @GET("health/ready")
    suspend fun getReadiness(): Response<JsonElement>

    @GET("metrics")
    suspend fun getMetrics(): Response<ResponseBody>
}
