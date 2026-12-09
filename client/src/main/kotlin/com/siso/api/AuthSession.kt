package com.siso.api

import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

internal class TokenRefreshCoordinator(
    private val authApi: AuthApiService,
    private val tokenStore: AuthTokenStore,
) {
    fun refresh(): AuthTokens = synchronized(tokenStore) {
        val refreshToken = tokenStore.refreshToken()
            ?.takeIf(String::isNotBlank)
            ?: throw IOException("No refresh token is available")
        val response = authApi.refreshToken(RefreshTokenRequest(refreshToken)).execute()
        if (!response.isSuccessful) {
            throw IOException("Token refresh failed with HTTP ${response.code()}")
        }
        val tokens = response.body()
            ?.takeIf {
                !it.accessToken.isNullOrBlank() &&
                    !it.refreshToken.isNullOrBlank()
            }
            ?: throw IOException("Token refresh returned an invalid token pair")
        tokenStore.saveTokens(tokens.accessToken, tokens.refreshToken)
        tokens
    }
}

internal class ExpiredSessionHandler(
    private val tokenStore: AuthTokenStore,
    private val loginNavigationHandler: LoginNavigationHandler,
) {
    private val expired = AtomicBoolean(false)

    fun expire() = synchronized(tokenStore) {
        if (expired.compareAndSet(false, true)) {
            tokenStore.clearTokens()
            loginNavigationHandler.navigateToLogin()
        }
    }

    fun sessionStarted() {
        expired.set(false)
    }
}
