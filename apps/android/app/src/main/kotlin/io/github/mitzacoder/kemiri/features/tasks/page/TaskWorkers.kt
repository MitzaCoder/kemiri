package io.github.mitzacoder.kemiri.features.tasks.page

import io.github.mitzacoder.kemiri.features.chat.clockTime
import io.github.mitzacoder.kemiri.features.tasks.isSettled
import io.github.mitzacoder.kemiri.features.tasks.isoMillis
import io.github.mitzacoder.kemiri.protocol.BoardLivePlanStep
import io.github.mitzacoder.kemiri.protocol.BoardTask
import io.github.mitzacoder.kemiri.protocol.BoardTaskWorker
import io.github.mitzacoder.kemiri.protocol.BoardWorkerCounts
import io.github.mitzacoder.kemiri.protocol.WorkerSummary

/*
 * The workers of a task as the task page shows them, as the web's lib/task-workers.ts. fixtures/task-page.json pins the
 * words of both. A server with `task-workers` sends the facts of every worker. Without it they come from the older live
 * data, which knows the plan and the running command of one worker per task and never says that a worker is quiet.
 */

internal val BoardTaskWorker.active: Boolean get() = state == "working" || state == "quiet" || state == "waiting"

internal fun latestEndedWorker(workers: List<BoardTaskWorker>): BoardTaskWorker? =
    workers.filterNot { it.active }.maxByOrNull { it.endedAt.orEmpty() }

/** This task's own workers, never those of its parts: active ones first, then the ones that ended. */
internal fun workersOnTask(task: BoardTask, projectWorkers: List<WorkerSummary>, serverSendsWorkers: Boolean): List<BoardTaskWorker> =
    // The server lists workers only while a task is open; the project's own list still leads to the chats of a closed one.
    if (serverSendsWorkers && !isSettled(task.status)) task.workers.orEmpty() else workersFromLiveData(task, projectWorkers)

private val WorkerSummary.owningThread get() = threadId ?: "main"

private fun workersFromLiveData(task: BoardTask, projectWorkers: List<WorkerSummary>): List<BoardTaskWorker> {
    val settled = isSettled(task.status)
    val activity = if (settled) null else task.state?.runningWork ?: task.state?.sentence?.takeIf { task.state.kind == "working" }
    val actor = activity?.takeIf { it.kind == "working" }?.actor?.takeIf { it.kind == "worker" }
    val actorSummary = actor?.let { projectWorkers.find { worker -> worker.id == it.name && worker.conversationId == it.conversationId && worker.owningThread == it.threadId } }
    // A request repeats the running work of its parts; that worker belongs to the part.
    val ownActor = actor?.takeIf { if (actorSummary?.taskId != null) actorSummary.taskId == task.id else task.partsDigest?.parts.isNullOrEmpty() }
    val workers = mutableListOf<BoardTaskWorker>()
    if (ownActor != null) workers += BoardTaskWorker(
        id = "${ownActor.threadId}:${ownActor.conversationId}", name = ownActor.name, threadId = ownActor.threadId, conversationId = ownActor.conversationId,
        title = actorSummary?.title.orEmpty(), model = actorSummary?.model, state = "working",
        // The activity's time moves with each phase. Only a first run surely began when the worker was created.
        runStartedAt = if (actorSummary != null && actorSummary.lastReport == null) actorSummary.createdAt else activity.since,
        pulse = task.live?.pulse, plan = task.live?.plan,
    )
    for (worker in projectWorkers) {
        if (worker.taskId != task.id && worker.id !in task.workerIds) continue
        if (ownActor != null && worker === actorSummary) continue
        val running = !settled && worker.status == "running" && worker.taskId == task.id
        workers += BoardTaskWorker(
            id = "${worker.owningThread}:${worker.conversationId}", name = worker.id, threadId = worker.owningThread, conversationId = worker.conversationId,
            title = worker.title, model = worker.model,
            state = if (running) "working" else worker.status.takeIf { it == "failed" || it == "stopped" } ?: "finished",
            runStartedAt = worker.createdAt.takeIf { running && worker.lastReport == null },
            endedAt = worker.updatedAt.takeUnless { running }, failure = worker.failure,
        )
    }
    val (active, ended) = workers.partition { it.active }
    return active.sortedBy { it.runStartedAt.orEmpty() } + ended.sortedWith(compareBy<BoardTaskWorker> { it.state != "failed" }.thenByDescending { it.endedAt.orEmpty() })
}

