package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.core.reconnectDelay
import io.github.mitzacoder.kemiri.protocol.*
import java.io.Closeable
import java.time.ZoneId
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.*
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.json.*
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit
import java.util.UUID
import okio.ByteString
import okio.ByteString.Companion.toByteString

val wireJson = Json { ignoreUnknownKeys = true; encodeDefaults = false }
fun withExplicitNulls(value: JsonObject, fields: Set<String>) = JsonObject(value + fields.associateWith { JsonNull })

class ClientException(val code: String, message: String, val detail: JsonElement? = null) : Exception(message)
enum class ConnectionStatus { Idle, Connecting, Ready, Reconnecting, Closed }
internal data class SignedInSocket(val backendId: String, val sessionId: String)

data class ConnectionState(
    val status: ConnectionStatus = ConnectionStatus.Idle,
    /** The reconnect attempt, shown as "Reconnecting (n)…"; zero while connected (web `ClientState.attempt`). */
    val attempt: Int = 0,
    /**
     * The newest hello. It stays through a reconnect, so what the backend supports does not flicker while it is away
     * (as on the web); the next hello replaces it.
     */
    val hello: HelloResponse? = null,
    val error: String? = null,
    /**
     * Counts the sockets this client has had ready. A terminal attaches again when it changes, even if the states in
     * between were never observed (a drop and a reconnect shorter than a collector's turn).
     */
    val generation: Int = 0,
) {
    fun supports(feature: String) = hello?.let { feature in (it.features ?: DEFAULT_HARNESS_FEATURES) } == true
}

/** One thing that arrived on the socket, kept in order: terminal frames are binary, everything else is text. */
private sealed interface Incoming {
    val source: WebSocket
    class Text(override val source: WebSocket, val text: String) : Incoming
    class Binary(override val source: WebSocket, val bytes: ByteArray) : Incoming
}

private const val DEFAULT_INCOMING_CAPACITY = 1024
private const val DEFAULT_EVENT_BUFFER_CAPACITY = 256

internal data class WatchAttachment(
    val response: ConversationWatchResponse,
    val rawView: JsonElement,
    val release: () -> Unit,
)

/** Per-watch receiver registered before `conversation.watch` returns so deltas arrive in wire order without loss. */
internal interface WatchSink {
    fun onEvent(event: ProtocolEvent)
    fun onConnectionLost()
}

private val speechLanguageCode = Regex("[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}")

/** Any language the backend lists is accepted. The check only keeps the code safe to put in the request URL. */
internal fun speechLanguageCodeValid(language: String) = language == "auto" || speechLanguageCode.matches(language)

/** Settings and capability checks cross slow links; uploading and transcribing a recording takes longer still. */
internal fun speechCallTimeoutSeconds(audio: Boolean) = if (audio) 150L else 30L

