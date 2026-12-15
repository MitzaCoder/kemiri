package io.github.mitzacoder.kemiri.features.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.status.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.mix
import kotlinx.coroutines.CancellationException

/** This computer → Storage and the project's Advanced → Storage group read the same saved measurement. */
@Composable
internal fun StorageView(backend: BackendSession, projectId: String? = null, navigate: (Destination) -> Unit) {
    val connection by backend.client.state.collectAsStateWithLifecycle()
    val ready = connection.status == ConnectionStatus.Ready
    val supported = connection.supports(HarnessFeature.STORAGE_SUMMARY)
    val saved by backend.storageSummary.collectAsStateWithLifecycle()
    var loading by remember { mutableStateOf(true) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(backend, ready, supported, connection.generation) {
        if (!ready || !supported) return@LaunchedEffect
        failed = false
        loading = true
        try { backend.readStorageSummary() }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { failed = true }
        finally { loading = false }
    }
    val key = backend.config.key
    val summary = saved
    val project = summary?.projects?.find { it.projectId == projectId }
    val totals = if (projectId == null) summary?.totals else project?.totals
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (projectId != null) Row(verticalAlignment = Alignment.CenterVertically) {
            Text("STORAGE", Modifier.weight(1f).padding(start = 4.dp), style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold, color = Jarvis.colors.fgSubtle)
            TextButton(onClick = { navigate(Destination.Settings(computerPage(key, ComputerSection.Storage))) }) {
                Text("This computer")
                LucideGlyph(Lucide.ChevronRight, size = 16.dp)
            }
        }
        when {
            !ready -> StorageHint("Waiting for a connection to ${backend.config.name}…")
            !supported -> StorageHint("This computer does not report storage by kind yet.")
            failed -> ToneBanner(BannerTone.Error) { Text("Could not read the latest storage summary.") }
            totals == null -> StorageHint(if (loading) "Loading storage…" else "No measurement yet. Storage will update automatically.")
        }
        if (!supported) return@Column
        val now = rememberNow()
        val kinds = totals?.let(::storageKinds).orEmpty()
        if (summary != null && totals != null) {
            val status by backend.serverStatus.status.collectAsStateWithLifecycle()
            StorageOverview(summary, project, totals, kinds, now, lowDisks(status).isNotEmpty())
            if (project?.partial ?: summary.partial) ToneBanner(BannerTone.Warning) {
                Text("Some folders could not be measured. Totals may be low.", style = MaterialTheme.typography.bodySmall)
            }
        }
        var review by remember(backend, projectId) { mutableStateOf(false) }
        if (connection.supports(HarnessFeature.STORAGE_CLEANUP)) key(backend.client, projectId) {
            StorageCleanup(backend.client, projectId, ready) { review = false }
        }
        if (summary == null || totals == null) return@Column
        var byProject by rememberSaveable { mutableStateOf(false) }
        if (project == null) SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            listOf("By kind", "By project").forEachIndexed { index, label ->
                SegmentedButton(selected = byProject == (index == 1), onClick = { byProject = index == 1 },
                    shape = SegmentedButtonDefaults.itemShape(index, 2), icon = {}) { Text(label) }
            }
        }
        val openProject: (String) -> Unit = { id ->
            navigate(Destination.ProjectSettings(Destination.Chat(key, id), ProjectSection.Advanced, advancedGroup = AdvancedGroup.Storage))
        }
        SettingsGroup {
            when {
                kinds.isEmpty() -> GroupNote("No storage recorded.")
                byProject -> ProjectShares(summary, null, openProject)
                else -> StorageCategories(summary, project, totals, kinds, now, openProject)
            }
        }
        Column {
            StorageHint("Sizes are approximate. Shared files count once.")
            project?.cleanupCheckedAt?.let { StorageHint("Automatic workspace cleanup last checked ${relativeTime(it, now)}.") }
        }
        // Never mount the live safety check as part of a summary read or restored navigation.
        if (projectId != null && connection.supports(HarnessFeature.STORAGE) && totals.workspaceBytes > 0) {
            if (review) StorageGroups(backend, projectId, review = true)
            else OutlinedButton(onClick = { review = true }) { Text("Check finished workspaces for cleanup") }
        }
    }
}