internal val NO_WORKERS = BoardWorkerCounts(0, 0, 0, 0, 0, 0, 0, 0)

/** Only for an older server. A newer one counts itself and knows a worker that did two parts, or a part the board leaves out. */
internal fun countWorkers(workers: List<BoardTaskWorker>): BoardWorkerCounts {
    fun count(state: String) = workers.count { it.state == state }.toLong()
    return BoardWorkerCounts(count("working"), count("quiet"), count("waiting"), count("failed"), count("finished"), count("stopped"),
        active = workers.count { it.active }.toLong(), total = workers.size.toLong())
}

private val numberWords = listOf("No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve")
private fun numberWord(count: Int) = numberWords.getOrNull(count) ?: count.toString()
internal fun countOf(count: Int, one: String) = "$count ${if (count == 1) one else "${one}s"}"

/** "Three workers", "One worker on 6 parts", "No worker right now". */
internal fun workersHeading(active: Int, parts: Int = 0): String =
    if (active == 0) "No worker right now"
    else "${numberWord(active)} ${if (active == 1) "worker" else "workers"}" + if (parts > 0) " on ${countOf(parts, "part")}" else ""

/** "Six parts, all done"; dropped parts are not counted but still said. */
internal fun finishedPartsHeading(done: Int, total: Int, dropped: Int): String {
    val parts = "${numberWord(total)} ${if (total == 1) "part" else "parts"}"
    val closed = when {
        total == 0 -> "No parts left"
        done < total -> "$parts, $done done"
        total == 1 -> "$parts, done"
        else -> "$parts, all done"
    }
    return if (dropped > 0) "$closed, $dropped dropped" else closed
}

/** Whole minutes in words that read well in a sentence: "under a minute", "24 min", "1 h 12 min", "3 d 4 h". */
internal fun durationWords(since: String, until: Long): String? {
    val start = isoMillis(since).takeIf { it > 0 } ?: return null
    return minutesWords((until - start).coerceAtLeast(0) / 60_000)
}

internal fun minutesWords(minutes: Long): String {
    if (minutes < 1) return "under a minute"
    if (minutes < 60) return "$minutes min"
    val hours = minutes / 60
    val (whole, rest) = if (hours < 24) "$hours h" to (minutes % 60 to "min") else "${hours / 24} d" to (hours % 24 to "h")
    return if (rest.first > 0) "$whole ${rest.first} ${rest.second}" else whole
}

internal data class WorkerCountWords(val state: String, val text: String)

/** The line under the heading: only the states that occur. One quiet worker also says for how long. */
internal fun workerCountWords(counts: BoardWorkerCounts, quietSince: String?, now: Long): List<WorkerCountWords> =
    listOf("working" to counts.working, "quiet" to counts.quiet, "waiting" to counts.waiting, "failed" to counts.failed)
        .filter { it.second > 0 }.map { (state, count) ->
            val quietFor = if (state == "quiet" && count == 1L) quietSince?.let { durationWords(it, now) } else null
            WorkerCountWords(state, "$count $state" + quietFor?.let { " for $it" }.orEmpty())
        }

/** Why a worker shows no progress, or null while it works. Quiet is a fact, not an error. [clock] writes an ISO time as the reader's own. */
internal fun workerReason(worker: BoardTaskWorker, clock: (String) -> String = { clockTime(isoMillis(it)) }): String? = when {
    worker.state == "quiet" && worker.quiet != null -> "${worker.quiet.text} since ${clock(worker.quiet.since)}."
    worker.state == "waiting" && worker.waiting != null -> "Waiting for ${worker.waiting.text}" + worker.waiting.until?.let { ", until ${clock(it)}" }.orEmpty() + "."
    worker.state == "failed" -> worker.failure?.takeIf { it.isNotEmpty() }?.let { "Failed: $it" } ?: "Failed."
    else -> null
}

/** What a worker does now, in its own words where it gave some: the step it is on, or the one it starts next. */
internal fun currentWork(worker: BoardTaskWorker): String? = currentPlanStep(worker.plan)?.text ?: worker.pulse?.label

private fun currentPlanStep(plan: List<BoardLivePlanStep>?): BoardLivePlanStep? =
    plan?.firstOrNull { it.status == "doing" } ?: plan?.firstOrNull { it.status == "todo" }

internal fun workerTranscript(worker: BoardTaskWorker, projectWorkers: List<WorkerSummary>): WorkerSummary? =
    projectWorkers.find { it.id == worker.name && it.conversationId == worker.conversationId && it.owningThread == worker.threadId }
