package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import io.github.mitzacoder.kemiri.navigation.DiffLocation
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import io.github.mitzacoder.kemiri.ui.theme.codeFontFamily
import io.github.mitzacoder.kemiri.ui.theme.withCodeSize
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.mitzacoder.kemiri.features.chat.ChatHighlighter
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

internal val changeCodeStyle: TextStyle
    @Composable get() = TextStyle(fontFamily = codeFontFamily, fontSize = 12.sp, lineHeight = 19.sp,
    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)).withCodeSize()
private val changeLineHeight: androidx.compose.ui.unit.Dp
    @Composable get() = with(androidx.compose.ui.platform.LocalDensity.current) { changeCodeStyle.lineHeight.toDp() }

@Composable internal fun highlightedChangeLines(lines: List<String>, path: String): List<AnnotatedString> {
    val assets = LocalContext.current.assets
    val dark = Jarvis.colors.dark
    return key(path, dark) {
        val spans by produceState(emptyList<AnnotatedString>(), lines, assets) {
            value = emptyList()
            value = highlightChangeDocument(lines, path, dark) { text, language, theme ->
                ChatHighlighter.highlight(text, language, theme, assets)
            }
        }
        spans
    }
}

@Composable internal fun UnifiedChangeDiff(diff: ChangeDiff, path: String, previousPath: String?, comments: List<CodeComment>, source: CodeReviewSource,
                                          selection: CodeAnchor?, onComment: (ChangeLine, Boolean) -> Unit, onPin: () -> Unit,
                                          inlineAnchors: List<CodeAnchor> = emptyList(), inlineContent: @Composable (ChangeLine) -> Unit = {},
                                          linked: DiffLocation? = null, wholeLineComment: Boolean = false, readOnly: Boolean = false, footer: @Composable () -> Unit = {}, header: @Composable () -> Unit = {},
                                          trailing: @Composable (ChangeLine) -> Unit = {}, tapSelects: Boolean = false) {
    // Queue the destination first: it supplies both context and added lines in the unified diff.
    val after = highlightedChangeLines(diff.after, path)
    val before = highlightedChangeLines(diff.before, previousPath ?: path)
    val pinLines = remember(comments, source, path) {
        comments.withIndex().filter { !it.value.outdated && it.value.source == source && it.value.anchor.path == path }
            .groupBy { it.value.anchor.side to it.value.anchor.startLine }
    }
    fun pins(line: ChangeLine): List<Int> = buildList {
        line.before?.let { pinLines["before" to it]?.forEach { pin -> add(pin.index + 1) } }
        line.after?.let { pinLines["after" to it]?.forEach { pin -> add(pin.index + 1) } }
    }
    val resume = LocalCodeResume.current
    val rememberedSelection = resume?.screenTab?.takeIf { it.path==path }?.selection
    val bands = remember(diff, pinLines, selection, inlineAnchors, linked, rememberedSelection) {
        val pinned = if (pinLines.isEmpty() && selection == null && inlineAnchors.isEmpty() && linked == null && rememberedSelection == null) emptySet() else buildSet {
            diff.lines.forEachIndexed { i, line ->
                if ((line.before != null && pinLines.containsKey("before" to line.before)) ||
                    (line.after != null && pinLines.containsKey("after" to line.after)) ||
                    (selection != null && (if (selection.side == "before") line.before else line.after) == selection.startLine) ||
                    (rememberedSelection != null && (if(rememberedSelection.side=="before") line.before else line.after)?.let { it in rememberedSelection.line..(rememberedSelection.endLine ?: rememberedSelection.line) } == true) ||
                    (linked != null && (if (linked.side == "before") line.before else line.after)?.let { it in linked.line..(linked.endLine ?: linked.line) } == true) ||
                    inlineAnchors.any { (if (it.side == "before") line.before else line.after) == it.startLine }) add(i)
            }
        }
        diffBands(diff.lines, pinned)
    }
    var expanded by remember(diff) { mutableStateOf(emptySet<Int>()) }
    val visibleBands = remember(bands, expanded) {
        if (expanded.isEmpty()) bands else bands.flatMap { band ->
            if (band.folded && band.start in expanded) (band.start until band.endExclusive).map { DiffBand(it, it + 1) } else listOf(band)
        }
    }
    val codeScroll = rememberCodeLineScroll(diff,path)
    LaunchedEffect(resume,selection) { selection?.let { resume?.selectRange(path,it.startLine,it.endLine,it.side) } }
    val savedTab = remember(resume,path) { resume?.screenTab?.takeIf { it.path == path } }
    val headerCount = 1 + if(diff.approximate) 1 else 0
    val first = savedTab?.firstVisibleLine?.let { line -> visibleBands.indexOfFirst { band ->
        val row = diff.lines[band.start]; (if(savedTab.side=="before") row.before else row.after) == line
    }.takeIf { it >= 0 }?.plus(headerCount) } ?: savedTab?.listIndex ?: 0
    val list = rememberLazyListState(first.coerceIn(0,(visibleBands.size+headerCount-1).coerceAtLeast(0)),savedTab?.pixelOffset?.coerceAtLeast(0) ?: 0)
    LaunchedEffect(resume,path,visibleBands,list) {
        snapshotFlow { list.firstVisibleItemIndex to list.firstVisibleItemScrollOffset }.collect { (index,offset) ->
            val band = visibleBands.getOrNull((index-headerCount).coerceAtLeast(0))
            val line = band?.let { diff.lines[it.start] }
            if(line != null) resume?.place(path,index,offset,line.after ?: line.before ?: 1,side=if(line.after != null) "after" else "before")
        }
    }
    LaunchedEffect(linked, visibleBands) {
        if (linked != null && savedTab?.firstVisibleLine == null) {
            val at = visibleBands.indexOfFirst { band -> !band.folded && (if(linked.side == "before") diff.lines[band.start].before else diff.lines[band.start].after) == linked.line }
            if (at >= 0) list.scrollToItem((at + 1 + if(diff.approximate) 1 else 0).coerceAtLeast(0))
        }
    }
    LazyColumn(Modifier.fillMaxWidth().fillMaxHeight().codeListScroll(codeScroll), state = list, contentPadding = PaddingValues(bottom = 12.dp)) {
        item { header() }
        if (diff.approximate) item { ChangesNotice("This diff was simplified because it has too many changes to align on this device.") }
        items(visibleBands, key = { it.start }) { band ->
            if (band.folded) {
                ChangeFoldRow(band.endExclusive - band.start) { expanded = expanded + band.start }
            } else {
                val line = diff.lines[band.start]
                val highlighted = if (line.after != null) after.getOrNull(line.after - 1) else before.getOrNull(line.number - 1)
                val selected = selection?.let { (if (it.side == "before") line.before else line.after) == it.startLine } == true || rememberedSelection?.let { range -> (if(range.side=="before") line.before else line.after)?.let { it in range.line..(range.endLine ?: range.line) } == true } == true || linked?.let { range -> (if(range.side == "before") line.before else line.after)?.let { it in range.line..(range.endLine ?: range.line) } == true } == true
                ChangeDiffLine(line, highlighted, diff.wordMarks[band.start].orEmpty(), pins(line), selected, { chosen,range -> resume?.keep(); resume?.selectRange(path,chosen.number,chosen.number,chosen.side); onComment(chosen,range) }, onPin, wholeLineComment, codeScroll, readOnly, { trailing(line) }, tapSelects)
                inlineContent(line)
            }
        }
        item { footer() }
    }
}

