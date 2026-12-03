package io.github.mitzacoder.kemiri.ui.components

// Generated from assets/brand/mascot-states.ts by bun scripts/generate-brand.ts.
import androidx.compose.animation.core.CubicBezierEasing
import io.github.mitzacoder.kemiri.R

data class MascotPose(val y: Float = 0f, val scaleX: Float = 1f, val scaleY: Float = 1f, val rotation: Float = 0f, val leaf: Float = 0f, val eyeX: Float = 1f, val blink: Float = 1f, val gazeX: Float = 0f, val gazeY: Float = 0f, val mouthX: Float = 1f, val mouthY: Float = 1f, val opacity: Float = 1f, val zOpacity: Float = 0f, val zTravel: Float = 0f, val zScale: Float = .6f)
private val mascotEase = CubicBezierEasing(.42f, 0f, .58f, 1f)
private fun keyframed(at: Float, vararg frames: Pair<Float, Float>): Float {
    val next = frames.indexOfFirst { it.first >= at }
    if (next < 0) return frames.last().second
    if (next == 0) return frames[0].second
    val (a,x) = frames[next - 1]; val (b,y) = frames[next]
    return x + (y - x) * mascotEase.transform(((at - a) / (b - a)).coerceIn(0f,1f))
}

fun agentMascotDurationMs(state: AgentMotion): Long = when (state) {
        AgentMotion.Idle -> 0L
        AgentMotion.Working -> Long.MAX_VALUE
        AgentMotion.Waiting -> Long.MAX_VALUE
        AgentMotion.Sleeping -> Long.MAX_VALUE
        AgentMotion.Failed -> 500L
        AgentMotion.Done -> 1300L
}

fun mascotPose(state: AgentMotion, elapsedMs: Long): MascotPose {
    val t = elapsedMs.coerceAtLeast(0)
    val still = when (state) {
        AgentMotion.Idle -> MascotPose()
        AgentMotion.Working -> MascotPose()
        AgentMotion.Waiting -> MascotPose()
        AgentMotion.Sleeping -> MascotPose(leaf = 11f, blink = .1f, mouthX = .55f, mouthY = .55f, opacity = .72f)
        AgentMotion.Failed -> MascotPose(rotation = -9f, leaf = 17f, blink = .45f, mouthY = -1f)
        AgentMotion.Done -> MascotPose()
    }
    return when (state) {
        AgentMotion.Idle -> still
        AgentMotion.Working -> still.copy(y = keyframed((t % 3000) / 3000f, 0f to 0f, .5f to -12f, 1f to 0f), scaleX = keyframed((t % 3000) / 3000f, 0f to 1f, .5f to .985f, 1f to 1f), scaleY = keyframed((t % 3000) / 3000f, 0f to 1f, .5f to 1.02f, 1f to 1f), leaf = keyframed((t % 3000) / 3000f, 0f to 0f, .3f to -4.5f, .6f to 4.5f, 1f to 0f), blink = keyframed((t % 6000) / 6000f, 0f to 1f, .91f to 1f, .925f to .08f, .94f to 1f, 1f to 1f))
        AgentMotion.Waiting -> still.copy(gazeX = keyframed((t % 3500) / 3500f, 0f to 0f, .03f to 0f, .09f to -14f, .23f to -14f, .3f to 0f, .44f to 0f, .51f to 14f, .65f to 14f, .72f to 0f, 1f to 0f), gazeY = keyframed((t % 3500) / 3500f, 0f to 0f, .03f to 0f, .09f to 0f, .23f to 0f, .3f to -13f, .44f to -13f, .51f to 0f, .65f to 0f, .72f to 0f, 1f to 0f), blink = keyframed((t % 3500) / 3500f, 0f to 1f, .85f to 1f, .885f to .08f, .92f to 1f, 1f to 1f), leaf = keyframed((t % 3500) / 3500f, 0f to 0f, .77f to 0f, .81f to -3f, .85f to 2f, .89f to 0f, 1f to 0f))
        AgentMotion.Sleeping -> still.copy(scaleX = keyframed((t % 6000) / 6000f, 0f to 1f, .5f to 1.02f, 1f to 1f), scaleY = keyframed((t % 6000) / 6000f, 0f to 1f, .5f to .98f, 1f to 1f), zOpacity = keyframed((t % 6000) / 6000f, 0f to 0f, .35f to 0f, .5f to .9f, .8f to 0f, 1f to 0f), zTravel = keyframed((t % 6000) / 6000f, 0f to 0f, .35f to 0f, .8f to 1f, 1f to 1f), zScale = keyframed((t % 6000) / 6000f, 0f to .6f, .35f to .6f, .8f to 1f, 1f to 1f))
        AgentMotion.Failed -> still.copy(rotation = keyframed((t / 500f).coerceAtMost(1f), 0f to -9f, .2f to -15f, .4f to -4f, .6f to -12f, .8f to -7f, 1f to -9f))
        AgentMotion.Done -> still.copy(y = keyframed((t / 1300f).coerceAtMost(1f), 0f to 0f, .15f to 0f, .34f to -42f, .49f to -27.3f, .65f to 0f, .82f to -4f, 1f to 0f), scaleX = keyframed((t / 1300f).coerceAtMost(1f), 0f to 1f, .15f to 1.035f, .34f to .985f, .49f to 1f, .65f to 1.035f, .82f to .995f, 1f to 1f), scaleY = keyframed((t / 1300f).coerceAtMost(1f), 0f to 1f, .15f to .96f, .34f to 1.02f, .49f to 1f, .65f to .975f, .82f to 1.005f, 1f to 1f), leaf = keyframed((t / 1300f).coerceAtMost(1f), 0f to 0f, .15f to 0f, .33f to -8f, .44f to 6f, .56f to -4f, .7f to 2f, .86f to 0f, 1f to 0f))
    }
}

