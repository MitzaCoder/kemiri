package io.github.mitzacoder.kemiri.features.files

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.data.localizedTimeFormatter
import java.time.Instant
import java.time.ZoneId
import io.github.mitzacoder.kemiri.features.changes.*
import io.github.mitzacoder.kemiri.features.tasks.TaskIdChip
import io.github.mitzacoder.kemiri.features.tasks.taskStateGlyph
import io.github.mitzacoder.kemiri.features.tasks.taskKindTone
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.launch

internal fun selectedCodeSource(root: CodeRoot, sources: List<CodeSource>): CodeSource? = sources.firstOrNull {
    it.root == root || (root is CodeRootWorker && it.workerId == root.workerId && it.root is CodeRootWorkspace)
}

internal enum class SourceGroup(val title: String, val folded: Boolean = false) {
    Project("Project"), Working("Working now"), Finished("Finished, not on main yet"),
    Background("Background jobs"), Branches("Branches", true), Old("Old workspaces", true)
}

internal fun sourceTaskState(source: CodeSource, boardState: String?, factsSupported: Boolean): String? =
    if (factsSupported) source.taskState else boardState

internal fun sourceGroup(source: CodeSource, state: String?): SourceGroup = when (source.group) {
    "project" -> SourceGroup.Project
    "background" -> SourceGroup.Background
    "branch" -> SourceGroup.Branches
    "working" -> SourceGroup.Working
    else -> if (source.taskId == null || state in setOf("done", "dropped") ||
        (source.landedOnMain == true && source.uncommitted == 0L) || source.group == "leftover") SourceGroup.Old else SourceGroup.Finished
}

internal fun counted(count: Long, noun: String) = "$count $noun${if (count == 1L) "" else "s"}"
internal fun uncommittedSentence(source: CodeSource) = source.uncommitted?.takeIf { it > 0 }?.let { "${counted(it, "file")} not committed" }
internal fun holdsUnlandedWork(source: CodeSource) = source.landedOnMain == false || (source.uncommitted ?: 0L) > 0L

private fun distanceCount(count: Long, capped: Boolean) = "${if (capped) "over " else ""}${String.format(java.util.Locale.US, "%,d", count)} commit${if (count == 1L) "" else "s"}"
internal fun behindCount(source: CodeSource) = source.distance?.let { distanceCount(it.behind, it.behindCapped) }
    ?: source.behind?.let { counted(it, "commit") }
internal fun olderCodeHint(source: CodeSource): String? = "Code here may be older than main".takeIf {
    source.root !is CodeRootRevision && (source.distance?.behind ?: 0L) > 50L
}

internal fun comparisonSentence(source: CodeSource, factsSupported: Boolean): String {
    source.distance?.let { distance ->
        if (distance.ahead == 0L && distance.behind == 0L) return "Up to date with main"
        val landed = source.landedOnMain.takeIf { factsSupported }
        return listOfNotNull(
            "Work landed on main".takeIf { landed == true && distance.ahead > 0L },
            "${distanceCount(distance.ahead, distance.aheadCapped)} ${if (landed == false) "not on main yet" else "ahead"}".takeIf { distance.ahead > 0L },
            "${behindCount(source)} behind main".takeIf { distance.behind > 0L }
        ).joinToString(" · ")
    }
    val ahead = source.ahead
    val behind = source.behind
    val showBehind = source.group in setOf("project", "branch")
    if (ahead == null || behind == null) return "Not checked yet"
    if (source.landedOnMain == true || ahead == 0L) {
        return when {
            showBehind && behind > 0 -> "${counted(behind, "commit")} behind main"
            ahead == 0L && behind == 0L -> "Same as main"
            else -> "Work landed on main"
        }
    }
    if (factsSupported && source.landedOnMain == null) return "Not checked yet"
    return "${counted(ahead, "commit")} not on main yet" +
        if (showBehind && behind > 0) " · ${counted(behind, "commit")} behind main" else ""
}

