package io.github.mitzacoder.kemiri.features.browser

import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.widget.OverScroller
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.*
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.input.pointer.pointerInteropFilter
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.*
import kotlin.math.*

private class Crop(val base: BrowserFrame, val transform: BrowserTransform, val start: Offset, val bitmap: ImageBitmap)

@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun BrowserCanvas(
    stream: BrowserStream, page: BrowserPage, holder: String?, driving: Boolean, input: BrowserInput,
    description: String, reset: Int, modifier: Modifier, zoomChanged: (Boolean) -> Unit, tap: (Offset, Int) -> Unit, menu: (Offset) -> Unit,
) {
    val context = LocalContext.current
    val frame = stream.frame?.takeIf { stream.matches(page) && it.fence.firstSeq == stream.boundary?.firstSeq }
    var view by remember { mutableStateOf(IntSize.Zero) }
    val size = frame?.size ?: IntSize(1,1)
    val widthFit = view.width.coerceAtLeast(1).toFloat() / size.width
    val fit = if (driving) widthFit else min(widthFit, view.height.coerceAtLeast(1).toFloat() / size.height)
    var lastTap by remember(page.pageId) { mutableStateOf(Offset.Zero) }
    // A native tray does not change the document or its hit targets. Keep the
    // horizontal scale, clipping the bottom and panning only enough to see the tap.
    var transform by remember(size, view, driving, reset, stream.boundary?.firstSeq) {
        val bottom = (view.height - size.height * fit).coerceAtMost(0f)
        val y = (view.height - (lastTap.y + 32) * fit).coerceIn(bottom,0f)
        mutableStateOf(BrowserTransform(fit, Offset(0f, y)))
    }
    LaunchedEffect(transform.scale > fit * 1.01f) { zoomChanged(transform.scale > fit * 1.01f) }
    var crop by remember { mutableStateOf<Crop?>(null) }
    LaunchedEffect(frame, transform, holder) {
        crop = null
        if (holder == null || frame == null || transform.scale <= 1f || transform.scale <= fit * 1.01f) return@LaunchedEffect
        val current = transform
        delay(160)
        val start = current.pagePoint(Offset.Zero)
        val x = start.x.toLong()
        val y = start.y.toLong()
        try {
            val bitmap = stream.sharp { token ->
                BrowserSharpRequest(tabId = input.tab, holder = holder, token = token, x = x, y = y,
                    width = min(size.width - x, ceil(view.width / current.scale + 1).toLong()),
                    height = min(size.height - y, ceil(view.height / current.scale + 1).toLong()),
                    scale = current.scale.toDouble().coerceAtMost(8.0))
            } ?: return@LaunchedEffect
            crop = Crop(frame, current, Offset(x.toFloat(), y.toFloat()), bitmap)
        } catch (_: Exception) { currentCoroutineContext().ensureActive() }
    }

    val latestTap by rememberUpdatedState(tap)
    val latestMenu by rememberUpdatedState(menu)
    val scope = rememberCoroutineScope()
    val gestures = remember(input, size, view, holder, reset, stream.boundary?.firstSeq) {
        var fling: Job? = null
        var multi = false
        var previous = 0L
        var last = Offset.Zero
        var count = 0
        val slop = android.view.ViewConfiguration.get(context).scaledDoubleTapSlop
        fun pan(center: Offset, delta: Offset, scale: Float = 1f) {
            val old = transform
            transform = old.move(center, delta, min(scale, fit * 4 / old.scale), size, view)
            val rest = (transform.origin - old.origin - delta) / old.scale
            if (holder != null && scale == 1f && rest.getDistance() > .1f) input.scroll(old.pagePoint(center), rest)
        }
        val pinch = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                pan(Offset(detector.focusX, detector.focusY), Offset.Zero, detector.scaleFactor)
                return true
            }
        }).apply { isQuickScaleEnabled = false }
        val single = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent) = true
            override fun onSingleTapUp(e: MotionEvent): Boolean {
                val point = Offset(e.x,e.y)
                val p = transform.pagePoint(point)
                if (!multi && holder != null && p.x < size.width && p.y < size.height) {
                    count = if (e.eventTime - previous < android.view.ViewConfiguration.getDoubleTapTimeout() &&
                        (last - point).getDistance() <= slop && count < 3) count + 1 else 1
                    previous = e.eventTime
                    last = point
                    lastTap = p
                    latestTap(p,count)
                }
                return true
            }
            override fun onLongPress(e: MotionEvent) {
                if (!multi && holder != null) {
                    lastTap = transform.pagePoint(Offset(e.x,e.y))
                    latestMenu(lastTap)
                }
            }
            override fun onScroll(down: MotionEvent?, e: MotionEvent, dx: Float, dy: Float): Boolean {
                if (!multi) pan(Offset(e.x,e.y), Offset(-dx,-dy))
                return true
            }
            override fun onFling(down: MotionEvent?, e: MotionEvent, vx: Float, vy: Float): Boolean {
                if (multi) return false
                val point = Offset(e.x,e.y)
                val scroll = OverScroller(context)
                scroll.fling(0,0,vx.toInt(),vy.toInt(),Int.MIN_VALUE,Int.MAX_VALUE,Int.MIN_VALUE,Int.MAX_VALUE)
                fling = scope.launch {
                    var before = Offset.Zero
                    while (scroll.computeScrollOffset()) {
                        val now = Offset(scroll.currX.toFloat(),scroll.currY.toFloat())
                        pan(point,now-before)
                        before = now
                        withFrameNanos { }
                    }
                }
                return true
            }
        }).apply { setOnDoubleTapListener(null) }
        val handle: (MotionEvent?) -> Boolean = { e ->
            if (e == null || e.actionMasked == MotionEvent.ACTION_DOWN) {
                fling?.cancel()
                multi = e == null
            }
            if (e != null) {
                if (e.pointerCount > 1) multi = true
                pinch.onTouchEvent(e)
                single.onTouchEvent(e)
            }
            true
        }
        handle
    }
    DisposableEffect(gestures) { onDispose { gestures(null) } }
    Canvas(modifier.clipToBounds().onSizeChanged { view = it }.semantics {
        contentDescription = description
        val center = Offset(view.width / 2f, view.height / 2f)
        customActions = listOf(
            CustomAccessibilityAction("Zoom in") { transform = transform.move(center, Offset.Zero, min(2f, fit * 4 / transform.scale),size,view); true },
            CustomAccessibilityAction("Fit page") { transform = BrowserTransform(fit); true }
        ) + if (holder != null) listOf(
            CustomAccessibilityAction("Scroll down") { input.scroll(transform.pagePoint(center), Offset(0f,size.height * .6f)); true },
            CustomAccessibilityAction("Scroll up") { input.scroll(transform.pagePoint(center), Offset(0f,-size.height * .6f)); true },
            CustomAccessibilityAction("Select word at center") { menu(transform.pagePoint(center)); true }
        ) else emptyList()
    }.pointerInteropFilter { gestures(it) }) {
        if (frame == null || frame !== stream.frame || !stream.matches(page)) return@Canvas
        val corner = transform.origin
        drawImage(frame.bitmap, dstOffset = IntOffset(corner.x.roundToInt(),corner.y.roundToInt()),
            dstSize = IntSize((size.width * transform.scale).roundToInt(),(size.height * transform.scale).roundToInt()))
        crop?.takeIf { it.base === frame && it.transform == transform }?.let {
            drawImage(it.bitmap, corner + it.start * transform.scale)
        }
        frame.drawn.complete(Unit)
    }
}
