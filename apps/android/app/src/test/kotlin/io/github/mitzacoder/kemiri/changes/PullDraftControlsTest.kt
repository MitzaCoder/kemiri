package io.github.mitzacoder.kemiri.features.changes

import io.github.mitzacoder.kemiri.protocol.PullAgentRead
import io.github.mitzacoder.kemiri.protocol.PullReviewVersion
import org.junit.Assert.*
import org.junit.Test

class PullDraftControlsTest {
    private val lines = listOf("alpha", "beta", "gamma")

    @Test fun validLineNumbersQuoteTheCodeOnTheOpenFile() {
        val target = lineCommentTarget("2", "3", lines, onCurrentFile = true, savedQuote = "old")!!
        assertEquals(2, target.start)
        assertEquals(3, target.end)
        assertEquals("beta\ngamma", target.quote)
    }

    @Test fun emptyOrNonNumericLineNumbersNeverProduceATarget() {
        // These used to reach `start!!` in the save button and crash the app.
        for ((first, last) in listOf("" to "1", "1" to "", "" to "", "x" to "2", "1" to "2x", " " to "1", "1.5" to "2")) {
            assertNull("$first-$last", lineCommentTarget(first, last, lines, onCurrentFile = true, savedQuote = "kept quote"))
            assertNull("$first-$last other file", lineCommentTarget(first, last, lines, onCurrentFile = false, savedQuote = "kept quote"))
        }
    }

    @Test fun outOfOrderZeroNegativeAndOutOfFileRangesAreRefused() {
        for ((first, last) in listOf("0" to "1", "-1" to "2", "3" to "2", "1" to "4", "99999999999" to "99999999999999")) {
            assertNull("$first-$last", lineCommentTarget(first, last, lines, onCurrentFile = true, savedQuote = "kept quote"))
        }
    }

    @Test fun anExistingCommentOnAnotherFileKeepsItsSavedQuote() {
        val target = lineCommentTarget("7", "9", emptyList(), onCurrentFile = false, savedQuote = "saved")!!
        assertEquals(7, target.start)
        assertEquals(9, target.end)
        assertEquals("saved", target.quote)
        assertNull(lineCommentTarget("7", "6", emptyList(), onCurrentFile = false, savedQuote = "saved"))
        assertNull(lineCommentTarget("7", "9", emptyList(), onCurrentFile = false, savedQuote = ""))
    }

    @Test fun draftReloadsOnlyWhileSomethingIsPending() {
        assertNull("idle draft", pullDraftPollDelayMs(loaded = true, submissionState = null))
        assertNull("posted", pullDraftPollDelayMs(loaded = true, submissionState = "posted"))
        assertNull("failed", pullDraftPollDelayMs(loaded = true, submissionState = "failed"))
        assertEquals(700L, pullDraftPollDelayMs(loaded = true, submissionState = "holding"))
        assertEquals(700L, pullDraftPollDelayMs(loaded = true, submissionState = "publishing"))
        assertNotNull("first load not finished", pullDraftPollDelayMs(loaded = false, submissionState = null))
    }

    @Test fun agentNotesPollOnlyWhileAReadIsRunning() {
        fun read(status: String) = PullAgentRead(PullReviewVersion("h", "b", "2026-01-01T00:00:00Z"), "model", "2026-01-01T00:00:00Z", status, "", emptyList(), emptyList(), null)
        assertNull("nothing yet", pullNotesPollDelayMs(null))
        assertNull("ready", pullNotesPollDelayMs(read("ready")))
        assertNull("failed", pullNotesPollDelayMs(read("failed")))
        assertEquals(2000L, pullNotesPollDelayMs(read("running")))
    }
}
