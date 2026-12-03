package io.github.mitzacoder.kemiri.ui.theme

import android.content.res.Resources
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.graphics.fonts.FontStyle
import io.github.mitzacoder.kemiri.R

/** Primary terminal faces, followed by one shared icon family. No symbols enter the Compose code font. */
internal fun terminalTypeface(resources: Resources, codeFont: CodeFont): Typeface {
    val symbols = FontFamily.Builder(Font.Builder(resources, R.font.terminal_symbols).build()).build()
    val primary = when (codeFont) {
        CodeFont.Iosevka -> FontFamily.Builder(Font.Builder(resources, R.font.iosevka_term_regular).build())
            .addFont(Font.Builder(resources, R.font.iosevka_term_bold).setWeight(700).build())
            .addFont(Font.Builder(resources, R.font.iosevka_term_italic).setSlant(FontStyle.FONT_SLANT_ITALIC).build())
            .build()
        CodeFont.JetBrains -> FontFamily.Builder(Font.Builder(resources, R.font.jetbrains_mono).build()).build()
        // The icon font has no ASCII, so the platform's monospace family supplies ordinary text.
        CodeFont.System -> null
    }
    val fallback = if (primary == null) Typeface.CustomFallbackBuilder(symbols)
        else Typeface.CustomFallbackBuilder(primary).addCustomFallback(symbols)
    return fallback.setSystemFallback("monospace").setStyle(FontStyle(400, FontStyle.FONT_SLANT_UPRIGHT)).build()
}
