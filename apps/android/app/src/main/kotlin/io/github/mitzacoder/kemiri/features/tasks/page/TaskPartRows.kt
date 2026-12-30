package io.github.mitzacoder.kemiri.features.tasks.page

import androidx.compose.runtime.Immutable
import io.github.mitzacoder.kemiri.features.tasks.firstLine
import io.github.mitzacoder.kemiri.protocol.*

/** Where a part stands, in the order its rows appear. */
internal enum class PartStanding(val words: String) {
    Active("Working"), Failed("Failed"), NeedsYou("Needs you"), Idle("No worker"), Waiting("Waiting"), Done("Done"), Dropped("Dropped");
}

/** One row of "Three workers on 6 parts", as the web's lib/task-part-rows.ts. Equal rows are not drawn again. */
@Immutable
internal data class PartRow(
    val id: String,
    val title: String,
    val standing: PartStanding,
    val state: String,
    /** Why nothing moves, or the one-line result of a finished part. */
    val note: String?,
    /** The part this one belongs to, when it is not a direct part of the request. */
    val parentTitle: String?,
    /** Active workers of this part; empty once it is finished. */
    val activeWorkers: List<BoardTaskWorker>,
    val latestEndedWorker: BoardTaskWorker?,
    /** The part's row on the board; null when it was archived. */
    val task: BoardTask?,
    /** Check and file counts, without the zeros. */
    val facts: List<String>,
    val failedChecks: Int,
)

/** Finished parts shown before the rest folds away. */
internal const val DONE_PARTS_SHOWN = 6

/** Order depends only on each part's standing and the server's order, so a tick or a new minute never moves a row. */
internal fun partRows(digest: PartsDigest, tasks: List<BoardTask>, partProof: List<ArtifactsListResponsePartProofItem>, workersOf: (BoardTask) -> List<BoardTaskWorker>): List<PartRow> {
    val taskById = tasks.associateBy { it.id }
    val partById = digest.parts.associateBy { it.id }
    val directParent = digest.parts.firstOrNull { it.parentId !in partById }?.parentId
    val proofByPart = partProof.associateBy { it.partId }
    return digest.parts.map { part ->
        val task = taskById[part.id]
        val workers = task?.let(workersOf).orEmpty()
        val activeWorkers = if (part.state == "done" || part.state == "dropped") emptyList() else workers.filter { it.active }
        val ended = latestEndedWorker(workers)
        val standing = partStanding(part.state, activeWorkers.isNotEmpty(), task)
        PartRow(
            id = part.id, title = part.title, standing = standing, state = part.state,
            note = if (standing == PartStanding.Failed && ended?.state == "failed") workerReason(ended) else partNote(part, standing, task, digest, taskById),
            parentTitle = if (part.parentId == directParent) null else partById[part.parentId]?.title,
            activeWorkers = activeWorkers, latestEndedWorker = ended, task = task,
            facts = partFacts(part.checks, proofByPart[part.id]), failedChecks = part.checks.failed.toInt(),
        )
    }.sortedBy { it.standing }
}

private fun partStanding(kind: String, hasActiveWorker: Boolean, task: BoardTask?): PartStanding = when {
    kind == "done" -> PartStanding.Done
    kind == "dropped" -> PartStanding.Dropped
    // A deploy, or work on this part's own parts, is live without a worker of its own.
    hasActiveWorker || (kind == "working" && task?.state?.liveWorkSince != null) -> PartStanding.Active
    kind == "failed" -> PartStanding.Failed
    kind == "answer_needed" || kind == "steps_needed" || kind == "review" -> PartStanding.NeedsYou
    kind == "working" || kind == "paused" || kind == "clarifying" -> PartStanding.Idle
    else -> PartStanding.Waiting
}

