package io.github.mitzacoder.kemiri.features.browser

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.IntSize
import java.nio.ByteBuffer
import org.junit.Assert.*
import org.junit.Test

class BrowserInputTest {
    @Test fun pinchKeepsThePagePointAndSendsItInBothMouseFrames() {
        val view = IntSize(512, 800)
        val point = Offset(200f, 340f)
        val moved = BrowserTransform(.5f).move(point, Offset(-20f, 80f), 3f, IntSize(1024, 1600), view)
        val frames = mutableListOf<ByteArray>()
        BrowserInput(43, frames::add).tap(moved.pagePoint(Offset(180f, 420f)))
        assertEquals(2, frames.size)
        frames.forEachIndexed { index, bytes ->
            val buf = ByteBuffer.wrap(bytes)
            assertEquals(19, bytes.size)
            assertEquals(18, buf.get().toInt())
            assertEquals(43, buf.int)
            assertEquals(1, buf.get().toInt())
            assertEquals(index + 1, buf.get().toInt())
            assertEquals(400f, buf.getFloat(11), .01f)
            assertEquals(680f, buf.getFloat(15), .01f)
        }
    }

    @Test fun pasteKeepsSurrogatePairsIntactAcrossPackets() {
        val frames = mutableListOf<ByteArray>()
        val text = "a".repeat(8191) + "🍓abc"
        BrowserInput(7, frames::add).text(text)
        assertEquals(text, frames.joinToString("") { it.decodeToString(6) })
    }
}
