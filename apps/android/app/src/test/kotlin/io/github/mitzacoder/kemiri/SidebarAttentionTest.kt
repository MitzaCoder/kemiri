package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.data.BoardView
import io.github.mitzacoder.kemiri.features.coordinators.coordinatorBadges
import io.github.mitzacoder.kemiri.navigation.*
import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test

class SidebarAttentionTest {
    private val empty = ProjectAttention(0, 0, 0, 0, null, 0, 0, 0, null, null, null, null, null)
    private fun project(id: String, attention: ProjectAttention? = null) = ProjectSummary(
        id = id, name = id, path = "/test", coordinator = WorkerDefaults(ModelRef("faux", "faux-1"), null),
        workerModels = emptyList(), checkIns = ProjectCheckIns(true, 10),
        state = "open", activity = ProjectActivity("idle", 0, null, null), attention = attention,
    )

    private fun thread(id: String, kind: String = "coordinator", order: Long = 0) = ThreadSummary(
        id = id, title = id, status = "idle", main = id == "main", kind = kind, order = order, startedBy = null,
        scheduleId = null, conversationId = 1, model = null, thinkingLevel = null, onFinish = "record", runningWorkers = 0,
        ownedTasks = emptyList(), openQuestions = 0, current = null, summary = null, failure = null, createdAt = "", updatedAt = "",
        finishedAt = null, archived = false,
    )

    @Test fun projectCountsColourByFailureReviewOnlyAndOtherwiseAmber() {
        assertEquals(AttentionNumberTone.Warn, projectAttentionTone(project("q", empty.copy(questions = 1))))
        assertEquals(AttentionNumberTone.Warn, projectAttentionTone(project("steps", empty.copy(stepsTasks = 1))))
        assertEquals(AttentionNumberTone.Calm, projectAttentionTone(project("review", empty.copy(reviewTasks = 2))))
        assertEquals(AttentionNumberTone.Bad, projectAttentionTone(project("failed", empty.copy(failedWorkers = 1))))
        assertEquals(AttentionNumberTone.Warn, projectAttentionTone(project("mix", empty.copy(questions = 1, reviewTasks = 1))))
    }

    @Test fun coordinatorCountsUseTheSameTones() {
        assertEquals(AttentionNumberTone.Warn, coordinatorAttentionTone(thread("q").copy(attention = ThreadSummaryAttention(1, 0, 0, 0, 0))))
        assertEquals(AttentionNumberTone.Calm, coordinatorAttentionTone(thread("r").copy(attention = ThreadSummaryAttention(0, 0, 0, 2, 0))))
        assertEquals(AttentionNumberTone.Bad, coordinatorAttentionTone(thread("f").copy(attention = ThreadSummaryAttention(0, 0, 0, 1, 1))))
        assertEquals(AttentionNumberTone.Bad, coordinatorAttentionTone(thread("failed").copy(status = "failed")))
    }

    @Test fun quietAgesAreCompactAndWorkersPreferTheSummary() {
        val now = java.time.Instant.parse("2026-12-15T12:00:00Z").toEpochMilli()
        assertEquals("now", compactAgo("2026-12-15T11:59:55Z", now))
        assertEquals("1m", compactAgo("2026-12-15T11:59:10Z", now))
        assertEquals("4m", compactAgo("2026-12-15T11:56:00Z", now))
        assertEquals("3h", compactAgo("2026-12-15T09:00:00Z", now))
        assertEquals("38d", compactAgo("2026-11-07T12:00:00Z", now))
        assertEquals("now", compactAgo("2026-12-15T12:01:00Z", now))
        assertEquals("", compactAgo(null, now))
        val busy = project("busy", empty.copy(runningWorkers = 3)).copy(activity = ProjectActivity("idle", 0, null, null))
        assertEquals(3L, projectRunningWorkers(busy))
    }