private fun partNote(part: PartsDigestPartsItem, standing: PartStanding, task: BoardTask?, digest: PartsDigest, taskById: Map<String, BoardTask>): String? {
    val sentence = task?.state?.sentence?.text
    return when (part.state) {
        "done" -> firstLine(part.summary, 200).ifEmpty { null }
        "dropped" -> part.dropReason?.takeIf { it.isNotEmpty() }?.let { "Dropped: ${firstLine(it, 200)}" } ?: "Dropped"
        "failed" -> sentence ?: task?.blockedReason?.takeIf { it.isNotEmpty() }?.let { "Failed: ${firstLine(it, 200)}" } ?: "Failed"
        "answer_needed" -> "Waits for your answer"
        "steps_needed" -> "Waits for your steps"
        "review" -> "Ready for you to check"
        "clarifying" -> "An agent is answering your question"
        "waiting_outside" -> sentence ?: "Waiting"
        "blocked_by_task" -> blockedNote(part, task, digest, taskById)
        "todo" -> "Not started"
        else -> if (standing == PartStanding.Idle) "No worker right now" else task?.state?.runningWork?.takeIf { it.kind == "deploy" }?.text
    }
}

private fun blockedNote(part: PartsDigestPartsItem, task: BoardTask?, digest: PartsDigest, taskById: Map<String, BoardTask>): String {
    val blockers = if (task?.state?.kind == "blocked_by_task") task.state.refs else task?.blockedBy.orEmpty()
    val others = digest.parts.filter { it.id != part.id && it.state != "done" && it.state != "dropped" }
    if (blockers.size > 1 && others.all { it.id in blockers }) return "Starts when the other parts are done"
    val first = blockers.firstOrNull() ?: return "Waits for another task"
    val title = taskById[first]?.title ?: digest.parts.find { it.id == first }?.title ?: first
    return "Waits for “$title”" + if (blockers.size > 1) " and ${blockers.size - 1} more" else ""
}

private fun partFacts(checks: PartsDigestPartsItemChecks, proof: ArtifactsListResponsePartProofItem?): List<String> = buildList {
    if (checks.passed > 0) add("${countOf(checks.passed.toInt(), "check")} passed")
    if (proof != null) listOf(proof.images to "picture", proof.videos to "recording", proof.html to "page", proof.files to "file")
        .filter { it.first > 0 }.forEach { (count, noun) -> add(countOf(count.toInt(), noun)) }
}

/** Who works on a task and on what. */
@Immutable
internal data class TaskWork(
    /** This task's own workers, active ones first, then the ones that ended. */
    val ownWorkers: List<BoardTaskWorker> = emptyList(),
    val parts: List<PartRow> = emptyList(),
    /** Workers on the task and all its parts. `total` also counts the ones that ended. */
    val counts: BoardWorkerCounts = NO_WORKERS,
) {
    val activeOwnWorkers = ownWorkers.filter { it.active }
    /** The active workers of the parts. */
    val partWorkers = parts.flatMap { it.activeWorkers }
    val doneParts = parts.count { it.standing == PartStanding.Done }
    val droppedParts = parts.count { it.standing == PartStanding.Dropped }
    val countedParts = parts.size - droppedParts
    val soloWorker = activeOwnWorkers.singleOrNull()?.takeIf { parts.isEmpty() }
}

internal fun workOnTask(
    task: BoardTask, digest: PartsDigest?, tasks: List<BoardTask>, partProof: List<ArtifactsListResponsePartProofItem>,
    projectWorkers: List<WorkerSummary>, serverSendsWorkers: Boolean,
): TaskWork {
    fun workersOf(row: BoardTask) = workersOnTask(row, projectWorkers, serverSendsWorkers)
    val ownWorkers = workersOf(task)
    val parts = digest?.let { partRows(it, tasks, partProof, ::workersOf) }.orEmpty()
    if (serverSendsWorkers) return TaskWork(ownWorkers, parts, task.workerCounts ?: NO_WORKERS)
    // An old failure counts only while the task or part it belongs to has not moved on.
    val latestFailures = (listOfNotNull(latestEndedWorker(ownWorkers).takeIf { task.state?.kind == "failed" }) +
        parts.filter { it.standing == PartStanding.Failed }.mapNotNull { it.latestEndedWorker }).filter { it.state == "failed" }
    val counts = countWorkers(ownWorkers.filter { it.active } + parts.flatMap { it.activeWorkers } + latestFailures)
    val everOnTask = (task.workerIds + parts.flatMap { it.task?.workerIds.orEmpty() }).distinct().size.toLong()
    return TaskWork(ownWorkers, parts, counts.copy(total = maxOf(counts.total, everOnTask)))
}
