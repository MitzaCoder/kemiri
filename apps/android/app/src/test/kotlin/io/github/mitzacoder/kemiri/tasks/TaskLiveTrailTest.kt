package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test

class TaskLiveTrailTest {
    private val actor = BoardActivityActor(id = "main:1:run", kind = "worker", name = "fern", threadId = "main", conversationId = 1, runId = "run")
    private fun line(id: String, kind: String = "phase", text: String = "checking $id", minute: Int = id.single().code - 'a'.code) =
        BoardLiveLine(id = id, at = "2026-06-01T12:%02d:00Z".format(minute), kind = kind, text = text, actor = actor)
    private val a = line("a"); private val b = line("b", "result"); private val c = line("c"); private val d = line("d")

    @Test fun automaticLinesAndKindsItDoesNotKnowStayOut() {
        val fact = line("c", "fact", "passed a check")
        assertEquals(listOf(a, b, fact), visibleLiveLines(listOf(a, line("x", "future"), b, line("y", "auto"), fact)))
    }

    @Test fun aWorkersResultsLeaveOutItsPhasesAndTheOtherWorkers() {
        val other = b.copy(id = "o", actor = actor.copy(conversationId = 2))
        val fact = line("c", "fact", "passed a check")
        assertEquals(listOf(b, fact), reportedLiveLines(listOf(a, b, other, fact, line("y", "auto")), 1))
        assertEquals(listOf(other), reportedLiveLines(listOf(a, b, other), 2))
    }

    private class Memory(val saved: MutableMap<String, String> = mutableMapOf()) : LiveSeenStore {
        override fun read(key: String) = saved[key]
        override fun write(key: String, value: String) { saved[key] = value }
    }

    @Test fun checkpointsAdvanceWhileShownButTheDividerWaitsForTheNextVisit() {
        val store = Memory()
        val key = liveSeenKey("local", "bakery", "T1", 1)
        val first = LiveTrailVisit(store, key)
        assertEquals(LiveVisitState(emptySet(), emptySet()), first.update(listOf(a, b)))
        assertEquals(LiveVisitState(setOf("c"), setOf("c")), first.update(listOf(a, b, c)))
        assertEquals(LiveVisitState(setOf("c"), emptySet()), first.update(listOf(a, b, c)))
        assertEquals("""{"id":"c","at":"${c.at}"}""", store.saved[key])
        // A later visit starts at c; another task, project or worker has its own checkpoint.
        assertEquals(setOf("d"), LiveTrailVisit(store, key).update(listOf(a, b, c, d)).unseenIds)
        assertEquals(emptySet<String>(), LiveTrailVisit(store, key).update(listOf(a, b, c, d)).unseenIds)
        assertEquals(emptySet<String>(), LiveTrailVisit(store, liveSeenKey("local", "bakery", "T2", 1)).update(listOf(a, b, c, d)).unseenIds)
        assertNotEquals(key, liveSeenKey("other", "bakery", "T1", 1))
        assertNotEquals(key, liveSeenKey("local", "bakery", "T1", 2))
    }

    @Test fun anEvictedCheckpointCountsLinesNewerThanItsTime() {
        val store = Memory(mutableMapOf("k" to """{"id":"gone","at":"${b.at}"}"""))
        assertEquals(setOf("c", "d"), LiveTrailVisit(store, "k").update(listOf(a, b, c, d)).unseenIds)
        assertEquals(emptySet<String>(), LiveTrailVisit(Memory(mutableMapOf("k" to "not json")), "k").update(emptyList()).unseenIds)
    }

    @Test fun aFoldedSourceDoesNotHighlightEarlierLinesAgain() {
        val visit = LiveTrailVisit(Memory(), "k")
        assertEquals(LiveVisitState(emptySet(), emptySet()), visit.update(emptyList()))
        // With no checkpoint, the first lines of an open empty trail all count as new and arrive.
        assertEquals(LiveVisitState(setOf("a", "b"), setOf("a", "b")), visit.update(listOf(a, b)))
        assertEquals(LiveVisitState(setOf("a"), emptySet()), visit.update(listOf(a)))
    }

    @Test fun dividerLabelPointsUpAndIsSpokenWithoutTheArrow() {
        assertEquals("↑ New since you looked", LIVE_DIVIDER_LABEL)
        assertEquals("New since you looked: lines above", LIVE_DIVIDER_DESCRIPTION)
    }

    @Test fun aFinishedRunShowsAsOneWorkRowWithItsLines() {
        val fact = line("c", "fact", "passed a check")
        val label = "fern worked 10 minutes: 2 steps, 1 check"
        val entry = BoardTimelineEntry(at = "2026-06-01T12:10:00Z", kind = "worker", label = label, live =
            BoardTaskLive(listOf(a, b, fact), counters = BoardTaskLiveCounters(steps = 2, filesChanged = 0, filesSaved = 0, commits = 0, checks = 1)))
        val rows = taskActivityRows(ActivitySources(entries = listOf(entry), taskLiveEnabled = true))
        val row = rows.single()
        assertEquals(label, activityText(row.label))
        assertEquals(listOf(a, b, fact), visibleLiveLines(row.live!!.lines))
        assertEquals("live-run:a", row.id)
        assertNull(taskActivityRows(ActivitySources(entries = listOf(entry))).single().live)
    }
}
