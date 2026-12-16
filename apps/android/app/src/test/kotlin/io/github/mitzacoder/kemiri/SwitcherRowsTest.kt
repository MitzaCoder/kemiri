package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.features.chat.FAILURE_LINE_FALLBACK
import io.github.mitzacoder.kemiri.features.chat.JobGlyph
import io.github.mitzacoder.kemiri.features.chat.compactAge
import io.github.mitzacoder.kemiri.features.chat.switcherJob
import io.github.mitzacoder.kemiri.features.coordinators.coordinatorQuietLine
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class SwitcherRowsTest {
    private val now = Instant.parse("2026-11-17T12:00:00Z").toEpochMilli()
    private fun thread(state: String, status: String = "idle", extra: String = ""): ThreadSummary = Json { ignoreUnknownKeys = true }.decodeFromString("""{
        "id":"t","title":"t","status":"$status","state":"$state","main":false,"startedBy":"main",
        "scheduleId":null,"conversationId":42,"model":null,"thinkingLevel":null,"onFinish":"record",
        "runningWorkers":0,"ownedTasks":[],"openQuestions":0,"current":null,"summary":null,"failure":null,
        "createdAt":"2026-11-17T09:00:00Z","updatedAt":"2026-11-17T09:00:00Z","finishedAt":null,"archived":false $extra}""")

    @Test fun quietLineStartsWithOpenRequestsElseOpenTasksAndNamesActivityOnlyWhileWorking() {
        assertEquals("5 open", coordinatorQuietLine(thread("paused", extra = ""","openTasks":5"""), null))
        assertEquals("2 open", coordinatorQuietLine(thread("paused", extra = ""","openTasks":5"""), 2))
        assertEquals("All clear", coordinatorQuietLine(thread("paused", extra = ""","openTasks":0"""), null))
        assertEquals("", coordinatorQuietLine(thread("paused"), null))
        assertEquals("3 open · Rebuilding checkout", coordinatorQuietLine(thread("working", "running", ""","openTasks":3""").copy(current = "Rebuilding checkout"), null))
        assertEquals("Working", coordinatorQuietLine(thread("working", "running", ""","openTasks":0"""), null))
        assertEquals("1 open · Paused", coordinatorQuietLine(thread("paused", extra = ""","openTasks":1,"held":true"""), null))
        assertEquals("2 open · Archived", coordinatorQuietLine(thread("paused", extra = ""","openTasks":2""").copy(archived = true), null))
    }

    @Test fun aJobIsOneLineAndOnlyFailedAndNeedsYouAddAWordAndAPlainSentence() {
        val failed = thread("failed", "failed", ""","failureLine":"The monthly spend limit was reached. Message it to try again." """).copy(failure = "429 raw provider text")
        val view = switcherJob(failed, emptyList(), now)
        assertEquals("Failed", view.word)
        assertEquals("The monthly spend limit was reached. Message it to try again.", view.line)
        assertEquals(JobGlyph.Failed, view.glyph)
        assertEquals("3h", view.age)
        assertEquals(FAILURE_LINE_FALLBACK, switcherJob(thread("failed", "failed").copy(failure = "429 raw provider text"), emptyList(), now).line)
        for (state in listOf("working", "paused")) switcherJob(thread(state), emptyList(), now).let { assertNull(it.word); assertNull(it.line) }
        assertEquals(JobGlyph.Finished, switcherJob(thread("finished", "done"), emptyList(), now).glyph)
        assertTrue(switcherJob(thread("stopped", "stopped"), emptyList(), now).settled)
    }

    @Test fun ageUsesOneUnit() {
        assertEquals("now", compactAge("2026-11-17T11:59:30Z", now))
        assertEquals("12m", compactAge("2026-11-17T11:48:00Z", now))
        assertEquals("3h", compactAge("2026-11-17T09:00:00Z", now))
        assertEquals("2d", compactAge("2026-11-15T12:00:00Z", now))
    }
}
