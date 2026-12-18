package io.github.mitzacoder.kemiri.chat

import androidx.compose.ui.text.TextRange
import io.github.mitzacoder.kemiri.features.chat.SpeechRoute
import io.github.mitzacoder.kemiri.data.BackendConfig
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.features.chat.speechInsertion
import io.github.mitzacoder.kemiri.features.chat.speechWav
import io.github.mitzacoder.kemiri.features.chat.speechRms
import org.junit.Assert.*
import org.junit.Test

class DictationTest {
    @Test fun allProjectsUseOnlyTheSelectedClient() {
        val clients = listOf("desk", "vm", "laptop").map { HarnessClient(BackendConfig(it, "https://$it.example.org")) }
        val selected = clients.first()
        val route = SpeechRoute(selected.backend.url, clients)
        for (project in clients) {
            assertSame(project, SpeechRoute(null, clients).resolve(project))
            assertSame(selected, route.resolve(project))
            assertNull(route.copy(clients = clients.drop(1)).resolve(project))
        }
        clients.forEach { it.close() }
    }
    @Test fun meterReadsSignedLittleEndianWindowsWithoutChangingSamples() {
        val pcm = byteArrayOf(0, -128, 0, 0, 0, 64, 0, -64)
        val original = pcm.copyOf()
        assertEquals(1f, speechRms(pcm, 0, 2), 0f)
        assertEquals(0f, speechRms(pcm, 2, 4), 0f)
        assertEquals(.5f, speechRms(pcm, 4, 8), 0f)
        assertArrayEquals(original, pcm)
    }

    @Test fun canonicalPcmIsLimitedToCapturedSamples() {
        val pcm = byteArrayOf(0, -128, -1, 127, 99, 99)
        val bytes = speechWav(pcm, 4)
        assertEquals("524946462800000057415645666d74201000000001000100803e0000007d00000200100064617461040000000080ff7f",
            bytes.joinToString("") { "%02x".format(it) })
        for (invalid in listOf(0, 3, 8)) assertThrows(IllegalArgumentException::class.java) { speechWav(pcm, invalid) }
    }

    @Test fun insertsAtSelectionWithoutLosingSurroundingText() {
        fun insert(text: String, range: TextRange, speech: String) =
            text.replaceRange(range.min, range.max, speechInsertion(text, range, speech))
        assertEquals("Salut lume!", insert("Salut X!", TextRange(7, 6), "lume"))
        assertEquals("One two three", insert("One three", TextRange(3), "two"))
        assertEquals("Line\nÎncă o linie", insert("Line\n", TextRange(5), "Încă o linie"))
        assertEquals("Note: hello", insert("Note", TextRange(4), ": hello"))
    }
}
