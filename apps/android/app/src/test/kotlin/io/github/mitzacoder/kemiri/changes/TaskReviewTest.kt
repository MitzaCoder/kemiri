package io.github.mitzacoder.kemiri.changes

import io.github.mitzacoder.kemiri.data.ConnectionState
import io.github.mitzacoder.kemiri.features.changes.*
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.tasks.task
import org.junit.Assert.*
import org.junit.Test

class TaskReviewTest {
    private val before = "a".repeat(40)
    private val after = "b".repeat(40)
    private val newHash = "c".repeat(40)
    private fun change(key: String, hash: String?) = ChangesListResponseChangesItem(key, "Bakery hours", "waiting", listOf("T2"), false, emptyList(), selectedHash = hash)

    @Test fun `structured review needs all capabilities and otherwise keeps the old review`() {
        fun connection(features: List<String>) = ConnectionState(hello = HelloResponse(id = "hello", server = HelloResponseServer("Example", "1"), features = features))
        val features = listOf("task-change-sets", "task-code-review", "task-review-files")
        assertTrue(connection(features).supportsTaskReview())
        features.forEach { assertFalse(connection(features - it).supportsTaskReview()) }
        assertFalse(ConnectionState().supportsTaskReview())
    }

    @Test fun `part review scope uses the request and nested part identity`() {
        val tasks = listOf(task("T1"), task("T2").copy(parent = "T1"), task("T3").copy(parent = "T2"))
        assertEquals(TaskCodeReviewScopePart(taskId = "T1", partId = "T3"), taskReviewScope("T3", null, tasks))
        assertEquals(TaskCodeReviewScopeTask(taskId = "T1"), taskReviewScope("T1", null, tasks))
        assertEquals(TaskCodeReviewScopePart(taskId = "T1", partId = "T2"), taskReviewScope("T2", "T1", emptyList()))
    }

    @Test fun `since review compares only changed and new versions and never inactive versions`() {
        val changes = listOf(change("edited", after), change("unchanged", before), change("new", newHash), change("inactive", null))
        val previous = listOf(ReviewedChangeVersion("edited", before), ReviewedChangeVersion("unchanged", before), ReviewedChangeVersion("inactive", before))
        val comparisons = comparisonsSinceReview(changes, previous)
        assertEquals(listOf(ReviewComparison(pair = ChangesListRequestVersions(before, after), title = "Bakery hours"), ReviewComparison(commitHash = newHash, title = "Bakery hours")), comparisons)
        assertEquals(3, reviewedVersions(changes).size)
        assertFalse(sameReviewedVersions(reviewedVersions(changes), previous))
        assertTrue(sameReviewedVersions(previous, previous.reversed()))
    }

    @Test fun `viewed marks follow the exact blob and comparison rows remain distinct`() {
        val file = ChangedFile("web/Hours.svelte", status = "modified", additions = 1, deletions = 1, binary = false, contentHash = before)
        val row = TaskReviewFile(file)
        assertEquals(TaskCodeViewedMark(file.path, before), row.mark)
        assertNotEquals(row.mark, TaskReviewFile(file.copy(contentHash = after)).mark)
        assertNull(TaskReviewFile(file.copy(contentHash = null)).mark)
        assertNotEquals(row.key, TaskReviewFile(file, ReviewComparison(pair = ChangesListRequestVersions(before, after), title = "Hours")).key)
        assertNotEquals(row.key, TaskReviewFile(file.copy(commitHash = after)).key)
    }

    @Test fun `sent comments locate their old side in a version diff and removed quotes stay earlier`() {
        val comment = TaskCodeReviewCommentDraft("hours.ts", "after", 2, 2, "old hours", before, note = "Check hours")
        val response = ChangesFileResponse(id = "sample", before = ChangeFileSide("old hours", before), after = ChangeFileSide("new hours", after))
        assertEquals(CodeAnchor("hours.ts", "before", 1, 1, "old hours"), reviewAnchor(comment, "hours.ts", response))
        assertNull(reviewAnchor(comment, "hours.ts", response.copy(before = null)))
        assertEquals(CodeAnchor("hours.ts", "after", 3, 3, "old hours"), reviewAnchor(comment, "hours.ts", response.copy(before = null, after = ChangeFileSide("first\nsecond\nold hours", after))))
    }
}
