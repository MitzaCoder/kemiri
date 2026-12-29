package io.github.mitzacoder.kemiri.features.browser

import android.graphics.BitmapFactory
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import java.nio.ByteBuffer
import kotlin.math.*

internal class BrowserInput(val tab: Long, val send: (ByteArray) -> Boolean) {
    private fun packet(kind: Byte, size: Int) = ByteBuffer.allocate(size).put(18).putInt(tab.toInt()).put(kind)
    fun tap(p: Offset, count: Int = 1) {
        for (down in listOf(true, false)) send(packet(1, 19).put(if (down) 1 else 2).put(1)
            .put(if (down) 1 else 0).put(0).put(count.toByte()).putFloat(p.x).putFloat(p.y).array())
    }
    fun scroll(p: Offset, delta: Offset) {
        send(packet(2, 23).put(0).putFloat(p.x).putFloat(p.y).putFloat(delta.x).putFloat(delta.y).array())
    }
    fun compose(text: String) {
        val bytes = text.toByteArray()
        if (bytes.size <= 1024) send(packet(5, bytes.size + 10).putShort(text.length.toShort()).putShort(text.length.toShort()).put(bytes).array())
    }
    fun text(text: String) {
        // Bound each paste by the wire limit without splitting a surrogate pair.
        var start = 0
        while (start < text.length) {
            var end = min(start + 8192, text.length)
            if (end < text.length && text[end - 1].isHighSurrogate()) end--
            val bytes = text.substring(start, end).toByteArray()
            send(packet(4, bytes.size + 6).put(bytes).array())
            start = end
        }
    }
    fun key(key: String, code: Short) {
        val name = key.toByteArray()
        for (down in listOf(true, false)) {
            val text = if (down && code.toInt() == 13) byteArrayOf(13) else byteArrayOf()
            send(packet(3, 13 + name.size * 2 + text.size).put(if (down) 0 else 1).put(0).put(0).putShort(code)
                .put(name.size.toByte()).put(name.size.toByte()).put(name).put(name).put(text).array())
        }
    }
}

private fun fitScale(page: IntSize, view: IntSize) = min(
    view.width.coerceAtLeast(1).toFloat() / page.width, view.height.coerceAtLeast(1).toFloat() / page.height,
)

internal data class BrowserTransform(val scale: Float, val origin: Offset = Offset.Zero) {
    fun pagePoint(point: Offset) = (point - origin) / scale
    fun move(center: Offset, pan: Offset, zoom: Float, page: IntSize, view: IntSize): BrowserTransform {
        val fit = fitScale(page, view)
        val next = (scale * zoom).coerceIn(fit, fit * 6)
        val corner = center + pan - pagePoint(center) * next
        return BrowserTransform(next, Offset(corner.x.coerceIn(min(0f, view.width - page.width * next), 0f),
            corner.y.coerceIn(min(0f, view.height - page.height * next), 0f)))
    }
}

private class Picture(val size: IntSize, val bitmap: ImageBitmap) {
    val drawn = CompletableDeferred<Unit>()
}
private class Detail(val base: Picture, val transform: BrowserTransform, val start: Offset, val bitmap: ImageBitmap)

