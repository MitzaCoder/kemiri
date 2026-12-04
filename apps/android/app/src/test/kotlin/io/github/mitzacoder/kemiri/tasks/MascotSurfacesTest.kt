package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.features.notifications.NOTIFICATION_KIND_INFO
import io.github.mitzacoder.kemiri.features.notifications.alertMascotKind
import io.github.mitzacoder.kemiri.features.tasks.overview.overviewMascotKind
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.TaskMascotKind
import org.junit.Assert.*
import org.junit.Test

class MascotSurfacesTest {
    private fun snapshot() = OverviewEvent(
        asOf = "2026-01-01T00:00:00Z", scope = OverviewGetResponseScope("sample", "main"),
        counts = OverviewGetResponseCounts(2, 1, 0), waiting = emptyList(),
        inFlight = listOf("T1", "T2").map { OverviewGetResponseInFlightItem(requestId = it, heldUp = false) },
        week = OverviewGetResponseWeek(requests = 0, parts = 0, perDay = emptyList(), sentBack = 0, reopened = 0),
        more = OverviewGetResponseMore(heldUpTodayMs = 0.0, statusTimes = emptyList(),
            runs = OverviewGetResponseMoreRuns(0, 99, 0, 0, 0.0), questions = OverviewGetResponseMoreQuestions(0, 0),
            checks = OverviewGetResponseMoreChecks(0, 0), runningJobs = emptyList()),
        estimateInputs = OverviewGetResponseEstimateInputs(emptyList()),
    )
    private fun stateTask(id: String, kind: String, group: String = "in_progress") =
        task(id).copy(state = BoardTaskState(group, kind, "now", emptyList()))
    private fun wait(kind: String) = OverviewGetResponseWaitingItem(kind, null, null, since = "now", holdsParts = 0)

    @Test fun overviewPriorityOnlyUsesTheCurrentScope() {
        val snapshot = snapshot()
        val tasks = mutableMapOf("T1" to stateTask("T1", "working"), "T2" to stateTask("T2", "review", "needs_you"),
            "T3" to stateTask("T3", "failed", "needs_you"))
        assertEquals(TaskMascotKind.Review, overviewMascotKind(snapshot, tasks))
        val waiting = snapshot.copy(waiting = listOf(wait("question")))
        assertEquals(TaskMascotKind.AnswerNeeded, overviewMascotKind(waiting, tasks))
        tasks["T2"] = stateTask("T2", "failed", "needs_you")
        assertEquals(TaskMascotKind.Failed, overviewMascotKind(waiting, tasks))
        tasks["T2"] = stateTask("T2", "failed", "later")
        assertEquals(TaskMascotKind.Working, overviewMascotKind(snapshot, tasks))
    }

    @Test fun overviewHasAQuietPictureOnlyForRealWork() {
        val snapshot = snapshot().copy(counts = OverviewGetResponseCounts(1, 0, 0),
            inFlight = listOf(OverviewGetResponseInFlightItem(requestId = "T2", heldUp = false)))
        assertEquals(TaskMascotKind.BlockedByTask, overviewMascotKind(snapshot, mapOf("T2" to stateTask("T2", "blocked_by_task", "waiting"))))
        assertEquals(TaskMascotKind.Later, overviewMascotKind(snapshot, mapOf("T2" to stateTask("T2", "review", "later"))))
        val empty = snapshot.copy(counts = OverviewGetResponseCounts(0, 0, 0), inFlight = emptyList())
        assertNull(overviewMascotKind(empty, emptyMap()))
        assertEquals(TaskMascotKind.Done, overviewMascotKind(empty.copy(week = empty.week.copy(requests = 1)), emptyMap()))
        assertEquals(TaskMascotKind.Working, overviewMascotKind(empty.copy(more = empty.more.copy(runningJobs = listOf("job"))), emptyMap()))
    }

    @Test fun bannerPictureDescribesTheEvent() {
        NOTIFICATION_KIND_INFO.filter { it.failure }.forEach { assertEquals(it.kind, TaskMascotKind.Failed, alertMascotKind(it.kind)) }
        assertEquals(TaskMascotKind.AnswerNeeded, alertMascotKind("board_question"))
        assertEquals(TaskMascotKind.AnswerNeeded, alertMascotKind("login_prompt"))
        assertEquals(TaskMascotKind.StepsNeeded, alertMascotKind("task_steps"))
        assertEquals(TaskMascotKind.Review, alertMascotKind("task_review"))
        listOf("reply", "worker_report", "thread_finished", "work_finished", "schedule_done").forEach { assertEquals(it, TaskMascotKind.Done, alertMascotKind(it)) }
        assertEquals(TaskMascotKind.WaitingOutside, alertMascotKind("usage_limit_reached"))
        assertEquals(TaskMascotKind.Paused, alertMascotKind("usage_drain_paused"))
        assertNull(alertMascotKind("usage_drain_warning"))
        assertNull(alertMascotKind("later_back"))
    }
}
