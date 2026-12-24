package io.github.mitzacoder.kemiri.features.coordinators

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.chat.ChatIcons
import io.github.mitzacoder.kemiri.features.chat.shortModelName
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

internal const val WORK_QUESTION = "Who does the work"
internal const val BUILDS_ITSELF = "Builds itself"
internal const val WORK_OFFLINE = "Not connected. Reconnect and try again."

internal fun ConnectionState.chatWork(thread: ThreadSummary?): ThreadSummary? =
    thread?.takeIf { supports(HarnessFeature.CHAT_WORK) && !it.archived && (it.main || it.kind == "coordinator") }

internal fun workField(supported: Boolean, direct: Boolean, editing: ThreadSummary? = null): String? = when {
    !supported || editing != null && (editing.work == "direct") == direct -> null
    direct -> "direct"
    else -> "delegated"
}

internal fun builderLabel(thread: ThreadSummary, default: WorkerModel?, catalog: List<ModelInfo>): String {
    if (thread.work == "direct") return BUILDS_ITSELF
    val model = thread.workerModel ?: default ?: return "Workers"
    val name = catalog.find { it.provider == model.provider && it.modelId == model.modelId }?.name
    return "${name?.let { shortModelName(it, model.provider, catalog) } ?: model.modelId} builds"
}

/** Never enqueue a tap for the next socket. The thread stream, not the tap, selects the answer. */
internal suspend fun saveWork(status: ConnectionStatus, send: suspend () -> Unit): String? {
    if (status != ConnectionStatus.Ready) return WORK_OFFLINE
    return try { send(); null }
    catch (e: CancellationException) { throw e }
    catch (e: Exception) { e.message ?: "Could not change who does the work." }
}

@Composable internal fun StoredChatWork(context: ProjectScreenContext, thread: ThreadSummary, onSaved: () -> Unit = {}) {
    val client = context.backend.client
    val scope = rememberCoroutineScope()
    var busy by remember(thread.id) { mutableStateOf(false) }
    var refusal by remember(thread.id, thread.work) { mutableStateOf<String?>(null) }
    ChatWorkOptions(thread.title, thread.work == "direct", busy, refusal = refusal) { direct ->
        if (busy) return@ChatWorkOptions
        refusal = null
        val work = workField(true, direct, thread) ?: return@ChatWorkOptions onSaved()
        val status = client.state.value.status
        busy = true
        scope.launch {
            try {
                refusal = saveWork(status) {
                    client.request(ThreadsUpdateRequest(projectId = context.route.projectId, threadId = thread.id, work = work))
                }
                if (refusal == null) onSaved()
            } finally { busy = false }
        }
    }
}

@Composable internal fun ChatWorkOptions(title: String, direct: Boolean, busy: Boolean, editor: Boolean = false,
    refusal: String? = null, choose: (Boolean) -> Unit) {
    val name = title.trim().ifEmpty { "This chat" }
    Text(WORK_QUESTION, style = if (editor) MaterialTheme.typography.titleSmall else MaterialTheme.typography.titleMedium,
        modifier = Modifier.semantics { heading() })
    Column(Modifier.fillMaxWidth().selectableGroup(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        val directFirst = !editor
        for (here in listOf(directFirst, !directFirst)) {
            val checked = direct == here
            val description = when {
                editor && here -> "It builds in this chat."
                editor -> "It plans and reviews."
                here -> "Reads, edits and runs commands in this chat. No workers, no background jobs."
                else -> "$name plans and reviews. Workers build in chats of their own."
            }
            Surface(shape = RoundedCornerShape(12.dp), color = if (checked) Jarvis.colors.surface2 else androidx.compose.ui.graphics.Color.Transparent) {
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(checked, enabled = !busy, role = Role.RadioButton) { choose(here) }
                    .padding(10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LucideGlyph(if (here) ChatIcons.Hammer else ChatIcons.Bot, size = 18.dp, tint = if (checked) Jarvis.colors.accent2 else Jarvis.colors.fgMuted)
                    Column(Modifier.weight(1f)) {
                        Text(if (here) "$name itself" else "Workers", style = MaterialTheme.typography.titleSmall)
                        Text(description, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
                    }
                    if (checked) LucideGlyph(Lucide.Check, size = 18.dp, tint = Jarvis.colors.accent2)
                }
            }
            if (!checked && refusal != null) Text(refusal, color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodySmall, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        }
    }
}
