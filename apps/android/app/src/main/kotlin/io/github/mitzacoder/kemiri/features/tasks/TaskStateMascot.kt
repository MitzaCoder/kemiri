package io.github.mitzacoder.kemiri.features.tasks

import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.protocol.BoardTask
import io.github.mitzacoder.kemiri.ui.components.LocalTaskMascotProject
import io.github.mitzacoder.kemiri.ui.components.TaskMascot
import io.github.mitzacoder.kemiri.ui.components.TaskMascotKind

/** Only derived live work and attention states replace the compact status marks. */
internal fun taskMascotKind(task: BoardTask): TaskMascotKind? {
    if (task.archived || task.state?.group == "later" || task.later != null) return null
    return when (task.state?.kind) {
        "working" -> TaskMascotKind.Working
        "clarifying" -> TaskMascotKind.Clarifying
        "answer_needed" -> TaskMascotKind.AnswerNeeded
        "steps_needed" -> TaskMascotKind.StepsNeeded
        "review" -> TaskMascotKind.Review
        "failed" -> TaskMascotKind.Failed
        else -> null
    }
}

@Composable
internal fun TaskStateMascot(task: BoardTask, kind: TaskMascotKind, size: Dp = 24.dp) {
    val identity = "${LocalTaskMascotProject.current}:${task.id}:${task.createdAt}"
    val arrival = "${kind.name}:${task.state?.since}:${task.state?.fromPartId}"
    TaskMascot(kind, identity, arrival, size)
}
