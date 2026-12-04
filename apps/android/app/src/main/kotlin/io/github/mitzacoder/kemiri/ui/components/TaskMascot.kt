package io.github.mitzacoder.kemiri.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.drawscope.*
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import io.github.mitzacoder.kemiri.R
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/** One budget across list, header and project drawer. Finished nudges release their slot. */
internal class TaskMascotMotionBudget {
    private val candidates = mutableStateListOf<Any>()
    private val arrivals = mutableMapOf<String, String>()
    fun register(token: Any) { if (token !in candidates) candidates.add(token) }
    fun release(token: Any) { candidates.remove(token) }
    fun permits(token: Any): Boolean = candidates.indexOf(token) in 0 until 12
    fun hasArrived(id: String, stamp: String) = arrivals[id] == stamp
    fun arrived(id: String, stamp: String) { arrivals[id] = stamp }
    fun forget(id: String) { arrivals.remove(id) }
}

internal val LocalTaskMascots = compositionLocalOf { true }
internal val LocalTaskMascotSurfaceVisible = compositionLocalOf { true }
internal val LocalTaskMascotListScrolling = compositionLocalOf<State<Boolean>?> { null }
internal val LocalTaskMascotBudget = compositionLocalOf<TaskMascotMotionBudget?> { null }
private val LocalTaskMascotMotionEnabled = compositionLocalOf { false }
internal val LocalTaskMascotProject = compositionLocalOf { "" }

@Composable
internal fun ProvideTaskMascots(enabled: Boolean, content: @Composable () -> Unit) {
    val budget = remember { TaskMascotMotionBudget() }
    val reduced = rememberAgentReducedMotion()
    val lifecycleState by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    CompositionLocalProvider(
        LocalTaskMascots provides enabled,
        LocalTaskMascotBudget provides budget,
        LocalTaskMascotMotionEnabled provides (enabled && !reduced && lifecycleState.isAtLeast(Lifecycle.State.STARTED)),
        content = content,
    )
}

internal fun TaskMascotKind.loopsInList() = this == TaskMascotKind.Working || this == TaskMascotKind.Clarifying

// The shared answer and steps tracks have a long resting interval. Play just the final nudge once.
internal fun TaskMascotKind.arrivalOffsetMs() = when (this) {
    TaskMascotKind.AnswerNeeded -> 3300L
    TaskMascotKind.StepsNeeded -> 4000L
    else -> 0L
}

internal fun mascotMotionPhase(id: String, durationMs: Long): Long {
    var hash = 2166136261L
    var index = 0
    // Match JS for-of + charCodeAt(0), including supplementary Unicode identifiers.
    while (index < id.length) {
        val char = id[index]
        hash = ((hash xor char.code.toLong()) * 16777619L) and 0xffffffffL
        index += if (char.isHighSurrogate() && index + 1 < id.length && id[index + 1].isLowSurrogate()) 2 else 1
    }
    return hash % durationMs.coerceAtLeast(1L)
}