enum class TaskMascotKind { Working, Clarifying, AnswerNeeded, StepsNeeded, Review, Failed, Paused, BlockedByTask, WaitingOutside, Later, Todo, Done, Dropped }
enum class MascotMotion { Still, Loop, Once }
data class TaskMascotPicture(val label: String, val motion: MascotMotion, val durationMs: Long, val rowLoop: Boolean, val quietRow: Boolean, val saturation: Float, val outline: Boolean, val leftEye: Int, val rightEye: Int, val mouth: Int, val badge: Int?, val badgeTone: String?)
fun taskMascotPicture(kind: TaskMascotKind): TaskMascotPicture = when (kind) {
        TaskMascotKind.Working -> TaskMascotPicture("Working", MascotMotion.Loop, 6000L, true, false, 1f, false, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, null, null)
        TaskMascotKind.Clarifying -> TaskMascotPicture("Clarifying", MascotMotion.Loop, 3500L, true, false, 1f, false, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, R.drawable.ic_mascot_badge_dots, "accent-2")
        TaskMascotKind.AnswerNeeded -> TaskMascotPicture("Answer needed", MascotMotion.Loop, 4500L, true, false, 1f, false, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_round_mouth, R.drawable.ic_mascot_badge_question, "warning")
        TaskMascotKind.StepsNeeded -> TaskMascotPicture("Your steps", MascotMotion.Loop, 5000L, true, false, 1f, false, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, R.drawable.ic_mascot_badge_checklist, "warning")
        TaskMascotKind.Review -> TaskMascotPicture("Ready for review", MascotMotion.Once, 1300L, false, false, 1f, false, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, R.drawable.ic_mascot_badge_eye, "warning")
        TaskMascotKind.Failed -> TaskMascotPicture("Failed", MascotMotion.Once, 500L, false, false, 1f, false, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, R.drawable.ic_mascot_badge_exclamation, "danger")
        TaskMascotKind.Paused -> TaskMascotPicture("Paused", MascotMotion.Still, 0L, false, true, .5f, false, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, R.drawable.ic_mascot_badge_pause, "fg-muted")
        TaskMascotKind.BlockedByTask -> TaskMascotPicture("Blocked by a task", MascotMotion.Still, 0L, false, true, .5f, false, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, R.drawable.ic_mascot_badge_lock, "fg-muted")
        TaskMascotKind.WaitingOutside -> TaskMascotPicture("Waiting outside", MascotMotion.Loop, 6000L, false, true, .5f, false, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, R.drawable.ic_mascot_badge_clock, "fg-muted")
        TaskMascotKind.Later -> TaskMascotPicture("Later", MascotMotion.Loop, 6000L, false, true, 1f, false, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, R.drawable.ic_mascot_badge_moon, "fg-muted")
        TaskMascotKind.Todo -> TaskMascotPicture("To do", MascotMotion.Still, 0L, false, true, 1f, true, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, null, null)
        TaskMascotKind.Done -> TaskMascotPicture("Done", MascotMotion.Once, 1300L, false, true, 1f, false, R.drawable.ic_mascot_happy_left, R.drawable.ic_mascot_happy_right, R.drawable.ic_mascot_mouth, R.drawable.ic_mascot_badge_check, "success")
        TaskMascotKind.Dropped -> TaskMascotPicture("Dropped", MascotMotion.Still, 0L, false, true, 1f, true, R.drawable.ic_mascot_eye_left, R.drawable.ic_mascot_eye_right, R.drawable.ic_mascot_mouth, R.drawable.ic_mascot_badge_slash, "fg-subtle")
}

