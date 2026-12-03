package io.github.mitzacoder.kemiri.settings

import io.github.mitzacoder.kemiri.data.DeviceSettings
import io.github.mitzacoder.kemiri.ui.theme.FontSizeKind
import io.github.mitzacoder.kemiri.data.wireJson
import org.junit.Assert.*
import org.junit.Test

class FontSizeTest {
    @Test fun parsesAndClampsWholeSizes() {
        for (kind in FontSizeKind.entries) {
            for (invalid in listOf(null, "auto", "", "13px", "13.5", "Infinity", " 13")) assertNull(kind.parse(invalid))
            for (size in kind.range) assertEquals(size, kind.parse(size.toString()))
            assertEquals(kind.range.first, kind.parse("-20"))
            assertEquals(kind.range.last, kind.parse("999"))
        }
    }
    @Test fun settingsPreserveDefaultsAndSharedKeys() {
        val default = wireJson.decodeFromString(DeviceSettings.serializer(), "{}")
        assertEquals("auto", default.codeSize)
        assertEquals("auto", default.terminalSize)
        val explicit = DeviceSettings(codeSize = "20", terminalSize = "9")
        val encoded = wireJson.encodeToString(DeviceSettings.serializer(), explicit)
        assertTrue(encoded.contains(FontSizeKind.Code.key))
        assertTrue(encoded.contains(FontSizeKind.Terminal.key))
        assertEquals(explicit, wireJson.decodeFromString(DeviceSettings.serializer(), encoded))
    }
}