    @Test fun drawerLaterTargetsScopeQuestionsTasksAndCoordinators() {
        val root = io.github.mitzacoder.kemiri.tasks.task("T1", "in_progress").copy(revision = 8,
            state = BoardTaskState("needs_you", "answer_needed", "now", listOf("Q1")))
        val part = io.github.mitzacoder.kemiri.tasks.task("T2", "in_progress").copy(parent = root.id, requestId = root.id)
        val review = io.github.mitzacoder.kemiri.tasks.task("T3", "review").copy(coordinatorId = "shop",
            state = BoardTaskState("needs_you", "review", "now", emptyList()))
        val question = io.github.mitzacoder.kemiri.tasks.question("Q1", part.id).copy(threadId = "shop")
        val view = BoardView(Board(tasks = listOf(root, part, review), questions = listOf(question), decisions = emptyList(), updatedAt = null))
        val threads = listOf(thread("main"), thread("shop", order = 1))
        assertEquals(listOf("T1"), drawerLaterTargets(view, AttentionKind.Question, "shop", threads).map { it.id })
        assertEquals(listOf("T3"), drawerLaterTargets(view, AttentionKind.Review, "shop", threads).map { it.id })
        assertTrue(drawerLaterTargets(view, AttentionKind.Question, "main", threads).isEmpty())
        assertEquals(setOf("T1", "T3"), drawerLaterTargets(view, null, null, threads).map { it.id }.toSet())
        assertEquals(setOf("T1", "T3"), drawerLaterTargets(view, AttentionKind.Task).map { it.id }.toSet())
        assertTrue(drawerLaterTargets(view, AttentionKind.Steps, null, threads).isEmpty())
    }

    @Test fun onlyAttentionKindsWithBoardLaterRowsShowTheClock() {
        fun link(kind: AttentionKind, taskId: String? = null, pull: PullRequestRow? = null) = ProjectAttentionLink("b", "Studio", "p", "Project",
            AttentionAction(kind, 1, kind.name.lowercase(), taskId), pull)
        assertTrue(attentionCanLater(link(AttentionKind.Question)))
        assertTrue(attentionCanLater(link(AttentionKind.Warning)))
        assertTrue(attentionCanLater(link(AttentionKind.Review)))
        assertTrue(attentionCanLater(link(AttentionKind.Steps)))
        assertTrue(attentionCanLater(link(AttentionKind.Task)))
        assertTrue(attentionCanLater(link(AttentionKind.Worker, taskId = "T1")))
        assertFalse(attentionCanLater(link(AttentionKind.Worker)))
        assertFalse(attentionCanLater(link(AttentionKind.Thread)))
        assertFalse(attentionCanLater(link(AttentionKind.Coordinator)))
    }

    @Test fun pullRequestAndScheduleTaskAppearOnceAndLaterDoesNotCount() {
        val row = PullRequestRow(repo = "example-org/bakery", number = 42, url = "https://github.com/example-org/bakery/pull/42", title = "Menu change", author = "sample-reviewer", headBranch = "menu", baseBranch = "main", headSha = "sha", updatedAt = "2026-11-08T09:00:00Z", description = "", draft = false, checks = "SUCCESS", review = "REVIEW_REQUIRED", waiting = true, own = false, projectIds = listOf("bakery"), additions = 1, deletions = 0, changedFiles = 1, taskLinks = listOf(PullRequestRowTaskLinksItem("bakery", "T42", true)))
        val backend = BackendAttentionProjects("b", "Studio", listOf(project("bakery", empty.copy(reviewTasks = 1, reviewTaskId = "T42"))), pullRequests = PullRequestCatalogue("sample-account", row.updatedAt, null, false, listOf(row)))
        val link = needsYouLinks(listOf(backend)).single()
        assertEquals("Review #42 Menu change · T42", link.action.label)
        assertEquals("T42", link.action.taskId)
        val parked = row.copy(taskLinks = null, later = BoardLater("2026-11-09T09:00:00Z", row.updatedAt, 1, "user"))
        val later = backend.copy(projects = listOf(project("bakery", empty)), pullRequests = backend.pullRequests!!.copy(rows = listOf(parked)))
        assertTrue(needsYouLinks(listOf(later)).isEmpty())
        assertEquals(parked, pullLaterLinks(listOf(later)).single().pull)
        val own = row.copy(number = 43, title = "Update opening hours", own = true, waiting = false, review = "CHANGES_REQUESTED", taskLinks = null)
        assertEquals("Changes requested on #43 Update opening hours", needsYouLinks(listOf(later.copy(pullRequests = backend.pullRequests.copy(rows = listOf(own))))).single().action.label)
    }

