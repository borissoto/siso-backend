package com.siso.api.notifications

import android.content.Context
import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.siso.api.SisoApiService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class SisoFcmService : FirebaseMessagingService() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        SisoFcmRuntime.persistPendingToken(applicationContext, token)
        serviceScope.launch {
            try {
                SisoFcmRuntime.syncPendingToken(applicationContext)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Log.e(TAG, "Could not register refreshed FCM token; it remains queued", error)
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val event = SisoEventParser.fromFcm(
            data = message.data,
            title = message.notification?.title,
            body = message.notification?.body,
        )
        try {
            NotificationService(applicationContext).show(event)
        } catch (error: Exception) {
            Log.e(TAG, "Could not display notification event ${event.type}", error)
        }
        FcmNotificationRelay.publish(event)
    }

    override fun onDestroy() {
        serviceScope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "SisoFcmService"

        fun initialize(api: SisoApiService) {
            SisoFcmRuntime.initialize(api)
        }

        suspend fun syncPendingToken(context: Context) {
            SisoFcmRuntime.syncPendingToken(context)
        }
    }
}
