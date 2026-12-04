package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.data.DeviceSettings
import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.features.tasks.taskMascotKind
import io.github.mitzacoder.kemiri.protocol.BoardTaskState
import io.github.mitzacoder.kemiri.ui.components.*
import org.junit.Assert.*
import org.junit.Test

class TaskMascotTest {
    @Test fun onlyLiveAndAttentionStatesReplaceQuietMarks() {
        val states = mapOf(
            "working" to TaskMascotKind.Working, "clarifying" to TaskMascotKind.Clarifying,
            "answer_needed" to TaskMascotKind.AnswerNeeded, "steps_needed" to TaskMascotKind.StepsNeeded,
            "review" to TaskMascotKind.Review, "failed" to TaskMascotKind.Failed,
            "paused" to null, "blocked_by_task" to null, "waiting_outside" to null, "todo" to null,
            "done" to null, "dropped" to null,
        )
        for ((kind, mascot) in states) {
            val task = task("T1").copy(state = BoardTaskState("in_progress", kind, "now", emptyList()))
            assertEquals(kind, mascot, taskMascotKind(task))
            assertNull(taskMascotKind(task.copy(archived = true)))
            assertNull(taskMascotKind(task.copy(state = task.state!!.copy(group = "later"))))
        }
        assertNull(taskMascotKind(task("T1", "in_progress")))
    }

    @Test fun motionBudgetPromotesTheNextVisibleCandidateAndRemembersArrivals() {
        val budget = TaskMascotMotionBudget()
        val tokens = List(15) { Any() }
        tokens.forEach(budget::register)
        assertEquals(12, tokens.count(budget::permits))
        assertFalse(budget.permits(tokens[12]))
        budget.release(tokens.first())
        assertTrue(budget.permits(tokens[12]))
        assertEquals(12, tokens.count(budget::permits))
        budget.register(tokens[12])
        assertEquals(12, tokens.count(budget::permits))
        assertFalse(budget.hasArrived("example", "review:1"))
        budget.arrived("example", "review:1")
        assertTrue(budget.hasArrived("example", "review:1"))
        assertFalse(budget.hasArrived("example", "review:2"))
    }

    @Test fun onlyLiveStatesLoopAndNeedsYouNudgesSettle() {
        assertEquals(setOf(TaskMascotKind.Working, TaskMascotKind.Clarifying), TaskMascotKind.entries.filter { it.loopsInList() }.toSet())
        for (kind in listOf(TaskMascotKind.AnswerNeeded, TaskMascotKind.StepsNeeded, TaskMascotKind.Review, TaskMascotKind.Failed)) {
            val duration = taskMascotPicture(kind).durationMs
            val offset = kind.arrivalOffsetMs()
            val still = taskMascotPose(kind, 0, false, true)
            assertEquals(still, taskMascotPose(kind, duration, true, true))
            assertTrue((offset until duration step 50).any { taskMascotPose(kind, it, true, true) != still })
        }
    }

    @Test fun workingRowsSpreadAcrossTheFullCycleAndHidePropsWhenStill() {
        val duration = taskMascotPicture(TaskMascotKind.Working).durationMs
        assertEquals(12000L, duration)
        val phases = (12..29).map { mascotMotionPhase("T$it", duration) }
        assertEquals(phases.size, phases.distinct().size)
        assertTrue(phases.max() - phases.min() > 10000L)
        assertEquals(MascotPose(), taskMascotPose(TaskMascotKind.Working, 4460, false, true))
        assertEquals(1f, taskMascotPose(TaskMascotKind.Working, 4460, true, true).pencilOpacity, .001f)
    }

    @Test fun devicePreferenceDefaultsOnAndRoundTripsOff() {
        assertTrue(wireJson.decodeFromString(DeviceSettings.serializer(), "{}").taskMascots)
        val off = DeviceSettings(taskMascots = false)
        assertFalse(wireJson.decodeFromString(DeviceSettings.serializer(), wireJson.encodeToString(DeviceSettings.serializer(), off)).taskMascots)
    }
}