    @Test fun crossBackendQuestionsAndFailuresLeadReviewsAndEqualPrioritiesAreStable() {
        val links = needsYouLinks(listOf(
            BackendAttentionProjects("a", "Studio", listOf(project("review", empty.copy(reviewTasks = 3, reviewTaskId = "T1")), project("failure", empty.copy(failedWorkers = 1, failedWorkerTaskId = "T2")))),
            BackendAttentionProjects("b", "Remote", listOf(project("q", empty.copy(questions = 2, warnings = 1, questionTaskId = "T3")), project("also-q", empty.copy(questions = 1)))),
        ))
        assertEquals(listOf("q/Question", "also-q/Question", "q/Warning", "failure/Worker", "review/Review"), links.map { "${it.projectName}/${it.action.kind}" })
        assertEquals(8L, links.sumOf { it.action.count })
        assertEquals("b", links.first().backendKey)
        assertEquals("T3", links.first().action.taskId)
    }

    @Test fun allSignalsAreCountedOnceAndArchivedProjectsAreExcluded() {
        val all = project("all", empty.copy(questions = 1, warnings = 2, failedWorkers = 3, failedThreads = 1, stepsTasks = 2, reviewTasks = 4)).copy(activity = ProjectActivity("failed", 0, null, null))
        assertEquals(14L, attentionCount(all))
        assertEquals(AttentionKind.entries.filter { it != AttentionKind.Task }, projectAttentionActions(all).map { it.kind })
        assertEquals(0L, attentionCount(all.copy(archived = true)))
    }

    @Test fun summaryLinksToTheFirstStepsTaskBeforeReview() {
        val project = project("shop", empty.copy(stepsTasks = 1, stepsTaskId = "T4", reviewTasks = 2, reviewTaskId = "T5"))
        val actions = projectAttentionActions(project)
        assertEquals(listOf(AttentionKind.Steps, AttentionKind.Review), actions.map { it.kind })
        assertEquals("1 with your steps", actions.first().label)
        assertEquals("T4", actions.first().taskId)
        assertEquals("☷", sidebarStatus(project, projectStatus(project, 0)).glyph)
    }

    @Test fun loadedBoardKeepsTheStepsRowAndDoesNotCountItTwice() {
        val steps = io.github.mitzacoder.kemiri.tasks.task("T4", "review").copy(state = BoardTaskState("needs_you", "steps_needed", "now", emptyList()))
        val review = io.github.mitzacoder.kemiri.tasks.task("T5", "review").copy(state = BoardTaskState("needs_you", "review", "now", emptyList()))
        val project = project("shop", empty.copy(stepsTasks = 1, stepsTaskId = "T4", reviewTasks = 1, reviewTaskId = "T5"))
        val board = Board(tasks = listOf(steps, review), questions = emptyList(), decisions = emptyList(), updatedAt = null)
        val actions = projectAttentionActions(project, board)
        assertEquals(2L, attentionCount(project, board))
        assertEquals(AttentionAction(AttentionKind.Steps, 1, "1 with your steps", "T4"), actions.single { it.kind == AttentionKind.Steps })
        assertEquals(1L, actions.single { it.kind == AttentionKind.Task }.count)
    }

    @Test fun oldServersUseActivityButInventNoTaskTotals() {
        val old = project("old").copy(activity = ProjectActivity("failed", 0, null, null, openQuestions = 2))
        assertEquals(listOf("2 questions", "Main chat failed"), projectAttentionActions(old).map { it.label })
        assertEquals(3L, attentionCount(old))
        assertTrue(projectAttentionActions(project("empty", empty)).isEmpty())
    }

