package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.foundation.layout.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.features.changes.ChangeDiff

internal fun hiddenCodePath(path: String) = path.split('/').any { it.startsWith('.') } ||
    Regex("^(?:\\.env.*|id_.*|\\.netrc|\\.npmrc)$|\\.(?:pem|key)$|credentials", RegexOption.IGNORE_CASE).containsMatchIn(path.substringAfterLast('/'))
internal fun CodeRoot.codeChipSource(): CodeContextSource = when (this) {
    is CodeRootWorker -> CodeContextSourceWorker(workerId = workerId)
    is CodeRootThread -> CodeContextSourceThread(threadId = threadId)
    is CodeRootWorkspace -> CodeContextSourceWorkspace(workspaceId = workspaceId)
    is CodeRootRevision -> CodeContextSourceRevision(commit = commit)
    else -> CodeContextSourceProject()
}
internal fun codeRangeChip(path: String, source: CodeContextSource, side: String, lines: List<String>, start: Int, end: Int, hash: String? = null): CodeContextAnchor {
    val quote = if (start >= 1 && end >= start && end <= lines.size && end - start < 100) lines.subList(start - 1, end).joinToString("\n").takeIf { it.length <= 4000 } else null
    return CodeContextAnchor(path, source, side, start.toLong(), end.toLong(), quote, hash?.takeIf { it.matches(Regex("(?:[a-f0-9]{40}|[a-f0-9]{64})")) })
}
@Composable internal fun OpenCodeFileChip(anchor: CodeContextAnchor?) {
    val controls = LocalCodeChatControls.current
    val open by rememberUpdatedState(controls?.openFile)
    DisposableEffect(anchor, controls?.chipsEnabled) {
        if (controls?.chipsEnabled == true) open?.invoke(anchor)
        onDispose { open?.invoke(null) }
    }
}
@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun CodeSelectionMenu(anchor: CodeContextAnchor, close: () -> Unit, ask: () -> Unit, comment: () -> Unit, copy: () -> Unit, sensitive: Boolean = false, explain: (() -> Unit)? = null) {
    var confirm by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = close) {
        Column(Modifier.fillMaxWidth().padding(16.dp)) {
            Text("${anchor.path}:${anchor.startLine}–${anchor.endLine}", style = MaterialTheme.typography.titleMedium)
            TextButton(onClick = { if(sensitive || hiddenCodePath(anchor.path)) confirm = true else ask() }, modifier = Modifier.fillMaxWidth()) { Text("Ask") }
            TextButton(onClick = comment, modifier = Modifier.fillMaxWidth()) { Text("Comment") }
            TextButton(onClick = copy, modifier = Modifier.fillMaxWidth()) { Text("Copy link") }
            if(explain != null && !sensitive && !hiddenCodePath(anchor.path)) TextButton(onClick = explain, modifier = Modifier.fillMaxWidth()) { Text("Explain hunk") }
        }
    }
    if(confirm) AlertDialog(onDismissRequest = { confirm = false }, title = { Text("Attach hidden code?") }, text = { Text("Send the selected text from this hidden file to the chat?") }, confirmButton = { TextButton(onClick = { confirm = false; ask() }) { Text("Attach lines") } }, dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } })
}

internal fun copyCodeRange(context: android.content.Context, anchor: CodeContextAnchor) {
    val commit = (anchor.source as? CodeContextSourceCommit)?.commit ?: (anchor.source as? CodeContextSourceRevision)?.commit
    val label = "${anchor.path}:${anchor.startLine}-${anchor.endLine}" + (commit?.let { "@$it" } ?: "")
    context.getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText("Code link", label))
}

internal fun hunkCodeChips(diff: ChangeDiff, path: String, source: CodeContextSource, anchor: CodeContextAnchor? = null, beforeHash: String? = null, afterHash: String? = null): List<CodeContextAnchor> {
    val at = anchor?.let { a -> diff.lines.indexOfFirst { (if(a.side == "before") it.before else it.after)?.toLong() == a.startLine }.takeIf { it >= 0 } } ?: 0
    val changed = (at until diff.lines.size).firstOrNull { !diff.lines[it].unchanged } ?: (at downTo 0).firstOrNull { !diff.lines[it].unchanged } ?: return emptyList()
    var start = changed; var end = changed
    while(start > 0 && !diff.lines[start-1].unchanged) start--
    while(end+1 < diff.lines.size && !diff.lines[end+1].unchanged) end++
    val hunk = diff.lines.subList(start,end+1)
    return buildList {
        val before = hunk.mapNotNull { it.before }; if(before.isNotEmpty()) add(codeRangeChip(path,source,"before",diff.before,before.first(),before.last(),beforeHash))
        val after = hunk.mapNotNull { it.after }; if(after.isNotEmpty()) add(codeRangeChip(path,source,"after",diff.after,after.first(),after.last(),afterHash))
    }
}

internal fun codeChipLabel(anchor: CodeContextAnchor): String = anchor.path + (anchor.startLine?.let { ":$it–${anchor.endLine} · ${anchor.side ?: "file"}" } ?: " · file") + if(anchor.startLine != null && anchor.quotedText == null) " · reference only" else ""
internal fun codeChipSourceLabel(source: CodeContextSource): String {
    val edits = " · uncommitted edits included"
    fun quoted(value: String) = kotlinx.serialization.json.JsonPrimitive(value).toString()
    return when(source) {
        is CodeContextSourceProject -> "project folder$edits"
        is CodeContextSourceWorker -> "worker ${quoted(source.workerId)}$edits"
        is CodeContextSourceThread -> "thread ${quoted(source.threadId)}$edits"
        is CodeContextSourceWorkspace -> "workspace ${quoted(source.workspaceId)}$edits"
        is CodeContextSourceRevision -> "revision ${source.commit}"
        is CodeContextSourceWorking -> "working changes · ${codeChipSourceLabel(source.root.codeChipSource())}"
        is CodeContextSourceCommit -> "commit ${source.commit}"
        is CodeContextSourcePart -> "task ${quoted(source.taskId)} · part ${quoted(source.partId)}" + (source.versions?.let { " · versions ${it.before} → ${it.after}" } ?: source.commitHash?.let { " · commit $it" }.orEmpty())
        is CodeContextSourcePull -> "pull request ${quoted(source.ref)}"
        else -> "Unknown source"
    }
}
internal fun formattedCodeContext(anchors: List<CodeContextAnchor>): String = anchors.mapIndexed { index, anchor ->
    buildString {
        append("[code ${index+1}] ${anchor.path}")
        anchor.startLine?.let { append(":$it-${anchor.endLine}") }
        anchor.side?.let { append(" · $it") }
        if(anchor.startLine==null) append(" · whole file")
        append("\nsource: ${codeChipSourceLabel(anchor.source)}")
        anchor.contentHash?.let { append(" · file ${if(it.length==64) "sha256" else "hash"} $it") }
        anchor.quotedText?.split('\n')?.forEach { append("\n> $it") }
    }
}.joinToString("\n\n")
internal fun codeChipsFromEntry(data: kotlinx.serialization.json.JsonElement?): List<CodeContextAnchor> = runCatching {
    io.github.mitzacoder.kemiri.data.wireJson.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(CodeContextAnchor.serializer()), (data as? kotlinx.serialization.json.JsonObject)?.get("codeAnchors") ?: kotlinx.serialization.json.JsonArray(emptyList()))
}.getOrDefault(emptyList())
