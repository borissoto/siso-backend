package com.siso.api.notifications

import com.google.gson.Gson
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonParser
import com.google.gson.JsonPrimitive
import java.time.Instant
import org.json.JSONArray
import org.json.JSONObject

enum class SisoEventSource {
    SOCKET,
    FCM,
}

data class SisoEvent(
    val type: String,
    val payload: JsonElement,
    val source: SisoEventSource,
    val receivedAt: Instant = Instant.now(),
) {
    init {
        require(type.isNotBlank()) { "Event type must not be blank" }
    }
}

enum class SisoNotificationType {
    MANDATO,
    COMPROMISO,
    NOTICIA,
    RESULTADO,
    FALLECIMIENTO,
    GENERAL;

    companion object {
        fun from(event: SisoEvent): SisoNotificationType {
            val payload = event.payload.takeIf { it.isJsonObject }?.asJsonObject
            val identifierType = when {
                payload?.hasValue("bajaId") == true -> FALLECIMIENTO
                payload?.hasValue("mandatoId") == true -> MANDATO
                payload?.hasValue("compromisoId") == true -> COMPROMISO
                payload?.hasValue("noticiaId") == true -> NOTICIA
                payload?.hasValue("resultadoId") == true -> RESULTADO
                else -> null
            }
            if (identifierType != null) return identifierType

            val payloadType = payload?.get("tipo")
                ?.takeUnless { it.isJsonNull }
                ?.asString
                ?: event.type
            val normalized = java.text.Normalizer
                .normalize(payloadType, java.text.Normalizer.Form.NFD)
                .replace(Regex("\\p{M}+"), "")
                .lowercase(java.util.Locale.ROOT)
            return when {
                normalized.contains("mandato") -> MANDATO
                normalized.contains("compromiso") -> COMPROMISO
                normalized.contains("noticia") -> NOTICIA
                normalized.contains("resultado") -> RESULTADO
                normalized.contains("fallecimiento") ||
                    normalized.contains("defuncion") ||
                    normalized.contains("baja") -> FALLECIMIENTO
                else -> GENERAL
            }
        }

        private fun com.google.gson.JsonObject.hasValue(key: String): Boolean =
            has(key) && !get(key).isJsonNull
    }
}

object SisoEventParser {
    private val gson = Gson()

    fun fromSocket(eventName: String, arguments: Array<out Any?>): SisoEvent {
        require(eventName.isNotBlank()) { "Event name must not be blank" }
        val payload = when (arguments.size) {
            0 -> JsonNull.INSTANCE
            1 -> toJsonElement(arguments[0])
            else -> gson.toJsonTree(arguments.map(::toJsonElement))
        }
        return SisoEvent(
            type = eventName,
            payload = payload,
            source = SisoEventSource.SOCKET,
        )
    }

    fun fromFcm(
        data: Map<String, String>,
        title: String?,
        body: String?,
    ): SisoEvent {
        val type = data["event"]
            ?.takeIf(String::isNotBlank)
            ?: data["type"]?.takeIf(String::isNotBlank)
            ?: data["tipo"]?.takeIf(String::isNotBlank)
            ?: "notification"
        val payload = gson.toJsonTree(data.toMutableMap().apply {
            if (title != null) put("title", title)
            if (body != null) put("body", body)
        })
        return SisoEvent(
            type = type,
            payload = payload,
            source = SisoEventSource.FCM,
        )
    }

    private fun toJsonElement(value: Any?): JsonElement = when (value) {
        null, JSONObject.NULL -> JsonNull.INSTANCE
        is JsonElement -> value
        is JSONObject, is JSONArray -> JsonParser.parseString(value.toString())
        is String -> JsonPrimitive(value)
        is Number -> JsonPrimitive(value)
        is Boolean -> JsonPrimitive(value)
        else -> gson.toJsonTree(value)
    }
}
