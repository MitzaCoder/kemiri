package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.protocol.ChatPage
import io.github.mitzacoder.kemiri.protocol.ThreadsMessagesResponseMessagesItem
import java.time.Instant

/** A message that stands between cards: one of the owner's, or a reply of the coordinator that the chat shows. */
internal data class ChatPageMessage(val at: Long, val owner: Boolean)

/** One card in the chat, newest page first. [at] is where it stands and never moves while pages join it. */
data class ChatPageCard(val key: String, val at: Long, val pages: List<ChatPage>, val folded: Boolean)

/** The kind of a row that holds a card of pages. It stands between replies, not inside one. */
internal const val CHAT_PAGES = "chatPages"

internal fun isoMs(time: String): Long = Instant.parse(time).toEpochMilli()

/**
 * The cards for the loaded pages, as `chatPageCards` in `packages/client/src/artifacts.ts`. `fixtures/chat-pages.json`
 * keeps the two equal.
 *
 * Pages of one group share a card while no message stands between them. Of one artifact, a card keeps only the newest
 * version. A card starts folded once the owner has written after it, or when newer versions replaced all of its pages.
 */
internal fun chatPageCards(pages: List<ChatPage>, messages: List<ChatPageMessage>): List<ChatPageCard> {
    class Open(val key: String, val at: Long) { var pages = emptyList<ChatPage>(); var last = at }
    val cards = mutableListOf<Open>()
    val newest = mutableMapOf<String, Open>()
    for ((at, page) in pages.map { isoMs(it.at) to it }.sortedBy { it.first }) {
        val card = newest[page.group]?.takeUnless { open -> messages.any { it.at > open.last && it.at <= at } }
            ?: Open("pages:${page.id}", at).also { newest[page.group] = it; cards += it }
        card.pages = listOf(page) + card.pages.filter { it.artifactId != page.artifactId }
        card.last = at
    }
    return cards.map { card -> ChatPageCard(card.key, card.at, card.pages,
        folded = messages.any { it.owner && it.at > card.last } || card.pages.all { it.latestVersion > it.version }) }
}

/**
 * The messages the chat shows, in either view. Quiet replies, automatic notices and work on its own do not count, so
 * switching between Clean and Advanced never regroups a card.
 */
internal fun chatPageMessages(rows: List<CleanRow>, times: Map<String, Long>): List<ChatPageMessage> = rows.mapNotNull { row ->
    when (row) {
        is CleanRow.Reply -> began(row, times)?.let { ChatPageMessage(it, owner = false) }
        is CleanRow.Original -> {
            val part = row.row.parts.first()
            if (part.kind != "user" && part.kind != "image") null
            else began(row, times)?.let { ChatPageMessage(it, owner = part.harnessInput == null || part.harnessInput == "owner") }
        }
        else -> null
    }
}

/** When each row began, by its key. A reply's time is on its first row only. */
internal fun rowTimesByKey(rows: List<ChatRow>, messages: Map<String, ThreadsMessagesResponseMessagesItem>): Map<String, Long> {
    val times = rowTimes(rows, messages)
    return buildMap { rows.forEachIndexed { index, row -> times[index]?.let { put(row.key, it) } } }
}

/** When a row of the Clean view began: a reply with the first step that is folded under it. */
private fun began(row: CleanRow, times: Map<String, Long>): Long? = when (row) {
    is CleanRow.Original -> times[row.row.key]
    is CleanRow.Reply -> (row.before + row.rows).firstNotNullOfOrNull { times[it.key] }
    is CleanRow.Work -> row.rows.firstNotNullOfOrNull { times[it.key] }
    else -> null
}

/**
 * The pages that become cards. One older than the loaded rows waits for its history. Advanced ([clean] false) already shows
 * what the chat's own coordinator saved.
 */
internal fun pagesWithCards(pages: List<ChatPage>, oldestRow: Long?, clean: Boolean): List<ChatPage> =
    pages.filter { (oldestRow == null || isoMs(it.at) >= oldestRow) && (clean || it.workerId != null || it.job != null) }

/**
 * Where each card goes: the index of the row it stands before, or [size] for after the last one. A job's card follows the
 * notice that the job finished. Any other card stands before the first row that began after it.
 */
