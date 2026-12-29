package io.github.mitzacoder.kemiri.features.browser

import android.graphics.BitmapFactory
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.IntSize
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicInteger

internal class BrowserFrame(val size: IntSize, val bitmap: ImageBitmap, val fence: BrowserWatchStateEvent) {
    val drawn = CompletableDeferred<Unit>()
    val received = android.os.SystemClock.elapsedRealtime()
}

private val sharpToken = AtomicInteger()

/** The project has exactly one picture consumer. A stream lasts for one socket/tab,
 * even when a menu, native question or the keyboard changes the visible area. */
internal class BrowserStream(val client: HarnessClient, val tab: Long, val generation: Int) {
    var boundary by mutableStateOf<BrowserWatchStateEvent?>(null)
        private set
    var focus by mutableStateOf<BrowserPageEvent?>(null, neverEqualPolicy())
    var frame by mutableStateOf<BrowserFrame?>(null)
        private set
    var ended by mutableStateOf(false)
    private var region: CompletableDeferred<ImageBitmap>? = null
    private var token = 0

    fun matches(page: BrowserPage) = boundary?.let { it.pageId == page.pageId && it.revision == page.revision } == true
    fun live(page: BrowserPage) = matches(page) && !ended && boundary?.state == "live" &&
        frame?.let { it.fence.firstSeq == boundary?.firstSeq } == true &&
        client.state.value.let { it.generation == generation && it.status == ConnectionStatus.Ready }

    suspend fun sharp(request: (Long) -> BrowserSharpRequest): ImageBitmap? {
        val deferred = CompletableDeferred<ImageBitmap>()
        token = sharpToken.incrementAndGet()
        region = deferred
        try {
            client.request(request(token.toLong()))
            return withTimeoutOrNull(5000) { deferred.await() }
        } finally { if (region === deferred) region = null }
    }

    suspend fun watch(maxWidth: Long) {
        val frames = Channel<Pair<BrowserWatchStateEvent, ByteArray>>(Channel.UNLIMITED)
        val receive: (ByteArray) -> Unit = { bytes ->
            val fence = boundary
            if (fence != null && bytes.size > 21 && ByteBuffer.wrap(bytes).getInt(1).toUInt().toLong() == tab) {
                frames.trySend(fence to bytes)
            }
        }
        val events: (ProtocolEvent) -> Unit = { event ->
            when {
                event is BrowserPageEvent && event.tabId == tab -> focus = event
                event is BrowserWatchEndedEvent && event.tabId == tab -> ended = true
                event is BrowserWatchStateEvent && event.tabId == tab -> {
                    if (event.state == "starting" || event.state == "private") {
                        frame?.drawn?.cancel()
                        frame = null
                        region?.cancel()
                    }
                    boundary = event
                    ended = false
                }
            }
        }
        client.browserEvent = events
        client.browserPicture = receive
        try {
            client.request(BrowserWatchRequest(tabId = tab, maxWidth = maxWidth))
            for ((fence, bytes) in frames) {
                val header = ByteBuffer.wrap(bytes)
                val seq = header.getInt(5)
                val detail = bytes[0].toInt() == 19
                if (!detail && seq.toUInt().toLong() < fence.firstSeq) continue
                val image = withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(bytes, 21, bytes.size - 21)?.asImageBitmap() }
                if (boundary?.firstSeq != fence.firstSeq || boundary?.state == "private" || image == null) continue
                if (detail) {
                    if (token == seq) region?.complete(image)
                    continue
                }
                val next = BrowserFrame(IntSize(header.getShort(17).toInt(), header.getShort(19).toInt()), image, fence)
                frame = next
                // A frame arriving before its matching status stays undrawn and unacked.
                next.drawn.join()
                if (next.drawn.isCancelled || boundary?.firstSeq != fence.firstSeq) continue
                client.sendBinary(ByteBuffer.allocate(9).put(17).putInt(tab.toInt()).putInt(seq).array())
            }
        } catch (_: Exception) {
            currentCoroutineContext().ensureActive()
            ended = true
        } finally {
            if (client.browserPicture === receive) {
                client.browserPicture = null
                client.browserEvent = null
                if (client.state.value.generation == generation) withContext(NonCancellable) {
                    runCatching { client.request(BrowserUnwatchRequest(tabId = tab)) }
                }
            }
        }
    }
}