internal fun sourceSentence(source: CodeSource, state: String?, factsSupported: Boolean): String {
    val group = sourceGroup(source, state)
    if (group == SourceGroup.Working) return listOfNotNull("Working", source.step?.takeUnless { it == "Working" || it.isBlank() },
        source.distance?.let { comparisonSentence(source, factsSupported) }).joinToString(" · ")
    val label = when (state) {
        "done" -> "Task done"
        "dropped" -> "Task dropped"
        "review" -> "In review"
        "paused" -> "Paused"
        "answer_needed" -> "Answer needed"
        "steps_needed" -> "Steps needed"
        "failed" -> "Failed"
        "waiting_outside", "blocked_by_task" -> "Waiting"
        else -> if (group == SourceGroup.Old && source.taskId == null) "No task" else null
    }
    return listOfNotNull(label, comparisonSentence(source, factsSupported)).joinToString(" · ")
}

internal fun matchesSource(source: CodeSource, query: String) = query.isBlank() ||
    listOfNotNull(source.label, source.taskId, source.workerId, source.commit, (source.root as? CodeRootWorkspace)?.workspaceId)
        .any { it.contains(query, ignoreCase = true) }
internal fun isCommitQuery(query: String) = query.matches(Regex("(?:[0-9a-fA-F]{4,64}|[k-z]{4,32})"))

@Composable private fun SourceGroupLabel(title: String) {
    Text(title, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Medium, color = Jarvis.colors.fgMuted)
}

internal fun sourceMascotKind(source: CodeSource, state: String?): TaskMascotKind? {
    if (source.taskId == null) return null
    return when (if (source.group == "working" && state != "clarifying") "working" else state) {
        "working", "in_progress" -> TaskMascotKind.Working
        "clarifying" -> TaskMascotKind.Clarifying
        "answer_needed" -> TaskMascotKind.AnswerNeeded
        "steps_needed" -> TaskMascotKind.StepsNeeded
        "review" -> TaskMascotKind.Review
        "failed" -> TaskMascotKind.Failed
        "paused" -> TaskMascotKind.Paused
        "blocked_by_task", "blocked" -> TaskMascotKind.BlockedByTask
        "waiting_outside", "waiting" -> TaskMascotKind.WaitingOutside
        "todo" -> TaskMascotKind.Todo
        "done" -> TaskMascotKind.Done
        "dropped" -> TaskMascotKind.Dropped
        else -> null
    }
}

@Composable private fun SourceMark(source: CodeSource, state: String?) {
    val kind = sourceMascotKind(source, state)
    Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) {
        if (kind != null && LocalTaskMascots.current) {
            TaskMascot(kind, "${LocalTaskMascotProject.current}:${source.taskId}", kind.name, decorative = true)
        } else {
            val icon = when (source.group) {
                "project" -> Lucide.Folder
                "background" -> Lucide.Refresh
                "branch" -> Lucide.Code
                else -> if (source.taskId != null) taskStateGlyph(state) else Lucide.Archive
            }
            LucideGlyph(icon, size = 18.dp, tint = if (source.taskId != null) Jarvis.colors.taskStatus(taskKindTone(state)) else Jarvis.colors.fgMuted)
        }
    }
}

@Composable private fun SourceSummary(source: CodeSource, state: String?, factsSupported: Boolean, openTask: (String) -> Unit,
                                      selected: Boolean = false, showEdits: Boolean = true) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        SourceMark(source, state)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(source.label, style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Medium, color = Jarvis.colors.fg)
            Text(sourceSentence(source, state, factsSupported), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
            olderCodeHint(source)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.warning) }
            if (showEdits) uncommittedSentence(source)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.warning) }
        }
        source.taskId?.let { taskId ->
            Box(Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                .clickable(role = Role.Button, onClickLabel = "Open task $taskId") { openTask(taskId) }, contentAlignment = Alignment.Center) {
                TaskIdChip(taskId)
            }
        }
        if (selected) LucideGlyph(Lucide.Check, size = 18.dp, tint = MaterialTheme.colorScheme.primary, contentDescription = "Selected")
    }
}

