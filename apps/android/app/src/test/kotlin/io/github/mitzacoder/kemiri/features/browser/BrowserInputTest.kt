package io.github.mitzacoder.kemiri.features.browser

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.IntSize
import java.nio.ByteBuffer
import org.junit.Assert.*
import org.junit.Test

class BrowserInputTest {
    @Test fun composingUsesUtf16SelectionAndOneCommit() {
        val frames = mutableListOf<ByteArray>()
        val input = BrowserInput(17, frames::add)
        input.compose("ș")
        input.compose("șă")
        input.text("șă")
        assertEquals(listOf(5, 5, 4), frames.map { it[5].toInt() })
        assertEquals("șă", frames[1].decodeToString(10))
        assertEquals(2, ByteBuffer.wrap(frames[1]).getShort(6).toInt())
        assertEquals(2, ByteBuffer.wrap(frames[1]).getShort(8).toInt())
        assertEquals("șă", frames[2].decodeToString(6))
    }

    @Test fun doubleTapAndEditorActionsUseNativePackets() {
        val frames = mutableListOf<ByteArray>()
        val input = BrowserInput(17, frames::add)
        input.tap(Offset.Zero, 2)
        assertTrue(frames.all { it[10].toInt() == 2 })
        input.key("Tab", 9)
        input.key("Enter", 13)
        assertEquals(9, ByteBuffer.wrap(frames[2]).getShort(9).toInt())
        assertEquals(13, frames[4].last().toInt())
    }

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
