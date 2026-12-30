package io.github.mitzacoder.kemiri.features.answers

import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.ConnectionStatus
import io.github.mitzacoder.kemiri.data.supportsAnswersWorkAndTasks
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.BoardTask
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** "Copy to Answers" for the task page's menu. The copy opens in Answers; [error] says why it could not be made. */
@Stable
internal class CopyToAnswers(val ready: Boolean, val copying: Boolean, val error: String?, val start: () -> Unit)

/** Null when this task cannot be copied. */
@Composable
internal fun rememberCopyToAnswers(context: ProjectScreenContext, task: BoardTask): CopyToAnswers? {
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var copying by remember(task.id) { mutableStateOf(false) }
    var copyError by remember(task.id) { mutableStateOf<String?>(null) }
    if (!canCopyToAnswers(connection.supportsAnswersWorkAndTasks(), task.parent, task.status)) return null
    return CopyToAnswers(ready = !copying && connection.status == ConnectionStatus.Ready, copying, copyError) {
        if (!copying) {
            copying = true
            copyError = null
            scope.launch {
                try {
                    val answerId = context.backend.answers(context.route.projectId).copyFromTask(task.id)
                    context.navigate(Destination.Answers(context.route.copy(workerId = null), answerId))
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    copyError = "Could not copy to Answers: ${answerError(error)}"
                } finally {
                    copying = false
                }
            }
        }
    }
}
