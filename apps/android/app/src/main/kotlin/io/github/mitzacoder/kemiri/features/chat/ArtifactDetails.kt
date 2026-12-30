package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.ui.theme.codeFontFamily
import io.github.mitzacoder.kemiri.data.localizedTimeFormatter
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.status.formatBytes
import io.github.mitzacoder.kemiri.features.tasks.relativeTime
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import java.time.Instant
import java.time.ZoneId
import java.time.format.FormatStyle

/** Route identity survives recreation while metadata is loading; no signed capability is saved. */
internal fun artifactSaveTargetMatches(
    targetBackend: String?, targetProject: String?, targetArtifact: String?,
    currentBackend: String, currentProject: String, viewerArtifactId: String, canSave: Boolean,
): Boolean = canSave && targetBackend == currentBackend && targetProject == currentProject && targetArtifact == viewerArtifactId

internal const val ARTIFACT_TEXT_LIMIT = 1_048_576
internal fun artifactPreviewText(bytes: ByteArray): String {
    require(bytes.size <= ARTIFACT_TEXT_LIMIT)
    return bytes.toString(Charsets.UTF_8)
}
/**
 * Whole HTML pages may contain embedded screenshots. Match web's 20 MiB cap to bound
 * decoded source and WebView memory; larger pages open as source rather than a partial document.
 */
internal const val ARTIFACT_HTML_PAGE_LIMIT = 20 * 1024 * 1024
internal fun artifactTextReadLimit(html: Boolean): Int = if (html) ARTIFACT_HTML_PAGE_LIMIT else ARTIFACT_TEXT_LIMIT
/** Whether an HTML page of this many bytes is too big to show whole, so it opens as its source. */
internal fun artifactPageTooLarge(bytes: Int): Boolean = bytes > ARTIFACT_HTML_PAGE_LIMIT

/** A text artifact's preview: the text shown, and whether the file has more than what is shown. */
internal data class ArtifactPreview(val text: String, val truncated: Boolean)
/**
 * Read at most [artifactTextReadLimit] + 1 bytes, keeping the extra byte only to detect truncation.
 * [size] is the artifact's recorded size (-1 when unknown); a file the server says is longer is cut short too.
 */
internal fun artifactPreview(bytes: ByteArray, html: Boolean, size: Long = -1): ArtifactPreview {
    val limit = artifactTextReadLimit(html)
    val kept = bytes.copyOf(minOf(bytes.size, limit))
    return ArtifactPreview(kept.toString(Charsets.UTF_8), bytes.size > limit || (size >= 0 && size > kept.size))
}
internal enum class ArtifactDeleteState {
    Idle, Confirming, Sending, Gone;
    fun canSubmit(connected: Boolean) = this == Confirming && connected
    fun cancel() = if (this == Confirming) Idle else this
}
/** A size as the web writes it ("820 B", "95 KB", "3.2 MB"); null when unknown. */
internal fun artifactDetailSize(bytes: Long): String? = if (bytes < 0) null else formatBytes(bytes)
internal fun artifactDetailTime(value: String): String? = runCatching {
    localizedTimeFormatter(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .withZone(ZoneId.systemDefault()).format(Instant.parse(value))
}.getOrNull()
/**
 * The viewer's line under the title (web `ArtifactDialog` facts): "Video · 0:20 · 307 KB · Main · for T2 · 24 min ago";
 * [exact] gives the saved time as a date instead, and [partName] the part of a request it was made for.
 */
internal fun artifactDetailFacts(item: Artifact, now: Long = System.currentTimeMillis(), exact: Boolean = false, partName: String? = null): String = listOf(
    artifactKindLabel(item.kind), formatMediaDuration(item.durationSeconds), artifactDetailSize(item.size).orEmpty(), savedByLabel(item),
    partName?.let { "from “$it”" } ?: item.taskId?.takeIf { it.isNotBlank() }?.let { "for $it" }.orEmpty(),
    item.createdAt.takeIf { it.isNotBlank() }?.let { if (exact) artifactDetailTime(it).orEmpty() else relativeTime(it, now) }.orEmpty(),
).filter { it.isNotEmpty() }.joinToString(" · ")

/** Under the media: the title, the facts (a tap shows the exact time), the note, and where the file was saved from. */
@Composable internal fun ArtifactDetails(item: Artifact, partName: String? = null, copyPath: (String) -> Unit) {
    var exact by remember(item.id) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(artifactTitle(item), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        Text(artifactDetailFacts(item, exact = exact, partName = partName), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgSubtle,
            modifier = Modifier.clickable(onClickLabel = if (exact) "Show how long ago" else "Show the exact time") { exact = !exact })
    }
    item.note?.takeIf { it.isNotBlank() }?.let {
        Surface(shape = RoundedCornerShape(12.dp), color = Jarvis.colors.surface.copy(alpha = .4f), border = BorderStroke(1.dp, Jarvis.colors.border)) {
            RichMarkdown(it, Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp))
        }
    }
    if (item.sourcePath.isNotBlank()) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("Saved from", style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgSubtle)
        Text(item.sourcePath, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace, color = Jarvis.colors.fgMuted,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        IconButton(onClick = { copyPath(item.sourcePath) }) { LucideGlyph(Lucide.Copy, size = 16.dp, tint = Jarvis.colors.fgMuted, contentDescription = "Copy the path") }
    }
}

