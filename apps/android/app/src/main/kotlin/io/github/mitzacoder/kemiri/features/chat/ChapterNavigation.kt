package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.protocol.ConversationPageRequest
import io.github.mitzacoder.kemiri.protocol.ConversationPageResponseChaptersItem as Chapter
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal data class ChapterPosition(val current: Int, val previous: Int, val next: Int)

/** Match the web landing line, allowing two pixels of rounding. */
internal fun chapterPosition(offsets: List<Int>) = ChapterPosition(
    offsets.indexOfLast { it <= 2 }.coerceAtLeast(0), offsets.indexOfLast { it < -2 }, offsets.indexOfFirst { it > 2 },
)

@Composable
internal fun ChapterNavigation(
    watch: ConversationWatch, state: WatchState, list: LazyListState, rows: List<ChatRow>, earlierRow: Boolean,
    reading: Boolean, supported: Boolean, sheet: MutableState<Boolean>?, pause: () -> Unit, flash: (String?) -> Unit,
) {
    val sheetState: MutableState<Boolean> = sheet ?: remember(watch) { mutableStateOf(false) }
    val open = sheetState.value
    val stops = remember(rows) {
        buildMap<Long, Int> {
            rows.forEachIndexed { index, row ->
                val part = row.parts.first()
                if ((part.kind == "user" || part.kind == "image") && (part.harnessInput == null || part.harnessInput == "owner")) {
                    part.sourceEntryId?.let { putIfAbsent(it, index) }
                }
            }
        }
    }
    val newest = stops.keys.lastOrNull()
    val loaded = remember(stops, supported) { if (supported) emptyList() else stops.map { (id, index) ->
        val part = rows[index].parts.first()
        val picture = part.kind == "image"
        Chapter(id, part.timestamp?.toDouble(), if (picture) "1 picture" else splitQuotes(part.text).text.take(180), if (picture) 1 else 0)
    } }
    var indexed by remember(watch, supported, newest) { mutableStateOf(emptyList<Chapter>()) }
    val chapters = if (supported) indexed else loaded
    var more by remember(watch, supported, newest) { mutableStateOf(supported) }
    var pageRequested by remember(watch) { mutableStateOf(false) }
    var failed by remember(watch) { mutableStateOf(false) }
    var target by remember(watch) { mutableStateOf<Long?>(null) }
    var jumpFailed by remember(watch) { mutableStateOf(false) }
    var landed by remember(watch) { mutableStateOf<String?>(null) }
    val first = state.entries.firstOrNull()?.id
    val incomplete = more && (chapters.isEmpty() || (first != null && chapters.first().entryId > first))
    val needsPage = (reading || open) && (incomplete || pageRequested) && !failed && target == null && more
    LaunchedEffect(watch, newest, needsPage, chapters.firstOrNull()) {
        if (!needsPage) return@LaunchedEffect
        try {
            val page = watch.client.request(ConversationPageRequest(projectId = watch.target.projectId,
                threadId = watch.target.threadId, chaptersOnly = true, before = chapters.firstOrNull()?.entryId))
            indexed = requireNotNull(page.chapters) + indexed
            more = page.hasEarlierChapters == true
            pageRequested = false
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { failed = true }
    }
    // Lazy offsets exclude content padding. Align the bubble after its normal inter-row gap.
    val landing = with(LocalDensity.current) { (if (earlierRow) 56.dp else 0.dp).roundToPx() }
    val gap = with(LocalDensity.current) { 16.dp.roundToPx() }
    fun offset(index: Int) = (if (index == 0) 0 else gap) - landing
    val position by remember(list, chapters, stops, earlierRow, landing, gap) {
        derivedStateOf {
            val visible = list.layoutInfo.visibleItemsInfo
            chapterPosition(chapters.map { chapter ->
                val index = stops[chapter.entryId] ?: return@map Int.MIN_VALUE
                val item = index + if (earlierRow) 1 else 0
                visible.find { it.index == item }?.let { it.offset + offset(index) }
                    ?: if (item < list.firstVisibleItemIndex) Int.MIN_VALUE else Int.MAX_VALUE
            })
        }
    }
    val current = chapters.getOrNull(position.current)
    fun jump(chapter: Chapter) {
        sheetState.value = false
        pause()
        jumpFailed = false
        target = chapter.entryId
    }
    val latestStops by rememberUpdatedState(stops)
    val latestRows by rememberUpdatedState(rows)
    val header by rememberUpdatedState(earlierRow)
    val latestLanding by rememberUpdatedState(landing)
    LaunchedEffect(watch, target, jumpFailed) {
        val id = target ?: return@LaunchedEffect
        if (jumpFailed) return@LaunchedEffect
        while (latestStops[id] == null) {
            val snapshot = watch.state.value
            if (snapshot.loadingEarlier) { withFrameNanos { }; continue }
            if ((snapshot.entries.firstOrNull()?.id ?: Long.MAX_VALUE) <= id) break
            if (!snapshot.canLoadEarlier || !watch.loadEarlier(500)) { jumpFailed = true; return@LaunchedEffect }
        }
        withFrameNanos { }
        val index = latestStops[id] ?: run { jumpFailed = true; return@LaunchedEffect }
        val key = latestRows[index].key
        list.scrollToItem(index + if (header) 1 else 0, (if (index == 0) 0 else gap) - latestLanding)
        landed = key
        target = null
    }
    LaunchedEffect(landed) {
        val key = landed ?: return@LaunchedEffect
        flash(key); delay(1600); flash(null); landed = null
    }
    val clock = remember { SimpleDateFormat("HH:mm", Locale.getDefault()) }
    fun time(c: Chapter) = c.timestamp?.let { clock.format(Date(it.toLong())) }.orEmpty()
    if (target != null || (reading && (current != null || failed))) {
        Surface(Modifier.padding(8.dp).widthIn(max = 644.dp).fillMaxWidth().height(50.dp)
            .semantics { paneTitle = "Your messages" }, shape = RoundedCornerShape(16.dp),
            color = Jarvis.colors.surface, shadowElevation = 4.dp) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (jumpFailed || (failed && target == null)) {
                    Text("Couldn’t load earlier messages", Modifier.weight(1f).padding(start = 12.dp), style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = { failed = false; jumpFailed = false }) { Text("Retry") }
                } else if (target != null) Text("Loading earlier messages…", Modifier.padding(start = 12.dp))
                else if (current != null) {
                    Row(Modifier.weight(1f).fillMaxHeight().clickable(enabled = supported) { sheetState.value = true }.padding(start = 12.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (supported) LucideGlyph(Lucide.Menu, size = 16.dp, contentDescription = "Your messages")
                        Text(time(current), style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted)
                        Text(current.preview, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
                    }
                    IconButton(enabled = position.previous >= 0, onClick = { chapters.getOrNull(position.previous)?.let(::jump) }) {
                        LucideGlyph(Lucide.ArrowUp, contentDescription = "Previous message")
                    }
                    IconButton(enabled = position.next >= 0, onClick = { chapters.getOrNull(position.next)?.let(::jump) }) {
                        LucideGlyph(Lucide.ArrowDown, contentDescription = "Next message")
                    }
                }
            }
        }
    }
    if (open && supported) ChapterSheet(chapters, current, more, incomplete, failed, ::time,
        earlier = { failed = false; pageRequested = true }, select = ::jump, dismiss = { sheetState.value = false })
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ChapterSheet(chapters: List<Chapter>, current: Chapter?, more: Boolean, incomplete: Boolean, failed: Boolean,
    time: (Chapter) -> String, earlier: () -> Unit, select: (Chapter) -> Unit, dismiss: () -> Unit) {
    val dates = remember { DateFormat.getDateInstance(DateFormat.FULL) }
    fun day(c: Chapter?) = c?.timestamp?.let { dates.format(Date(it.toLong())) } ?: "Earlier"
    val list = rememberLazyListState()
    var centered by remember { mutableStateOf(false) }
    LaunchedEffect(incomplete, current) {
        if (!centered && !incomplete && current != null) {
            list.scrollToItem(chapters.indexOf(current) + 1, -list.layoutInfo.viewportSize.height / 3)
            centered = true
        }
    }
    val atTop by remember { derivedStateOf { list.firstVisibleItemIndex < 3 } }
    LaunchedEffect(atTop, centered, more, failed) { if (centered && atTop && more && !failed) earlier() }
    ModalBottomSheet(onDismissRequest = dismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Text("Your messages", Modifier.padding(horizontal = 20.dp, vertical = 8.dp), style = MaterialTheme.typography.titleMedium)
        LazyColumn(Modifier.fillMaxWidth().fillMaxHeight(.72f), state = list) {
            item { when {
                failed -> TextButton(onClick = earlier) { Text("Couldn’t load messages · Retry") }
                more -> TextButton(onClick = earlier) { Text("Earlier messages") }
                chapters.isEmpty() -> Text("No messages from you in this chat.", Modifier.padding(20.dp))
            } }
            itemsIndexed(chapters, key = { _, chapter -> chapter.entryId }) { i, chapter ->
                val date = day(chapter)
                if (i == 0 || day(chapters[i-1]) != date) Text(date, Modifier.padding(horizontal = 20.dp, vertical = 10.dp), style = MaterialTheme.typography.labelMedium, color = Jarvis.colors.fgMuted)
                Surface(onClick = { select(chapter) }, color = if (chapter == current) Jarvis.colors.accent2.copy(alpha = .14f) else androidx.compose.ui.graphics.Color.Transparent) {
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).semantics { contentDescription = "$date ${time(chapter)} ${chapter.preview}" }.padding(horizontal = 20.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(time(chapter), style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted)
                        Text(chapter.preview, Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                        chapter.taskId?.let { Text(it, style = MaterialTheme.typography.labelSmall) }
                        if (chapter.pictures > 0) Text("${chapter.pictures} pic", style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        }
    }
}
