package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.navigation.Destination
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.update
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.contextmenu.builder.item
import androidx.compose.foundation.text.contextmenu.data.TextContextMenuKeys
import androidx.compose.foundation.text.contextmenu.modifier.appendTextContextMenuComponents
import androidx.compose.foundation.text.contextmenu.modifier.filterTextContextMenuComponents
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.text.selection.SelectionState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/*
 * Quotes in the chat: text picked out of the transcript goes into a message as Markdown blockquotes before what the
 * user typed, so the coordinator reads exactly what was quoted, and a user message that starts with blockquotes shows
 * them as quotes again. Ported from `apps/web/src/lib/chat/quotes.ts` with its tests (QuotesTest); change both together.
 */

/** A selection's text as a quote: no-break spaces as spaces, no trailing spaces or outer blank lines, at most one blank line in a row. */
fun quoteFromSelection(selected: String): String = selected
    .replace(Regex("\r\n?"), "\n")
    .replace('\u00a0', ' ')
    .replace(Regex("[ \t]+$", RegexOption.MULTILINE), "")
    .replace(Regex("\n{3,}"), "\n\n")
    .replace(Regex("^\n+|\n+$"), "")

/** Where a selection edge sits: the text of the block it is in, and its offset there. */
data class SelectionEdge(val text: String, val offset: Int)

private val WORD_BEFORE = Regex("[\\p{L}\\p{M}\\p{N}_]+$")
private val WORD_AFTER = Regex("^[\\p{L}\\p{M}\\p{N}_]+")

private fun cutWord(edge: SelectionEdge): Pair<String, String>? {
    val offset = edge.offset.coerceIn(0, edge.text.length)
    val before = WORD_BEFORE.find(edge.text.substring(0, offset))?.value.orEmpty()
    val after = WORD_AFTER.find(edge.text.substring(offset))?.value.orEmpty()
    return if (before.isNotEmpty() && after.isNotEmpty()) before to after else null
}

/** A selection's text with an edge that falls inside a word moved out to the whole word. */
fun selectionInWholeWords(selected: String, start: SelectionEdge?, end: SelectionEdge?): String {
    val head = start?.let { cutWord(it)?.first }.orEmpty()
    val tail = end?.let { cutWord(it)?.second }.orEmpty()
    return head + selected + tail
}

private fun blockquote(quote: String): String = quote.split("\n").joinToString("\n") { if (it.isEmpty()) ">" else "> $it" }

// One atomic draft entry. Length is in UTF-16 units, as on web.
private const val PREFIX = "\u001e"
internal data class QuoteComment(val quote: String, val comment: String)
internal fun storeQuote(quote: String, comment: String): String =
    if (comment.isNotEmpty() || quote.startsWith(PREFIX)) "$PREFIX${quote.length}:$quote$comment" else quote

private val draftHeader = Regex("^$PREFIX(\\d+):")
internal fun readQuote(value: String): QuoteComment {
    val header = draftHeader.find(value)
    val length = header?.groupValues?.get(1)?.toIntOrNull()
    if (header != null && length != null && length <= value.length - header.value.length) {
        val end = header.value.length + length
        return QuoteComment(value.substring(header.value.length, end), value.substring(end))
    }
    return QuoteComment(value, "")
}

fun messageWithQuotes(quotes: List<String>, text: String): String {
    val pairs = quotes.map(::readQuote).filter { it.quote.isNotBlank() }
    val annotated = pairs.any { it.comment.isNotBlank() }
    val blocks = pairs.mapIndexed { index, (quote, comment) ->
        if (!annotated) return@mapIndexed blockquote(quote)
        val n = index + 1
        val note = comment.trim().split("\n").joinToString("\n") { "| $it" }
        "Quote $n:\n${blockquote(quote)}" + if (comment.isBlank()) "" else "\nComment $n:\n$note"
    }.toMutableList()
    if (text.isNotBlank()) blocks += (if (annotated) "Message:\n" else "") + text.trim()
    return blocks.joinToString("\n\n")
}

data class QuotedMessage(val quotes: List<String>, val text: String)
private val QUOTED = Regex("^ {0,3}> ?")