@Composable
internal fun BrowserPicture(client: HarnessClient, input: BrowserInput, holder: String?, desktop: Boolean,
    modifier: Modifier, onZoom: (Float, Boolean) -> Unit, error: (String) -> Unit) {
    val tab = input.tab
    var picture by remember { mutableStateOf<Picture?>(null) }
    var view by remember { mutableStateOf(IntSize.Zero) }
    var token by remember { mutableIntStateOf(0) }
    var region by remember { mutableStateOf<CompletableDeferred<ImageBitmap>?>(null) }
    val base = picture
    val page = base?.size ?: IntSize(1, 1)
    val fit = fitScale(page, view)
    var transform by remember(page, view, desktop) { mutableStateOf(BrowserTransform(fit)) }
    var detail by remember { mutableStateOf<Detail?>(null) }
    val sharp = detail?.takeIf { it.base === base && it.transform == transform }
    val zoom = transform.scale / fit
    // A tall desktop page at full width misses the tap budget on mobile data. When
    // magnified, stream a lighter preview and let the sharp crop supply the detail.
    val streamWidth = if (desktop && zoom > 1.01f) 512L else view.width.toLong().coerceIn(160, 3840)
    LaunchedEffect(client, tab, streamWidth) {
        if (view.width == 0) return@LaunchedEffect
        // The socket reader never waits for JPEG decode. The server bounds live pictures in flight.
        val frames = Channel<ByteArray>(Channel.UNLIMITED)
        val receive: (ByteArray) -> Unit = { if (it.size > 21 && ByteBuffer.wrap(it).getInt(1).toUInt().toLong() == tab) frames.trySend(it) }
        client.browserPicture = receive
        try {
            client.request(BrowserWatchRequest(tabId = tab, maxWidth = streamWidth))
            for (bytes in frames) {
                val header = ByteBuffer.wrap(bytes)
                val seq = header.getInt(5)
                val size = IntSize(header.getShort(17).toInt(), header.getShort(19).toInt())
                val image = withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(bytes, 21, bytes.size - 21)?.asImageBitmap() }
                if (bytes[0].toInt() == 19) {
                    if (token == seq && image != null) region?.complete(image)
                } else {
                    if (image != null && size.width > 0 && size.height > 0) {
                        val next = Picture(size, image)
                        picture = next
                        next.drawn.await()
                    }
                    client.sendBinary(ByteBuffer.allocate(9).put(17).putInt(tab.toInt()).putInt(seq).array())
                }
            }
        } catch (e: Exception) {
            currentCoroutineContext().ensureActive()
            error("Could not watch this tab.")
        } finally {
            if (client.browserPicture === receive) {
                client.browserPicture = null
                withContext(NonCancellable) { runCatching { client.request(BrowserUnwatchRequest(tabId = tab)) } }
            }
        }
    }
    LaunchedEffect(zoom, sharp) { onZoom(zoom, sharp != null) }
    LaunchedEffect(base, transform, desktop, holder) {
        detail = null
        if (!desktop || holder == null || base == null || zoom <= 1.01f || transform.scale <= 1f) return@LaunchedEffect
        delay(160)
        val current = transform
        val start = current.pagePoint(Offset.Zero)
        val x = start.x.toLong()
        val y = start.y.toLong()
        val width = min(page.width - x, ceil(view.width / current.scale + 1).toLong())
        val height = min(page.height - y, ceil(view.height / current.scale + 1).toLong())
        val result = CompletableDeferred<ImageBitmap>()
        region = result
        token++
        try {
            client.request(BrowserSharpRequest(tabId = tab, holder = holder, token = token.toLong(), x = x, y = y,
                width = width, height = height, scale = current.scale.toDouble().coerceAtMost(8.0)))
            val bitmap = withTimeoutOrNull(5000) { result.await() } ?: return@LaunchedEffect
            detail = Detail(base, current, Offset(x.toFloat(), y.toFloat()), bitmap)
        } catch (_: Exception) { currentCoroutineContext().ensureActive() } // The live frame remains usable.
        finally { if (region === result) region = null }
    }
    var tap by remember { mutableStateOf<Offset?>(null) }
    LaunchedEffect(tap) { delay(160); tap = null }
    Canvas(modifier.clipToBounds().onSizeChanged { view = it }
        .pointerInput(page, view, holder, desktop) {
            if (holder == null || base == null) return@pointerInput
            detectTapGestures { point ->
                val p = transform.pagePoint(point)
                if (p.x in 0f..page.width.toFloat() && p.y in 0f..page.height.toFloat()) {
                    tap = point
                    input.tap(p)
                }
            }
        }.pointerInput(page, view, holder, desktop) {
            if (holder == null || base == null) return@pointerInput
            detectTransformGestures { center, pan, factor, _ ->
                val old = transform
                if (desktop) transform = old.move(center, pan, factor, page, view)
                // Pan the magnified image first. At its edge the remaining drag scrolls Chromium.
                val remainder = (transform.origin - old.origin - pan) / old.scale
                if (factor == 1f && remainder.getDistance() > .1f) input.scroll(old.pagePoint(center), remainder)
            }
        }) {
        if (base == null) return@Canvas
        val corner = transform.origin
        drawImage(base.bitmap, dstOffset = IntOffset(corner.x.roundToInt(), corner.y.roundToInt()),
            dstSize = IntSize((page.width * transform.scale).roundToInt(), (page.height * transform.scale).roundToInt()))
        if (sharp != null) {
            val start = corner + sharp.start * transform.scale
            drawImage(sharp.bitmap, start)
        }
        base.drawn.complete(Unit)
        tap?.let { drawCircle(Color(0x886491FF), 16f, it) }
    }
}
