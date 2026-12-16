package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.time.Instant

class BackgroundJobPageTest {
    private val now = Instant.parse("2026-11-17T12:00:00Z").toEpochMilli()
    private fun job() = ThreadSummary(
        id = "garden", title = "Garden", status = "idle", main = false, startedBy = "main", scheduleId = null,
        conversationId = 42, model = null, thinkingLevel = null, onFinish = "record", runningWorkers = 0,
        ownedTasks = emptyList(), openQuestions = 0, current = null, summary = null,
        failure = null, createdAt = "2026-11-17T09:00:00Z", updatedAt = "2026-11-17T11:00:00Z",
        finishedAt = null, archived = false)
    @Test fun startersAndRelativeTimeMirrorWeb() {
        assertEquals("Started by Main chat 3 hr ago", backgroundJobFacts(job(), now).origin)
        assertEquals("Started by you 3 hr ago", backgroundJobFacts(job().copy(startedBy = "user"), now).origin)
        assertEquals("Started by a schedule 3 hr ago", backgroundJobFacts(job().copy(startedBy = "schedule"), now).origin)
        assertEquals("Started by schedule Nightly 3 hr ago", backgroundJobFacts(job().copy(startedBy = "schedule"), now, "Nightly").origin)
    }
    @Test fun outcomesAndStopVisibilityUseEmittedStateOrFallback() {
        for (state in listOf("needs_you", "working", "paused")) {
            val facts = backgroundJobFacts(job().copy(state = state), now)
            assertNull(facts.outcome)
            assertTrue(facts.canStop)
        }
        val finished = backgroundJobFacts(job().copy(status = "done"), now)
        assertEquals("Finished 1 hr ago. Its report is in Main chat.", finished.outcome)
        assertFalse(finished.canStop)
        val stopped = backgroundJobFacts(job().copy(state = "stopped", finishedAt = "2026-11-17T10:00:00Z"), now)
        assertEquals("Stopped 2 hr ago. Main chat keeps what it reported so far.", stopped.outcome)
        assertFalse(stopped.canStop)
        val failed = backgroundJobFacts(job().copy(status = "failed"), now)
        assertEquals("Failed 1 hr ago. Send a message to retry.", failed.outcome)
        assertTrue(failed.canStop)
    }
    @Test fun theLineUnderATitleIsOneShortStateWithTheParentAfterIt() {
        assertEquals("Working · for General", jobStateLine("working", "General").line)
        assertEquals(JobStateLine("Needs you", "Needs you · for General", JobTone.Needs), jobStateLine("needs_you", "General"))
        assertEquals("Finished · report is in General", jobStateLine("finished", "General").line)
        assertEquals(JobTone.Idle, jobStateLine("stopped", "General").tone)
        assertEquals(JobTone.Failed, jobStateLine("failed", "General").tone)
        assertEquals("Working · for Tidy the export", workerStateLine("running", "Tidy the export").line)
        assertEquals("Finished · report is in Tidy the export", workerStateLine("done", "Tidy the export").line)
        assertEquals("General sees only this job’s report, not what you write here.", jobReportNote("General", true))
        assertEquals("The main chat does not see what you write here, only the job's report.", jobReportNote("Main chat", false))
    }
    @Test fun aJobPageIsAJobRouteOnly() {
        val main = Destination.Chat("b", "p")
        assertFalse(isBackgroundJobPage(main))
        assertFalse(isBackgroundJobPage(main.copy(threadId = "main")))
        assertFalse(isBackgroundJobPage(main.copy(threadId = "garden", workerId = "worker")))
        assertTrue(isBackgroundJobPage(main.copy(threadId = "garden")))
    }
    @Test fun parentTitleAndRouteFollowTheJobOrWorker() {
        val general = job().copy(id = "main", title = "General", main = true)
        val garden = job().copy(parentThreadId = "main")
        val route = Destination.Chat("b", "p", threadId = "garden")
        assertEquals("General", chatParentTitle(route, listOf(general, garden)))
        assertEquals("Main chat", chatParentTitle(route, listOf(garden)))
        assertEquals("Garden", chatParentTitle(route.copy(workerId = "w"), listOf(general, garden)))
        assertEquals("General", chatParentTitle(Destination.Chat("b", "p", workerId = "w"), listOf(general, garden)))
        assertEquals(route.copy(threadId = null), chatParentRoute(route, listOf(general, garden)))
        assertEquals(route.copy(workerId = null), chatParentRoute(route.copy(workerId = "w"), listOf(garden)))
    }
    @Test fun drawerNamesOnlyTheOpenJobAndFallsBackToItsId() {
        val route = Destination.Chat("b", "p", threadId = "garden")
        assertEquals("Open: Garden", openBackgroundJobLabel(route, listOf(job())))
        assertEquals("Open: garden", openBackgroundJobLabel(route, emptyList()))
        assertNull(openBackgroundJobLabel(route.copy(threadId = null), listOf(job())))
        assertNull(openBackgroundJobLabel(route.copy(workerId = "worker"), listOf(job())))
        assertNull(openBackgroundJobLabel(null, listOf(job())))
    }
    @Test fun theQuestionLineOnlyGetsThisJobsOpenQuestions() {
        fun question(id: String, thread: String, status: String = "open"): BoardQuestion = Json.decodeFromString("""{
            "id":"$id","revision":1,"text":"Keep originals?","kind":"question","status":"$status","threadId":"$thread",
            "taskId":null,"options":[],"answer":null,"askedAt":"2026-11-17T09:00:00Z","answeredAt":null}""")
        val questions = listOf(question("Q1", "garden"), question("Q2", "other"), question("Q3", "garden", "answered"), question("Q4", "garden"))
        assertEquals(listOf("Q1", "Q4"), backgroundJobQuestions(questions, "garden").map { it.id })
    }
    @Test fun questionLineNoteStopAndDiskAreWiredAtTheirOnlySurfaces() {
        val root = File("src/main/kotlin/io/github/mitzacoder/kemiri")
        val chat = root.resolve("features/chat/ChatScreen.kt").readText()
        assertFalse(chat.contains("BoardQuestionPin"))
        assertFalse(chat.contains("BackgroundJobBand"))
        assertTrue(chat.contains("JobQuestionLine(context, job)"))
        assertTrue(chat.contains("AnimatedVisibility(composerFocused"))
        assertTrue(chat.contains("val clean = cleanPreference\n"))
        assertFalse(File(root, "features/chat/BackgroundJobBand.kt").exists())
        val header = root.resolve("navigation/ProjectHeader.kt").readText()
        assertTrue(header.contains("ThisChatMenuGroup(context"))
        assertTrue(header.contains("ThreadStopConfirmation(context"))
        assertTrue(header.contains("DiskMenuRows(context"))
        assertFalse(header.contains("StatusBadge(io.github.mitzacoder.kemiri.features.chat.threadState"))
        assertFalse(root.resolve("features/status/StatusViews.kt").readText().contains("DiskWarningStrip"))
        assertTrue(root.resolve("features/panels/PanelsScreen.kt").readText().contains("ThreadStopConfirmation(context"))
    }
}
