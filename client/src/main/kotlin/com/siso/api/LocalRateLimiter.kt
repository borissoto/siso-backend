package com.siso.api

import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.LockSupport
import kotlin.math.ceil
import kotlinx.coroutines.sync.Semaphore

class TokenBucket internal constructor(
    private val capacity: Int,
    private val refillTokens: Int,
    private val refillPeriodNanos: Long,
    private val clock: () -> Long,
    private val waitNanos: (Long) -> Unit,
) {
    constructor(
        capacity: Int,
        refillTokens: Int,
        refillPeriodNanos: Long,
    ) : this(
        capacity = capacity,
        refillTokens = refillTokens,
        refillPeriodNanos = refillPeriodNanos,
        clock = System::nanoTime,
        waitNanos = LockSupport::parkNanos,
    )

    private val lock = Any()
    private var availableTokens = capacity.toDouble()
    private var lastRefillNanos = clock()

    init {
        require(capacity > 0) { "Token bucket capacity must be positive" }
        require(refillTokens > 0) { "Token refill amount must be positive" }
        require(refillPeriodNanos > 0) { "Token refill period must be positive" }
    }

    @Throws(InterruptedException::class)
    fun acquire() {
        while (true) {
            if (tryAcquire()) return
            if (Thread.currentThread().isInterrupted) {
                throw InterruptedException("Interrupted while waiting for a rate-limit token")
            }
            waitNanos(nanosUntilNextToken())
        }
    }

    fun tryAcquire(): Boolean = synchronized(lock) {
        refill(clock())
        if (availableTokens < 1.0) {
            false
        } else {
            availableTokens -= 1.0
            true
        }
    }

    fun nanosUntilNextToken(): Long = synchronized(lock) {
        refill(clock())
        if (availableTokens >= 1.0) {
            0L
        } else {
            ceil((1.0 - availableTokens) * refillPeriodNanos / refillTokens)
                .toLong()
                .coerceAtLeast(1L)
        }
    }

    private fun refill(nowNanos: Long) {
        if (nowNanos <= lastRefillNanos) return
        val elapsedNanos = nowNanos - lastRefillNanos
        availableTokens = minOf(
            capacity.toDouble(),
            availableTokens + elapsedNanos.toDouble() * refillTokens / refillPeriodNanos,
        )
        lastRefillNanos = nowNanos
    }
}

class LoginRateLimitExceededException(
    val retryAfterNanos: Long,
) : IllegalStateException("Login rate limit exceeded; retry after ${retryAfterNanos}ns")

class LocalRateLimiter(
    requestCapacity: Int = REQUESTS_PER_SECOND,
    requestRefillTokens: Int = REQUESTS_PER_SECOND,
    requestRefillPeriodNanos: Long = TimeUnit.SECONDS.toNanos(1),
    loginCapacity: Int = LOGIN_ATTEMPTS_PER_MINUTE,
    loginRefillTokens: Int = LOGIN_ATTEMPTS_PER_MINUTE,
    loginRefillPeriodNanos: Long = TimeUnit.MINUTES.toNanos(1),
    maxConcurrentUploads: Int = MAX_CONCURRENT_UPLOADS,
) {
    private val requestBucket = TokenBucket(
        requestCapacity,
        requestRefillTokens,
        requestRefillPeriodNanos,
    )
    private val loginBucket = TokenBucket(
        loginCapacity,
        loginRefillTokens,
        loginRefillPeriodNanos,
    )
    private val uploadSemaphore: Semaphore

    init {
        require(maxConcurrentUploads > 0) { "maxConcurrentUploads must be positive" }
        uploadSemaphore = Semaphore(maxConcurrentUploads)
    }

    @Throws(InterruptedException::class)
    fun acquireBackendRequest() {
        requestBucket.acquire()
    }

    fun acquireLoginAttempt() {
        if (!loginBucket.tryAcquire()) {
            throw LoginRateLimitExceededException(loginBucket.nanosUntilNextToken())
        }
    }

    suspend fun <T> withUploadPermit(action: suspend () -> T): T {
        uploadSemaphore.acquire()
        try {
            return action()
        } finally {
            uploadSemaphore.release()
        }
    }

    companion object {
        const val REQUESTS_PER_SECOND = 10
        const val LOGIN_ATTEMPTS_PER_MINUTE = 3
        const val MAX_CONCURRENT_UPLOADS = 5

        val shared = LocalRateLimiter()
    }
}

class RequestRateLimitInterceptor(
    private val rateLimiter: LocalRateLimiter,
) : okhttp3.Interceptor {
    override fun intercept(chain: okhttp3.Interceptor.Chain): okhttp3.Response {
        try {
            rateLimiter.acquireBackendRequest()
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            throw InterruptedIOException("Interrupted while waiting for backend request limit")
                .apply { initCause(error) }
        }
        return chain.proceed(chain.request())
    }
}
