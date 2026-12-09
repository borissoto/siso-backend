package com.siso.api.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

private enum class SisoNotificationCategory(
    val channelId: String,
    val channelName: String,
    val fallbackTitle: String,
    val importance: Int,
) {
    MANDATO("siso-mandatos", "Mandatos", "Actualización de mandato", NotificationManager.IMPORTANCE_DEFAULT),
    COMPROMISO("siso-compromisos", "Compromisos", "Actualización de compromiso", NotificationManager.IMPORTANCE_DEFAULT),
    NOTICIA("siso-noticias", "Noticias", "Nueva noticia", NotificationManager.IMPORTANCE_DEFAULT),
    RESULTADO("siso-resultados", "Resultados", "Nuevo resultado", NotificationManager.IMPORTANCE_HIGH),
    FALLECIMIENTO("siso-fallecimientos", "Fallecimientos", "Aviso de fallecimiento", NotificationManager.IMPORTANCE_HIGH),
    GENERAL("siso-general", "Notificaciones", "Nueva notificación", NotificationManager.IMPORTANCE_DEFAULT),
}

class NotificationService(context: Context) {
    private val appContext = context.applicationContext
    private val notificationManager = NotificationManagerCompat.from(appContext)

    fun show(event: SisoEvent) {
        if (!hasNotificationPermission()) {
            Log.w(TAG, "Notification permission is not granted; skipping local display")
            return
        }

        val category = categoryFor(SisoNotificationType.from(event))
        val payload = event.payload.takeIf { it.isJsonObject }?.asJsonObject
        val title = payload?.stringValue("title", "titulo")
            ?.takeIf(String::isNotBlank)
            ?: category.fallbackTitle
        val body = payload?.stringValue("body", "contenido", "mensaje")
            ?.takeIf(String::isNotBlank)
            ?: "Tienes una nueva notificación"

        createChannel(category)
        val notification = NotificationCompat.Builder(appContext, category.channelId)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(
                if (category.importance >= NotificationManager.IMPORTANCE_HIGH) {
                    NotificationCompat.PRIORITY_HIGH
                } else {
                    NotificationCompat.PRIORITY_DEFAULT
                },
            )
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .build()

        notificationManager.notify(notificationId(event), notification)
    }

    private fun createChannel(category: SisoNotificationCategory) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            category.channelId,
            category.channelName,
            category.importance,
        )
        appContext.getSystemService(NotificationManager::class.java)
            .createNotificationChannel(channel)
    }

    private fun categoryFor(type: SisoNotificationType): SisoNotificationCategory =
        when (type) {
            SisoNotificationType.MANDATO -> SisoNotificationCategory.MANDATO
            SisoNotificationType.COMPROMISO -> SisoNotificationCategory.COMPROMISO
            SisoNotificationType.NOTICIA -> SisoNotificationCategory.NOTICIA
            SisoNotificationType.RESULTADO -> SisoNotificationCategory.RESULTADO
            SisoNotificationType.FALLECIMIENTO -> SisoNotificationCategory.FALLECIMIENTO
            SisoNotificationType.GENERAL -> SisoNotificationCategory.GENERAL
        }

    private fun hasNotificationPermission(): Boolean {
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            appContext.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return false
        }
        return notificationManager.areNotificationsEnabled()
    }

    private fun notificationId(event: SisoEvent): Int {
        val identifier = event.payload
            .takeIf { it.isJsonObject }
            ?.asJsonObject
            ?.stringValue(
                "noticiaId",
                "mandatoId",
                "compromisoId",
                "resultadoId",
                "bajaId",
                "usuarioId",
                "id",
            )
        return (identifier?.hashCode() ?: event.hashCode()) and Int.MAX_VALUE
    }

    private fun com.google.gson.JsonObject.stringValue(vararg keys: String): String? =
        keys.firstNotNullOfOrNull { key ->
            get(key)?.takeUnless { it.isJsonNull }?.asString
        }

    private companion object {
        const val TAG = "SisoNotification"
    }
}
