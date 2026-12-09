package com.siso.api

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import retrofit2.Response

class AuthRepository internal constructor(
    private val authApi: AuthApiService,
    private val tokenStore: AuthTokenStore,
    private val refreshCoordinator: TokenRefreshCoordinator,
    private val expiredSessionHandler: ExpiredSessionHandler,
    private val rateLimiter: LocalRateLimiter = LocalRateLimiter.shared,
) {
    suspend fun login(credentials: JsonObject): AuthTokens {
        rateLimiter.acquireLoginAttempt()
        return withContext(Dispatchers.IO) {
            val tokens = execute(authApi.login(credentials))
            requireValidTokens(tokens)
            synchronized(tokenStore) {
                tokenStore.saveTokens(tokens.accessToken, tokens.refreshToken)
                expiredSessionHandler.sessionStarted()
            }
            tokens
        }
    }

    suspend fun register(details: JsonObject): JsonElement = withContext(Dispatchers.IO) {
        execute(authApi.register(details))
    }

    suspend fun refreshToken(): AuthTokens = withContext(Dispatchers.IO) {
        try {
            refreshCoordinator.refresh().also { expiredSessionHandler.sessionStarted() }
        } catch (error: Exception) {
            expiredSessionHandler.expire()
            throw error
        }
    }

    suspend fun recover(request: JsonObject): JsonElement = withContext(Dispatchers.IO) {
        execute(authApi.recover(request))
    }

    private fun requireValidTokens(tokens: AuthTokens): AuthTokens {
        if (tokens.accessToken.isNullOrBlank() || tokens.refreshToken.isNullOrBlank()) {
            throw IOException("Authentication endpoint returned an invalid token pair")
        }
        return tokens
    }

    private fun <T : Any> execute(call: retrofit2.Call<T>): T {
        val response: Response<T> = call.execute()
        if (!response.isSuccessful) {
            throw retrofit2.HttpException(response)
        }
        return response.body() ?: throw IOException(
            "Authentication endpoint returned an empty response body",
        )
    }
}