@Composable private fun SourceAction(label: String, action: () -> Unit) {
    Box(Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).clip(RoundedCornerShape(6.dp))
        .clickable(role = Role.Button, onClick = action).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
        Text(label, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable private fun SourceSearchBox(search: String, catalogSupported: Boolean, change: (String) -> Unit) {
    val colors = Jarvis.colors
    val style = MaterialTheme.typography.bodyMedium
    val label = if (catalogSupported) "Search tasks, branches or a commit" else "Search sources"
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).background(colors.surface2, RoundedCornerShape(10.dp)),
        verticalAlignment = Alignment.CenterVertically) {
        LucideGlyph(Lucide.Search, modifier = Modifier.padding(horizontal = 10.dp), tint = colors.fgMuted)
        BasicTextField(search, change, Modifier.weight(1f).heightIn(min = 48.dp).semantics { contentDescription = label },
            textStyle = style.copy(color = colors.fg), cursorBrush = SolidColor(colors.fg), singleLine = true,
            decorationBox = { input -> Box(Modifier.fillMaxHeight().padding(end = 8.dp), contentAlignment = Alignment.CenterStart) {
                if (search.isEmpty()) Text(label, style = style, color = colors.fgMuted)
                input()
            } })
        if (search.isNotEmpty()) IconButton(onClick = { change("") }, modifier = Modifier.size(48.dp)) {
            LucideGlyph(Lucide.X, contentDescription = "Clear source search")
        }
    }
}

