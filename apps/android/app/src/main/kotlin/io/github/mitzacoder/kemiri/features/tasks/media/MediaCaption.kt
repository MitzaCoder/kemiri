package io.github.mitzacoder.kemiri.features.tasks.media

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.features.tasks.page.TaskPageType
import io.github.mitzacoder.kemiri.features.tasks.relativeTime
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/** What the viewer can do with a file. [onEditTags] is null when the backend cannot change tags. */
internal class FileActions(
    val taskTags: List<String>,
    val projectTags: List<String>,
    val busy: Boolean,
    val problem: String?,
    val onEditTags: ((TaskFile, Artifact, List<String>) -> Unit)?,
    val onStartEdit: () -> Unit,
    val onDelete: (Artifact) -> Unit,
    val onDiscuss: (Artifact) -> Unit,
)

/**
 * Under a file in the viewer (web `MediaCaption`): its name, its note, what it is and for which part, Discuss, and Details
 * and tags for the rest. [artifact] is the picture and version shown now, which of a pair may be the before, and [root] its
 * latest version. [half] names the one of a pair that Delete takes.
 */
@Composable
internal fun MediaCaption(
    file: TaskFile,
    root: Artifact,
    artifact: Artifact,
    half: String?,
    partName: String?,
    actions: FileActions,
    detailsOpen: Boolean,
    onDetailsOpen: (Boolean) -> Unit,
    seek: (Int) -> Unit,
) {
    val colors = Jarvis.colors
    Column(Modifier.widthIn(max = 960.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(file.title, Modifier.semantics { heading() }, style = TaskPageType.activeRow, color = colors.fg)
        noteOf(artifact)?.let { FileNote(artifact, it, seek) }
        Text(fileKindWords(file) + partName?.let { " from “$it”" }.orEmpty(), style = TaskPageType.note, color = colors.fgMuted)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            CaptionAction("Discuss", Lucide.MessageSquare, label = "Discuss ${file.title}") { actions.onDiscuss(artifact) }
            CaptionAction("Details and tags", Lucide.Info, expanded = detailsOpen) { onDetailsOpen(!detailsOpen) }
        }
        if (detailsOpen) FileDetails(file, root, artifact, half, actions)
    }
}

@Composable
private fun CaptionAction(text: String, icon: LucideIcon? = null, color: Color = Jarvis.colors.link, expanded: Boolean? = null, enabled: Boolean = true, label: String = text, onClick: () -> Unit) {
    Row(Modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = enabled, role = Role.Button, onClick = onClick).heightIn(min = 48.dp)
        .semantics { contentDescription = label; if (expanded != null) stateDescription = if (expanded) "Expanded" else "Collapsed" },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        icon?.let { LucideGlyph(it, size = 14.dp, tint = color) }
        Text(text, Modifier.clearAndSetSemantics {}, style = TaskPageType.reason, color = color)
    }
}

@Composable
private fun FileDetails(file: TaskFile, root: Artifact, artifact: Artifact, half: String?, actions: FileActions) {
    val colors = Jarvis.colors
    var editing by remember(root.id) { mutableStateOf(false) }
    var confirming by remember(root.id) { mutableStateOf(false) }
    // Tags belong to the file, not to one of its older versions.
    val edit = actions.onEditTags.takeIf { artifact.version == root.version }
    val tags = artifact.tagList()
    Detail("Saved") { Text("${relativeTime(artifact.createdAt)}, ${savedByLabel(artifact)}", style = TaskPageType.note, color = colors.fg) }
    val size = listOf(artifactDetailSize(artifact.size).orEmpty(), formatMediaDuration(artifact.durationSeconds)).filter { it.isNotEmpty() }.joinToString(", ")
    if (size.isNotEmpty()) Detail("Size") { Text(size, style = TaskPageType.note, color = colors.fg) }
    Detail("File") {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(artifact.name, Modifier.weight(1f, fill = false), style = TaskPageType.note, color = colors.fg)
            if (artifact.sourcePath.isNotBlank()) CopyTextButton(artifact.sourcePath, "Copy the path it was saved from")
        }
    }
    Detail("Tags") {
        if (editing && edit != null) TagEditor(tags, actions.taskTags, actions.projectTags, actions.busy, actions.problem, onChange = { edit(file, root, it) }, onClose = { editing = false })
        else FlowRow(itemVerticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (tags.isNotEmpty() || edit == null) Text(tags.joinToString(", ").ifEmpty { "None" }, style = TaskPageType.note, color = colors.fg)
            if (edit != null) CaptionAction(if (tags.isEmpty()) "Add tags" else "Edit", label = if (tags.isEmpty()) "Add tags" else "Edit tags") { editing = true; actions.onStartEdit() }
        }
    }
    if (!editing) actions.problem?.let { Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, style = TaskPageType.note, color = colors.danger) }
    val name = half?.let { " the $it" }.orEmpty()
    if (confirming) {
        Text("Delete ${half?.let { "the $it picture, " }.orEmpty()}${artifact.name}${if (half == null) "" else ","} from the backend? This cannot be undone.", style = TaskPageType.note, color = colors.fg)
        Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            CaptionAction("Keep it") { confirming = false }
            CaptionAction("Delete", color = colors.danger, enabled = !actions.busy, label = "Delete$name") { actions.onDelete(root) }
        }
    } else CaptionAction("Delete$name…", color = colors.danger) { confirming = true }
}