fun splitQuotes(message: String): QuotedMessage {
    val lines = message.split("\n")
    val numbered = lines.first() == "Quote 1:"
    val original = QuotedMessage(emptyList(), message)
    val quotes = mutableListOf<String>()
    var i = 0
    while (i < lines.size) {
        val n = quotes.size + 1
        if (numbered && lines[i] != "Quote $n:") break
        if (numbered) i++
        val body = mutableListOf<String>()
        while (i < lines.size && QUOTED.containsMatchIn(lines[i])) body += lines[i++].replaceFirst(QUOTED, "")
        if (body.isEmpty()) {
            if (numbered) return original
            break
        }
        val note = mutableListOf<String>()
        if (numbered && lines.getOrNull(i) == "Comment $n:") {
            i++
            while (lines.getOrNull(i)?.startsWith("| ") == true) note += lines[i++].drop(2)
            if (note.isEmpty()) return original
        }
        quotes += storeQuote(body.joinToString("\n"), note.joinToString("\n"))
        while (lines.getOrNull(i)?.isBlank() == true) i++
    }
    if (quotes.isEmpty()) return original
    if (numbered && i < lines.size && lines[i++] != "Message:") return original
    return QuotedMessage(quotes, lines.drop(i).joinToString("\n").trim())
}

/** A quote's first line with text, its whitespace collapsed: what a chip shows of it. */
fun quotePreview(quote: String): String = quote.split("\n").firstOrNull { it.isNotBlank() }.orEmpty().replace(Regex("\\s+"), " ").trim()

// --- quoting from the transcript and showing quotes ------------------------------------------------------------------

/** Where quoted text goes: the composer's quote chips. Null where there is nothing to write (a worker's transcript). */
val LocalQuoteHandler = compositionLocalOf<((String) -> Unit)?> { null }

private object QuoteMenuKey

/**
 * Whether a selection-toolbar component stays in chat text. The toolbar shows about three items and hides the rest behind
 * its overflow button, and phones add apps' "Read aloud", translate and search items (Android text processors and
 * text-classifier actions) ahead of Quote. Those pushed Quote into the overflow, where it went unseen (T711). Only the
 * standard text actions and Quote stay, so Quote is always the third item.
 */
internal fun keepInQuoteToolbar(key: Any?): Boolean = key === QuoteMenuKey || key in setOf(
    TextContextMenuKeys.CopyKey, TextContextMenuKeys.SelectAllKey, TextContextMenuKeys.CutKey,
    TextContextMenuKeys.PasteKey, TextContextMenuKeys.AutofillKey)

/**
 * Selectable text whose selection toolbar has a "Quote" item when the screen takes quotes ([LocalQuoteHandler]): the
 * selection's plain text goes to the composer as a quote. Android's own selection already snaps to whole words.
 * Quote sits right after Copy and Select all, never behind the overflow button ([keepInQuoteToolbar]).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable fun QuotableSelection(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val onQuote = LocalQuoteHandler.current
    if(onQuote == null) { SelectionContainer(modifier, content = content); return }
    val latest by rememberUpdatedState(onQuote)
    val state = remember { SelectionState() }
    SelectionContainer(state, modifier.filterTextContextMenuComponents { keepInQuoteToolbar(it.key) }.appendTextContextMenuComponents {
        item(QuoteMenuKey, "Quote") {
            val quote = quoteFromSelection(state.selectedTexts.joinToString("\n") { it.text })
            close()
            state.clear()
            if(quote.isNotEmpty()) latest(quote)
        }
    }, content)
}

/** The chat's gradient rule at a quote's left edge. */
@Composable private fun Modifier.quoteRule(): Modifier {
    val brush = Jarvis.colors.grad()
    return drawBehind { drawLine(brush, Offset(1.dp.toPx(), 0f), Offset(1.dp.toPx(), size.height), strokeWidth = 2.dp.toPx()) }.padding(start = 10.dp)
}

/** Editable excerpt and optional comment, kept together as one removable row. */
@Composable internal fun QuoteEditor(value: String, index: Int, onChange: (String) -> Unit, onFocus: (Boolean) -> Unit, onRemove: () -> Unit) {
    val (quote, comment) = remember(value) { readQuote(value) }
    val colors = Jarvis.colors
    var editing by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().quoteRule()) {
        Column(Modifier.weight(1f)) {
            BasicTextField(quote, { onChange(storeQuote(it, comment)) },
                Modifier.fillMaxWidth().semantics { contentDescription = "Edit quote ${index + 1}" }
                    .onFocusChanged { editing = it.isFocused; onFocus(it.isFocused) }.padding(vertical = 3.dp),
                textStyle = MaterialTheme.typography.bodySmall.copy(color = colors.fgMuted),
                cursorBrush = SolidColor(colors.accent2), maxLines = if (editing) 5 else 1,
                decorationBox = { field -> Box {
                    if (quote.isEmpty()) Text("Enter a quote or remove it", style = MaterialTheme.typography.bodySmall, color = colors.fgSubtle)
                    field()
                } })
            BasicTextField(comment, { onChange(storeQuote(quote, it)) },
                Modifier.fillMaxWidth().semantics { contentDescription = "Comment on quote ${index + 1}" }
                    .onFocusChanged { onFocus(it.isFocused) }.padding(vertical = 4.dp),
                textStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.fg),
                cursorBrush = SolidColor(colors.accent2), maxLines = 4,
                decorationBox = { field -> Box {
                    if (comment.isEmpty()) Text("Add a comment…", style = MaterialTheme.typography.bodyMedium, color = colors.fgSubtle)
                    field()
                } })
        }
        IconButton(onClick = onRemove) {
            LucideGlyph(Lucide.X, size = 16.dp, tint = colors.fgSubtle, contentDescription = "Remove quote ${index + 1}")
        }
    }
}

