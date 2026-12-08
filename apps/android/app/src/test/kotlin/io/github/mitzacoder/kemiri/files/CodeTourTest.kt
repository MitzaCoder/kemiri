package io.github.mitzacoder.kemiri.files

import io.github.mitzacoder.kemiri.features.files.*
import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test

class CodeTourTest {
    private val commit = "a".repeat(40)
    private fun step(id: String) = TourStep(id, id, "Read the source", at = TourAnchor("src/example.ts", listOf(2, 3), expect = "send"),
        pin = TourPin("old-hash", "range-hash", "send()\nreturn"))
    private val tour = CodeTour("kemiri.tour/1", "Read send", "Follow the call", "reading", commit,
        TourBase("project", commit, false), path = listOf(step("send").copy(sides = listOf(
            TourSide("detour", "Draft", "send", listOf(step("draft"), step("clear"))),
            TourSide("error", "Failure", null, listOf(step("failed"))),
            TourSide("branch", "Alternate", "receive", listOf(step("alternate")))
        )), step("receive")))

    @Test fun followsMainAndSidePathsWithoutLooping() {
        assertNull(tour.position(null).previous)
        assertEquals("receive", tour.position("send").next)
        assertNull(tour.position("receive").next)
        assertEquals("send", tour.position("draft").previous)
        assertEquals("clear", tour.position("draft").next)
        assertEquals("draft", tour.position("clear").previous)
        assertEquals("send", tour.position("clear").next)
        assertTrue(tour.position("clear").returnsToPath)
        assertEquals("send", tour.position("failed").next)
        assertTrue(tour.position("failed").returnsToPath)
        assertEquals("receive", tour.position("alternate").next)
        assertEquals(0, tour.position("failed").mainIndex)
        assertEquals("send", tour.position("unknown").step.id)
    }

    @Test fun movedAndStaleMarksAndQuotesUseServerFacts() {
        val step = tour.path.first()
        val location = TourStepLocation("src/renamed.ts", 8, 9, "new-hash")
        val moved = TourStepMatch("send", "moved", location)
        val stale = moved.copy(status = "stale", reason = "edited")
        val read = FilesReadResponse(id = "read", size = 10, modifiedAt = "", text = "new", hash = "new-hash")
        assertEquals("Moved", moved.mark())
        assertEquals("Stale", stale.mark())
        assertNull(savedTourQuote(step, moved, read, false))
        assertEquals("send()\nreturn", savedTourQuote(step, stale, read, false))
        assertEquals("src/renamed.ts:8-9", moved.reference(CodeRootProject())?.format())
        assertNull(stale.copy(location = null).reference(CodeRootProject()))
        assertTrue(tourHashChanged(step, moved, read.copy(hash = "changed-again")))
        assertEquals(step.pin?.quote, savedTourQuote(step, moved, read.copy(hash = "changed-again"), false))
        assertEquals(step.pin?.quote, savedTourQuote(step, null, null, true))
    }

    @Test fun repairsOnlyChangedStepsAndNamesRetainedVersion() {
        val message = tourRepairMessage(tour, "artifact~2", CodeRootProject(), listOf(
            TourStepMatch("send", "stale", reason = "deleted"), TourStepMatch("receive", "unchanged")))
        assertTrue(message.startsWith("Please repair the code tour \"Read send\" against the current project folder."))
        assertTrue(message.contains("Read artifact artifact~2 with artifact_read"))
        assertTrue(message.contains("artifactId: artifact and this taskId"))
        assertTrue(message.endsWith("- send: send — stale (deleted). As written: src/example.ts:2-3@$commit; current (approximate): no current anchor."))
        assertFalse(message.contains("- receive:"))
    }
}
