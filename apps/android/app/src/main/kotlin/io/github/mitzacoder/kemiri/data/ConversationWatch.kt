package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.core.*
import io.github.mitzacoder.kemiri.protocol.*
import java.io.Closeable
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.*

data class ConversationTarget(val projectId: String, val threadId: String? = null, val workerId: String? = null)
/** Resuming: a parked chat is back on screen with its kept transcript while the newer entries are on their way. */
enum class WatchStatus { Connecting, Live, Resuming, Reconnecting, Ended, Stopped }
data class WatchState(
    val status: WatchStatus = WatchStatus.Connecting,
    val view: ConversationView? = null,
    val entries: List<EntryRecord> = emptyList(),
    val canLoadEarlier: Boolean = false,
    val loadingEarlier: Boolean = false,
    val earlierError: String? = null,
    val error: String? = null,
)

private const val DEFAULT_WATCH_BUFFER_CAPACITY = 256
private class WatchBufferOverflowException : Exception("Live conversation buffer overflowed")

/** Retains paged history across bounded window updates/reconnects, just like packages/client/watch.ts. */
class ConversationWatch(
    val client: HarnessClient,
    val target: ConversationTarget,
    private val min: Long = 50,
    private val max: Long = 100,
    dispatcher: CoroutineDispatcher = Dispatchers.Default,
    private val watchBufferCapacity: Int = DEFAULT_WATCH_BUFFER_CAPACITY,
) : Closeable {
    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val mutex = Mutex()
    private val mutableState = MutableStateFlow(WatchState())
    val state: StateFlow<WatchState> = mutableState.asStateFlow()
    private var watchId: String? = null
    private var releaseWatch: (() -> Unit)? = null
    private var attachment: Job? = null
    private var watchConsumer: Job? = null
    private var watchEvents: Channel<ProtocolEvent>? = null
    private var rawView: JsonElement? = null
    private var cursor: Map<String, JsonElement>? = null
    private var initializedEarlier = false
    private var hasMore = false
    private var attaching = false
    private var generation = 0
    private var attachedGeneration = -1
    private var stopped = false
    @Volatile private var wanted = true
    private var paused = false
    private var retryAttempt = 0
    private var retry: Job? = null

    init {
        require(min > 0 && max >= min)
        scope.launch {
            client.state.collect { connection ->
                mutex.withLock {
                    if (stopped) return@withLock
                    if (paused) return@withLock
                    if (connection.status == ConnectionStatus.Ready) {
                        if (attachedGeneration != connection.generation) {
                            // Even if Reconnecting conflated away between Ready(gen) and Ready(gen+1), re-attach cleanly.
                            resetAttachment(clearRetry = true)
                            if (state.value.status != WatchStatus.Ended) attach(connection.generation)
                        }
                    } else {
                        resetAttachment(clearRetry = true)
                        if (state.value.status == WatchStatus.Live || state.value.status == WatchStatus.Resuming) mutableState.value = state.value.copy(status = WatchStatus.Reconnecting)
                    }
                }
            }
        }
    }

    /** Releases the server's watch but keeps the transcript, so a hidden project costs no traffic. [resume] continues it. */
    fun pause() { wanted = false; applyWanted() }

    /** Shows the kept transcript at once and asks the server only for what came after it. */
    fun resume() { wanted = true; applyWanted() }

    // Launched calls may overtake each other; each one applies the latest wish.
    private fun applyWanted() {
        scope.launch {
            mutex.withLock {
                if (stopped || paused != wanted) return@withLock
                paused = !wanted
                if (paused) {
                    val release = releaseWatch
                    resetAttachment(clearRetry = true)
                    release?.invoke()
                    rawView = null
                } else if (state.value.status != WatchStatus.Ended) {
                    val connection = client.state.value
                    val ready = connection.status == ConnectionStatus.Ready
                    if (state.value.view != null) mutableState.value = state.value.copy(status = if (ready) WatchStatus.Resuming else WatchStatus.Reconnecting, error = null)
                    if (ready) attach(connection.generation)
                }
            }
        }
    }

    /** Must hold mutex. */
    private fun resetAttachment(clearRetry: Boolean) {
        generation++
        attachedGeneration = -1
        watchId = null
        releaseWatch = null
        attaching = false
        val previousConsumer = watchConsumer
        watchConsumer = null
        previousConsumer?.cancel()
        watchEvents?.close(); watchEvents = null
        if (clearRetry) {
            retry?.cancel(); retry = null
            retryAttempt = 0
        }
    }

    /** Must hold mutex; network work runs outside it. */
    private fun attach(socketGeneration: Int) {
        val current = client.state.value
        if (stopped || attaching || watchId != null || current.status != ConnectionStatus.Ready || current.generation != socketGeneration) return
        attaching = true
        attachedGeneration = socketGeneration
        val token = generation
        val from = state.value.view?.entries?.lastOrNull()?.id // NOT oldest merged/page entry, not a revision.
        if (state.value.status != WatchStatus.Resuming) mutableState.value = state.value.copy(status = if (from == null) WatchStatus.Connecting else WatchStatus.Reconnecting)
        val events = Channel<ProtocolEvent>(watchBufferCapacity)
        val sink = object : WatchSink {
            override fun onEvent(event: ProtocolEvent) {
                val result = events.trySend(event)
                if (!result.isSuccess && !result.isClosed) {
                    events.close(WatchBufferOverflowException())
                }
            }
            override fun onConnectionLost() {
                events.close()
            }
        }
        attachment = scope.launch {
            try {
                val attached = client.attachWatch(
                    ConversationWatchRequest(projectId = target.projectId, threadId = target.threadId, workerId = target.workerId, from = from, min = min, max = max),
                    sink = sink,
                )
                val response = attached.response
                mutex.withLock {
                    if (stopped || token != generation || client.state.value.generation != socketGeneration) {
                        attached.release()
                        events.close()
                        return@withLock
                    }
                    watchId = response.watchId
                    watchEvents = events
                    releaseWatch = { events.close(); attached.release() }
                    rawView = attached.rawView
                    // After a long absence the server answers with its newest entries instead of everything since `from`.
                    // Joining those to the kept ones would hide the entries between them, so start again from the new window.
                    val gap = from != null && response.view.entries.firstOrNull()?.let { it.id > from } == true
                    if (gap) initializedEarlier = false
                    val kept = if (gap) emptyList() else state.value.entries
                    if (!initializedEarlier) { initializedEarlier = true; hasMore = response.view.before != null }
                    cursor = null
                    mutableState.value = state.value.copy(status = WatchStatus.Live, view = response.view, entries = mergeEntries(kept, response.view.entries), canLoadEarlier = hasMore, error = null)
                    attaching = false
                    retryAttempt = 0
                    retry?.cancel(); retry = null
                    var overflowed = false
                    while (watchId == response.watchId) {
                        val queued = events.tryReceive()
                        val event = queued.getOrNull()
                        if (event != null) {
                            accept(event)
                        } else {
                            if (queued.exceptionOrNull() is WatchBufferOverflowException) overflowed = true
                            break
                        }
                    }
                    if (overflowed && watchId == response.watchId) {
                        recover("Live conversation fell behind")
                    } else if (watchId == response.watchId) {
                        watchConsumer = scope.launch {
                            try {
                                for (event in events) {
                                    mutex.withLock {
                                        if (stopped || token != generation) return@launch
                                        accept(event)
                                    }
                                }
                            } catch (_: WatchBufferOverflowException) {
                                mutex.withLock {
                                    if (!stopped && token == generation && watchId == response.watchId) {
                                        recover("Live conversation fell behind")
                                    }
                                }
                            }
                        }
                    }
                }
            } catch (error: Exception) {
                events.close()
                if (error is CancellationException) throw error
                mutex.withLock {
                    if (stopped || token != generation) return@withLock
                    attaching = false
                    if (isPermanentWatchError((error as? ClientException)?.code)) {
                        retry?.cancel(); retry = null
                        mutableState.value = state.value.copy(status = WatchStatus.Ended, error = error.message)
                    } else recover(error.message)
                }
            }
        }
    }

    private fun accept(event: ProtocolEvent) {
        when (event) {
            is ConversationViewEvent -> if (event.watchId == watchId) {
                try {
                    val previousRaw = rawView ?: return
                    val previousState = state.value
                    val nextRaw = applyChord(previousRaw, event.ops.map { it.jsonArray })
                    val next = decodeUpdatedView(previousRaw, previousState.view, nextRaw)
                    rawView = nextRaw
                    val entries = if (next.entries === previousState.view?.entries) previousState.entries
                        else mergeEntries(previousState.entries, next.entries)
                    mutableState.value = previousState.copy(view = next, entries = entries, error = null)
                } catch (error: Exception) { recover("Could not apply view update: ${error.message}") }
            }
            is ConversationWatchEndedEvent -> if (event.watchId == watchId) recover(event.message ?: "Watch ended (${event.reason})")
            else -> Unit
        }
    }

    private fun recover(message: String?) {
        releaseWatch?.invoke(); releaseWatch = null; watchId = null; attaching = false
        val previousConsumer = watchConsumer
        watchConsumer = null
        previousConsumer?.cancel()
        watchEvents?.close(); watchEvents = null
        mutableState.value = state.value.copy(status = WatchStatus.Reconnecting, error = message)
        if (stopped || retry?.isActive == true || client.state.value.status != ConnectionStatus.Ready) return
        val retryToken = generation
        retry = scope.launch {
            delay(reconnectDelay(retryAttempt++))
            mutex.withLock {
                retry = null
                val current = client.state.value
                if (!stopped && retryToken == generation && current.status == ConnectionStatus.Ready && state.value.status != WatchStatus.Ended) {
                    attach(current.generation)
                }
            }
        }
    }

    suspend fun loadEarlier(limit: Long = 50): Boolean {
        val request = mutex.withLock {
            if (stopped || state.value.loadingEarlier || !hasMore) return false
            mutableState.value = state.value.copy(loadingEarlier = true, canLoadEarlier = false, earlierError = null)
            ConversationPageRequest(projectId = target.projectId, threadId = target.threadId, workerId = target.workerId, limit = limit,
                before = if (cursor == null) state.value.entries.firstOrNull()?.id else null, cursor = cursor)
        }
        return try {
            val response = client.request(request)
            mutex.withLock {
                cursor = response.next
                hasMore = response.next != null && response.entries.isNotEmpty()
                mutableState.value = state.value.copy(entries = mergeEntries(state.value.entries, response.entries), earlierError = null)
            }
            response.entries.isNotEmpty()
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            mutex.withLock { cursor = null; mutableState.value = state.value.copy(earlierError = error.message ?: "Could not load earlier messages") }
            false
        } finally {
            withContext(NonCancellable) {
                mutex.withLock { mutableState.value = state.value.copy(loadingEarlier = false, canLoadEarlier = hasMore && !stopped) }
            }
        }
    }

    override fun close() {
        scope.launch {
            val pendingAttachment = mutex.withLock {
                if (stopped) return@launch
                stopped = true; generation++; attachedGeneration = -1
                retry?.cancel(); retry = null
                val previousConsumer = watchConsumer
                watchConsumer = null
                previousConsumer?.cancel()
                releaseWatch?.invoke(); releaseWatch = null; watchId = null
                watchEvents?.close(); watchEvents = null
                mutableState.value = state.value.copy(status = WatchStatus.Stopped, canLoadEarlier = false)
                attachment
            }
            // Keep the bounded request alive long enough to release a late server watch ID.
            pendingAttachment?.join()
            scope.cancel()
        }
    }
}

