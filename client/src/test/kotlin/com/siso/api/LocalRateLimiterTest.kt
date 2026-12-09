package com.siso.api

import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalRateLimiterTest {
    @Test
    fun `token bucket refills at its configured rate without exceeding capacity`() {
        var nowNanos = 0L
        val bucket = TokenBucket(
            capacity = 2,
            refillTokens = 2,
            refillPeriodNanos = TimeUnit.SECONDS.toNanos(1),
            clock = { nowNanos },
            waitNanos = {},
        )

        assertTrue(bucket.tryAcquire())
        assertTrue(bucket.tryAcquire())
        assertFalse(bucket.tryAcquire())

        nowNanos = TimeUnit.MILLISECONDS.toNanos(500)
        assertTrue(bucket.tryAcquire())
        assertFalse(bucket.tryAcquire())

        nowNanos = TimeUnit.SECONDS.toNanos(2)
        assertTrue(bucket.tryAcquire())
        assertTrue(bucket.tryAcquire())
        assertFalse(bucket.tryAcquire())
    }

    @Test
    fun `allows three login attempts then reports a retry delay`() {
        val limiter = LocalRateLimiter()

        repeat(LocalRateLimiter.LOGIN_ATTEMPTS_PER_MINUTE) {
            limiter.acquireLoginAttempt()
        }

        val error = runCatching { limiter.acquireLoginAttempt() }.exceptionOrNull()
        assertTrue(error is LoginRateLimitExceededException)
        assertTrue((error as LoginRateLimitExceededException).retryAfterNanos > 0L)
    }

    @Test
    fun `limits concurrent upload actions to the configured semaphore permits`() =
        runBlocking {
            val limiter = LocalRateLimiter(maxConcurrentUploads = 5)
            val active = AtomicInteger()
            val maximumObserved = AtomicInteger()

            (1..15).map {
                async {
                    limiter.withUploadPermit {
                        val current = active.incrementAndGet()
                        maximumObserved.updateAndGet { previous -> maxOf(previous, current) }
                        delay(10)
                        active.decrementAndGet()
                    }
                }
            }.awaitAll()

            assertEquals(5, maximumObserved.get())
        }
}
