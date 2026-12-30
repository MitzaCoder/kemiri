package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.data.BoardView
import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.features.coordinators.CoordinatorTaskScope
import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.features.tasks.board.needsYouCount
import io.github.mitzacoder.kemiri.navigation.*
import io.github.mitzacoder.kemiri.protocol.*
import java.io.File
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

/** `fixtures/needs-you.json` pins the rows every Needs you number counts; the web's needs-you.test.ts reads the same file. */
class NeedsYouTest {
    private val shared = Json.parseToJsonElement(File("../../../fixtures/needs-you.json").readText()).jsonObject
    private val board = wireJson.decodeFromJsonElement(Board.serializer(), shared.getValue("board"))
    private val threads = shared.getValue("threads").jsonArray.map { row ->
        val thread = row.jsonObject
        fun text(name: String) = (thread[name] as? JsonPrimitive)?.contentOrNull
        ThreadSummary(id = text("id")!!, title = text("title")!!, status = "idle", main = thread.getValue("main").jsonPrimitive.boolean, kind = text("kind"),
            parentThreadId = text("parentThreadId"), startedBy = null, scheduleId = null, conversationId = 1, model = null, thinkingLevel = null, onFinish = "record",
            runningWorkers = 0, ownedTasks = emptyList(), openQuestions = 0, current = null, summary = null, failure = null, createdAt = "", updatedAt = "", finishedAt = null, archived = false,
            attentionFailures = thread.getValue("attentionFailures").jsonArray.map { wireJson.decodeFromJsonElement(AttentionFailure.serializer(), it) })
    }
    private val expected = shared.getValue("expected").jsonObject
    private fun attention(name: String) = expected.getValue("attention").jsonObject.getValue(name).jsonPrimitive.int

    @Test fun everyListShowsAsManyRowsAsTheServerCounts() {
        for (name in listOf("all", "main", "shop")) {
            val rows = expected.getValue("rows").jsonObject.getValue(name).jsonPrimitive.int
            val scope = CoordinatorTaskScope(threads, name.takeUnless { it == "all" })
            val tasks = scope.tasks(board.tasks)
            val questions = scope.questions(board.questions)
            val section = taskFamilySections(taskSections(tasks, questions), true).first { it.id == TaskSectionId.NeedsYou }
            val failures = scope.failures(section.rows.map { it.task })
            assertEquals(name, rows, taskFamilyCount(section, true) + looseWaiting(questions, board.tasks).size + failures.size)
            assertEquals(name, rows, needsYouCount(requestRows(tasks, true), questions, board.tasks) + failures.size)
        }
    }

    @Test fun laterOffersWhatEachDrawerLineCounts() {
        fun later(kind: AttentionKind) = drawerLaterTargets(BoardView(board), kind).size
        assertEquals(attention("warnings"), later(AttentionKind.Warning))
        assertEquals(attention("review"), later(AttentionKind.Review))
        // A question on a closed task has no request to postpone.
        assertEquals(attention("questions") - 1, later(AttentionKind.Question))
    }
}