private fun decodeUpdatedView(previousRaw: JsonElement, previousView: ConversationView?, nextRaw: JsonElement): ConversationView {
    if (previousView != null && previousRaw is JsonObject && nextRaw is JsonObject &&
        nextRaw["entries"] === previousRaw["entries"] &&
        nextRaw["conversation"] === previousRaw["conversation"] &&
        nextRaw["keepWarm"] === previousRaw["keepWarm"] &&
        nextRaw["before"] === previousRaw["before"] &&
        nextRaw["queued"] === previousRaw["queued"]
    ) {
        val nextDocs = nextRaw["docs"]
        if (nextDocs is JsonObject) return previousView.copy(docs = nextDocs)
    }
    return wireJson.decodeFromJsonElement(ConversationView.serializer(), nextRaw)
}

/**
 * Merges [incoming] into the already-sorted [older] history without hash-map churn or re-sorting when [incoming]
 * is already strictly ascending by ID (the wire order from `conversation.watch`, `conversation.view`, and `conversation.page`).
 * Returns [older] unchanged (preserving reference identity) when [incoming] introduces no new or modified entries.
 */
internal fun mergeEntries(older: List<EntryRecord>, incoming: List<EntryRecord>): List<EntryRecord> {
    if (incoming.isEmpty()) return older
    val sorted = normalizeIncoming(incoming)
    if (older.isEmpty()) return sorted
    if (sorted.first().id > older.last().id) {
        return ArrayList<EntryRecord>(older.size + sorted.size).apply { addAll(older); addAll(sorted) }
    }
    if (sorted.last().id < older.first().id) {
        return ArrayList<EntryRecord>(sorted.size + older.size).apply { addAll(sorted); addAll(older) }
    }
    val start = lowerBound(older, sorted.first().id)
    if (!hasChanges(older, start, sorted)) return older
    val merged = ArrayList<EntryRecord>(older.size + sorted.size)
    if (start > 0) merged.addAll(older.subList(0, start))
    var oi = start
    var ii = 0
    while (oi < older.size && ii < sorted.size) {
        val existing = older[oi]
        val next = sorted[ii]
        when {
            existing.id < next.id -> { merged.add(existing); oi++ }
            next.id < existing.id -> { merged.add(next); ii++ }
            else -> { merged.add(next); oi++; ii++ }
        }
    }
    if (oi < older.size) merged.addAll(older.subList(oi, older.size))
    if (ii < sorted.size) merged.addAll(sorted.subList(ii, sorted.size))
    return merged
}

private fun normalizeIncoming(incoming: List<EntryRecord>): List<EntryRecord> {
    for (i in 1 until incoming.size) {
        if (incoming[i].id <= incoming[i - 1].id) {
            return incoming.associateBy { it.id }.values.sortedBy { it.id }
        }
    }
    return incoming
}

private fun lowerBound(entries: List<EntryRecord>, targetId: Long): Int {
    var lo = 0
    var hi = entries.size
    while (lo < hi) {
        val mid = (lo + hi) ushr 1
        if (entries[mid].id < targetId) lo = mid + 1 else hi = mid
    }
    return lo
}

private fun hasChanges(older: List<EntryRecord>, start: Int, sorted: List<EntryRecord>): Boolean {
    var oi = start
    var ii = 0
    while (ii < sorted.size) {
        val next = sorted[ii]
        while (oi < older.size && older[oi].id < next.id) oi++
        if (oi < older.size && older[oi].id == next.id) {
            if (older[oi] != next) return true
            oi++
            ii++
        } else {
            return true
        }
    }
    return false
}
