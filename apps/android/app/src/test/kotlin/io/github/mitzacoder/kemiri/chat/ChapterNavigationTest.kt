package io.github.mitzacoder.kemiri.features.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class ChapterNavigationTest {
    @Test fun chapterStops() {
        assertEquals(ChapterPosition(1,1,2), chapterPosition(listOf(-200,-20,90)))
        assertEquals(ChapterPosition(1,0,2), chapterPosition(listOf(-200,1,90)))
        assertEquals(ChapterPosition(0,-1,1), chapterPosition(listOf(0,90)))
        assertEquals(ChapterPosition(0,0,1), chapterPosition(listOf(Int.MIN_VALUE,90)))
        assertEquals(ChapterPosition(1,1,-1), chapterPosition(listOf(-200,-4)))
    }
}
