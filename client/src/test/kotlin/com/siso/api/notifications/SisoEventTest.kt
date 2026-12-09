package com.siso.api.notifications

import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SisoEventTest {
    @Test
    fun `parses Socket IO event name and JSON payload`() {
        val event = SisoEventParser.fromSocket(
            "news:created",
            arrayOf(JSONObject("""{"newsId":"news-1","title":"Aviso"}""")),
        )

        assertEquals("news:created", event.type)
        assertEquals(SisoEventSource.SOCKET, event.source)
        assertEquals("news-1", event.payload.asJsonObject.get("newsId").asString)
        assertEquals("Aviso", event.payload.asJsonObject.get("title").asString)
    }

    @Test
    fun `parses Firebase notification data into the same event model`() {
        val event = SisoEventParser.fromFcm(
            data = mapOf("tipo" to "COMUNICADO", "noticiaId" to "news-2"),
            title = "Aviso",
            body = "Hay una nueva noticia",
        )

        assertEquals("COMUNICADO", event.type)
        assertEquals(SisoEventSource.FCM, event.source)
        assertEquals("news-2", event.payload.asJsonObject.get("noticiaId").asString)
        assertEquals("Aviso", event.payload.asJsonObject.get("title").asString)
    }

    @Test
    fun `FCM relay marks received event as fallback source`() = runBlocking {
        val event = SisoEvent(
            type = "notification",
            payload = com.google.gson.JsonNull.INSTANCE,
            source = SisoEventSource.SOCKET,
        )

        assertTrue(FcmNotificationRelay.publish(event))
        val relayed = FcmNotificationRelay.events.first()

        assertEquals("notification", relayed.type)
        assertEquals(SisoEventSource.FCM, relayed.source)
    }

    @Test
    fun `classifies all supported notification types from event names and payload ids`() {
        val cases = listOf(
            SisoEvent("mandato:actualizado", com.google.gson.JsonNull.INSTANCE, SisoEventSource.FCM) to
                SisoNotificationType.MANDATO,
            SisoEvent("compromiso", com.google.gson.JsonNull.INSTANCE, SisoEventSource.FCM) to
                SisoNotificationType.COMPROMISO,
            SisoEvent(
                "COMUNICADO",
                com.google.gson.JsonParser.parseString("""{"noticiaId":"news-1"}"""),
                SisoEventSource.FCM,
            ) to SisoNotificationType.NOTICIA,
            SisoEvent("resultado", com.google.gson.JsonNull.INSTANCE, SisoEventSource.FCM) to
                SisoNotificationType.RESULTADO,
            SisoEvent(
                "notification",
                com.google.gson.JsonParser.parseString("""{"bajaId":"baja-1"}"""),
                SisoEventSource.FCM,
            ) to SisoNotificationType.FALLECIMIENTO,
        )

        cases.forEach { (event, expectedType) ->
            assertEquals(expectedType, SisoNotificationType.from(event))
        }
    }
}