@Composable private fun SourceCard(source: CodeSource, state: String?, factsSupported: Boolean, refresh: (() -> Unit)?,
                                  openTask: (String) -> Unit, crumbs: @Composable () -> Unit, editControl: @Composable () -> Unit, seeEdits: (() -> Unit)?) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    Surface(shape = RoundedCornerShape(12.dp), color = Jarvis.colors.surface2) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            SourceGroupLabel("You are looking at")
            SourceSummary(source, state, factsSupported, openTask, showEdits = false)
            crumbs()
            editControl()
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (seeEdits != null) SourceAction("See the ${counted(source.uncommitted ?: 0, "edit")}", seeEdits)
                SourceAction(if (expanded) "Hide details ▴" else "Details ▾") { expanded = !expanded }
                if (refresh != null) SourceAction("Check again", refresh)
            }
            if (expanded) {
                HorizontalDivider(color = Jarvis.colors.border)
                val checked = source.readAt?.let { runCatching { localizedTimeFormatter().withZone(ZoneId.systemDefault()).format(Instant.parse(it)) }.getOrNull() }
                for ((label, value) in listOf("Commit" to source.commit, "Compared with main" to checked,
                    "Behind main" to behindCount(source),
                    "Worker" to (source.workerId ?: (source.root as? CodeRootWorkspace)?.workspaceId))) {
                    if (label == "Worker" && value == null) continue
                    Text(label, style = MaterialTheme.typography.labelMedium, color = Jarvis.colors.fgMuted)
                    Text(value ?: "Not checked yet", style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun CodeSourcePicker(context: ProjectScreenContext, catalog: ChangesRead<CodeSourcesListResponse>, selected: CodeRoot,
                                         fallback: List<CodeSource>, factsSupported: Boolean, catalogSupported: Boolean,
                                         boardStates: Map<String, String>, refresh: () -> Unit, close: () -> Unit,
                                         details: @Composable () -> Unit, editControl: @Composable () -> Unit, seeEdits: (() -> Unit)?,
                                         cleanup: (() -> Unit)?, choose: (CodeRoot) -> Unit) {
    var search by rememberSaveable { mutableStateOf("") }
    var resolving by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var oldOpen by rememberSaveable { mutableStateOf(false) }
    var branchesOpen by rememberSaveable { mutableStateOf(false) }
    val coroutine = rememberCoroutineScope()
    val list = (catalog as? ChangesRead.Ready)?.document
    val sources = if (catalogSupported) list?.sources.orEmpty() else fallback
    val current = selectedCodeSource(selected, sources) ?: CodeSource(selected, selected.label(), if (selected is CodeRootRevision) "branch" else "", commit = (selected as? CodeRootRevision)?.commit)
    fun state(source: CodeSource) = sourceTaskState(source, source.taskId?.let(boardStates::get), factsSupported)
    val openTask: (String) -> Unit = { close(); context.openTask(it) }
    val query = search.trim()
    val matching = sources.filter { matchesSource(it, query) }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(Modifier.fillMaxWidth().imePadding(), contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            item { SourceCard(current, state(current), factsSupported, refresh.takeIf { catalogSupported }, openTask, details, editControl, seeEdits) }
            item {
                SourceSearchBox(search, catalogSupported) { search = it.take(256); problem = null }
                if (query.isNotEmpty()) Text(if (matching.size == 1) "1 match" else "${matching.size} matches", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
                problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                if (catalogSupported && matching.isEmpty() && isCommitQuery(query)) TextButton(onClick = {
                    resolving = true
                    coroutine.launch {
                        when (val read = fetchChanges { context.backend.client.request(CodeSourcesResolveRequest(projectId = context.route.projectId, revision = query)) }) {
                            is ChangesRead.Ready -> choose(read.document.source.root)
                            is ChangesRead.Failed -> if (search.trim() == query) problem = read.message
                            else -> Unit
                        }
                        resolving = false
                    }
                }, enabled = !resolving, modifier = Modifier.heightIn(min = 48.dp)) { Text("Open commit $query") }
            }
            if (catalogSupported) when (catalog) {
                ChangesRead.Loading -> item { ChangesLoading() }
                is ChangesRead.Failed -> item { ChangesNotice(catalog.message) }
                is ChangesRead.Ready -> if (catalog.document.truncated) item { Text("Some sources or facts were not available.", color = Jarvis.colors.fgMuted) }
            }
            for (group in if (catalogSupported) SourceGroup.entries else listOf(SourceGroup.Project)) {
                val rows = matching.filter { !catalogSupported || sourceGroup(it, state(it)) == group }
                    .let { if (group == SourceGroup.Old) it.sortedWith(compareByDescending<CodeSource>(::holdsUnlandedWork).thenByDescending { row -> row.lastUsedAt }) else it }
                if (rows.isEmpty()) continue
                val warning = rows.count(::holdsUnlandedWork)
                val open = !group.folded || query.isNotEmpty() || if (group == SourceGroup.Old) oldOpen else branchesOpen
                item {
                    if (group.folded) Column(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .clickable(role = Role.Button) { if (group == SourceGroup.Old) oldOpen = !oldOpen else branchesOpen = !branchesOpen }
                        .semantics { stateDescription = if (open) "Expanded" else "Collapsed" }.padding(vertical = 4.dp)) {
                        SourceGroupLabel("${group.title} · ${rows.size} ${if (open) "▴" else "▾"}")
                        if (group == SourceGroup.Old && warning > 0) Text("$warning ${if (warning == 1) "holds" else "hold"} work that never landed or edits not committed", color = Jarvis.colors.warning, style = MaterialTheme.typography.bodySmall)
                    } else Box(Modifier.padding(top = 6.dp)) { SourceGroupLabel(if (catalogSupported) "${group.title} · ${rows.size}" else "Sources") }
                }
                if (open) {
                    items(rows) { source ->
                        val selectedRow = source == current
                        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(6.dp)).then(if (selectedRow) Modifier.background(Jarvis.colors.surface2) else Modifier).clickable(role = Role.Button, onClickLabel = "Look at ${source.label}") { choose(source.root) }
                            .semantics { this.selected = selectedRow }.heightIn(min = 48.dp).padding(horizontal = 4.dp, vertical = 2.dp), verticalArrangement = Arrangement.Center) {
                            SourceSummary(source, state(source), factsSupported, openTask, selectedRow)
                        }
                    }
                    if (group == SourceGroup.Old && catalogSupported && cleanup != null) item {
                        Text("The coordinator can check these copies and keep work that never landed.", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
                        TextButton(cleanup, modifier = Modifier.heightIn(min = 48.dp)) { Text("Ask the coordinator to clean up") }
                    }
                }
            }
        }
    }
}