/** Draw the generated vector pieces in one canvas; frame-clock reads invalidate drawing, not list layout. */
@Composable
internal fun TaskMascot(
    kind: TaskMascotKind, identity: String, arrival: String, size: Dp = 24.dp,
    motionAllowed: Boolean = true, decorative: Boolean = false,
) {
    val picture = remember(kind) { taskMascotPicture(kind) }
    val budget = LocalTaskMascotBudget.current
    val window = LocalWindowInfo.current
    val enabled = motionAllowed && LocalTaskMascotMotionEnabled.current && LocalTaskMascotSurfaceVisible.current && window.isWindowFocused
    var visible by remember { mutableStateOf(false) }
    val loops = kind.loopsInList()
    val token = remember(identity, kind, arrival) { Any() }
    var finished by remember(token) { mutableStateOf(!loops && budget?.hasArrived(identity, arrival) == true) }
    // A moving list already supplies motion. Leave its rendering budget to scrolling.
    val scrolling = LocalTaskMascotListScrolling.current?.value == true
    val eligible = enabled && visible && !finished && !scrolling && (loops || (!picture.quietRow && picture.durationMs > 0))
    DisposableEffect(budget, token, eligible) {
        if (eligible) budget?.register(token)
        onDispose { budget?.release(token) }
    }
    val permitted = eligible && budget?.permits(token) == true
    var elapsed by remember(token) { mutableLongStateOf(0L) }
    val phase = remember(identity, picture.durationMs) { mascotMotionPhase(identity, picture.durationMs) }
    LaunchedEffect(token, permitted) {
        elapsed = 0L
        if (!permitted) return@LaunchedEffect
        if (!loops) {
            if (budget.hasArrived(identity, arrival)) { finished = true; return@LaunchedEffect }
            budget.arrived(identity, arrival)
        }
        var start = 0L
        try {
            while (true) {
                withFrameNanos { now ->
                    if (start == 0L) start = now
                    elapsed = (now - start) / 1_000_000
                }
                if (!loops && elapsed >= picture.durationMs - kind.arrivalOffsetMs()) break
            }
        } finally {
            if (!loops) finished = true
            elapsed = 0L
        }
    }
    val leaf = painterResource(R.drawable.ic_mascot_leaf)
    val body = painterResource(R.drawable.ic_mascot_body)
    val left = painterResource(picture.leftEye)
    val right = painterResource(picture.rightEye)
    val mouth = painterResource(picture.mouth)
    val props = if (kind == TaskMascotKind.Working) workingMascotProps(size >= 40.dp) else null
    val badge = picture.badge?.let { painterResource(it) }
    val outline = if (picture.outline) painterResource(R.drawable.ic_mascot_outline) else null
    val saturation = remember(picture.saturation) {
        if (picture.saturation < 1f) ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(picture.saturation) }) else null
    }
    val colors = Jarvis.colors
    val badgeColor = when (picture.badgeTone) {
        "accent-2" -> colors.accent2
        "danger" -> colors.danger
        "success" -> colors.success
        "fg-muted" -> colors.fgMuted
        "fg-subtle" -> colors.fgSubtle
        else -> colors.warning
    }
    Canvas(Modifier.size(size).graphicsLayer().semantics { if (!decorative) contentDescription = picture.label }.onGloballyPositioned {
        val bounds = it.boundsInWindow()
        visible = bounds.width > 0f && bounds.height > 0f
    }) {
        val canvasSize = this.size
        val pose = taskMascotPose(kind, elapsed + if (loops) phase else kind.arrivalOffsetMs(), permitted, small = size <= 32.dp)
        val unit = this.size.width / 780f
        fun pivot(x: Float, y: Float) = Offset((x - 122f) * unit, (y - 115f) * unit)
        if (outline != null) {
            with(outline) { draw(canvasSize, alpha = pose.opacity, colorFilter = ColorFilter.tint(colors.fgSubtle)) }
        } else withTransform({
            translate(top = pose.y * unit)
            rotate(pose.rotation, pivot(512f, 850f))
            scale(pose.scaleX, pose.scaleY, pivot(512f, 850f))
        }) {
            rotate(pose.leaf, pivot(523f, 380f)) { with(leaf) { draw(canvasSize, alpha = pose.opacity, colorFilter = saturation) } }
            with(body) { draw(canvasSize, alpha = pose.opacity, colorFilter = saturation) }
            translate(pose.gazeX * unit, pose.gazeY * unit) {
                scale(pose.eyeX, pose.blink, pivot(422f, 592f)) { with(left) { draw(canvasSize, alpha = pose.opacity, colorFilter = saturation) } }
                scale(pose.eyeX, pose.blink, pivot(602f, 592f)) { with(right) { draw(canvasSize, alpha = pose.opacity, colorFilter = saturation) } }
            }
            scale(pose.mouthX, pose.mouthY, pivot(512f, 645f)) { with(mouth) { draw(canvasSize, alpha = pose.opacity, colorFilter = saturation) } }
        }
        props?.draw(this, pose)
        if (badge != null) {
            val center = pivot(718f, 711f)
            drawCircle(colors.bg, 180f * unit, center)
            drawCircle(badgeColor, 160f * unit, center)
            val side = 256f * unit
            translate(center.x - side / 2, center.y - side / 2) {
                with(badge) { draw(Size(side, side), colorFilter = ColorFilter.tint(colors.bg)) }
            }
        }
    }
}
