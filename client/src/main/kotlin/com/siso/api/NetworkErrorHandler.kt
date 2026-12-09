package com.siso.api

import java.io.IOException
import java.io.InterruptedIOException
import java.net.SocketTimeoutException
import java.time.Clock
import java.time.Duration
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.util.concurrent.TimeoutException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import retrofit2.HttpException

sealed interface SisoError {
    val cause: Throwable

    data class NoConnection(override val cause: Throwable) : SisoError
    data class Timeout(override val cause: Throwable) : SisoError
    data class SessionExpired(override val cause: Throwable) : SisoError
    data class Forbidden(override val cause: Throwable) : SisoError
    data class Conflict(override val cause: Throwable) : SisoError
    data class Gone(override val cause: Throwable) : SisoError
    data class RateLimited(
        val retryAfter: Duration,
        override val cause: Throwable,
    ) : SisoError
    data class ServerError(
        val statusCode: Int,
        override val cause: Throwable,
    ) : SisoError
    data class ValidationError(override val cause: Throwable) : SisoError
    data class Unknown(override val cause: Throwable) : SisoError
}

class NetworkErrorHandler(
    private val onSessionExpired: () -> Unit,
    private val clock: Clock = Clock.systemUTC(),
    private val waitBeforeRetry: suspend (Duration) -> Unit = { duration ->
        delay(duration.toMillis())
    },
    private val defaultRateLimitDelay: Duration = Duration.ofSeconds(1),
    private val maximumRetryDelay: Duration = Duration.ofSeconds(30),
) {
    init {
        require(!defaultRateLimitDelay.isNegative) {
            "defaultRateLimitDelay must not be negative"
        }
        require(!maximumRetryDelay.isNegative && !maximumRetryDelay.isZero) {
            "maximumRetryDelay must be positive"
        }
    }

    fun map(error: Throwable): SisoError {
        if (error is CancellationException) throw error

        return when (error) {
            is HttpException -> mapHttpException(error)
            is SocketTimeoutException,
            is TimeoutException,
            is InterruptedIOException,
            -> SisoError.Timeout(error)
            is IOException -> SisoError.NoConnection(error)
            else -> SisoError.Unknown(error)
        }
    }

    suspend fun <T> executeWithRetry(
        maxRetries: Int = DEFAULT_MAX_RETRIES,
        operation: suspend () -> T,
    ): T {
        require(maxRetries >= 0) { "maxRetries must not be negative" }
        var retries = 0

        while (true) {
            try {
                return operation()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                val mapped = map(error)
                val delay = retryDelay(mapped, retries)
                if (delay == null || retries >= maxRetries) throw error

                waitBeforeRetry(delay)
                retries++
            }
        }
    }

    private fun mapHttpException(error: HttpException): SisoError =
        when (error.code()) {
            401 -> {
                onSessionExpired()
                SisoError.SessionExpired(error)
            }
            403 -> SisoError.Forbidden(error)
            409 -> SisoError.Conflict(error)
            410 -> SisoError.Gone(error)
            422 -> SisoError.ValidationError(error)
            429 -> SisoError.RateLimited(
                retryAfter = parseRetryAfter(error) ?: defaultRateLimitDelay,
                cause = error,
            )
            in 500..Int.MAX_VALUE -> SisoError.ServerError(error.code(), error)
            else -> SisoError.Unknown(error)
        }

    private fun parseRetryAfter(error: HttpException): Duration? {
        val value = error.response()?.headers()?.get("Retry-After") ?: return null
        val seconds = value.toLongOrNull()
        if (seconds != null) return Duration.ofSeconds(seconds.coerceAtLeast(0L))

        return try {
            val retryAt = ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME)
                .toInstant()
            Duration.between(clock.instant(), retryAt).coerceAtLeast(Duration.ZERO)
        } catch (_: DateTimeParseException) {
            null
        }
    }

    private fun retryDelay(error: SisoError, retryNumber: Int): Duration? =
        when (error) {
            is SisoError.RateLimited -> error.retryAfter.coerceAtMost(maximumRetryDelay)
            is SisoError.ServerError -> {
                val seconds = 1L shl retryNumber.coerceIn(0, MAX_BACKOFF_EXPONENT)
                Duration.ofSeconds(seconds).coerceAtMost(maximumRetryDelay)
            }
            else -> null
        }

    companion object {
        const val DEFAULT_MAX_RETRIES = 3
        private const val MAX_BACKOFF_EXPONENT = 30
    }
}