/** A quote at the top of a user message: two lines, with "Show more" when it is longer. */
@Composable internal fun QuoteBlock(value: String) {
    val (quote, comment) = remember(value) { readQuote(value) }
    var expanded by rememberSaveable(quote) { mutableStateOf(false) }
    var clamped by remember(quote) { mutableStateOf(false) }
    Column(horizontalAlignment = Alignment.Start, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        QuotableSelection(Modifier.quoteRule()) {
            Text(quote, style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fgMuted, maxLines = if(expanded) Int.MAX_VALUE else 2, overflow = TextOverflow.Ellipsis,
                onTextLayout = { if(!expanded) clamped = it.hasVisualOverflow })
        }
        if(clamped || expanded) Text(if(expanded) "Show less" else "Show more", Modifier.clip(RoundedCornerShape(6.dp)).clickable(role = Role.Button) { expanded = !expanded }.padding(start = 10.dp, top = 4.dp, bottom = 4.dp, end = 8.dp),
            style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgSubtle)
        if (comment.isNotEmpty()) QuotableSelection(Modifier.padding(start = 10.dp)) {
            Text(comment, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/** A quote waiting in the composer as a pill: its first line; a tap shows it whole, × removes it. */
@Composable internal fun QuoteChip(quote: String, open: Boolean, onToggle: () -> Unit, onRemove: () -> Unit) {
    val shape = RoundedCornerShape(50)
    Row(Modifier.widthIn(max = 300.dp).clip(shape).background(Jarvis.colors.surface2.copy(alpha = .6f)).border(1.dp, if(open) Jarvis.colors.accent2.copy(alpha = .5f) else Jarvis.colors.border, shape),
        verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f, fill = false).clickable(role = Role.Button, onClickLabel = if(open) "Hide the quote" else "Show the whole quote", onClick = onToggle).heightIn(min = 28.dp).padding(start = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LucideGlyph(ChatIcons.Quote, size = 12.dp, tint = Jarvis.colors.accent2)
            Text(quotePreview(quote), style = MaterialTheme.typography.labelMedium, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Box(Modifier.size(28.dp).clip(shape).clickable(role = Role.Button, onClickLabel = "Remove the quote", onClick = onRemove).semantics { contentDescription = "Remove the quote" }, contentAlignment = Alignment.Center) {
            LucideGlyph(Lucide.X, size = 14.dp, tint = Jarvis.colors.fgSubtle)
        }
    }
}

/** A tapped quote chip's whole quote, under the chips. */
@Composable internal fun OpenQuote(quote: String) {
    Text(quote, Modifier.fillMaxWidth().heightIn(max = 128.dp).verticalScroll(rememberScrollState()).quoteRule(), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
}

/**
 * Quotes taken outside the chat's own transcript (the task sheet's text) on their way to that chat's composer. The
 * sheet provides [LocalQuoteHandler] as `{ ComposerQuotes.send(context.route, it); close() }`; the chat takes them when it is composed, including after returning from the phone route.
 */
object ComposerQuotes {
    private val pending = kotlinx.coroutines.flow.MutableStateFlow<Map<Destination.Chat, List<String>>>(emptyMap())

    fun send(route: Destination.Chat, text: String) {
        val key = route.copy(highlight = null)
        pending.update { it + (key to (it[key].orEmpty() + text)) }
    }

    internal fun forgetProjects(gone: io.github.mitzacoder.kemiri.data.GoneProjects) = pending.update { queued -> queued.filterKeys { !gone.matches(it.backendKey, it.projectId) } }

    suspend fun collect(route: Destination.Chat, receive: (String) -> Unit) {
        val key = route.copy(highlight = null)
        pending.collect { queued ->
            if (key in queued) pending.getAndUpdate { it - key }[key].orEmpty().forEach(receive)
        }
    }
}
