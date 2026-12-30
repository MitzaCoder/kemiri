package io.github.mitzacoder.kemiri.features.tasks.media

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.chat.ArtifactThumb
import io.github.mitzacoder.kemiri.features.chat.artifactKindIcon
import io.github.mitzacoder.kemiri.features.files.isCodeTour
import io.github.mitzacoder.kemiri.features.tasks.page.TaskPageType
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

private val Footprints = LucideIcon("footprints", "M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z", "M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z", "M16 17h4", "M4 13h4")

/** The still picture of one file: a pair half before and half after, a recording's first frame, a page. */
@Composable
internal fun FileFrame(context: ProjectScreenContext, file: TaskFile, missing: Boolean, onMissing: (Artifact) -> Unit, modifier: Modifier = Modifier, large: Boolean = false, onRatio: ((Float) -> Unit)? = null) {
    val colors = Jarvis.colors
    Box(modifier.background(colors.surface2)) {
        if (missing) {
            Text("This file is no longer here.", Modifier.align(Alignment.Center).padding(12.dp), style = TaskPageType.small, color = colors.fgMuted, textAlign = TextAlign.Center)
            return@Box
        }
        key(file.id) { ArtifactThumb(context, file.artifact, Modifier.fillMaxSize(), fromTop = true, large = large, onRatio = onRatio, onMissing = { onMissing(file.artifact) }) }
        file.before?.let { before ->
            key(before.id) {
                ArtifactThumb(context, before, Modifier.fillMaxSize().drawWithContent {
                    clipRect(right = size.width / 2) { this@drawWithContent.drawContent() }
                    drawRect(Color.White, topLeft = androidx.compose.ui.geometry.Offset(size.width / 2 - 1.dp.toPx(), 0f), size = androidx.compose.ui.geometry.Size(2.dp.toPx(), size.height))
                }, fromTop = true, large = large, onMissing = { onMissing(before) })
            }
        }
        if (file.kind == TaskFileKind.Pair) {
            PictureMark("Before", Modifier.align(Alignment.BottomStart).padding(6.dp))
            PictureMark("After", Modifier.align(Alignment.BottomEnd).padding(6.dp))
        } else if (file.kind == TaskFileKind.Page) PictureMark("Page", Modifier.align(Alignment.BottomStart).padding(6.dp))
    }
}

/** Keeps where the picture of [fileId] is on screen while it is composed. */
@Composable
internal fun Modifier.pictureOf(fileId: String, rects: PictureRects): Modifier {
    DisposableEffect(fileId, rects) { onDispose { rects.forget(fileId) } }
    return onGloballyPositioned { rects.place(fileId, it) }
}

internal fun Modifier.pictureFrame(corner: Dp, border: Color): Modifier = RoundedCornerShape(corner).let { clip(it).border(1.dp, border, it) }

/** A small picture with its name under it. */
@Composable
internal fun TaskFileTile(context: ProjectScreenContext, file: TaskFile, missing: Boolean, rects: PictureRects, onMissing: (Artifact) -> Unit, modifier: Modifier = Modifier, onOpen: () -> Unit) {
    val colors = Jarvis.colors
    Column(modifier.clip(RoundedCornerShape(12.dp)).clickable(enabled = !missing, role = Role.Button, onClickLabel = "Open", onClick = onOpen)
        .semantics(mergeDescendants = true) { contentDescription = "${fileKindWords(file)}: ${file.title}${if (missing) ", no longer here" else ""}" }) {
        FileFrame(context, file, missing, onMissing, Modifier.fillMaxWidth().aspectRatio(1.6f).pictureOf(file.id, rects).pictureFrame(12.dp, colors.border))
        Text(file.title, Modifier.padding(top = 7.dp, bottom = 2.dp).clearAndSetSemantics {}, style = TaskPageType.note, color = if (missing) colors.fgMuted else colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

/** Logs, notes and other files without a picture, by name. */
@Composable
internal fun TaskDocumentList(files: List<TaskFile>, modifier: Modifier = Modifier, onOpen: (TaskFile) -> Unit) {
    val colors = Jarvis.colors
    Column(modifier.fillMaxWidth()) {
        files.forEachIndexed { at, file -> key(file.id) {
            if (at > 0) HorizontalDivider(color = colors.border)
            Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Open") { onOpen(file) }.heightIn(min = 48.dp).padding(vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                LucideGlyph(if (file.artifact.isCodeTour()) Footprints else artifactKindIcon(file.artifact.kind), size = 16.dp, tint = colors.fgMuted)
                Text(file.title, Modifier.weight(1f), style = TaskPageType.body.copy(lineHeight = TaskPageType.row.lineHeight), color = colors.fg)
                Text(fileKindWords(file), style = TaskPageType.small, color = colors.fgMuted, maxLines = 1)
            }
        } }
    }
}
