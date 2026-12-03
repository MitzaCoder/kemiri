package io.github.mitzacoder.kemiri.ui.theme

import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.sp

internal enum class FontSizeKind(val key: String, val range: IntRange) {
    Code("aiki.code-size.v1", 10..20),
    Terminal("aiki.terminal-size.v1", 9..22);

    fun parse(stored: String?): Int? {
        if (stored == null || !Regex("-?[0-9]+").matches(stored)) return null
        return stored.toDoubleOrNull()?.coerceIn(range.first.toDouble(), range.last.toDouble())?.toInt()
    }
}

internal val LocalCodeSize = compositionLocalOf<Int?> { null }
internal val LocalTerminalSize = compositionLocalOf<Int?> { null }
internal val LocalSetTerminalSize = compositionLocalOf<(Int) -> Unit> { {} }

/** Auto retains the original text style, including its line height. */
@Composable
internal fun TextStyle.withCodeSize(): TextStyle {
    val size = LocalCodeSize.current ?: return this
    return copy(fontSize = size.sp, lineHeight = (lineHeight.value * size / fontSize.value).sp)
}