fun taskMascotPose(kind: TaskMascotKind, elapsedMs: Long, animate: Boolean, small: Boolean): MascotPose {
    val t = elapsedMs.coerceAtLeast(0)
    val still = when (kind) {
        TaskMascotKind.Working -> MascotPose()
        TaskMascotKind.Clarifying -> MascotPose(gazeX = -12f, gazeY = -10f, mouthX = .6f, mouthY = .45f)
        TaskMascotKind.AnswerNeeded -> MascotPose(rotation = 6f, leaf = -11f, eyeX = 1.15f, blink = 1.15f, mouthX = .5f, mouthY = .8f)
        TaskMascotKind.StepsNeeded -> MascotPose(leaf = -8f, gazeX = 9f, gazeY = 7f)
        TaskMascotKind.Review -> MascotPose(leaf = -6f, gazeY = -10f, mouthX = 1.22f, mouthY = 1.22f)
        TaskMascotKind.Failed -> MascotPose(rotation = -9f, leaf = 17f, blink = .45f, mouthY = -1f)
        TaskMascotKind.Paused -> MascotPose(blink = .42f, mouthX = .8f, mouthY = .28f)
        TaskMascotKind.BlockedByTask -> MascotPose(leaf = 9f, gazeX = -14f, mouthX = .8f, mouthY = .28f)
        TaskMascotKind.WaitingOutside -> MascotPose(gazeX = 12f, gazeY = -12f, mouthX = .7f, mouthY = .6f)
        TaskMascotKind.Later -> MascotPose(leaf = 11f, blink = .1f, mouthX = .55f, mouthY = .55f, opacity = .72f)
        TaskMascotKind.Todo -> MascotPose()
        TaskMascotKind.Done -> MascotPose()
        TaskMascotKind.Dropped -> MascotPose(opacity = .6f)
    }
    if (!animate) return still
    return when (kind) {
        TaskMascotKind.Working -> if (small) still.copy(y = keyframed((t % 3000) / 3000f, 0f to 0f, .5f to -7f, 1f to 0f), scaleX = keyframed((t % 3000) / 3000f, 0f to 1f, .5f to .985f, 1f to 1f), scaleY = keyframed((t % 3000) / 3000f, 0f to 1f, .5f to 1.02f, 1f to 1f), leaf = keyframed((t % 3000) / 3000f, 0f to 0f, .3f to -3f, .6f to 3f, 1f to 0f), blink = keyframed((t % 6000) / 6000f, 0f to 1f, .91f to 1f, .925f to .08f, .94f to 1f, 1f to 1f)) else still.copy(y = keyframed((t % 3000) / 3000f, 0f to 0f, .5f to -12f, 1f to 0f), scaleX = keyframed((t % 3000) / 3000f, 0f to 1f, .5f to .985f, 1f to 1f), scaleY = keyframed((t % 3000) / 3000f, 0f to 1f, .5f to 1.02f, 1f to 1f), leaf = keyframed((t % 3000) / 3000f, 0f to 0f, .3f to -4.5f, .6f to 4.5f, 1f to 0f), blink = keyframed((t % 6000) / 6000f, 0f to 1f, .91f to 1f, .925f to .08f, .94f to 1f, 1f to 1f))
        TaskMascotKind.Clarifying -> still.copy(gazeX = keyframed((t % 3500) / 3500f, 0f to -12f, .03f to -12f, .09f to -26f, .23f to -26f, .3f to -12f, .44f to -12f, .51f to 2f, .65f to 2f, .72f to -12f, 1f to -12f), gazeY = keyframed((t % 3500) / 3500f, 0f to -10f, .03f to -10f, .09f to -10f, .23f to -10f, .3f to -23f, .44f to -23f, .51f to -10f, .65f to -10f, .72f to -10f, 1f to -10f), blink = keyframed((t % 3500) / 3500f, 0f to 1f, .85f to 1f, .885f to .08f, .92f to 1f, 1f to 1f))
        TaskMascotKind.AnswerNeeded -> still.copy(rotation = keyframed((t % 4500) / 4500f, 0f to 6f, .733333f to 6f, .8f to 11f, .88f to 3f, .94f to 8f, 1f to 6f), leaf = keyframed((t % 4500) / 4500f, 0f to -11f, .733333f to -11f, .79f to -22f, .86f to -4f, .93f to -16f, 1f to -11f))
        TaskMascotKind.StepsNeeded -> still.copy(y = keyframed((t % 5000) / 5000f, 0f to 0f, .8f to 0f, .88f to 0f, .94f to -5f, 1f to 0f), scaleX = keyframed((t % 5000) / 5000f, 0f to 1f, .8f to 1f, .88f to 1.02f, .94f to .99f, 1f to 1f), scaleY = keyframed((t % 5000) / 5000f, 0f to 1f, .8f to 1f, .88f to .955f, .94f to 1.01f, 1f to 1f))
        TaskMascotKind.Review -> if (small) still.copy(y = keyframed((t / 1300f).coerceAtMost(1f), 0f to 0f, .15f to 0f, .34f to -30f, .49f to -19.5f, .65f to 0f, .82f to -4f, 1f to 0f), scaleX = keyframed((t / 1300f).coerceAtMost(1f), 0f to 1f, .15f to 1.035f, .34f to .985f, .49f to 1f, .65f to 1.035f, .82f to .995f, 1f to 1f), scaleY = keyframed((t / 1300f).coerceAtMost(1f), 0f to 1f, .15f to .96f, .34f to 1.02f, .49f to 1f, .65f to .975f, .82f to 1.005f, 1f to 1f)) else still.copy(y = keyframed((t / 1300f).coerceAtMost(1f), 0f to 0f, .15f to 0f, .34f to -42f, .49f to -27.3f, .65f to 0f, .82f to -4f, 1f to 0f), scaleX = keyframed((t / 1300f).coerceAtMost(1f), 0f to 1f, .15f to 1.035f, .34f to .985f, .49f to 1f, .65f to 1.035f, .82f to .995f, 1f to 1f), scaleY = keyframed((t / 1300f).coerceAtMost(1f), 0f to 1f, .15f to .96f, .34f to 1.02f, .49f to 1f, .65f to .975f, .82f to 1.005f, 1f to 1f))
        TaskMascotKind.Failed -> still.copy(rotation = keyframed((t / 500f).coerceAtMost(1f), 0f to -9f, .2f to -15f, .4f to -4f, .6f to -12f, .8f to -7f, 1f to -9f))
        TaskMascotKind.Paused -> still
        TaskMascotKind.BlockedByTask -> still
        TaskMascotKind.WaitingOutside -> still.copy(blink = keyframed((t % 6000) / 6000f, 0f to 1f, .91f to 1f, .925f to .08f, .94f to 1f, 1f to 1f))
        TaskMascotKind.Later -> still.copy(scaleX = keyframed((t % 6000) / 6000f, 0f to 1f, .5f to 1.02f, 1f to 1f), scaleY = keyframed((t % 6000) / 6000f, 0f to 1f, .5f to .98f, 1f to 1f), zOpacity = keyframed((t % 6000) / 6000f, 0f to 0f, .35f to 0f, .5f to .9f, .8f to 0f, 1f to 0f), zTravel = keyframed((t % 6000) / 6000f, 0f to 0f, .35f to 0f, .8f to 1f, 1f to 1f), zScale = keyframed((t % 6000) / 6000f, 0f to .6f, .35f to .6f, .8f to 1f, 1f to 1f))
        TaskMascotKind.Todo -> still
        TaskMascotKind.Done -> if (small) still.copy(y = keyframed((t / 1300f).coerceAtMost(1f), 0f to 0f, .15f to 0f, .34f to -30f, .49f to -19.5f, .65f to 0f, .82f to -4f, 1f to 0f), scaleX = keyframed((t / 1300f).coerceAtMost(1f), 0f to 1f, .15f to 1.035f, .34f to .985f, .49f to 1f, .65f to 1.035f, .82f to .995f, 1f to 1f), scaleY = keyframed((t / 1300f).coerceAtMost(1f), 0f to 1f, .15f to .96f, .34f to 1.02f, .49f to 1f, .65f to .975f, .82f to 1.005f, 1f to 1f), leaf = keyframed((t / 1300f).coerceAtMost(1f), 0f to 0f, .15f to 0f, .33f to -8f, .44f to 6f, .56f to -4f, .7f to 2f, .86f to 0f, 1f to 0f)) else still.copy(y = keyframed((t / 1300f).coerceAtMost(1f), 0f to 0f, .15f to 0f, .34f to -42f, .49f to -27.3f, .65f to 0f, .82f to -4f, 1f to 0f), scaleX = keyframed((t / 1300f).coerceAtMost(1f), 0f to 1f, .15f to 1.035f, .34f to .985f, .49f to 1f, .65f to 1.035f, .82f to .995f, 1f to 1f), scaleY = keyframed((t / 1300f).coerceAtMost(1f), 0f to 1f, .15f to .96f, .34f to 1.02f, .49f to 1f, .65f to .975f, .82f to 1.005f, 1f to 1f), leaf = keyframed((t / 1300f).coerceAtMost(1f), 0f to 0f, .15f to 0f, .33f to -8f, .44f to 6f, .56f to -4f, .7f to 2f, .86f to 0f, 1f to 0f))
        TaskMascotKind.Dropped -> still
    }
}
