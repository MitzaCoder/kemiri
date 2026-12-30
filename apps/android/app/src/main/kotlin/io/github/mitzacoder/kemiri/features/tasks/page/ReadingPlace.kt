package io.github.mitzacoder.kemiri.features.tasks.page

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember

/** A block of the page on screen, from [top] to [bottom]. */
internal data class ReadingBlock(val id: String, val top: Int, val bottom: Int)

/**
 * The block to hold on to, never one that itself moved: the focused one while it is in view, for example a row the
 * reader just opened, otherwise the first one in view. Blocks may nest, so the one that ends first is the innermost.
 * As the web's lib/task-view/reading-place.ts; fixtures/task-page.json pins both.
 */
internal fun readingBlock(blocks: List<ReadingBlock>, top: Int, bottom: Int, movedIds: Set<String>, focusedId: String?): ReadingBlock? {
    val candidates = blocks.filter { it.bottom > top && it.id !in movedIds }.sortedWith(compareBy<ReadingBlock> { it.bottom }.thenByDescending { it.top })
    return candidates.find { it.id == focusedId && it.top < bottom } ?: candidates.firstOrNull()
}

private class ShownPage(val keys: List<String>, val standings: Map<String, Any>)

/**
 * Keeps what the reader looks at in place when a board update moves rows or whole sections. The list alone holds its
 * first visible item, and would follow a part that finishes to its new place. [keys] are the item keys in order and
 * [standings] what decides where an item stands: an item whose standing changed moved by itself.
 */
@Composable
internal fun KeepReadingPlace(list: LazyListState, keys: List<String>, standings: Map<String, Any>, focusedKey: String?) {
    val shown = remember(list) { arrayOfNulls<ShownPage>(1) }
    SideEffect {
        val before = shown[0]
        shown[0] = ShownPage(keys, standings)
        val atStart = list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset == 0
        if (before == null || before.keys == keys || atStart) return@SideEffect
        val moved = standings.filter { (key, standing) -> before.standings[key] != standing }.keys
        val layout = list.layoutInfo
        val now = keys.toSet()
        val blocks = layout.visibleItemsInfo.mapNotNull { item -> (item.key as? String)?.takeIf { it in now }?.let { ReadingBlock(it, item.offset, item.offset + item.size) } }
        val held = readingBlock(blocks, layout.viewportStartOffset + layout.beforeContentPadding, layout.viewportEndOffset, moved, focusedKey) ?: return@SideEffect
        // The list itself holds its first visible item; asking for the same would only stop a scroll under way.
        if (held.id == layout.visibleItemsInfo.firstOrNull { it.index == list.firstVisibleItemIndex }?.key) return@SideEffect
        list.requestScrollToItem(keys.indexOf(held.id), -held.top)
    }
}
