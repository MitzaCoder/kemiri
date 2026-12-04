package io.github.mitzacoder.kemiri.features.tasks.graph

import io.github.mitzacoder.kemiri.protocol.BoardQuestion
import io.github.mitzacoder.kemiri.protocol.BoardTask
import io.github.mitzacoder.kemiri.ui.components.AgentMotion
import io.github.mitzacoder.kemiri.ui.components.mascotMotionPhase
import io.github.mitzacoder.kemiri.ui.components.taskMascotPicture
import io.github.mitzacoder.kemiri.ui.components.TaskMascotKind

/** Status wins over asks; only idle crew on open tasks can wait for an answer. */
fun workerMotion(status: String, task: BoardTask?, questions: List<BoardQuestion>): AgentMotion = when (status) {
    "running" -> AgentMotion.Working
    "failed" -> AgentMotion.Failed
    "done", "stopped" -> AgentMotion.Done
    else -> if (task != null && !graphClosed(task.status) && (task.status == "review" || questions.any {
        it.taskId == task.id && it.status == "open" && it.postponed != true && it.waitingOn != "agent" && (it.blocksWork ?: (it.kind != "warning"))
    })) AgentMotion.Waiting else AgentMotion.Sleeping
}

/** Removal or success may celebrate; stopped and visibility changes never do. */
internal fun graphCrewFinishes(status: String?): Boolean = status == null || status == "done"

fun workerMotionPhase(id: String): Long = mascotMotionPhase(id, taskMascotPicture(TaskMascotKind.Working).durationMs)

data class GraphMotionCandidate(val id: String, val state: AgentMotion, val inView: Boolean)
fun graphLoopingWorkers(crew: List<GraphMotionCandidate>, zoom: Float, motion: Boolean): Set<String> =
    if (!motion || !zoom.isFinite() || zoom < .5f) emptySet() else crew.filter {
        it.inView && it.state in listOf(AgentMotion.Working, AgentMotion.Waiting, AgentMotion.Sleeping)
    }.map { it.id }.sorted().take(12).toSet()

/** The card crew and canvas use exactly the same hide rule, including when closed cards are shown. */
internal data class GraphCrewMember(val id: String, val status: String, val state: AgentMotion, val background: Boolean)
