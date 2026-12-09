package com.siso.api.notifications

import com.siso.api.JwtTokenProvider
import com.siso.api.OrganizationContextManager
import io.socket.client.IO
import io.socket.client.Socket
import io.socket.emitter.Emitter
import java.net.URI
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

class WebSocketClient(
    private val serverUrl: String,
    private val tokenProvider: JwtTokenProvider,
    private val organizationContextManager: OrganizationContextManager? = null,
    private val fallbackEvents: Flow<SisoEvent> = FcmNotificationRelay.events,
) : AutoCloseable {
    private val lock = Any()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mutableEvents = MutableSharedFlow<SisoEvent>(
        extraBufferCapacity = EVENT_BUFFER_CAPACITY,
    )
    private val mutableConnected = MutableStateFlow(false)
    private val closed = AtomicBoolean(false)
    private var socket: Socket? = null
    private var incomingListener: Emitter.Listener? = null
    private var connectListener: Emitter.Listener? = null
    private var disconnectListener: Emitter.Listener? = null
    private var connectErrorListener: Emitter.Listener? = null

    val events: SharedFlow<SisoEvent> = mutableEvents.asSharedFlow()
    val isConnected: StateFlow<Boolean> = mutableConnected.asStateFlow()

    init {
        requireSocketOrigin(serverUrl)
        scope.launch {
            fallbackEvents.collect { event ->
                if (!mutableConnected.value) {
                    mutableEvents.emit(event.copy(source = SisoEventSource.FCM))
                }
            }
        }
    }

    fun connect() {
        check(!closed.get()) { "WebSocketClient is closed" }
        synchronized(lock) {
            if (socket != null) return
            val token = tokenProvider.accessToken()
                ?.trim()
                ?.removePrefix("Bearer ")
                ?.takeIf(String::isNotEmpty)
                ?: throw IllegalStateException("A JWT access token is required")
            val auth = mutableMapOf("token" to token)
            organizationContextManager
                ?.currentOrganizationId()
                ?.trim()
                ?.takeIf(String::isNotEmpty)
                ?.let { auth["orgId"] = it }

            val options = IO.Options().apply {
                forceNew = true
                reconnection = true
                reconnectionAttempts = 0
                reconnectionDelay = INITIAL_RECONNECT_DELAY_MS
                reconnectionDelayMax = MAX_RECONNECT_DELAY_MS
                randomizationFactor = RECONNECT_JITTER
                timeout = CONNECT_TIMEOUT_MS
                this.auth = auth
            }
            val created = IO.socket(notificationNamespaceUrl(serverUrl), options)
            registerListeners(created)
            socket = created
            created.connect()
        }
    }

    fun reconnectWithLatestCredentials() {
        disconnect()
        connect()
    }

    fun disconnect() {
        synchronized(lock) {
            val current = socket ?: return
            removeListeners(current)
            socket = null
            mutableConnected.value = false
            current.disconnect()
            current.close()
        }
    }

    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        disconnect()
        scope.cancel()
    }

    private fun registerListeners(target: Socket) {
        incomingListener = Emitter.Listener { arguments ->
            val eventName = arguments.firstOrNull() as? String ?: return@Listener
            val event = SisoEventParser.fromSocket(eventName, arguments.drop(1).toTypedArray())
            mutableEvents.tryEmit(event)
        }.also(target::onAnyIncoming)
        connectListener = Emitter.Listener {
            mutableConnected.value = true
        }.also { target.on(Socket.EVENT_CONNECT, it) }
        disconnectListener = Emitter.Listener {
            mutableConnected.value = false
        }.also { target.on(Socket.EVENT_DISCONNECT, it) }
        connectErrorListener = Emitter.Listener {
            mutableConnected.value = false
        }.also { target.on(Socket.EVENT_CONNECT_ERROR, it) }
    }

    private fun removeListeners(target: Socket) {
        incomingListener?.let(target::offAnyIncoming)
        connectListener?.let { target.off(Socket.EVENT_CONNECT, it) }
        disconnectListener?.let { target.off(Socket.EVENT_DISCONNECT, it) }
        connectErrorListener?.let { target.off(Socket.EVENT_CONNECT_ERROR, it) }
        incomingListener = null
        connectListener = null
        disconnectListener = null
        connectErrorListener = null
    }

    private fun requireSocketOrigin(url: String) {
        val uri = URI(url)
        require(uri.scheme == "http" || uri.scheme == "https") {
            "serverUrl must use http or https"
        }
        require(uri.host != null && uri.rawUserInfo == null) {
            "serverUrl must be an origin URL without credentials"
        }
        require(uri.rawPath.isNullOrEmpty() || uri.rawPath == "/") {
            "serverUrl must be an origin URL without a path"
        }
        require(uri.rawQuery == null && uri.rawFragment == null) {
            "serverUrl must not include a query or fragment"
        }
    }

    private fun notificationNamespaceUrl(url: String): String {
        val origin = URI(url)
        val path = origin.rawPath?.trimEnd('/').orEmpty()
        return URI(
            origin.scheme,
            null,
            origin.host,
            origin.port,
            "$path/notifications",
            null,
            null,
        ).toString()
    }

    private companion object {
        const val INITIAL_RECONNECT_DELAY_MS = 1_000L
        const val MAX_RECONNECT_DELAY_MS = 30_000L
        const val RECONNECT_JITTER = 0.5
        const val CONNECT_TIMEOUT_MS = 20_000L
        const val EVENT_BUFFER_CAPACITY = 64
    }
}
