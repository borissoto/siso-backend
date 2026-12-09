package com.siso.api.notifications

import android.content.Context
import com.siso.api.SisoApiService
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import retrofit2.HttpException

object SisoFcmRuntime {
    private const val PREFERENCES_NAME = "siso_fcm"
    private const val PENDING_TOKEN_KEY = "pending_registration_token"

    private val registrationMutex = Mutex()

    @Volatile
    private var api: SisoApiService? = null

    fun initialize(api: SisoApiService) {
        this.api = api
    }

    fun persistPendingToken(context: Context, token: String) {
        require(token.isNotBlank()) { "FCM token must not be blank" }
        val saved = preferences(context).edit()
            .putString(PENDING_TOKEN_KEY, token)
            .commit()
        check(saved) { "Could not persist pending FCM registration token" }
    }

    suspend fun syncPendingToken(context: Context) {
        withContext(Dispatchers.IO) {
            registrationMutex.withLock {
                val client = api
                    ?: throw IllegalStateException("SisoFcmRuntime.initialize(api) must be called first")
                while (true) {
                    val pendingToken =
                        preferences(context).getString(PENDING_TOKEN_KEY, null) ?: return@withLock
                    val response = client.registerFcmToken(FcmTokenRequest(pendingToken))
                    if (!response.isSuccessful) throw HttpException(response)
                    if (response.code() != 204) {
                        throw IOException(
                            "FCM token registration returned unexpected HTTP ${response.code()}",
                        )
                    }

                    val currentToken = preferences(context).getString(PENDING_TOKEN_KEY, null)
                    if (currentToken == pendingToken) {
                        val removed = preferences(context).edit()
                            .remove(PENDING_TOKEN_KEY)
                            .commit()
                        check(removed) { "Could not clear registered FCM token" }
                        return@withLock
                    }
                }
            }
        }
    }

    private fun preferences(context: Context) =
        context.applicationContext.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
}