@Composable private fun ChangeDiffLine(line: ChangeLine, highlighted: AnnotatedString?, marks: List<IntRange>, pins: List<Int>,
                                       selected: Boolean, onComment: (ChangeLine, Boolean) -> Unit, onPin: () -> Unit, wholeLineComment: Boolean, codeScroll: CodeLineScroll?, readOnly: Boolean, trailing: @Composable () -> Unit, tapSelects: Boolean) {
    val colors = Jarvis.colors
    val accent = if (line.unchanged) Color.Transparent else if (line.after == null) colors.danger else colors.success
    val description = "${line.side.replaceFirstChar(Char::titlecase)} line ${line.number}" + when {
        line.unchanged -> ""
        line.after == null -> ", removed"
        else -> ", added"
    }
    ReviewCodeLine(line.number, line.text, description, highlighted, marks, line.sign, accent, pins, selected,
        onComment = { onComment(line, it) }, onPin = onPin, wholeLineComment = wholeLineComment, codeScroll = codeScroll, readOnly = readOnly, trailing = trailing, tapSelects = tapSelects)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable internal fun ReviewCodeLine(number: Int, text: String, description: String, highlighted: AnnotatedString?,
                                       marks: List<IntRange> = emptyList(), sign: String? = null, accent: Color = Color.Transparent,
                                       pins: List<Int> = emptyList(), selected: Boolean = false, onComment: (Boolean) -> Unit, onPin: () -> Unit, wholeLineComment: Boolean = false, codeScroll: CodeLineScroll? = null, readOnly: Boolean = false, trailing: @Composable () -> Unit = {}, tapSelects: Boolean = false) {
    val colors = Jarvis.colors
    val primary = MaterialTheme.colorScheme.primary
    val marked = remember(highlighted, text, marks, accent) {
        changeLineText(text, highlighted, marks, accent.copy(alpha = 0.28f))
    }
    Row(Modifier.fillMaxWidth().heightIn(min = changeLineHeight)
        .background(if (selected) primary.copy(alpha = 0.15f) else accent.copy(alpha = if (accent == Color.Transparent) 0f else 0.10f))
        .then(if (!readOnly && tapSelects) Modifier.clickable { onComment(false) }
            else if (!readOnly && wholeLineComment) Modifier.combinedClickable(onClick = {}, onLongClick = { onComment(false) }) else Modifier)
        .semantics(mergeDescendants = true) {
            contentDescription = description
            if (selected) stateDescription = "Range start"
            if (!readOnly) {
                onClick(label = "Comment on line") { onComment(false); true }
                onLongClick(label = if (wholeLineComment) "Comment on line" else "Start line range") { onComment(!wholeLineComment); true }
            }
            if (pins.isNotEmpty()) customActions = listOf(CustomAccessibilityAction(
                "Review comments ${pins.joinToString()} on line $number", { onPin(); true },
            ))
        }, verticalAlignment = Alignment.Top) {
        // Widen the gutter instead of reserving a 48 dp vertical control on every code line.
        Text(number.toString(), Modifier.alignByBaseline().widthIn(min = 56.dp).clearAndSetSemantics {}
            .then(if (readOnly) Modifier else Modifier.combinedClickable(onClick = { onComment(false) }, onLongClick = { onComment(!wholeLineComment) })),
            color = colors.fgMuted, style = changeCodeStyle, textAlign = TextAlign.Center)
        if (sign != null) Text(sign, Modifier.alignByBaseline().padding(end = 6.dp).clearAndSetSemantics {}, style = changeCodeStyle, color = accent)
        Text(marked, Modifier.alignByBaseline().weight(1f).codeViewport(codeScroll).padding(end = 10.dp),
            style = changeCodeStyle, color = colors.fg, softWrap = codeScroll == null)
        trailing()
        if (pins.isNotEmpty()) Text(pins.take(2).joinToString(",") + if (pins.size > 2) "…" else "",
            Modifier.alignByBaseline().widthIn(min = 48.dp).clearAndSetSemantics {}.clickable(onClick = onPin),
            color = primary, style = changeCodeStyle, textAlign = TextAlign.Center)
    }
}

/** An unchanged stretch as a 30 dp hairline row; its count sits between two fading rules. */
@Composable internal fun ChangeFoldRow(count: Int, show: () -> Unit) {
    val colors = Jarvis.colors
    Row(Modifier.fillMaxWidth().height(30.dp).clickable(role = Role.Button, onClickLabel = "Show unchanged lines", onClick = show)
        .semantics(mergeDescendants = true) { contentDescription = "$count unchanged lines" }.padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.weight(1f).height(1.dp).background(Brush.horizontalGradient(listOf(Color.Transparent, colors.border))))
        Text("$count unchanged lines", color = colors.fgSubtle, style = MaterialTheme.typography.labelSmall, maxLines = 1)
        Box(Modifier.weight(1f).height(1.dp).background(Brush.horizontalGradient(listOf(colors.border, Color.Transparent))))
    }
}

@Composable internal fun PlainChangePatch(patch: String?, truncated: Boolean, bottomPadding: androidx.compose.ui.unit.Dp = 12.dp) {
    val lines = remember(patch) { patch?.let(::codeLines).orEmpty() }
    val codeScroll = rememberCodeLineScroll(lines)
    LazyColumn(Modifier.fillMaxWidth().codeListScroll(codeScroll), contentPadding = PaddingValues(bottom = bottomPadding)) {
        item { ChangesNotice(if (patch == null) "This file is too large. No patch is available." else if (truncated) "This file is too large. Showing a partial plain patch." else "This file is too large. Showing the plain patch.") }
        itemsIndexed(lines) { _, line -> Text(line, Modifier.fillMaxWidth().codeViewport(codeScroll).padding(horizontal = 12.dp), style = changeCodeStyle, softWrap = codeScroll == null) }
    }
}
