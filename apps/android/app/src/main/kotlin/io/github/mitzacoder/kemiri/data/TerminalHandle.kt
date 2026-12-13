package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.protocol.*
import kotlin.math.pow
import kotlin.math.roundToLong
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * A terminal attached through the client: one zellij session on the backend, its output as bytes, its input as bytes.
 * The port of `packages/client/src/terminal.ts` (`TerminalSession`).
 *
 * The handle outlives the socket. When the connection drops it goes to [TerminalStatus.Reconnecting], and once the client
 * is ready again it attaches the same session by name; zellij repaints it, and the consumer is told to reset its screen
 * before the first new output. A session that ended (the shell exited, the session was killed) is [TerminalStatus.Ended]
 * and is not reopened by itself.
 *
 * The consumer calls [processed] with the bytes it has rendered; that is what the server paces on.
 */
enum class TerminalStatus {
    /** The first attach is under way. */
    Attaching,
    Attached,
    /** The connection dropped (or the server restarted); the same session is attached again when it is back. */
    Reconnecting,
    /** The session ended: the shell exited, it was detached from inside, or it was killed. */
    Ended,
    /** It cannot be attached (no zellij, a limit, a bad folder, or repeated attach failures); [TerminalState.error] says why. */
    Failed,
    /** Closed by this client; the session keeps running on the backend. */
    Detached,
}

data class TerminalState(
    val status: TerminalStatus = TerminalStatus.Attaching,
    /** The session's name once it is known (a new session is named by the backend). */
    val session: String? = null,
    /** Whether the last attach created the session (false: it was already there). */
    val created: Boolean? = null,
    val error: String? = null,
    val errorCode: String? = null,
    /** True when [status] is [TerminalStatus.Failed] after a transient attach failure and [TerminalHandle.retry] can try again. */
    val retryable: Boolean = false,
    /** Why it ended, when [status] is [TerminalStatus.Ended]: `exited`, `killed` or `error`. */
    val endedReason: String? = null,
    val exitCode: Long? = null,
)

/** Where a terminal's output goes. Called on the client's reader thread, in order. */
interface TerminalConsumer {
    fun output(bytes: ByteArray)
    /** Clear the screen: the next output repaints it. */
    fun reset()
}

/** Errors that will not get better by trying again when the socket comes back. */
internal val TERMINAL_FINAL_CODES = setOf(
    "terminal_unavailable", "terminal_limit", "invalid_path", "unknown_request", "bad_request",
    "permission_denied", "auth_required", "auth_invalid", "auth_revoked",
)
internal const val DEFAULT_ATTACH_RETRIES = 2
internal fun defaultAttachRetryDelay(attempt: Int, random: Double = Math.random()): Long {
    val base = minOf(4_000.0, 500.0 * 2.0.pow(attempt.coerceAtLeast(0).coerceAtMost(30)))
    return (base * (0.8 + random.coerceIn(0.0, 1.0) * 0.4)).roundToLong()
}
private const val ACK_BATCH_BYTES = 16 * 1024
private const val ACK_DELAY_MS = 25L

