package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.data.applyBoardDelta
import io.github.mitzacoder.kemiri.data.withWorkersOf
import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.features.tasks.page.*
import io.github.mitzacoder.kemiri.protocol.*
import java.io.File
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

/** The one-page task view. `fixtures/task-page.json` pins the rules it shares with the web, whose test reads the same file. */
class TaskPageTest {
    private val shared = Json.parseToJsonElement(File("../../../fixtures/task-page.json").readText()).jsonObject
    private fun at(minutes: Int) = "2026-06-01T12:%02d:00Z".format(minutes)
    private val now = isoMillis(at(30))
    private fun cases(name: String) = shared.getValue(name).jsonArray
    private fun JsonObject.text(key: String) = (get(key) as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.long(key: String) = (get(key) as? JsonPrimitive)?.longOrNull
    private fun JsonElement.texts() = jsonArray.map { it.jsonPrimitive.content }
    private fun state(kind: String, refs: List<String> = emptyList(), live: Boolean = false) =
        BoardTaskState("in_progress", kind, at(0), refs, liveWorkSince = at(0).takeIf { live })
    private fun worker(id: Long, state: String = "working", failure: String? = null) = BoardTaskWorker(
        id = "main:$id", name = "internal-name-$id", threadId = "main", conversationId = id, title = "Bake", state = state, runStartedAt = at(10),
        failure = failure, endedAt = at(20).takeIf { state == "failed" },
        plan = listOf(BoardLivePlanStep("Knead the dough", "done"), BoardLivePlanStep("Heat the oven", "doing")),
    )
    private fun counts(given: JsonObject): BoardWorkerCounts {
        fun of(key: String) = given.long(key) ?: 0
        return BoardWorkerCounts(of("working"), of("quiet"), of("waiting"), of("failed"), of("finished"), of("stopped"), of("active"), of("total"))
    }
    private fun results(text: String) = ReportSectionContent.Mirror(text)

    @Test fun stagesAndTheOrderOfTheirSections() {
        fun stage(name: String) = TaskPageStage.entries.first { it.name.equals(name, ignoreCase = true) }
        for (case in cases("stages").map { it.jsonObject }) {
            val given = case.getValue("task").jsonObject
            val base = task("T1", given.text("status")!!)
            val shown = base.copy(state = given.text("kind")?.let { state(it, live = given.text("live") == "true") }, report = base.report.copy(results = given.text("results").orEmpty()))
            assertEquals(case.text("name"), stage(case.text("stage")!!), taskPageStage(shown, given.text("hasParts") == "true", given.long("activeWorkers")?.toInt() ?: 0))
        }
        for ((name, order) in shared.getValue("sections").jsonObject) {
            assertEquals(order.texts().map(String::lowercase), taskPageSections(stage(name)).map { it.name.lowercase() })
        }
    }

    @Test fun workerCountsTimesAndReasons() {
        for (case in cases("workersHeading").map { it.jsonArray }) assertEquals(case[2].jsonPrimitive.content, workersHeading(case[0].jsonPrimitive.int, case[1].jsonPrimitive.int))
        for (case in cases("finishedPartsHeading").map { it.jsonArray }) {
            assertEquals(case[3].jsonPrimitive.content, finishedPartsHeading(case[0].jsonPrimitive.int, case[1].jsonPrimitive.int, case[2].jsonPrimitive.int))
        }
        for (case in cases("minutesWords").map { it.jsonArray }) assertEquals(case[1].jsonPrimitive.content, minutesWords(case[0].jsonPrimitive.long))
        for (case in cases("workerCountWords").map { it.jsonObject }) {
            assertEquals(case.getValue("words").texts(), workerCountWords(counts(case.getValue("counts").jsonObject), case.text("quietSince"), isoMillis(case.text("now"))).map { it.text })
        }
        for (case in cases("workerReasons").map { it.jsonObject }) {
            val given = case.getValue("worker").jsonObject
            fun part(key: String) = given[key]?.jsonObject
            val shown = worker(1, given.text("state")!!, given.text("failure")).copy(
                quiet = part("quiet")?.let { Json.decodeFromJsonElement(BoardWorkerQuiet.serializer(), it) },
                waiting = part("waiting")?.let { Json.decodeFromJsonElement(BoardWorkerWait.serializer(), it) })
            assertEquals(case.text("reason"), workerReason(shown) { "<$it>" })
        }
        assertNull(durationWords("not a time", now))
    }

    private val partCases = cases("parts").map { it.jsonObject }
    private val partTasks = partCases.map { case ->
        val id = case.text("id")!!
        val blockedBy = case["blockedBy"]?.texts().orEmpty()
        task(id, "in_progress").copy(title = "Part $id", state = state(case.text("state")!!, blockedBy), blockedBy = blockedBy,
            workers = case.text("worker")?.let { listOf(worker(id.drop(1).toLong(), it, "No flour left".takeIf { _ -> it == "failed" })) })
    }
    private val digest = PartsDigest(partCases.map { case ->
        PartsDigestPartsItem(case.text("id")!!, "T1", "Part ${case.text("id")}", case.text("state")!!, case.text("summary").orEmpty(), PartsDigestPartsItemChecks(0, 0, 0), 0, dropReason = case.text("dropReason"))
    }, 1, partCases.size.toLong(), 0, 0)
    private fun rows(digest: PartsDigest, tasks: List<BoardTask>) = partRows(digest, tasks, emptyList()) { it.workers.orEmpty() }

    @Test fun standingNoteAndOrderOfTheParts() {
        val rows = rows(digest, partTasks)
        assertEquals(cases("partOrder").map { it.jsonPrimitive.content }, rows.map { it.id })
        for (case in partCases) {
            val row = rows.single { it.id == case.text("id") }
            assertEquals(row.id, case.text("standing")!!.replace("_", ""), row.standing.name.lowercase())
            assertEquals(row.id, case.text("note"), row.note)
        }
    }

    @Test fun aTickOrANewPulseNeverMovesARowAndLeavesTheOthersEqual() {
        val before = rows(digest, partTasks)
        val ticked = partTasks.map { if (it.id == "T4") it.copy(workers = listOf(it.workers!!.single().copy(pulse = BoardTaskLivePulse("Running tests", since = at(29))))) else it }
        val after = rows(digest, ticked)
        assertEquals(before.map { it.id }, after.map { it.id })
        // An equal row is not drawn again.
        assertEquals(before.filter { it.id != "T4" }, after.filter { it.id != "T4" })
        val finished = digest.copy(parts = digest.parts.map { if (it.id == "T3") it.copy(state = "done") else it })
        assertEquals(listOf("T4", "T7"), rows(finished, partTasks).take(2).map { it.id })
        assertTrue(rows(finished, partTasks).single { it.id == "T3" }.activeWorkers.isEmpty())
    }

    @Test fun reportHeadingAndTheOneLineNext() {
        for (case in cases("reportHeading").map { it.jsonObject }) assertEquals(case.text("heading"), reportHeading(results(case.text("results")!!), TaskPageStage.UnderWay))
        assertEquals("Result", reportHeading(results("It works."), TaskPageStage.Finished))
        assertNull(reportHeading(ReportSectionContent.Blocks(listOf(ReportBlock.Heading("What customers see"))), TaskPageStage.Finished))
        for (case in cases("nextAsOneLine").map { it.jsonArray }) assertEquals(case[1].jsonPrimitive.contentOrNull, nextAsOneLine(results(case[0].jsonPrimitive.content)))
        assertEquals("Merge it.", nextAsOneLine(ReportSectionContent.Blocks(listOf(ReportBlock.NextAction("Merge it.")))))
    }

    @Test fun theFactOnEachDetailsRow() {
        for (case in cases("checksFact").map { it.jsonObject }) {
            val checks = case.getValue("checks").jsonArray.map { it.jsonArray }.map { BoardReportCheck("Taste", it[0].jsonPrimitive.content, it[1].jsonPrimitive.longOrNull, at = at(0)) }
            assertEquals(ChecksFact(case.text("text")!!, case.getValue("failed").jsonPrimitive.boolean), checksFact(checks))
        }
        for (case in cases("deliveryFact").map { it.jsonObject }) {
            val commits = List(case.long("commits")!!.toInt()) { "$it" }
            val delivery = if (commits.isEmpty()) null else BoardTaskTimelineResponseDelivery(commits, case.long("landed")?.let { BoardTaskTimelineResponseDeliveryIntegration("main", it) }, deployment = case.text("deployment"))
            assertEquals(case.text("text"), deliveryFact(delivery, case.text("verdict")))
        }
        for (case in cases("notesFact").map { it.jsonObject }) {
            val counts = (case["counts"] as? JsonObject)?.let { Json.decodeFromJsonElement(BoardFeedbackCounts.serializer(), it) }
            assertEquals(case.text("text"), notesFact(counts, case.long("entries")!!.toInt()))
        }
        for (case in cases("linkedTasksFact").map { it.jsonObject }) {
            val groups = case.getValue("groups").jsonObject.map { (kind, count) -> TaskLinkGroup(kind, kind, List(count.jsonPrimitive.int) { TaskLinkTarget("T$it", "", null, false) }) }
            assertEquals(case.text("text"), linkedTasksFact(groups))
        }
        for (case in cases("timeFact").map { it.jsonArray }) {
            assertEquals(case[3].jsonPrimitive.content, timeFact(case[0].jsonPrimitive.longOrNull, case[1].jsonPrimitive.long, case[2].jsonPrimitive.boolean))
        }
        assertEquals("Last change 5 min ago, 2 messages", activityFact(at(25), now, 2))
    }

    @Test fun linksThatStandElsewhereOnThePageAreNotRepeated() {
        val task = task("T1").copy(subtasks = listOf("T2"), blockedBy = listOf("T3", "T4"), parent = "T9")
        fun kinds(parts: Boolean, request: Boolean, blockers: Set<String>) = linkGroupsNotShownElsewhere(linkGroups(task, emptyList()), parts, request, blockers).associate { group -> group.kind to group.items.map { it.id } }
        assertEquals(mapOf("blockedBy" to listOf("T4")), kinds(parts = true, request = true, blockers = setOf("T3")))
        assertEquals(setOf("parent", "subtasks"), kinds(parts = false, request = false, blockers = setOf("T3", "T4")).keys)
    }

    @Test fun theReadingPlaceHoldsTheFocusedBlockInViewOtherwiseTheInnermostFirstOneThatDidNotMoveItself() {
        val given = shared.getValue("readingBlock").jsonObject
        val blocks = given.getValue("blocks").jsonArray.map { it.jsonArray }.map { ReadingBlock(it[0].jsonPrimitive.content, it[1].jsonPrimitive.int, it[2].jsonPrimitive.int) }
        for (case in given.getValue("held").jsonArray.map { it.jsonObject }) {
            val top = case.long("top")!!.toInt()
            assertEquals("$case", case.text("block"), readingBlock(blocks, top, top + 300, case["moved"]?.texts().orEmpty().toSet(), case.text("focused"))?.id)
        }
    }

    @Test fun theServerCountsAndAnOlderServerIsCountedFor() {
        val actor = BoardActivityActor("main:11:1", "worker", "web", "main", conversationId = 11, runId = "1")
        val activity = BoardTaskActivity("working", "web is testing", at(8), listOf(actor.id), actor = actor)
        val part = task("T2", "in_progress").copy(state = state("working", live = true).copy(runningWork = activity, sentence = activity), workerIds = listOf("web", "tester"), live = BoardTaskLive(emptyList(), plan = worker(1).plan))
        val parts = PartsDigest(listOf(PartsDigestPartsItem("T2", "T1", "Part", "working", "", PartsDigestPartsItemChecks(0, 0, 0), 0)), 0, 1, 1, 0)
        val request = task("T1", "in_progress").copy(state = state("working", live = true).copy(runningWork = activity), partsDigest = parts)
        fun summary(id: String, conversation: Long, taskId: String, lastReport: String? = null) = WorkerSummary(id = id, title = "Bake", status = "running", model = ModelRef("demo", "demo-1"), thinkingLevel = null,
            isolation = "shared", workspacePath = null, conversationId = conversation, threadId = "main", taskId = taskId, spawnedByCallId = null, createdAt = at(2), updatedAt = at(9), lastReport = lastReport, failure = null)
        val project = listOf(summary("web", 11, "T2"), summary("tester", 12, "T2", "Tested once."), summary("other", 13, "T9"))
        val older = workOnTask(request, parts, listOf(part), emptyList(), project, serverSendsWorkers = false)
        assertTrue(older.ownWorkers.isEmpty())
        assertEquals(listOf(Triple("tester", null, null), Triple("web", 2, at(2))), older.partWorkers.map { Triple(it.name, it.plan?.size, it.runStartedAt) })
        assertEquals(listOf(2L, 0L, 2L), listOf(older.counts.working, older.counts.quiet, older.counts.active))
        val sent = NO_WORKERS.copy(working = 1, active = 1, total = 9)
        assertEquals(sent, workOnTask(request.copy(workerCounts = sent), parts, listOf(part), emptyList(), project, serverSendsWorkers = true).counts)
    }

    @Test fun workerFactsArriveWithoutTheRestOfTheTask() {
        val first = worker(1); val second = worker(2)
        val board = Board(tasks = listOf(task("T1").copy(workers = listOf(first), workerCounts = NO_WORKERS), task("T2")), questions = emptyList(), decisions = emptyList(), updatedAt = null)
        fun delta(vararg changes: BoardTaskWorkersDelta) = BoardDeltaEvent(projectId = "p", baseSequence = 1, sequence = 2, updatedAt = null, taskWorkers = changes.toList())
        val sent = NO_WORKERS.copy(quiet = 1, working = 1, active = 2, total = 2)
        val quiet = first.copy(state = "quiet")
        val both = applyBoardDelta(board, delta(BoardTaskWorkersDelta("T1", BoardWorkersDelta(upsert = listOf(quiet, second), order = listOf(second.id, first.id)), sent)))!!
        assertEquals(listOf(second, quiet), both.tasks[0].workers)
        assertEquals(sent, both.tasks[0].workerCounts)
        assertSame(board.tasks[1], both.tasks[1])
        // Counts alone leave the workers; no counts takes them away, and so does removing the last worker.
        assertEquals(listOf(second, quiet), applyBoardDelta(both, delta(BoardTaskWorkersDelta("T1", workerCounts = NO_WORKERS)))!!.tasks[0].workers)
        val gone = applyBoardDelta(both, delta(BoardTaskWorkersDelta("T1", BoardWorkersDelta(remove = listOf(first.id, second.id)))))!!.tasks[0]
        assertNull(gone.workers)
        assertNull(gone.workerCounts)
        // An unknown task means the stream does not fit this board: read it again.
        assertNull(applyBoardDelta(board, delta(BoardTaskWorkersDelta("T9"))))
        assertEquals(listOf(first), task("T1").withWorkersOf(board.tasks[0]).workers)
    }
}
