package io.github.mitzacoder.kemiri.features.changes

import io.github.mitzacoder.kemiri.data.ConnectionState
import io.github.mitzacoder.kemiri.protocol.*

internal fun ConnectionState.supportsTaskReview() = listOf("task-change-sets", "task-code-review", "task-review-files").all(::supports)

internal fun taskReviewScope(taskId: String, requestId: String?, tasks: List<BoardTask>): TaskCodeReviewScope {
    val task = tasks.find { it.id == taskId }
    val byId = tasks.associateBy { it.id }
    var ancestor = task
    val seen = mutableSetOf<String>()
    while (ancestor?.parent != null && seen.add(ancestor.id)) ancestor = byId[ancestor.parent] ?: break
    val root = requestId ?: task?.requestId ?: ancestor?.takeIf { it.id != taskId }?.id ?: task?.parent
        ?: tasks.find { it.partsDigest?.parts?.any { part -> part.id == taskId } == true }?.id
    return if (root == null || root == taskId) TaskCodeReviewScopeTask(taskId = taskId) else TaskCodeReviewScopePart(taskId = root, partId = taskId)
}
internal fun reviewedVersions(changes: List<ChangesListResponseChangesItem>) = changes.mapNotNull { change -> change.selectedHash?.let { ReviewedChangeVersion(change.key, it) } }
internal fun sameReviewedVersions(a: List<ReviewedChangeVersion>, b: List<ReviewedChangeVersion>) = a.toSet() == b.toSet()
internal data class ReviewComparison(val pair: ChangesListRequestVersions? = null, val commitHash: String? = null, val title: String)
internal fun comparisonsSinceReview(changes: List<ChangesListResponseChangesItem>, previous: List<ReviewedChangeVersion>): List<ReviewComparison> {
    val byKey = previous.associate { it.changeKey to it.hash }
    return changes.mapNotNull { change ->
        val after = change.selectedHash ?: return@mapNotNull null
        val before = byKey[change.key]
        when {
            before == after -> null
            before == null -> ReviewComparison(commitHash = after, title = change.subject)
            else -> ReviewComparison(pair = ChangesListRequestVersions(before, after), title = change.subject)
        }
    }.distinctBy { it.pair to it.commitHash }
}
internal data class TaskReviewFile(val file: ChangedFile, val comparison: ReviewComparison? = null) {
    val key get() = listOf(comparison?.pair?.before.orEmpty(), comparison?.pair?.after.orEmpty(), comparison?.commitHash.orEmpty(), file.commitHash.orEmpty(), file.path).joinToString("\u0000")
    val mark get() = file.contentHash?.let { TaskCodeViewedMark(file.path, it) }
}
internal fun changeStateLabel(state: String) = when (state) {
    "on-main" -> "On main"; "waiting" -> "Waiting"; "abandoned" -> "Abandoned"; "reverted" -> "Reverted"; else -> state
}
internal fun verdictLabel(verdict: String) = when (verdict) {
    "approve" -> "Approved"; "request-changes" -> "Changes requested"; else -> "Comment"
}
internal fun reviewAnchor(comment: TaskCodeReviewCommentDraft, path: String, response: ChangesFileResponse): CodeAnchor? {
    val side = when (comment.contentHash) { response.before?.hash -> "before"; response.after?.hash -> "after"; else -> comment.side }
    val document = (if (side == "before") response.before else response.after) ?: return null
    val anchor = CodeAnchor(path, side, comment.startLine.toInt(), comment.endLine.toInt(), comment.quotedText)
    return reanchorCodeLines(codeLines(document.text), anchor)
}
internal fun TaskCodeReviewComment.asDraft() = TaskCodeReviewCommentDraft(path, side, startLine, endLine, quotedText, contentHash, intent, note, replacement, outdated)