    @Test fun waitingIsCalmUntilServerReturnsItAndAllThreadWorkersAreIncluded() {
        val waiting = project("wait", empty.copy(waitingTasks = 2, nextReturnAt = "2026-11-16T09:00:00Z"))
        assertEquals(0L, attentionCount(waiting))
        assertTrue(sidebarStatus(waiting, projectStatus(waiting, 0)).label.startsWith("Returns "))
        assertEquals("1 to review", projectAttentionActions(waiting.copy(attention = waiting.attention!!.copy(reviewTasks = 1))).first().label)
        val working = project("work", empty.copy(runningWorkers = 2))
        assertEquals("Working · 2 workers", sidebarStatus(working, projectStatus(working, 0)).label)
    }

    @Test fun loadedDerivedBoardCountsTasksOnceAndDoesNotCountWaitingAsNeedsYou() {
        val tasks = listOf(
            io.github.mitzacoder.kemiri.tasks.task("T1").copy(state = BoardTaskState("needs_you", "failed", "now", emptyList())),
            io.github.mitzacoder.kemiri.tasks.task("T2").copy(state = BoardTaskState("needs_you", "review", "now", emptyList())),
            io.github.mitzacoder.kemiri.tasks.task("T3").copy(state = BoardTaskState("waiting", "blocked_by_task", "now", listOf("T1"))),
        )
        val board = Board(tasks = tasks, questions = listOf(io.github.mitzacoder.kemiri.tasks.question("Q1", "T1")), decisions = emptyList(), updatedAt = null)
        val project = project("bakery", empty.copy(questions = 1, failedWorkers = 1, reviewTasks = 1))
        val links = needsYouLinks(listOf(BackendAttentionProjects("b", "Bakery", listOf(project), mapOf(project.id to board))))
        assertEquals(2L, links.single().action.count)
        assertEquals("2 need you", links.single().action.label)
        assertEquals(2L, attentionCount(project, board))
    }

    @Test fun mascotUsesUrgentStateWithinAggregateAttentionInsteadOfFirstTaskOrder() {
        val review = io.github.mitzacoder.kemiri.tasks.task("T1").copy(state = BoardTaskState("needs_you", "review", "now", emptyList()))
        val failed = io.github.mitzacoder.kemiri.tasks.task("T2").copy(state = BoardTaskState("needs_you", "failed", "now", emptyList()))
        val board = Board(tasks = listOf(review, failed), questions = emptyList(), decisions = emptyList(), updatedAt = null)
        val project = project("bakery", empty)
        assertEquals(io.github.mitzacoder.kemiri.ui.components.TaskMascotKind.Failed, projectMascotKind(project, board))
        assertEquals(AttentionNumberTone.Bad, projectAttentionTone(project, board))
        assertEquals(AttentionNumberTone.Calm, projectAttentionTone(project, board.copy(tasks = listOf(review))))
        assertNull(projectMascotKind(project.copy(archived = true), board))
    }

    @Test fun actionableFailuresAddStandaloneRowsWithoutRepeatingFailedTasks() {
        val failed = io.github.mitzacoder.kemiri.tasks.task("T1")
            .copy(state = BoardTaskState("needs_you", "failed", "now", emptyList()))
        val board = Board(tasks = listOf(failed), questions = emptyList(), decisions = emptyList(), updatedAt = null)
        val summary = empty.copy(failedWorkers = 1, failedWorkerTaskId = "T1", failedThreads = 1,
            failedThreadId = "audit", failedCoordinators = 0, failedTaskIds = listOf("T1"))
        val project = project("bakery", summary).copy(activity = ProjectActivity("failed", 0, null, null))
        val actions = projectAttentionActions(project, board)
        assertEquals(listOf(AttentionKind.Worker, AttentionKind.Thread), actions.map { it.kind })
        assertEquals(2L, attentionCount(project, board))
    }

    @Test fun failedThreadKeepsBackendProjectAndThreadIdentity() {
        val link = needsYouLinks(listOf(BackendAttentionProjects("b", "Remote", listOf(project("p", empty.copy(failedThreads = 1, failedThreadId = "release")))))).single()
        assertEquals("b", link.backendKey)
        assertEquals("p", link.projectId)
        assertEquals("release", link.action.threadId)
    }
}
