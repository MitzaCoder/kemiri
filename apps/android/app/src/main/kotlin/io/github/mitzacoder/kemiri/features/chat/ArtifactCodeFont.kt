package io.github.mitzacoder.kemiri.features.chat

import android.annotation.SuppressLint
import android.content.Context
import android.util.Base64
import io.github.mitzacoder.kemiri.R
import io.github.mitzacoder.kemiri.ui.theme.CodeFont

/** Embed only app-bundled font bytes; the origin-less WebView never gains file or content access. */
@SuppressLint("ResourceType") // openRawResource also returns the bytes of a packaged binary font resource.
internal fun artifactCodeFontCss(context: Context, font: CodeFont): String {
    fun dataFont(bytes: ByteArray, mime: String) = "data:font/$mime;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
    return runCatching {
        when (font) {
            CodeFont.Iosevka -> listOf(Triple("Regular", 400, "normal"), Triple("Bold", 700, "normal"), Triple("Italic", 400, "italic"))
                .joinToString("\n") { (face, weight, style) ->
                    val data = dataFont(context.assets.open("code-fonts/Iosevka-$face.woff2").use { it.readBytes() }, "woff2")
                    "@font-face{font-family:Iosevka;font-weight:$weight;font-style:$style;src:url('$data') format('woff2')}"
                }
            CodeFont.JetBrains -> {
                val data = dataFont(context.resources.openRawResource(R.font.jetbrains_mono).use { it.readBytes() }, "ttf")
                "@font-face{font-family:'JetBrains Mono Variable';font-weight:100 800;font-style:normal;src:url('$data') format('truetype')}"
            }
            CodeFont.System -> ""
        }
    }.getOrDefault("") // The CSS token always has a system monospace fallback.
}