@Composable
private fun Detail(name: String, content: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 24.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(name, Modifier.widthIn(min = 56.dp), style = TaskPageType.note, color = Jarvis.colors.fgMuted)
        Box(Modifier.weight(1f)) { content() }
    }
}

/** The note, three lines at first. In a recording's note, a time opens that moment. */
@Composable
private fun FileNote(artifact: Artifact, note: String, seek: (Int) -> Unit) {
    var open by remember(artifact.id) { mutableStateOf(false) }
    var overflowing by remember(artifact.id) { mutableStateOf(false) }
    val styles = noteTimeLinkStyles()
    val latestSeek by rememberUpdatedState(seek)
    val linker = remember(artifact.id, artifact.durationSeconds, styles) {
        if (artifact.kind == "video") NoteTimeLinker(artifact.durationSeconds, styles) { latestSeek(it) } else null
    }
    val linkers = LocalTextLinkers.current
    CompositionLocalProvider(LocalTextLinkers provides (listOfNotNull(linker) + linkers)) {
        Column(Modifier.widthIn(max = 672.dp).fillMaxWidth()) {
            NoteLines(note, open) { overflowing = it }
            if (overflowing || open) CaptionAction(if (open) "less" else "more", expanded = open) { open = !open }
        }
    }
}

/** A file's note as quiet Markdown, at most three lines tall unless [open]. [onOverflow] says whether it was cut. */
@Composable
internal fun NoteLines(note: String, open: Boolean = false, onOverflow: (Boolean) -> Unit = {}) {
    val style = TaskPageType.note
    ProvideTextStyle(style) {
        CompositionLocalProvider(LocalContentColor provides Jarvis.colors.fgMuted) {
            ClampedBox(open, lines = 3, lineHeight = style.lineHeight, onOverflow = onOverflow) { RichMarkdown(note, Modifier.fillMaxWidth()) }
        }
    }
}

/** Shows [content] at most [lines] lines tall unless [open], and says whether it was cut. */
@Composable
private fun ClampedBox(open: Boolean, lines: Int, lineHeight: TextUnit, onOverflow: (Boolean) -> Unit, content: @Composable () -> Unit) {
    val report by rememberUpdatedState(onOverflow)
    var cutNow by remember { mutableStateOf(false) }
    Layout(
        content = content,
        modifier = Modifier.clipToBounds().graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
            .drawWithContent {
                drawContent()
                // A line cut in half fades out instead of ending sharply.
                if (!open && cutNow) drawRect(
                    Brush.verticalGradient(listOf(Color.Black, Color.Transparent), startY = size.height - 16.dp.toPx(), endY = size.height),
                    blendMode = BlendMode.DstIn,
                )
            },
    ) { measurables, constraints ->
        val limit = (if (lineHeight.isSp) lineHeight.toPx() else 20.dp.toPx()) * lines
        val placeable = measurables.first().measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
        val cut = placeable.height > limit + 2
        report(cut)
        cutNow = cut
        layout(placeable.width, if (open || !cut) placeable.height else limit.toInt()) { placeable.placeRelative(0, 0) }
    }
}
