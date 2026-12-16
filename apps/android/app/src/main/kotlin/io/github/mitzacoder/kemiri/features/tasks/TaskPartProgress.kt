package io.github.mitzacoder.kemiri.features.tasks

import io.github.mitzacoder.kemiri.protocol.BoardTask

internal enum class PartTone { Done, Working, NeedsYou, Other }
internal data class PartSegment(val tone: PartTone, val count: Int)
internal data class TaskPartProgress(val text: String, val segments: List<PartSegment>, val proportional: Boolean)

internal fun partTone(kind: String?) = when (kind) {
    "done" -> PartTone.Done
    "working" -> PartTone.Working
    "failed", "answer_needed", "steps_needed", "review" -> PartTone.NeedsYou
    else -> PartTone.Other
}

internal fun taskPartProgress(task: BoardTask): TaskPartProgress? {
    val states = task.subtaskStates?.filter { it != "dropped" }?.takeIf { it.isNotEmpty() } ?: return null
    val counts = PartTone.entries.map { PartSegment(it, states.count { state -> partTone(state) == it }) }
    val text = "${counts[0].count} of ${states.size} parts done" +
        (if (counts[1].count > 0) " · ${counts[1].count} working" else "") +
        (if (counts[2].count > 0) " · ${counts[2].count} needs you" else "")
    return segmentedProgress(text, counts, states.size)
}

internal fun taskPlanProgress(task: BoardTask): TaskPartProgress? {
    if (!task.partsDigest?.parts.isNullOrEmpty() || !task.subtasks.isNullOrEmpty() || task.subtaskCount != null || !task.subtaskStates.isNullOrEmpty()) return null
    val plan = task.live?.planProgress ?: return null
    val counts = listOf(
        PartSegment(PartTone.Done, plan.done.toInt()),
        PartSegment(PartTone.Working, plan.doing.toInt()),
        PartSegment(PartTone.Other, (plan.total - plan.done - plan.doing).toInt()),
    )
    return segmentedProgress("${plan.done} of ${plan.total} plan steps done", counts, plan.total.toInt())
}

internal fun taskRowProgress(task: BoardTask) = taskPartProgress(task) ?: taskPlanProgress(task)

private fun segmentedProgress(text: String, counts: List<PartSegment>, total: Int): TaskPartProgress {
    val proportional = total > 12
    val segments = if (proportional) counts.filter { it.count > 0 } else counts.flatMap { group -> List(group.count) { PartSegment(group.tone, 1) } }
    return TaskPartProgress(text, segments, proportional)
}

internal fun taskUsesPartsSentence(task: BoardTask): Boolean =
    taskPartProgress(task) != null && task.state?.group in listOf("in_progress", "todo")
