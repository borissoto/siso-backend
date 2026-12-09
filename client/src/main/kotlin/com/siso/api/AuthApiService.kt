package com.siso.api

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import retrofit2.Call
import retrofit2.http.Body
import retrofit2.http.POST

data class AuthTokens(
    val accessToken: String,
    val refreshToken: String,
)

data class RefreshTokenRequest(
    val refreshToken: String,
)

interface AuthApiService {
    @POST("api/v1/auth/login")
    fun login(@Body credentials: JsonObject): Call<AuthTokens>

    @POST("api/v1/auth/register")
    fun register(@Body details: JsonObject): Call<JsonElement>

    @POST("api/v1/auth/refresh")
    fun refreshToken(@Body request: RefreshTokenRequest): Call<AuthTokens>

    @POST("api/v1/auth/recover")
    fun recover(@Body request: JsonObject): Call<JsonElement>
}