/** A file without a preview (web `ArtifactPlayer`'s file row): its name and "type · size". */
@Composable internal fun ArtifactFileRow(item: Artifact) {
    Surface(shape = RoundedCornerShape(16.dp), color = Jarvis.colors.surface.copy(alpha = .6f), border = BorderStroke(1.dp, Jarvis.colors.border)) {
        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(40.dp).background(Jarvis.colors.surface2, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                LucideGlyph(artifactKindIcon("file"), size = 20.dp, tint = Jarvis.colors.fgMuted)
            }
            Column(Modifier.weight(1f)) {
                Text(item.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(listOf(item.mimeType, artifactDetailSize(item.size).orEmpty()).filter { it.isNotBlank() }.joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("No preview here. Save a copy to open it with another app.", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgSubtle)
            }
        }
    }
}

/**
 * A text artifact read in place: monospace with a wrap toggle; a Markdown one rendered, its source a toggle away; an
 * HTML one the page itself (see [ArtifactPage]), its source a Page/Source toggle away and Copy always copying the
 * source. [fillHeight] gives HTML's Page and Source the same bounded viewport, without an outer scroller.
 */
@Composable internal fun ArtifactTextPreview(
    name: String,
    text: String,
    markdown: Boolean = false,
    html: Boolean = false,
    truncated: Boolean = false,
    size: Long = -1,
    fillHeight: Boolean = false,
    blockRequests: Boolean = false,
    modifier: Modifier = Modifier,
    copy: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    onReviewSelection: ((ArtifactSelection) -> Unit)? = null,
    reviewCount: Int = 0,
    reviewComments: List<ReviewComment> = emptyList(),
    onReviewPin: (String) -> Unit = {},
    onReviewTray: () -> Unit = {},
    htmlActions: @Composable (dismiss: () -> Unit) -> Unit = {},
) {
    var wrap by remember(name) { mutableStateOf(true) }
    var showSource by remember(name) { mutableStateOf(false) }
    var view by remember(name) { mutableStateOf(artifactPageView(ArtifactPageChoice.remembered(), truncated)) }
    var menuOpen by remember { mutableStateOf(false) }
    var printPage by remember { mutableStateOf<(() -> Unit)?>(null) }
    var reviewRead by remember { mutableIntStateOf(0) }
    var picking by remember { mutableStateOf(false) }
    var nativePicker by remember { mutableStateOf(false) }
    var reviewHint by remember { mutableStateOf<String?>(null) }
    androidx.activity.compose.BackHandler(picking) { picking = false }
    fun pickNative() { nativePicker = true }
    if (nativePicker && onReviewSelection != null) ArtifactParagraphPicker(text, { nativePicker = false }) { selection ->
        nativePicker = false; onReviewSelection(selection)
    }
    val rendered = markdown && !showSource
    val page = html && view == ArtifactPageView.Page
    LaunchedEffect(page) { if (!page) picking = false }
    Surface(modifier.fillMaxWidth(),
        shape = if (fillHeight) RectangleShape else MaterialTheme.shapes.medium,
        border = if (fillHeight) null else BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)) {
        Box {
        Column {
            if (!fillHeight) {
            Row(Modifier.fillMaxWidth().padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(name, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
                if (html) ArtifactPageToggle(view) { view = it; ArtifactPageChoice.remember(it) }
                if (markdown) TextButton(onClick = { showSource = !showSource }) { Text(if (showSource) "Show rendered" else "Show source") }
                if (!rendered && !page) TextButton(onClick = { wrap = !wrap }) { Text(if(wrap) "Wrap: on" else "Wrap: off") }
                copy?.let { IconButton(onClick = it) { LucideGlyph(Lucide.Copy, size = 16.dp, contentDescription = "Copy text") } }
                actions()
            }
            HorizontalDivider()
            }
            if (onReviewSelection != null && !fillHeight) Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(onClick = { pickNative() }) { Text("Comment on a block") }
                TextButton(onClick = onReviewTray) { Text("Comments ($reviewCount)") }
            }
            when {
                page -> ArtifactPage(text, Modifier.fillMaxWidth()
                    .then(if (fillHeight) Modifier.weight(1f) else Modifier.height(288.dp)).clipToBounds(), blockRequests = blockRequests, hostControls = fillHeight, onPrintReady = { printPage = it }, reviewRead = reviewRead, reviewPicking = picking,
                    reviewComments = reviewComments, onReviewPin = onReviewPin,
                    onReviewSelection = { selection ->
                        if (selection?.text?.isNotEmpty() == true) { picking = false; reviewHint = null; onReviewSelection?.invoke(selection) }
                        else if (picking) { picking = false; reviewHint = null }
                        else reviewHint = "Select text on the page, then tap Comment; or pick a block."
                    })
                rendered -> RichMarkdown(text.ifEmpty { "(Empty file)" }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp))
                else -> SelectionContainer(
                    if (fillHeight) Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()) else Modifier
                ) {
                    Text(text.ifEmpty { "(Empty file)" },
                        Modifier.fillMaxWidth().then(if(wrap) Modifier else Modifier.horizontalScroll(rememberScrollState())).padding(12.dp),
                        softWrap = wrap, fontFamily = codeFontFamily, style = MaterialTheme.typography.bodySmall)
                }
            }
            if (truncated) {
                HorizontalDivider()
                Text(
                    "The first ${formatBytes((if (html) ARTIFACT_HTML_PAGE_LIMIT else ARTIFACT_TEXT_LIMIT).toLong())}${if (size > 0) " of ${formatBytes(size)}" else ""}; " +
                        (if (html) {
                            if (page) "the page is drawn from that part only"
                            else "a page cannot be shown whole, so this is its source"
                        } else "this is its source") + "; download it for the rest.",
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                    style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgSubtle)
            }
        }
        if (fillHeight && onReviewSelection != null) Surface(Modifier.align(Alignment.BottomCenter).padding(12.dp), shape = MaterialTheme.shapes.large, tonalElevation = 6.dp) {
            Column(Modifier.padding(horizontal = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                if (picking) Text("Tap any visible block", Modifier.padding(8.dp), style = MaterialTheme.typography.bodySmall)
                reviewHint?.let { Text(it, Modifier.padding(8.dp), style = MaterialTheme.typography.bodySmall) }
                Row {
                    TextButton(onClick = { if (page) reviewRead++ else pickNative() }) { Text("Comment") }
                    TextButton(onClick = { if (page) { picking = !picking; reviewHint = null } else pickNative() }) { Text(if (picking) "Cancel pick" else "Pick a block") }
                    TextButton(onClick = onReviewTray) { Text("Comments ($reviewCount)") }
                }
            }
        }
        if (fillHeight) Box(Modifier.align(Alignment.TopEnd).padding(8.dp)) {
            FilledTonalIconButton(onClick = { menuOpen = true }) {
                Text("⋮", style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { contentDescription = "Artifact actions" })
            }
            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                if (onReviewSelection != null) DropdownMenuItem(text = { Text("Comment") }, onClick = { menuOpen = false; if (page) reviewRead++ else pickNative() })
                DropdownMenuItem(text = { Text(if (page) "Show HTML source" else "Show page") }, onClick = {
                    view = if (page) ArtifactPageView.Source else ArtifactPageView.Page
                    ArtifactPageChoice.remember(view); menuOpen = false
                })
                if (!page) DropdownMenuItem(text = { Text(if (wrap) "Do not wrap lines" else "Wrap lines") }, onClick = { wrap = !wrap; menuOpen = false })
                DropdownMenuItem(text = { Text("Print") }, enabled = page && printPage != null, onClick = { printPage?.invoke(); menuOpen = false })
                copy?.let { DropdownMenuItem(text = { Text("Copy HTML source") }, onClick = { it(); menuOpen = false }) }
                htmlActions { menuOpen = false }
            }
        }
        }
    }
}

/** Only the dedicated HTML viewer owns a viewport; media and other text retain their details sheet. */
internal fun artifactUsesFullHeight(kind: String, name: String, mimeType: String): Boolean =
    kind == "text" && isHtmlArtifact(name, mimeType)

/** The two ways an HTML artifact is read, as the web's Page/Source segmented control. */
@Composable private fun ArtifactPageToggle(view: ArtifactPageView, choose: (ArtifactPageView) -> Unit) {
    Row(Modifier.padding(horizontal = 4.dp).clip(RoundedCornerShape(8.dp)).background(Jarvis.colors.surface2).padding(2.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
        for (option in ArtifactPageView.entries) {
            val chosen = option == view
            val label = if (option == ArtifactPageView.Page) "Page" else "Source"
            Text(label,
                Modifier.clip(RoundedCornerShape(6.dp))
                    .then(if (chosen) Modifier.background(Jarvis.colors.surface) else Modifier)
                    .selectable(selected = chosen, role = Role.Tab) { choose(option) }
                    .padding(horizontal = 10.dp, vertical = 4.dp),
                style = MaterialTheme.typography.labelMedium,
                color = if (chosen) Jarvis.colors.fg else Jarvis.colors.fgSubtle)
        }
    }
}
