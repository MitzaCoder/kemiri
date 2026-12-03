package io.github.mitzacoder.kemiri.features.changes

import io.github.mitzacoder.kemiri.data.DeviceSettings
import io.github.mitzacoder.kemiri.data.wireJson
import org.junit.Assert.*
import org.junit.Test

class CodeViewWrapTest {
    @Test fun sourceDefaultsToWrapIndependentlyOfChat() {
        assertTrue(DeviceSettings().codeViewWrap)
        val old = wireJson.decodeFromString<DeviceSettings>("""{"codeWrap":"scroll"}""")
        assertTrue(old.codeViewWrap)
        assertEquals("scroll", old.codeWrap)
    }

    @Test fun togglePersistsBothChoicesWithoutChangingChat() {
        var settings = DeviceSettings(codeWrap = "wrap")
        repeat(2) {
            val previous = settings.codeViewWrap
            CodeViewWrapChoice(previous) { settings = settings.copy(codeViewWrap = it) }.toggle()
            val restored = wireJson.decodeFromString<DeviceSettings>(wireJson.encodeToString(DeviceSettings.serializer(), settings))
            assertEquals(!previous, restored.codeViewWrap)
            assertEquals("wrap", restored.codeWrap)
        }
    }
}
