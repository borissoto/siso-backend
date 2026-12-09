package com.siso.api.notifications

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.receiveAsFlow

object FcmNotificationRelay {
    private val channel = Channel<SisoEvent>(
        capacity = 64,
        onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )

    val events: Flow<SisoEvent> = channel.receiveAsFlow()

    fun publish(event: SisoEvent): Boolean =
        channel.trySend(event.copy(source = SisoEventSource.FCM)).isSuccess

    suspend fun emit(event: SisoEvent) {
        channel.send(event.copy(source = SisoEventSource.FCM))
    }
}