private fun cardPlaces(cards: List<ChatPageCard>, size: Int, time: (Int) -> Long?, notice: (Int) -> ChatRow?): Map<Int, List<ChatPageCard>> =
    cards.sortedBy { it.at }.groupBy { card ->
        val job = card.pages.firstNotNullOfOrNull { it.job }
        val finished = if (job == null) -1 else (0 until size).indexOfFirst { index ->
            val part = notice(index)?.parts?.firstOrNull()?.takeIf { it.kind == "notice" && (it.timestamp ?: 0) >= card.at }
            val input = part?.let(::injectedInput) as? InjectedInput.Thread
            input != null && input.notice.kind == "finished" && input.notice.threadId == job.threadId
        }
        if (finished >= 0) finished + 1
        else (0 until size).indexOfFirst { index -> time(index)?.let { it > card.at } == true }.let { if (it < 0) size else it }
    }

/**
 * The cards between the rows of the Clean view. The activity line that a worker's report opens stays above the card of its
 * page, and a card never splits it. The line about running work stays last. `fixtures/chat-page-rows.json` keeps the places in
 * both views equal to the web's.
 */
internal fun withPageCards(rows: List<CleanRow>, cards: List<ChatPageCard>, times: Map<String, Long>): List<CleanRow> {
    if (cards.isEmpty()) return rows
    val end = rows.size - if (rows.lastOrNull() is CleanRow.Working) 1 else 0
    val places = cardPlaces(cards, end, { began(rows[it], times) }) { (rows[it] as? CleanRow.Original)?.row }
    return buildList {
        for (index in 0..rows.size) {
            places[index]?.mapTo(this) { CleanRow.Pages(it) }
            rows.getOrNull(index)?.let(::add)
        }
    }
}

/** The cards between the rows of the Advanced view. */
internal fun withPageCardRows(rows: List<ChatRow>, cards: List<ChatPageCard>, times: Map<String, Long>): List<ChatRow> {
    if (cards.isEmpty()) return rows
    val places = cardPlaces(cards, rows.size, { times[rows[it].key] }) { rows[it] }
    return buildList {
        for (index in 0..rows.size) {
            places[index]?.mapTo(this, ::pageCardRow)
            rows.getOrNull(index)?.let(::add)
        }
    }
}

internal fun pageCardRow(card: ChatPageCard) = ChatRow(card.key, listOf(ChatPart(card.key, CHAT_PAGES)), pages = card)

/** A row on screen: its place in the list and its distance from the top of the viewport. */
internal data class RowOnScreen(val key: String, val offset: Int) {
    val isCard get() = key.startsWith("pages:")
}

/**
 * The row to hold still when the rows change while the reader is not at the end; null when the list does that by itself.
 * The list keeps its first visible item in place. That is not enough when this item is the "earlier messages" line
 * ([anchored] false), when it is a card that goes away or folds under the top edge, or when a new row pushes a card that is
 * being read.
 */
internal fun rowToHold(screen: List<RowOnScreen>, anchored: Boolean, before: List<String>, after: List<String>, refolded: Set<String>): RowOnScreen? {
    val first = screen.firstOrNull() ?: return null
    val now = after.withIndex().associate { it.value to it.index }
    val firstNow = now[first.key]
    if (firstNow == null) return if (first.isCard) screen.drop(1).firstOrNull { it.key in now } else null
    if (first.key in refolded && first.offset < 0) return screen.drop(1).firstOrNull { it.key in now }
    if (!anchored && firstNow != before.indexOf(first.key)) return first
    val card = screen.firstOrNull { it.isCard && it.key in now && it.offset >= 0 } ?: return null
    return card.takeIf { now.getValue(card.key) - firstNow != before.indexOf(card.key) - before.indexOf(first.key) }
}

/** The rows and automatic folds of the last frame, written once a composition commits. */
internal class HeldRows {
    var keys: List<String>? = null
    var folded: Set<String> = emptySet()
    var gapAbove: (String) -> Dp = { 0.dp }
}

/** The task or job that the pages of a card were made for, when they share one. */
internal fun pageCardOrigin(card: ChatPageCard, taskTitle: (ChatPage) -> String?): String? =
    card.pages.map { it.job?.title ?: taskTitle(it) }.distinct().singleOrNull()?.takeIf { it.isNotBlank() }

/** "3 pages", or "2 files" when one of them is not a page. */
internal fun pageCardCount(card: ChatPageCard): String =
    "${card.pages.size} ${if (card.pages.all { isHtmlArtifact(it.name, it.mimeType) }) "pages" else "files"}"

/** "Long rows, Keyhole beds and Square feet", with a count from the fifth name on. */
internal fun pageCardNames(pages: List<ChatPage>): String {
    val names = pages.map { it.title }
    val parts = if (names.size <= 4) names else names.take(3) + "${names.size - 3} more"
    return if (parts.size < 2) parts.joinToString() else parts.dropLast(1).joinToString() + " and " + parts.last()
}
