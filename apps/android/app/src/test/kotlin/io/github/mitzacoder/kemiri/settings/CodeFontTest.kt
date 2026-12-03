package io.github.mitzacoder.kemiri.settings

import androidx.compose.ui.text.font.FontFamily
import io.github.mitzacoder.kemiri.R
import io.github.mitzacoder.kemiri.data.DeviceSettings
import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.ui.theme.CodeFont
import io.github.mitzacoder.kemiri.ui.theme.JetBrainsMono
import org.junit.Assert.*
import org.junit.Test

class CodeFontTest {
    @Test fun missingAndUnknownChoiceDefaultToIosevka() {
        assertEquals(CodeFont.Iosevka, CodeFont.parse(null))
        assertEquals(CodeFont.Iosevka, CodeFont.parse("unknown"))
        assertEquals("iosevka", wireJson.decodeFromString(DeviceSettings.serializer(), "{}").codeFont)
    }

    @Test fun eachChoiceRoundTripsThroughDeviceStoreAndUsesTheCorrectTerminalFace() {
        assertEquals(listOf("iosevka", "jetbrains-mono", "system"), CodeFont.entries.map { it.id })
        for (font in CodeFont.entries) {
            val settings = DeviceSettings(codeFont = font.id)
            val restored = wireJson.decodeFromString(DeviceSettings.serializer(), wireJson.encodeToString(DeviceSettings.serializer(), settings))
            assertEquals(font, CodeFont.parse(restored.codeFont))
        }
        assertEquals(R.font.iosevka_term, CodeFont.Iosevka.terminalResource)
        assertEquals(R.font.jetbrains_mono, CodeFont.JetBrains.terminalResource)
        assertNull(CodeFont.System.terminalResource)
        assertNotEquals(CodeFont.Iosevka.family, CodeFont.JetBrains.family)
        assertEquals(JetBrainsMono, CodeFont.JetBrains.family)
        assertEquals(FontFamily.Monospace, CodeFont.System.family)
        assertEquals("\"Iosevka\",ui-monospace,monospace", CodeFont.Iosevka.artifactFamily)
        assertEquals("\"JetBrains Mono Variable\",ui-monospace,monospace", CodeFont.JetBrains.artifactFamily)
        assertEquals("ui-monospace,monospace", CodeFont.System.artifactFamily)
    }
}