@Composable
private fun StorageOverview(summary: StorageSummary, project: ProjectStorageUsage?, totals: StorageTotals, kinds: List<StorageKind>, now: Long, low: Boolean) {
    val colors = Jarvis.colors
    SettingsGroup {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Column {
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
                    Text(diskSize(totals.totalBytes), style = MaterialTheme.typography.headlineMedium, color = colors.fg, fontWeight = FontWeight.Bold)
                    StorageHint("Measured ${relativeTime(summary.measuredAt, now)}")
                }
                StorageHint("used by ${project?.name ?: "Kemiri on this computer"}")
            }
            if (low) Text("Disk almost full", color = colors.warning.mix(colors.fg, 70f), fontWeight = FontWeight.SemiBold)
            val bar = Modifier.fillMaxWidth().clip(RoundedCornerShape(50))
            if (kinds.isNotEmpty()) Row(bar.height(16.dp)) {
                for (kind in kinds) Box(Modifier.fillMaxHeight().weight(kind.bytes(totals).toFloat()).background(Color(kind.color)))
            }
            val disk = diskGauge(summary, totals.totalBytes) ?: return@Column
            val used = colors.accent2
            val other = colors.fg.copy(alpha = .2f)
            if (disk.other != null) Row(bar.height(6.dp).border(1.dp, colors.border, RoundedCornerShape(50))) {
                if (totals.totalBytes > 0) Box(Modifier.fillMaxHeight().weight(totals.totalBytes.toFloat()).background(used))
                if (disk.other > 0) Box(Modifier.fillMaxHeight().weight(disk.other.toFloat()).background(other))
                if (disk.free > 0) Spacer(Modifier.weight(disk.free.toFloat()))
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (disk.other != null) {
                    DiskLegend(used, "${if (project == null) "Kemiri" else "This project"} ${diskSize(totals.totalBytes)}")
                    DiskLegend(other, "Other files ${diskSize(disk.other)}")
                }
                DiskLegend(Color.Transparent, "Free ${diskSize(disk.free)} of ${diskSize(disk.total)}")
            }
        }
    }
}

@Composable
private fun DiskLegend(color: Color, label: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(10.dp).background(color, RoundedCornerShape(3.dp)).border(1.dp, Jarvis.colors.border, RoundedCornerShape(3.dp)))
        StorageHint(label)
    }
}

@Composable
private fun StorageHint(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
}

@Composable
private fun UsageRow(label: String, bytes: Long, hint: String? = null, color: Color? = null, expanded: Boolean? = null, onClick: (() -> Unit)? = null) {
    val modifier = if (expanded == null) Modifier else Modifier.semantics { stateDescription = if (expanded) "Expanded" else "Collapsed" }
    GroupRow(modifier, onClick) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            color?.let { Box(Modifier.size(10.dp).background(it, RoundedCornerShape(3.dp))) }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(label, style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fg, fontWeight = FontWeight.SemiBold)
                hint?.let { StorageHint(it) }
            }
            Text(diskSize(bytes), style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fg, fontWeight = FontWeight.SemiBold)
            if (onClick != null) LucideGlyph(if (expanded == true) Lucide.ChevronDown else Lucide.ChevronRight, size = 16.dp, tint = Jarvis.colors.fgMuted)
            else if (color != null) Spacer(Modifier.width(16.dp))
        }
    }
}

@Composable
private fun ProjectShares(summary: StorageSummary, kind: StorageKind?, openProject: (String) -> Unit) {
    for (row in projectShares(summary, kind)) {
        val hint = if (row.projectId == null && kind == null) "Tools, releases, request logs and other shared files." else null
        UsageRow(row.name, row.bytes, hint, onClick = row.projectId?.let { { openProject(it) } })
    }
}

