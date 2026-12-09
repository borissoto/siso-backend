package com.siso.api

import java.io.File
import java.util.concurrent.TimeUnit
import okhttp3.Cache
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory

private const val AUTHORIZATION_HEADER = "Authorization"
private const val ORGANIZATION_HEADER = "X-Organization-Id"
private const val CACHE_CONTROL_HEADER = "Cache-Control"
private const val DISK_CACHE_BYTES = 10L * 1024L * 1024L

class JwtAuthorizationInterceptor(
    private val tokenProvider: JwtTokenProvider,
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request().newBuilder()
            .removeHeader(AUTHORIZATION_HEADER)
        val token = tokenProvider.accessToken()?.trim()?.removePrefix("Bearer ")
        if (!token.isNullOrEmpty()) {
            request.header(AUTHORIZATION_HEADER, "Bearer $token")
        }
        return chain.proceed(request.build())
    }
}

class OrganizationHeaderInterceptor(
    private val organizationContextManager: OrganizationContextManager,
) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request().newBuilder()
            .removeHeader(ORGANIZATION_HEADER)
        val organizationId = organizationContextManager.currentOrganizationId()?.trim()
        if (!organizationId.isNullOrEmpty()) {
            request.header(ORGANIZATION_HEADER, organizationId)
        }
        return chain.proceed(request.build())
    }
}

private class PrivateResponseCacheInterceptor : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val isTenantScoped =
            request.header(AUTHORIZATION_HEADER) != null ||
                request.header(ORGANIZATION_HEADER) != null
        val safeRequest = if (isTenantScoped) {
            request.newBuilder()
                .header(CACHE_CONTROL_HEADER, "no-store")
                .build()
        } else {
            request
        }
        val response = chain.proceed(safeRequest)
        return if (isTenantScoped) {
            response.newBuilder()
                .header(CACHE_CONTROL_HEADER, "no-store")
                .build()
        } else {
            response
        }
    }
}

private class PublicResponseCacheInterceptor : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val response = chain.proceed(request)
        val isTenantScoped =
            request.header(AUTHORIZATION_HEADER) != null ||
                request.header(ORGANIZATION_HEADER) != null
        if (isTenantScoped) {
            return response.newBuilder()
                .header(CACHE_CONTROL_HEADER, "no-store")
                .build()
        }
        val isPublicRead =
            request.method == "GET" &&
                response.isSuccessful &&
                response.header("Set-Cookie") == null
        if (!isPublicRead || response.header(CACHE_CONTROL_HEADER) != null) {
            return response
        }
        return response.newBuilder()
            .header(CACHE_CONTROL_HEADER, "public, max-age=60")
            .build()
    }
}

object SisoApiClient {
    fun create(
        baseUrl: String,
        cacheDirectory: File,
        jwtTokenProvider: JwtTokenProvider,
        organizationContextManager: OrganizationContextManager,
        debugLogging: Boolean = false,
        rateLimiter: LocalRateLimiter = LocalRateLimiter.shared,
    ): SisoApiService {
        return createHttpClient(
            jwtTokenProvider = jwtTokenProvider,
            organizationContextManager = organizationContextManager,
            debugLogging = debugLogging,
            cacheDirectory = cacheDirectory,
            rateLimiter = rateLimiter,
        ).let { httpClient ->
            retrofit(baseUrl, httpClient).create(SisoApiService::class.java)
        }
    }

    fun createAuthenticated(
        baseUrl: String,
        cacheDirectory: File,
        authTokenStore: AuthTokenStore,
        organizationContextManager: OrganizationContextManager,
        loginNavigationHandler: LoginNavigationHandler,
        debugLogging: Boolean = false,
        rateLimiter: LocalRateLimiter = LocalRateLimiter.shared,
    ): AuthenticatedSisoApi {
        val authApi = retrofit(
            baseUrl,
            OkHttpClient.Builder()
                .connectTimeout(30, TimeUnit.SECONDS)
                .readTimeout(30, TimeUnit.SECONDS)
                .writeTimeout(30, TimeUnit.SECONDS)
                .callTimeout(30, TimeUnit.SECONDS)
                .addNetworkInterceptor(RequestRateLimitInterceptor(rateLimiter))
                .build(),
        ).create(AuthApiService::class.java)
        val refreshCoordinator = TokenRefreshCoordinator(authApi, authTokenStore)
        val expiredSessionHandler = ExpiredSessionHandler(
            authTokenStore,
            loginNavigationHandler,
        )
        val httpClient = createHttpClient(
            jwtTokenProvider = authTokenStore,
            organizationContextManager = organizationContextManager,
            debugLogging = debugLogging,
            cacheDirectory = cacheDirectory,
            rateLimiter = rateLimiter,
        ).newBuilder()
            .authenticator(
                RefreshTokenAuthenticator(
                    authTokenStore,
                    refreshCoordinator,
                    expiredSessionHandler,
                ),
            )
            .build()

        return AuthenticatedSisoApi(
            api = retrofit(baseUrl, httpClient).create(SisoApiService::class.java),
            authRepository = AuthRepository(
                authApi,
                authTokenStore,
                refreshCoordinator,
                expiredSessionHandler,
                rateLimiter,
            ),
            rateLimiter = rateLimiter,
            networkErrorHandler = NetworkErrorHandler(expiredSessionHandler::expire),
        )
    }

    private fun createHttpClient(
        jwtTokenProvider: JwtTokenProvider,
        organizationContextManager: OrganizationContextManager,
        debugLogging: Boolean,
        cacheDirectory: File,
        rateLimiter: LocalRateLimiter,
    ): OkHttpClient {
        require(cacheDirectory.isDirectory || cacheDirectory.mkdirs()) {
            "Could not create HTTP cache directory: $cacheDirectory"
        }

        val logger = HttpLoggingInterceptor().apply {
            level = if (debugLogging) {
                HttpLoggingInterceptor.Level.BASIC
            } else {
                HttpLoggingInterceptor.Level.NONE
            }
            redactHeader(AUTHORIZATION_HEADER)
            redactHeader(ORGANIZATION_HEADER)
        }
        return OkHttpClient.Builder()
            .cache(Cache(cacheDirectory, DISK_CACHE_BYTES))
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .callTimeout(30, TimeUnit.SECONDS)
            .addInterceptor(JwtAuthorizationInterceptor(jwtTokenProvider))
            .addInterceptor(OrganizationHeaderInterceptor(organizationContextManager))
            .addInterceptor(PrivateResponseCacheInterceptor())
            .addNetworkInterceptor(RequestRateLimitInterceptor(rateLimiter))
            .addNetworkInterceptor(PublicResponseCacheInterceptor())
            .addInterceptor(logger)
            // OkHttp transparently requests and decompresses gzip responses.
            .build()
    }

    private fun retrofit(baseUrl: String, httpClient: OkHttpClient): Retrofit =
        Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(httpClient)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
}

data class AuthenticatedSisoApi(
    val api: SisoApiService,
    val authRepository: AuthRepository,
    val rateLimiter: LocalRateLimiter,
    val networkErrorHandler: NetworkErrorHandler,
)
