package io.github.mitzacoder.kemiri.features.inspector

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.CancellationException
import io.github.mitzacoder.kemiri.data.localizedTimeFormatter
import java.time.Instant
import java.time.ZoneId
import java.time.format.FormatStyle

private val purposes = mapOf(
    "compaction" to "Conversation summary", "memory_extraction" to "Memory extraction",
    "memory_maintenance" to "Memory cleanup", "report_audit" to "Report audit", "task_watcher" to "Live news watcher",
)
private val scopes = mapOf(
    "conversation" to "Summaries, memory extraction and live news for this conversation.",
    "project" to "Board audits and memory cleanup for the whole project.",
    "computer" to "Global memory cleanup for all projects on this computer.",
)

internal class InspectorScope(val internalRequests: Boolean) {
    var scope by mutableStateOf("conversation")
    var filter by mutableStateOf("")
    var selected by mutableIntStateOf(0)
    var response by mutableStateOf<InspectorResponse?>(null)
    var error by mutableStateOf<String?>(null)
}

// Cancel a pending read and discard its selection when the scope or tab changes.
@Composable internal fun rememberInspectorScope(client: HarnessClient, target: InspectorRequestTarget, tab: String): InspectorScope? {
    if (tab != "Internal" && tab != "Project") return null
    val state = remember(target, tab) { InspectorScope(tab == "Internal") }
    val scope = state.scope
    LaunchedEffect(state, scope) {
        val query = if (tab == "Project") target.copy(standing = true) else target.copy(internal = scope)
        try {
            state.response = client.request(InspectorRequest(target = query))
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { state.error = e.message ?: "Requests unavailable" }
    }
    return state
}

internal fun LazyListScope.scopedRequests(client: HarnessClient, target: InspectorRequestTarget, state: InspectorScope) {
    val response = state.response
    val project = response?.standing
    if (project != null) {
        item {
            Heading("Project standing prompt")
            Note("${project.coordinator.toLong()} coordinator requests · ${project.worker.toLong()} worker requests")
            Note("Recorded requests carrying the same text. Versions are separate, largest total bytes first.")
            FlowRow(Modifier.fillMaxWidth()) {
                Choice("All parts", state.filter.isEmpty()) { state.filter = "" }
                for (id in standing) Choice(categories.getValue(id), state.filter == id) { state.filter = id }
            }
        }
        val parts = project.parts.filter { state.filter.isEmpty() || it.kind == state.filter }
        if (parts.isEmpty()) item { Note("No matching parts in recorded requests.") }
        items(parts, key = { "project:${it.recordingId}:${it.index}" }) { p ->
            // Read a sample in its original conversation, never in the current worker by default.
            val source = target.copy(threadId = p.threadId, workerId = p.workerId)
            SourceRow(client, source, if (p.label == "memory_index") "Memory index" else p.label,
                p.kind, p.bytes, p.index, p.recordingId, detail = "Coordinator ${p.coordinator.toLong()} · Worker ${p.worker.toLong()}")
        }
        return
    }
    if (state.internalRequests) item {
        Heading("Internal requests")
        FlowRow(Modifier.fillMaxWidth()) {
            for (name in scopes.keys) Choice("This $name", state.scope == name) {
                if (name != state.scope) {
                    state.response = null
                    state.error = null
                    state.selected = 0
                    state.scope = name
                }
            }
        }
        Note(scopes.getValue(state.scope))
    }
    if (response == null) {
        item { Note(state.error ?: "Loading…") }
        return
    }
    val calls = response.internal.orEmpty().asReversed()
    val call = calls.getOrNull(state.selected)
    if (call == null) {
        item { Note("No internal requests recorded for this ${state.scope}.") }
        return
    }
    val source = target.copy(internal = state.scope)
    item {
        key(state.scope) {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                itemsIndexed(calls) { index, row ->
                    val date = localizedTimeFormatter(FormatStyle.SHORT).format(Instant.ofEpochMilli(row.at.toLong()).atZone(ZoneId.systemDefault()))
                    Choice("${purposes[row.purpose] ?: row.purpose}\n$date", index == state.selected) { state.selected = index }
                }
            }
        }
        Heading(purposes[call.purpose] ?: call.purpose)
        Note("${call.model} · ${call.parts.sumOf { it.bytes }.toLong()} B")
    }
    items(call.parts, key = { "internal:${call.recordingId}:${it.index}" }) { p ->
        SourceRow(client, source, if (p.kind == "harness") "Prompt" else p.label, p.kind, p.bytes, p.index, call.recordingId)
    }
    item(key = "wire:${call.recordingId}") {
        if (call.wire) {
            var expanded by remember { mutableStateOf(false) }
            Choice("Wire · Provider body ${if (expanded) "▴" else "▾"}", expanded) { expanded = !expanded }
            if (expanded) Wire(client, source, call.recordingId.toLong())
        } else Note("Prompt only. No provider body was available.")
    }
}

internal fun LazyListScope.outsideExchange(client: HarnessClient, target: InspectorRequestTarget, parts: List<Part>) {
    item {
        Heading("Exchange with the outside agent")
        Tile { Note("Only what Kemiri sent and received is visible. The agent keeps its own history, tools and model requests. These are stored messages, not a reconstruction of its prompt.") }
    }
    items(parts) { p ->
        val name = when (p.kind) {
            "reply" -> "Received · Reply"
            "owner", "harness" -> "Sent · Message"
            else -> if (p.label == "instructions") "Worker instructions" else "Instructions · ${p.label}"
        }
        SourceRow(client, target, name, p.kind, p.bytes, p.index, p.recordingId, p.entry)
    }
    if (parts.isEmpty()) item { Note("No messages stored yet.") }
}

@Composable private fun SourceRow(client: HarnessClient, source: InspectorRequestTarget, title: String, kind: String,
    bytes: Double, index: Double, recording: Double?, entry: Double? = recording, detail: String? = null) {
    val part = InspectorRequestTargetPart(recording?.toLong(), requireNotNull(entry).toLong(), index.toLong(), false)
    val target = source.copy(part = part)
    key(target) {
        var expanded by remember { mutableStateOf(false) }
        InspectorRow(title, "${bytes.toLong()} B", kind, detail) { expanded = !expanded }
        if (expanded) {
            var content by remember { mutableStateOf<InspectorResponseContent?>(null) }
            var error by remember { mutableStateOf<String?>(null) }
            LaunchedEffect(target) {
                try { content = checkNotNull(client.request(InspectorRequest(target = target)).content) }
                catch (e: CancellationException) { throw e }
                catch (e: Exception) { error = e.message ?: "Text unavailable" }
            }
            Tile {
                val value = content
                if (value == null) Note(error ?: "Loading…") else {
                    if (value.masked) Note("Likely secrets masked")
                    StoredText(value.text, Modifier.fillMaxWidth().heightIn(max = 300.dp))
                }
            }
        }
    }
}
