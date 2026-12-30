package io.github.mitzacoder.kemiri.features.tasks.page

import io.github.mitzacoder.kemiri.ui.theme.JarvisColors
import io.github.mitzacoder.kemiri.ui.theme.mix
import io.github.mitzacoder.kemiri.ui.theme.textStyle

/** The task page's text sizes, those of the web's task-sheet.css on a phone. */
internal object TaskPageType {
    val title = textStyle(1.1875f, 1.5f / 1.1875f, weight = 600, letterSpacing = -0.02f)
    val section = textStyle(1.0625f, 1.35f, weight = 700, letterSpacing = -0.01f)
    val reportHeading = section
    val body = textStyle(0.9375f, 1.6f)
    val row = textStyle(0.9375f, 1.45f, weight = 500)
    val activeRow = textStyle(0.9375f, 1.45f, weight = 650)
    val topic = textStyle(0.9375f, 1.45f, weight = 550)
    val note = textStyle(0.875f, 1.45f)
    val reason = textStyle(0.875f, 1.45f, weight = 550)
    val small = textStyle(0.8125f, 1.45f)
}

/** Amber that stays readable as text on both themes. */
internal val JarvisColors.quietText get() = warning.mix(fg, 72f)
