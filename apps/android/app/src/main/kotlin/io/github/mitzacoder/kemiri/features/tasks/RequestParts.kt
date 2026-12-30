package io.github.mitzacoder.kemiri.features.tasks

import io.github.mitzacoder.kemiri.protocol.*

internal fun requestRows(tasks: List<BoardTask>, requestAttention: Boolean): List<BoardTask> =
    if (requestAttention) tasks.filter { it.parent == null } else tasks

internal data class RequestAttention(val taskId: String, val questionId: String?, val ask: String, val partTitle: String?) {
    /** The ask with the part it comes from, for one line in a list. */
    val text: String get() = if (partTitle == null) ask else "$ask · asked while building “$partTitle”"
}

internal fun requestAttention(task: BoardTask, questions: List<BoardQuestion>): RequestAttention? {
    val state = task.state?.takeIf { it.group == "needs_you" } ?: return null
    val taskId = state.fromPartId ?: task.id
    val questionRefs = state.refs.takeIf { state.kind == "answer_needed" }.orEmpty()
    val question = questionRefs.firstNotNullOfOrNull { ref -> questions.find { it.id == ref && it.taskId == taskId && it.postponed != true } }
    val text = question?.let { firstLine(it.text, 160) } ?: state.sentence?.text ?: taskStateLabel(task)
    return RequestAttention(taskId, question?.id ?: questionRefs.firstOrNull(), text, state.fromPartTitle ?: state.fromPartId)
}

internal fun requestPartRows(rows: List<TaskRow>): List<TaskRow> = rows.filter { it.task.status != "done" }
    .sortedWith(compareBy<TaskRow> { partTone(it.task.state?.kind.takeUnless { _ -> it.task.state?.group == "later" }) !in setOf(PartTone.Working, PartTone.NeedsYou) }
        .thenBy { it.task.order }.thenComparing({ it.task.id }, taskIdOrder))

internal data class RequestPartPage(val requestId: String, val position: String, val closure: String?, val closedAt: String?)

internal fun requestPartPage(task: BoardTask, tasks: List<BoardTask>, digestSupported: Boolean): RequestPartPage? {
    if (!digestSupported || task.parent == null) return null
    val requestId = task.requestId ?: task.parent
    val parts = tasks.find { it.id == requestId }?.partsDigest?.parts.orEmpty()
    val index = parts.indexOfFirst { it.id == task.id }
    val part = parts.getOrNull(index)
    val closedAt = if (isSettled(task.status)) part?.closedAt ?: task.settledAt else null
    val closedBy = if (isSettled(task.status)) part?.closedBy ?: task.updatedBy.takeIf { task.updatedAt == closedAt } else null
    val closure = when {
        closedBy == "user" -> "Closed by you"
        closedBy == "coordinator" && task.status == "done" -> "Checked by the coordinator"
        else -> null
    }
    return RequestPartPage(requestId, if (part == null) "Part" else "Part ${index + 1} of ${parts.size}", closure, closedAt)
}

internal data class TaskPageActions(val canClose: Boolean, val reopenWithNote: Boolean, val comment: Boolean)

internal fun taskPageActions(task: BoardTask, part: RequestPartPage?): TaskPageActions =
    TaskPageActions(canClose = part == null, reopenWithNote = part != null && isSettled(task.status), comment = part != null)

internal data class PartProofOrigin(val partId: String, val title: String)

internal fun proofPartOrigin(artifact: Artifact, parts: List<PartsDigestPartsItem>): PartProofOrigin? =
    (parts.firstOrNull { it.id == artifact.taskId } ?: parts.firstOrNull { it.id in artifact.laterTaskIds.orEmpty() })
        ?.let { PartProofOrigin(it.id, it.title) }
