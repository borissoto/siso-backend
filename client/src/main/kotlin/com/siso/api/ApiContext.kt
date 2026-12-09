package com.siso.api

fun interface JwtTokenProvider {
    fun accessToken(): String?
}

fun interface OrganizationContextManager {
    fun currentOrganizationId(): String?
}

interface AuthTokenStore : JwtTokenProvider {
    fun refreshToken(): String?

    fun saveTokens(accessToken: String, refreshToken: String)

    fun clearTokens()
}

fun interface LoginNavigationHandler {
    fun navigateToLogin()
}