@Composable
private fun StorageCategories(summary: StorageSummary, project: ProjectStorageUsage?, totals: StorageTotals, kinds: List<StorageKind>, now: Long, openProject: (String) -> Unit) {
    val computer = project == null
    val projects = project?.let { listOf(it) } ?: summary.projects
    var expanded by rememberSaveable { mutableStateOf(if (computer) null else StorageKind.Workspaces) }
    for (kind in kinds) key(kind) {
        val detail = when (kind) {
            StorageKind.Workspaces, StorageKind.Artifacts, StorageKind.Backups -> true
            else -> computer && projects.any { kind.bytes(it.totals) > 0 }
        }
        val open = expanded == kind && detail
        val hint = if (kind != StorageKind.Workspaces) kind.hint else buildString {
            val count = projects.sumOf { it.workspaces.size }
            val finished = projects.sumOf { it.workspaces.count { w -> w.state == "finished" } }
            append("$count working ${if (count == 1) "copy" else "copies"}, $finished finished.")
            if (totals.ignoredDirectoryBytes > 0) append(" ${diskSize(totals.ignoredDirectoryBytes)} in ignored folders.")
        }
        UsageRow(kind.label, kind.bytes(totals), hint, Color(kind.color), open.takeIf { detail },
            if (detail) ({ expanded = if (open) null else kind }) else null)
        if (open) Column(Modifier.fillMaxWidth().background(Jarvis.colors.bg).padding(horizontal = 8.dp)) {
            when (kind) {
                StorageKind.Workspaces -> WorkspaceBreakdown(projects, computer, now)
                StorageKind.Artifacts, StorageKind.Backups -> {
                    val entries = projects.flatMap { p ->
                        (if (kind == StorageKind.Artifacts) p.largestArtifacts else p.upgradeCopies).map { it to p.name }
                    }.sortedByDescending { it.first.bytes }.take(50)
                    if (entries.isEmpty()) GroupNote("No individual sizes were recorded.")
                    for ((entry, name) in entries) UsageRow(entry.label, entry.bytes, name.takeIf { computer })
                }
                else -> ProjectShares(summary, kind, openProject)
            }
        }
    }
}

@Composable
private fun WorkspaceBreakdown(projects: List<ProjectStorageUsage>, computer: Boolean, now: Long) {
    val rows = remember(projects) { projects.flatMap { p -> p.workspaces.map { it to p.name } }.sortedByDescending { it.first.bytes } }
    var filter by rememberSaveable { mutableStateOf("all") }
    var limit by rememberSaveable { mutableIntStateOf(5) }
    val visible = if (filter == "all") rows else rows.filter { it.first.state == filter }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (state in listOf("all", "finished", "idle", "running")) {
            val count = if (state == "all") rows.size else rows.count { it.first.state == state }
            if (count > 0 || state == filter) FilterChip(selected = filter == state, onClick = { filter = state; limit = 5 },
                label = { Text("${state.replaceFirstChar { it.uppercase() }} $count", style = MaterialTheme.typography.labelMedium) })
        }
    }
    if (visible.isEmpty()) GroupNote("No matching workspaces.")
    for ((workspace, name) in visible.take(limit)) GroupRow {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(workspace.label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fg, fontWeight = FontWeight.SemiBold)
            Text(diskSize(workspace.bytes), style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fg, fontWeight = FontWeight.SemiBold)
        }
        StorageHint(buildString {
            if (computer) append("$name · ")
            append(if (workspace.id.startsWith("thread:")) "Background job" else "Worker")
            if (workspace.state == "unknown") append(" · status unavailable") else {
                if (workspace.state != "running") append(" · ${workspace.state}")
                append(" · updated ${relativeTime(workspace.updatedAt, now)}")
            }
        })
        Spacer(Modifier.height(4.dp))
        val tone = when {
            workspace.state == "running" -> Jarvis.colors.link
            workspace.keepReason != null -> Jarvis.colors.warning
            else -> Jarvis.colors.fgMuted
        }
        Text(workspace.cleanupNote(), Modifier.background(tone.copy(alpha = .09f), RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 3.dp),
            color = tone.mix(Jarvis.colors.fg, if (Jarvis.colors.dark) 90f else 68f), style = MaterialTheme.typography.labelMedium)
        workspace.ignoredDirectoryBytes?.takeIf { it > 0 }?.let { StorageHint("${diskSize(it)} in ignored folders") }
    }
    if (limit < visible.size) TextButton(onClick = { limit += 50 }) { Text("Show ${minOf(50, visible.size - limit)} more, largest first") }
    GroupNote("Ignored folders can include dependencies and build output. Finishing a task alone does not make its workspace safe to remove.", center = false)
}
