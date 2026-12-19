package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.features.tasks.briefQuestion
import io.github.mitzacoder.kemiri.protocol.BoardTaskState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TaskBriefTest {
    private val task = task("T1").copy(state = BoardTaskState("needs_you", "answer_needed", "now", listOf("Q2")))
    private val first = question("Q1", task.id)
    private val focused = question("Q2", task.id)

    @Test fun answerTargetsTheQuestionNamedByTheBoard() {
        assertEquals(focused, briefQuestion(task, listOf(first, focused)))
        assertEquals(first, briefQuestion(task, listOf(first, focused.copy(postponed = true))))
    }

    @Test fun noPromptForOtherTasksAgentsResolvedQuestionsOrLater() {
        assertNull(briefQuestion(task, listOf(first.copy(taskId = "T2"), focused.copy(waitingOn = "agent"),
            first.copy(status = "answered"), focused.copy(postponed = true))))
        assertNull(briefQuestion(task.copy(state = task.state?.copy(group = "later")), listOf(first)))
        assertNull(briefQuestion(task.copy(status = "done"), listOf(first)))
    }
}