class TerminalHandle(
    private val client: HarnessClient,
    private val scope: CoroutineScope,
    private val output: TerminalConsumer,
    session: String?,
    private val prefix: String?,
    private val cwd: String?,
    cols: Int,
    rows: Int,
    private val maxAttachRetries: Int = DEFAULT_ATTACH_RETRIES,
    private val attachRetryDelay: (Int) -> Long = ::defaultAttachRetryDelay,
) : TerminalSink {
    private val lock = Any()
    private val mutableState = MutableStateFlow(TerminalState(TerminalStatus.Attaching, session))
    val state: StateFlow<TerminalState> = mutableState.asStateFlow()
    private var terminalId: Long? = null
    private var session: String? = session
    private var cols = cols
    private var rows = rows
    private var attached = false
    private var hadAttached = false
    private var attaching = false
    /** The socket closed while an open was in flight: the answer, if it still arrives, names a terminal that is gone. */
    private var lostDuringAttach = false
    private var stopped = false
    /** The next output repaints the whole screen: tell the consumer before it. Set when a session is attached again. */
    private var resetBeforeOutput = false
    private var retryAttempt = 0
    private var retryJob: Job? = null
    private var unacked = 0L
    private var ackTimer: Job? = null
    private var watching: Job? = null

    /** Begin attaching, and keep the session attached across reconnects. */
    fun start() {
        watching = scope.launch {
            client.state.collect { connection ->
                if (connection.status == ConnectionStatus.Ready) {
                    val shouldAttach = synchronized(lock) {
                        if (stopped || mutableState.value.status == TerminalStatus.Failed) false
                        else {
                            clearRetryLocked()
                            retryAttempt = 0
                            !attached && !attaching
                        }
                    }
                    if (shouldAttach) launchAttach()
                } else {
                    connectionLost()
                }
            }
        }
    }

    /** Try attaching again after a retryable failure. */
    fun retry() {
        val shouldAttach = synchronized(lock) {
            if (stopped || attached || attaching) return
            val current = mutableState.value
            if (current.status != TerminalStatus.Failed || !current.retryable) return
            clearRetryLocked()
            retryAttempt = 0
            mutableState.value = TerminalState(
                status = if (hadAttached) TerminalStatus.Reconnecting else TerminalStatus.Attaching,
                session = session,
            )
            client.state.value.status == ConnectionStatus.Ready
        }
        if (shouldAttach) launchAttach()
    }

    /** Type into the terminal. False when it is not attached (what was typed is not kept). */
    fun write(data: ByteArray, offset: Int = 0, count: Int = data.size - offset): Boolean {
        val id = synchronized(lock) { if (attached) terminalId else null } ?: return false
        var position = offset
        val end = offset + count
        while (position < end) {
            val length = minOf(TERMINAL_MAX_INPUT_BYTES, end - position)
            if (!client.sendBinary(encodeTerminalFrame(TERMINAL_FRAME_INPUT, id, data, position, length))) return false
            position += length
        }
        return true
    }

    /** Tell the backend the terminal's size changed. Remembered for the next attach. */
    fun resize(cols: Int, rows: Int) {
        val id = synchronized(lock) {
            if (cols == this.cols && rows == this.rows) return
            this.cols = cols
            this.rows = rows
            if (attached) terminalId else null
        } ?: return
        scope.launch { runCatching { client.request(TerminalResizeRequest(terminalId = id, cols = cols.toLong(), rows = rows.toLong())) } }
    }

    /** The consumer has rendered [bytes] of output. */
    fun processed(bytes: Int) {
        val flushNow = synchronized(lock) {
            unacked += bytes
            if (unacked >= ACK_BATCH_BYTES) true
            else {
                if (ackTimer == null) ackTimer = scope.launch { delay(ACK_DELAY_MS); flushAck() }
                false
            }
        }
        if (flushNow) flushAck()
    }

    /** Stop this client's attachment. The session keeps running on the backend and can be attached again. */
    fun detach() {
        val id: Long?
        synchronized(lock) {
            if (stopped) return
            stopped = true
            id = terminalId
            terminalId = null
            attached = false
            clearRetryLocked()
            clearAck()
        }
        watching?.cancel()
        client.releaseTerminal(this)
        mutableState.value = mutableState.value.copy(status = TerminalStatus.Detached)
        if (id != null) scope.launch { runCatching { client.request(TerminalCloseRequest(terminalId = id)) } }
    }

    // --- called by the client --------------------------------------------------------------------------------------

    override fun onOutput(bytes: ByteArray) {
        val reset = synchronized(lock) {
            if (stopped) return
            resetBeforeOutput.also { resetBeforeOutput = false }
        }
        if (reset) output.reset()
        output.output(bytes)
    }

    override fun onResync() { if (!synchronized(lock) { stopped }) output.reset() }

    override fun onClosed(event: TerminalClosedEvent) {
        synchronized(lock) {
            if (stopped) return
            attached = false
            terminalId = null
            clearRetryLocked()
            clearAck()
            stopped = true
        }
        watching?.cancel()
        client.releaseTerminal(this)
        mutableState.value = TerminalState(
            TerminalStatus.Ended, session = session, endedReason = event.reason, exitCode = event.exitCode, error = event.message,
        )
    }

    override fun onConnectionLost() = connectionLost()

    // --- internals -------------------------------------------------------------------------------------------------

    private fun launchAttach() {
        scope.launch { attach() }
    }

    private suspend fun attach() {
        val request: TerminalOpenRequest
        val reattach: Boolean
        synchronized(lock) {
            if (attaching || attached || stopped || mutableState.value.status == TerminalStatus.Failed) return
            attaching = true
            lostDuringAttach = false
            reattach = session != null && (hadAttached || mutableState.value.status == TerminalStatus.Reconnecting)
            request = TerminalOpenRequest(
                session = session,
                prefix = if (session == null) prefix else null,
                cwd = cwd,
                cols = cols.toLong(),
                rows = rows.toLong(),
            )
            // Set before the answer: the first frames can arrive on the reader thread right behind it.
            if (reattach) resetBeforeOutput = true
        }
        try {
            val response = client.openTerminal(this, request)
            val detachedMeanwhile = synchronized(lock) {
                if (stopped) true
                else if (lostDuringAttach) throw ClientException("disconnected", "Connection lost while attaching")
                else {
                    terminalId = response.terminalId
                    session = response.session
                    attached = true
                    hadAttached = true
                    unacked = 0
                    retryAttempt = 0
                    clearRetryLocked()
                    false
                }
            }
            if (detachedMeanwhile) {
                // Detached while the open was in flight: let the backend drop it again.
                client.releaseTerminal(this)
                runCatching { client.request(TerminalCloseRequest(terminalId = response.terminalId)) }
                return
            }
            mutableState.value = TerminalState(TerminalStatus.Attached, session = response.session, created = response.created)
            val (wantedCols, wantedRows) = synchronized(lock) { cols to rows }
            // The size may have changed while it was away.
            if (response.cols != wantedCols.toLong() || response.rows != wantedRows.toLong()) {
                runCatching { client.request(TerminalResizeRequest(terminalId = response.terminalId, cols = wantedCols.toLong(), rows = wantedRows.toLong())) }
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            val code = (error as? ClientException)?.code
            val message = error.message ?: error.toString()
            if (code != null && code in TERMINAL_FINAL_CODES) {
                val gone = synchronized(lock) {
                    clearRetryLocked()
                    (stopped).also { stopped = true }
                }
                if (!gone) {
                    watching?.cancel()
                    client.releaseTerminal(this)
                    mutableState.value = TerminalState(
                        TerminalStatus.Failed, session = session, error = message, errorCode = code, retryable = false,
                    )
                }
            } else if (code == "closed") {
                synchronized(lock) {
                    clearRetryLocked()
                    retryAttempt = 0
                }
            } else {
                var scheduleDelay: Long? = null
                var nextState: TerminalState? = null
                synchronized(lock) {
                    if (!stopped && !lostDuringAttach && client.state.value.status == ConnectionStatus.Ready) {
                        if (retryAttempt < maxAttachRetries) {
                            scheduleDelay = attachRetryDelay(retryAttempt++)
                            nextState = TerminalState(
                                status = if (hadAttached) TerminalStatus.Reconnecting else TerminalStatus.Attaching,
                                session = session,
                                error = message,
                                errorCode = code,
                            )
                        } else {
                            nextState = TerminalState(
                                status = TerminalStatus.Failed,
                                session = session,
                                error = message,
                                errorCode = code,
                                retryable = true,
                            )
                        }
                    }
                }
                nextState?.let { mutableState.value = it }
                scheduleDelay?.let { waitMs ->
                    synchronized(lock) {
                        if (!stopped && retryJob == null) {
                            retryJob = scope.launch {
                                delay(waitMs)
                                synchronized(lock) { retryJob = null }
                                if (client.state.value.status == ConnectionStatus.Ready) launchAttach()
                            }
                        }
                    }
                }
            }
        } finally {
            val retryNow = synchronized(lock) {
                attaching = false
                val lost = lostDuringAttach
                lostDuringAttach = false
                if (lost && !stopped && !attached && retryJob == null &&
                    mutableState.value.status != TerminalStatus.Failed &&
                    client.state.value.status == ConnectionStatus.Ready
                ) {
                    retryAttempt = 0
                    true
                } else false
            }
            if (retryNow) launchAttach()
        }
    }

    private fun connectionLost() {
        var markReconnecting = false
        synchronized(lock) {
            val hadRetry = retryJob != null
            clearRetryLocked()
            retryAttempt = 0
            if (stopped || (!attached && !attaching && !hadRetry)) return
            if (attaching) lostDuringAttach = true
            attached = false
            terminalId = null
            clearAck()
            unacked = 0
            // What zellij draws after the next attach replaces the screen, whether or not this handle noticed in time.
            if (session != null) resetBeforeOutput = true
            markReconnecting = mutableState.value.status != TerminalStatus.Failed
        }
        if (markReconnecting) {
            mutableState.value = TerminalState(status = TerminalStatus.Reconnecting, session = session)
        }
    }

    private fun clearRetryLocked() {
        retryJob?.cancel()
        retryJob = null
    }

    private fun flushAck() {
        val frame: ByteArray
        synchronized(lock) {
            clearAck()
            val id = terminalId
            if (unacked <= 0 || id == null) return
            frame = encodeTerminalAck(id, unacked)
            unacked = 0
        }
        client.sendBinary(frame)
    }

    private fun clearAck() {
        ackTimer?.cancel()
        ackTimer = null
    }
}