/** One socket per backend, hello before any API request. Owns no Android/UI lifecycle. */
class HarnessClient(
    val backend: BackendConfig,
    private val http: OkHttpClient = OkHttpClient.Builder().pingInterval(30, java.util.concurrent.TimeUnit.SECONDS).build(),
    dispatcher: CoroutineDispatcher = Dispatchers.Default,
    private val requestTimeoutMs: Long = 30_000,
    val deviceAuth: DeviceAuth? = null,
    private val webSocketFactory: WebSocket.Factory? = null,
    private val incomingCapacity: Int = DEFAULT_INCOMING_CAPACITY,
    private val eventBufferCapacity: Int = DEFAULT_EVENT_BUFFER_CAPACITY,
) : Closeable {
    /** Authenticated, same-backend file HTTP only. Never follow credential-bearing redirects. Caller closes response. */
    internal suspend fun attachmentRequest(path: String, body: RequestBody? = null, start: Long? = null): Response = withContext(Dispatchers.IO) {
        require(path.startsWith("/attachments/") && !path.startsWith("//"))
        val token = deviceAuth?.prepare()
        val request = Request.Builder().url(backend.url + path).header("Cache-Control", "no-store").apply {
            if (token != null) header("Authorization", "Bearer $token")
            if (start != null) header("Range", "bytes=$start-")
            if (body != null) post(body)
        }.build()
        val response = http.newBuilder().followRedirects(false).followSslRedirects(false).callTimeout(120, java.util.concurrent.TimeUnit.SECONDS).build().newCall(request).execute()
        if (!response.isSuccessful) { val reason = response.body.string().take(300); response.close(); throw ClientException("attachment_failed", reason) }
        response
    }

    /** Raw speech never uses chat file storage. Do not retry, follow redirects or continue after cancellation. */
    internal suspend fun transcription(wav: ByteArray? = null, language: String = "auto", settings: JsonObject? = null, onTidying: () -> Unit = {}): JsonObject {
        require(speechLanguageCodeValid(language))
        val token = withContext(Dispatchers.IO) { deviceAuth?.prepare() } ?: throw ClientException("auth_required", "Pair this device")
        val id = UUID.randomUUID().toString()
        require(wav == null || settings == null)
        val query = if (settings != null) "/settings" else if (wav == null) "" else "?requestId=$id&language=$language"
        val request = Request.Builder().url(backend.url + "/transcription" + query)
            .header("Authorization", "Bearer $token").header("Cache-Control", "no-store")
            .apply {
                if (wav != null) post(wav.toRequestBody("audio/wav".toMediaType()))
                if (settings != null) post(settings.toString().toRequestBody("application/json".toMediaType()))
            }.build()
        val call = http.newBuilder().retryOnConnectionFailure(false).followRedirects(false).followSslRedirects(false)
            .readTimeout(140, TimeUnit.SECONDS).callTimeout(speechCallTimeoutSeconds(audio = wav != null), TimeUnit.SECONDS)
            .build().newCall(request)
        return suspendCancellableCoroutine { continuation ->
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: java.io.IOException) = continuation.resumeWith(Result.failure(e))
                override fun onResponse(call: Call, response: Response) {
                    continuation.resumeWith(runCatching {
                        response.use {
                            if (!it.isSuccessful) throw ClientException("http_${it.code}", "Speech request failed")
                            if (it.header("X-Kemiri-Tidying") == "1") onTidying()
                            val result = wireJson.parseToJsonElement(it.body.string()).jsonObject
                            if (wav != null) check(result["requestId"] == JsonPrimitive(id))
                            result
                        }
                    })
                }
            })
        }
    }

    private val socketHttp = if (deviceAuth != null) http.newBuilder().followRedirects(false).followSslRedirects(false).build() else http
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val mutableState = MutableStateFlow(ConnectionState())
    val state: StateFlow<ConnectionState> = mutableState.asStateFlow()
    private val mutableEvents = MutableSharedFlow<ProtocolEvent>(
        extraBufferCapacity = eventBufferCapacity,
        onBufferOverflow = BufferOverflow.DROP_OLDEST,
    )
    private val mutableAdminRequests = MutableStateFlow<List<AdminRequest>>(emptyList())
    internal val adminRequests = mutableAdminRequests.asStateFlow()

    // Install snapshots and changes on the same receiver, before waking request callers.
    @Synchronized private fun acceptAdmin(source: WebSocket, requests: List<AdminRequest>, replace: Boolean) {
        if (source !== socket || !state.value.adminAvailable) return
        mutableAdminRequests.value = if (replace) requests else {
            val changed = requests.single()
            val prior = mutableAdminRequests.value
            if (prior.none { it.requestId == changed.requestId }) requests + prior
            else prior.map { if (it.requestId == changed.requestId) changed else it }
        }
    }

    /** Events are typed; unknown future types survive as UnknownEvent. Collect before requesting snapshots. */
    val events: SharedFlow<ProtocolEvent> = mutableEvents.asSharedFlow()
    private val pending = ConcurrentHashMap<String, CompletableDeferred<JsonObject>>()
    private val incoming = Channel<Incoming>(incomingCapacity)
    // Deliver stream boundaries synchronously, in socket order with the JPEGs.
    @Volatile internal var browserEvent: ((ProtocolEvent) -> Unit)? = null

    /** An explicit exit outlives the sheet, including a reconnect during the grace period. */
    internal fun leaveBrowser(tab: Long, holder: String) {
        scope.launch {
            withTimeoutOrNull(30_000) {
                state.first { it.status == ConnectionStatus.Ready }
                runCatching { request(BrowserHandbackRequest(tabId = tab, holder = holder)) }
            }
        }
    }

    /** Only the foreground Browser sheet watches a tab. */
    @Volatile internal var browserPicture: ((ByteArray) -> Unit)? = null

    /** The terminals attached on the current socket, by the ID the server gave them; see [openTerminal]. */
    private val terminalsById = ConcurrentHashMap<Long, TerminalSink>()
    private val terminalOpens = ConcurrentHashMap<String, TerminalSink>()
    /** The conversation watches attached on the current socket, by server watchId; see [attachWatch]. */
    private val watchesById = ConcurrentHashMap<String, WatchSink>()
    private val watchOpens = ConcurrentHashMap<String, WatchSink>()
    @Volatile private var socket: WebSocket? = null
    private var connecting: Job? = null
    @Volatile private var closed = false

    init {
        scope.launch {
            var boardSocket: WebSocket? = null
            var boardStreams = BoardStreams()
            var boardRecoveries = ConcurrentHashMap.newKeySet<String>()
            for (message in incoming) {
                val source = message.source
                if (source !== socket) continue
                if (source !== boardSocket) {
                    boardSocket = source
                    boardStreams = BoardStreams()
                    boardRecoveries = ConcurrentHashMap.newKeySet()
                }
                try {
                    if (message is Incoming.Binary) {
                        val kind = message.bytes.firstOrNull()?.toInt()
                        if (kind == 16 || kind == 19) {
                            browserPicture?.invoke(message.bytes)
                            continue
                        }
                        // Terminal output. Frames of a terminal this socket does not have (any more) are dropped.
                        decodeTerminalFrame(message.bytes)?.takeIf { it.kind == TERMINAL_FRAME_OUTPUT }?.let { terminalsById[it.terminalId]?.onOutput(it.payload) }
                        continue
                    }
                    val raw = wireJson.parseToJsonElement((message as Incoming.Text).text).jsonObject
                    val id = raw["id"]?.jsonPrimitive?.contentOrNull
                    val type = raw["type"]?.jsonPrimitive?.contentOrNull
                    if (id != null) {
                        // Register a terminal here, before the caller wakes, so the frames right behind the answer find it.
                        if (type == "terminal.open") terminalOpens.remove(id)?.let { sink ->
                            raw["terminalId"]?.jsonPrimitive?.longOrNull?.let { terminalsById[it] = sink }
                        }
                        // Register a conversation watch before waking the caller so deltas on the same tick arrive in order.
                        if (type == "conversation.watch") watchOpens.remove(id)?.let { sink ->
                            raw["watchId"]?.jsonPrimitive?.contentOrNull?.let { watchesById[it] = sink }
                        }
                        if (type == "board.get" && raw["stream"] is JsonObject && pending.containsKey(id)) {
                            val read = wireJson.decodeFromJsonElement(BoardGetResponse.serializer(), raw)
                            read.stream?.let { position ->
                                val snapshot = BoardStateEvent(projectId = position.projectId, board = read.board, sequence = position.sequence)
                                boardStreams.accept(snapshot)
                                mutableEvents.tryEmit(snapshot)
                            }
                        }
                        if (type == "admin.requests.list") {
                            acceptAdmin(source, wireJson.decodeFromJsonElement(AdminRequestsListResponse.serializer(), raw).requests, true)
                        }
                        pending.remove(id)?.complete(raw)
                    } else if (type == "terminal.closed") {
                        val event = wireJson.decodeFromJsonElement(TerminalClosedEvent.serializer(), raw)
                        terminalsById.remove(event.terminalId)?.onClosed(event)
                    } else if (type == "terminal.resync") {
                        raw["terminalId"]?.jsonPrimitive?.longOrNull?.let { terminalsById[it]?.onResync() }
                    } else {
                        if (type == "auth.sessionRevoked") {
                            deviceAuth?.signedOut("This device was signed out")
                            source.close(4403, "auth_revoked")
                        }
                        when (val event = decodeProtocolEvent(raw, wireJson)) {
                            is BrowserPageEvent, is BrowserWatchStateEvent, is BrowserWatchEndedEvent -> browserEvent?.invoke(event)
                            is AdminChangedEvent -> {
                                acceptAdmin(source, listOf(event.request), false)
                                mutableEvents.tryEmit(event)
                            }
                            is BoardStateEvent -> {
                                boardStreams.accept(event)
                                mutableEvents.tryEmit(event)
                            }
                            is BoardDeltaEvent -> {
                                val snapshot = boardStreams.apply(event)
                                if (snapshot != null) mutableEvents.tryEmit(snapshot)
                                else recoverBoard(source, event.projectId, boardRecoveries)
                            }
                            is ConversationViewEvent -> {
                                watchesById[event.watchId]?.onEvent(event)
                                mutableEvents.tryEmit(event)
                            }
                            is ConversationWatchEndedEvent -> {
                                watchesById.remove(event.watchId)?.onEvent(event)
                                mutableEvents.tryEmit(event)
                            }
                            else -> mutableEvents.tryEmit(event)
                        }
                    }
                } catch (error: CancellationException) { throw error }
                catch (error: Exception) {
                    // A malformed delta/event is a connection fault, not a dropped update.
                    failPending(ClientException("invalid_response", error.message ?: "Malformed server frame"))
                    source.close(1002, "Invalid server frame")
                }
            }
        }
    }

    @Synchronized fun connect() {
        if (closed || connecting?.isActive == true) return
        connecting = scope.launch {
            var attempt = 0
            var generation = state.value.generation
            while (isActive && !closed) {
                publishState(ConnectionState(if (attempt == 0) ConnectionStatus.Connecting else ConnectionStatus.Reconnecting, attempt, hello = state.value.hello, generation = generation))
                val opened = CompletableDeferred<Unit>()
                val ended = CompletableDeferred<Throwable>()
                val listener = object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) { opened.complete(Unit) }
                    override fun onMessage(webSocket: WebSocket, text: String) { enqueueIncoming(webSocket, Incoming.Text(webSocket, text), ended) }
                    override fun onMessage(webSocket: WebSocket, bytes: ByteString) { enqueueIncoming(webSocket, Incoming.Binary(webSocket, bytes.toByteArray()), ended) }
                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                        opened.completeExceptionally(t); ended.complete(t)
                        if (webSocket === socket) failPending(t)
                    }
                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(code, reason) }
                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                        val error = ClientException(if (code == 4403) "auth_revoked" else if (code == 4401) "auth_expired" else "disconnected",
                            if (code == 4403) "This device was signed out" else if (code == 4401) "Authentication renewal needed" else "Socket closed ($code)")
                        opened.completeExceptionally(error); ended.complete(error)
                        if (webSocket === socket) failPending(error)
                    }
                }
                var failure: Throwable? = null
                var readyAt: Long? = null
                var attemptedWithAccess = false
                var renewing: Job? = null
                var migrating: Job? = null
                try {
                    val accessToken = deviceAuth?.prepare()
                    attemptedWithAccess = accessToken != null
                    val origin = normalizeBackendOrigin(backend.url)
                    // OkHttp converts HTTP(S) to WS(S) for WebSocket upgrades. No browser Origin is spoofed.
                    socket = (webSocketFactory ?: socketHttp).newWebSocket(Request.Builder().url("$origin/ws").build(), listener)
                    transportTimeout("WebSocket upgrade") { opened.await() }
                    val helloRequest = HelloRequest(
                        protocolVersion = 1,
                        client = HelloRequestClient(name = "harness-android", version = "0.1.0", features = listOf("worker-model-fallback", "worker-coordinator-model", "pull-review-notes", "pull-review-submit", "pull-diffs", "pull-requests", HarnessFeature.CHAT_WORK, HarnessFeature.APPS, HarnessFeature.ANSWERS, HarnessFeature.ANSWERS_BULK_READ, HarnessFeature.ANSWERS_WORK_AND_TASKS, HarnessFeature.TASK_STEPS, HarnessFeature.TASK_STATUS_DETAILS, HarnessFeature.BOARD_DELTA, HarnessFeature.TASK_LIVE_WATCHER, HarnessFeature.TASK_WORKERS, HarnessFeature.TASK_REPORT_PROSE, "coordinator-messages", io.github.mitzacoder.kemiri.features.notifications.IN_APP_ALERTS_FEATURE, HarnessFeature.USAGE_PAUSE, HarnessFeature.REQUEST_ATTENTION, HarnessFeature.REQUEST_DIGEST, HarnessFeature.ATTENTION_LATER, "model-catalog-drift", "relay-recovery", "transcript-image-refs", "command-memory-alerts", "shared-browser", "browser-navigation", HarnessFeature.CHAT_PAGES), timezone = ZoneId.systemDefault().id),
                        auth = accessToken?.let { HelloRequestAuth(accessToken = it) },
                    )
                    val hello = exchange(helloRequest.id, wireJson.encodeToJsonElement(HelloRequest.serializer(), helloRequest).jsonObject, HelloResponse.serializer(), allowBeforeReady = true)
                    if (hello.protocolVersion != 1L) throw ClientException("unsupported_protocol", "Unsupported protocol ${hello.protocolVersion}")
                    if (hello.features?.contains("device-auth-v1") == true) deviceAuth?.advertised(hello.backendId, hello.auth?.mode)
                    readyAt = System.nanoTime()
                    publishState(ConnectionState(ConnectionStatus.Ready, hello = hello, generation = ++generation))
                    if (deviceAuth != null) {
                        migrating = scope.launch { deviceAuth.migrate { socket?.close(1000, "Authenticated reconnect") } }
                        if (accessToken != null) renewing = scope.launch {
                            runCatching { deviceAuth.acknowledgeStored() }
                            while (isActive) {
                                delay(deviceAuth.renewalDelay())
                                try { request(AuthRenewRequest(accessToken = deviceAuth.refresh())) }
                                catch (error: CancellationException) { throw error }
                                catch (error: Exception) {
                                    ended.complete(error)
                                    socket?.close(1000, "Authentication renewal failed")
                                    return@launch
                                }
                            }
                        }
                    }
                    failure = ended.await()
                } catch (error: CancellationException) { throw error }
                catch (error: Exception) { failure = error }
                finally {
                    renewing?.cancel(); migrating?.cancel()
                    val fault = failure ?: ClientException("disconnected", "Connection closed")
                    ended.complete(fault)
                    socket?.cancel(); socket = null
                    while (incoming.tryReceive().isSuccess) { /* Discard frames from the closed socket. */ }
                    failPending(fault)
                    dropTerminals()
                    dropWatches()
                }
                if (closed) break
                val failureCode = (failure as? ClientException)?.code
                val retainedRejected = failure is RetainedCredentialRejected
                val authBlocked = failureCode in setOf("auth_downgrade", "auth_origin_changed", "auth_update_required") ||
                    (failureCode == "auth_required" && !attemptedWithAccess)
                if (retainedRejected) deviceAuth?.signedOut(requireNotNull(failure?.message))
                if (retainedRejected || authBlocked) deviceAuth?.blocked(failure?.message ?: "Pair this backend")
                val permanent = failureCode == "unsupported_protocol" || authBlocked || retainedRejected
                publishState(ConnectionState(if (permanent) ConnectionStatus.Closed else ConnectionStatus.Reconnecting, attempt, hello = state.value.hello, error = failure.message, generation = generation))
                if (permanent) break
                // Access rejection is not retained-session rejection. The next prepare refreshes exactly once
                // before opening a fresh socket. Short-lived successful hellos must not reset a rejection loop.
                if (readyAt?.let { System.nanoTime() - it >= 60_000_000_000L } == true) attempt = 0
                delay(maxOf(reconnectDelay(attempt++), (failure as? DeviceAuthHttpException)?.takeIf { it.status == 429 }?.retryAfterMs ?: 0))
            }
        }
    }

    /** Pairing changes identity only on a fresh socket. */
    fun reconnectAuthenticated() {
        val previous = connecting
        previous?.cancel()
        socket?.cancel()
        scope.launch { previous?.join(); connect() }
    }

    /** Typed overloads generated in Requests.kt call this. Mutations are NEVER replayed after a drop. */
    suspend fun <T> exchange(id: String, request: JsonObject, serializer: DeserializationStrategy<T>,
        allowBeforeReady: Boolean = false, expectedType: String? = null, timeoutMs: Long = requestTimeoutMs): T {
        if (!allowBeforeReady && state.value.status != ConnectionStatus.Ready) throw ClientException("not_ready", "Backend is not connected")
        val active = socket ?: throw ClientException("disconnected", "No socket")
        return wireJson.decodeFromJsonElement(serializer, exchangeOn(active, id, request, allowBeforeReady, expectedType, timeoutMs))
    }

    /** Pin the guarded mutation to the socket whose signed-in hello matched the already confirmed device session. */
    internal suspend fun <T, R> exchangeAsSession(identity: SignedInSocket, id: String, value: T, serializer: kotlinx.serialization.SerializationStrategy<T>,
        response: DeserializationStrategy<R>, generation: Int? = null): R {
        val active = socket ?: throw ClientException("not_ready", "Backend is not connected")
        val ready = state.value
        if (ready.status != ConnectionStatus.Ready) throw ClientException("not_ready", "Backend is not connected")
        val hello = ready.hello
        if ((generation != null && ready.generation != generation) || hello?.backendId != identity.backendId || hello.auth?.sessionId != identity.sessionId)
            throw ClientException("auth_required", "This device sign-in changed")
        return wireJson.decodeFromJsonElement(response, exchangeOn(active, id, wireJson.encodeToJsonElement(serializer, value).jsonObject))
    }

    internal suspend fun attachWatch(request: ConversationWatchRequest, sink: WatchSink? = null): WatchAttachment {
        val active = socket ?: throw ClientException("disconnected", "No socket")
        if (sink != null) watchOpens[request.id] = sink
        try {
            val raw = exchangeOn(active, request.id, wireJson.encodeToJsonElement(ConversationWatchRequest.serializer(), request).jsonObject)
            val response = wireJson.decodeFromJsonElement(ConversationWatchResponse.serializer(), raw)
            return WatchAttachment(response, raw.getValue("view")) {
                if (sink != null) watchesById.remove(response.watchId, sink)
                // Cleanup belongs to the connection, not the screen's soon-to-be-cancelled scope.
                scope.launch {
                    val unwatch = ConversationUnwatchRequest(watchId = response.watchId)
                    try {
                        exchangeOn(active, unwatch.id, wireJson.encodeToJsonElement(ConversationUnwatchRequest.serializer(), unwatch).jsonObject)
                    } catch (error: CancellationException) { throw error }
                    catch (_: Exception) { /* A disconnected socket has already released its watches. */ }
                }
            }
        } finally {
            if (sink != null) watchOpens.remove(request.id, sink)
        }
    }

    /**
     * Attach a terminal on this socket: sends [open] and routes the terminal's binary output and events to [sink]
     * from the moment the answer arrives. The server detaches every terminal of a socket when it closes, so [sink] hears
     * [TerminalSink.onConnectionLost] and opens again once the client is ready.
     */
    suspend fun openTerminal(sink: TerminalSink, open: TerminalOpenRequest): TerminalOpenResponse {
        terminalOpens[open.id] = sink
        try { return request(open) }
        finally { terminalOpens.remove(open.id) }
    }

    /** Forget a terminal's sink (its tab went away); output for it is dropped. */
    fun releaseTerminal(sink: TerminalSink) {
        terminalsById.entries.removeIf { it.value === sink }
    }

    /** Send a binary terminal frame; false when there is no socket to put it on. */
    fun sendBinary(frame: ByteArray): Boolean = socket?.send(frame.toByteString()) ?: false

    // Release, close and the connection's finally block can race. A singleton values.toList()
    // can lose its only element between size and next(). Only the remover notifies the sink.
    private fun dropTerminals() {
        terminalsById.entries.forEach { (id, sink) ->
            if (terminalsById.remove(id, sink)) sink.onConnectionLost()
        }
    }

    private fun dropWatches() {
        watchOpens.clear()
        watchesById.entries.forEach { (id, sink) ->
            if (watchesById.remove(id, sink)) sink.onConnectionLost()
        }
    }

    private fun enqueueIncoming(webSocket: WebSocket, frame: Incoming, ended: CompletableDeferred<Throwable>) {
        if (closed || ended.isCompleted || (socket != null && webSocket !== socket)) return
        val result = incoming.trySend(frame)
        if (result.isSuccess || result.isClosed) return
        // Never grow memory without limit or silently drop raw wire frames; fault the socket so watches and feeds resync.
        val error = ClientException("incoming_overflow", "Incoming socket buffer overflowed")
        ended.complete(error)
        if (webSocket === socket) failPending(error)
        webSocket.close(1008, "Incoming buffer overflow")
        webSocket.cancel()
    }

    /** The receiver installs and emits the snapshot before fulfilling this read. Do not decode it again here. */
    internal suspend fun refreshLiveBoard(projectId: String) {
        readLiveBoard(socket ?: throw ClientException("disconnected", "No socket"), projectId)
    }

    private suspend fun readLiveBoard(active: WebSocket, projectId: String) {
        val request = BoardGetRequest(projectId = projectId)
        exchangeOn(active, request.id, wireJson.encodeToJsonElement(BoardGetRequest.serializer(), request).jsonObject)
    }

    private fun recoverBoard(active: WebSocket, projectId: String, recoveries: MutableSet<String>) {
        if (!recoveries.add(projectId)) return
        scope.launch {
            try {
                readLiveBoard(active, projectId)
            } catch (error: CancellationException) { throw error }
            catch (_: Exception) { /* The next delta or reconnect retries. */ }
            finally { recoveries.remove(projectId) }
        }
    }

    private suspend fun exchangeOn(active: WebSocket, id: String, request: JsonObject, allowBeforeReady: Boolean = false, expectedType: String? = null, timeoutMs: Long = requestTimeoutMs): JsonObject {
        if (closed || active !== socket) throw ClientException("disconnected", "Socket is no longer connected")
        if (!allowBeforeReady && state.value.status != ConnectionStatus.Ready) throw ClientException("not_ready", "Backend is not connected")
        val reply = CompletableDeferred<JsonObject>()
        check(pending.putIfAbsent(id, reply) == null) { "Duplicate in-flight request ID" }
        try {
            if (!active.send(request.toString())) throw ClientException("disconnected", "Socket refused request")
            val raw = transportTimeout("Response to ${request["type"]}", timeoutMs) { reply.await() }
            if (raw["type"]?.jsonPrimitive?.content == "error") {
                val error = wireJson.decodeFromJsonElement(ErrorResponse.serializer(), raw).error
                throw ClientException(error.code, error.message, error.data)
            }
            if (raw["type"] != (expectedType?.let(::JsonPrimitive) ?: request["type"])) throw ClientException("invalid_response", "Response type does not match request")
            return raw
        } finally { pending.remove(id, reply) }
    }

    private suspend fun <T> transportTimeout(label: String, timeoutMs: Long = requestTimeoutMs, block: suspend () -> T): T = try {
        withTimeout(timeoutMs) { block() }
    } catch (error: TimeoutCancellationException) {
        // An enclosing caller/lifecycle timeout is real cancellation, not a retryable transport fault.
        currentCoroutineContext().ensureActive()
        throw ClientException("timeout", "$label timed out after ${timeoutMs}ms")
    }

    @Synchronized private fun publishState(next: ConnectionState) {
        if (!closed) mutableState.value = next
        if (!next.adminAvailable) mutableAdminRequests.value = emptyList()
    }

    private fun failPending(error: Throwable) {
        pending.entries.forEach { (id, reply) -> if (pending.remove(id, reply)) reply.completeExceptionally(error) }
    }

    @Synchronized override fun close() {
        closed = true
        mutableAdminRequests.value = emptyList()
        mutableState.value = ConnectionState(ConnectionStatus.Closed)
        socket?.close(1000, "Client closed")
        socket?.cancel(); socket = null
        failPending(ClientException("closed", "Client closed"))
        dropTerminals()
        dropWatches()
        connecting?.cancel()
        incoming.close()
        scope.cancel()
        // The HTTP client can be shared by several backends; its pool is not ours to shut down.
    }
}
