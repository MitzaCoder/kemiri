package io.github.mitzacoder.kemiri.chat

import androidx.compose.ui.text.TextRange
import io.github.mitzacoder.kemiri.features.chat.speechInsertion
import io.github.mitzacoder.kemiri.features.chat.speechWav
import org.junit.Assert.*
import org.junit.Test

class DictationTest {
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
