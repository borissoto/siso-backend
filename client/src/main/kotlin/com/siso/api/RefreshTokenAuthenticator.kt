package com.siso.api

import okhttp3.Authenticator
import okhttp3.Request
import okhttp3.Response
import okhttp3.Route

class RefreshTokenAuthenticator internal constructor(
    private val tokenStore: AuthTokenStore,
    private val refreshCoordinator: TokenRefreshCoordinator,
    private val expiredSessionHandler: ExpiredSessionHandler,
) : Authenticator {
    override fun authenticate(route: Route?, response: Response): Request? {
        if (responseCount(response) > 1 || isAuthRequest(response.request)) return null

        synchronized(tokenStore) {
            val failedToken = response.request.header("Authorization")
                ?.removePrefix("Bearer ")
            val currentToken = tokenStore.accessToken()?.trim()?.removePrefix("Bearer ")
            if (!currentToken.isNullOrBlank() && currentToken != failedToken) {
                return response.request.newBuilder()
                    .header("Authorization", "Bearer $currentToken")
                    .build()
            }

            return try {
                val tokens = refreshCoordinator.refresh()
                expiredSessionHandler.sessionStarted()
                response.request.newBuilder()
                    .header("Authorization", "Bearer ${tokens.accessToken}")
                    .build()
            } catch (_: Exception) {
                expiredSessionHandler.expire()
                null
            }
        }
    }

    private fun isAuthRequest(request: Request): Boolean =
        request.url.encodedPath.startsWith("/api/v1/auth/")

    private fun responseCount(response: Response): Int {
        var count = 1
        var prior = response.priorResponse
        while (prior != null) {
            count++
            prior = prior.priorResponse
        }
        return count
    }
}
