package io.github.mitzacoder.kemiri.ui.theme

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import io.github.mitzacoder.kemiri.R

/** The same IDs as web's Code font setting. DeviceStore persists the ID, not the display label. */
internal enum class CodeFont(val id: String, val label: String, val terminalResource: Int?, val artifactFamily: String) {
    Iosevka("iosevka", "Iosevka", R.font.iosevka_term, "\"Iosevka\",ui-monospace,monospace"),
    JetBrains("jetbrains-mono", "JetBrains Mono", R.font.jetbrains_mono, "\"JetBrains Mono Variable\",ui-monospace,monospace"),
    System("system", "System monospace", null, "ui-monospace,monospace");

    companion object {
        fun parse(id: String?): CodeFont = entries.firstOrNull { it.id == id } ?: Iosevka
    }

    val family: FontFamily get() = when(this) {
        Iosevka -> IosevkaCodeFamily
        JetBrains -> JetBrainsMono
        System -> FontFamily.Monospace
    }
}

private val IosevkaCodeFamily = FontFamily(
    Font(R.font.iosevka_regular, FontWeight.Normal),
    Font(R.font.iosevka_bold, FontWeight.Bold),
    Font(R.font.iosevka_italic, FontWeight.Normal, FontStyle.Italic),
)

/** All native code surfaces read this local; labels and IDs keep their own typography. */
internal val LocalCodeFont = compositionLocalOf { CodeFont.Iosevka }
internal val codeFontFamily: FontFamily
    @Composable get() = LocalCodeFont.current.family
