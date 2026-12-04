package io.github.mitzacoder.kemiri.ui.components

import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.foundation.Image
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.offset
import androidx.compose.material3.Text
import androidx.compose.ui.unit.sp
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.R
import kotlinx.coroutines.isActive

enum class AgentMotion { Idle, Working, Waiting, Sleeping, Failed, Done }
/** Observe changes too: enabling Remove animations while chat is open must stop the mascot immediately. */
@Composable fun rememberAgentReducedMotion(): Boolean {
    val resolver = LocalContext.current.contentResolver
    fun disabled() = Settings.Global.getFloat(resolver,Settings.Global.ANIMATOR_DURATION_SCALE,1f) == 0f
    var reduced by remember(resolver) { mutableStateOf(disabled()) }
    DisposableEffect(resolver) {
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) { override fun onChange(selfChange: Boolean) { reduced = disabled() } }
        resolver.registerContentObserver(Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE),false,observer)
        onDispose { resolver.unregisterContentObserver(observer) }
    }
    return reduced
}

/** Generated vector layers, animated in Compose. Idle and reduced-motion instances never run a frame loop. */
@Composable fun AgentMascot(state: AgentMotion, modifier: Modifier = Modifier, size: Dp = 40.dp, label: String? = null,
    animate: Boolean = true, phaseMs: Long = 0L) {
    val reduced = rememberAgentReducedMotion() || !animate
    var elapsed by remember { mutableLongStateOf(0L) }
    LaunchedEffect(state,reduced) {
        elapsed = 0L
        if(reduced || state == AgentMotion.Idle) return@LaunchedEffect
        var start = 0L
        while(isActive) {
            withFrameNanos { now -> if(start == 0L) start = now; elapsed = (now - start) / 1_000_000 }
            val duration = agentMascotDurationMs(state)
            if(elapsed >= duration) { elapsed = duration; break }
        }
    }
    val stillState = state in listOf(AgentMotion.Sleeping, AgentMotion.Failed, AgentMotion.Waiting)
    val loop = state in listOf(AgentMotion.Working, AgentMotion.Waiting, AgentMotion.Sleeping)
    // Read the frame clock only in render-layer callbacks; no per-frame composition/layout.
    val pose by remember(state, reduced, phaseMs, size) { derivedStateOf {
        if(reduced) { if(stillState) mascotPose(state,0) else MascotPose() }
        else mascotPose(state,elapsed + if(loop) phaseMs else 0L, small = size <= 32.dp && state == AgentMotion.Working)
    } }
    val travel = if(size <= 32.dp && state != AgentMotion.Working) .45f else 1f
    fun origin(x: Float,y: Float) = TransformOrigin((x - 122f) / 780f,(y - 115f) / 780f)
    Box(modifier.size(size).semantics { if(label != null) contentDescription = label }) {
        Box(Modifier.fillMaxSize().graphicsLayer {
            transformOrigin = origin(512f,850f); translationY = pose.y * travel / 780f * size.toPx(); scaleX = pose.scaleX; scaleY = pose.scaleY; rotationZ = pose.rotation; alpha = pose.opacity
        }) {
            Image(painterResource(R.drawable.ic_mascot_leaf),null,Modifier.fillMaxSize().graphicsLayer { transformOrigin = origin(523f,380f); rotationZ = pose.leaf })
            Image(painterResource(R.drawable.ic_mascot_body),null,Modifier.fillMaxSize())
            Box(Modifier.fillMaxSize().graphicsLayer { translationX = pose.gazeX / 780f * size.toPx(); translationY = pose.gazeY / 780f * size.toPx() }) {
                Image(painterResource(R.drawable.ic_mascot_eye_left),null,Modifier.fillMaxSize().graphicsLayer { transformOrigin = origin(422f,592f); scaleY = pose.blink })
                Image(painterResource(R.drawable.ic_mascot_eye_right),null,Modifier.fillMaxSize().graphicsLayer { transformOrigin = origin(602f,592f); scaleY = pose.blink })
            }
            Image(painterResource(R.drawable.ic_mascot_mouth),null,Modifier.fillMaxSize().graphicsLayer { transformOrigin = origin(512f,645f); scaleX = pose.mouthX; scaleY = pose.mouthY })
        }
        if (state == AgentMotion.Working && !reduced) {
            val props = workingMascotProps(size >= 40.dp)
            Canvas(Modifier.fillMaxSize()) { props.draw(this, pose) }
        }
        if(state == AgentMotion.Sleeping && size >= 28.dp && !reduced) Text("z", fontSize = (size.value * .3f).sp,
            modifier = Modifier.offset(x = size * .78f, y = size * -.12f).graphicsLayer {
                alpha = pose.zOpacity; translationX = 70f * pose.zTravel / 780f * size.toPx(); translationY = -150f * pose.zTravel / 780f * size.toPx()
                scaleX = pose.zScale; scaleY = pose.zScale
            })
    }
}
