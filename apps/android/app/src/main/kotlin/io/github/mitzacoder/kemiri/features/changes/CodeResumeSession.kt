package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.*
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import kotlinx.coroutines.flow.distinctUntilChanged

internal class CodeResumeSession(private val context: ProjectScreenContext, val destination: Destination) {
    var state by mutableStateOf(context.repository.codeResume(context.route).open(destination))
        private set
    private var screenTabId = state.tabs.active?.takeIf { tab ->
        destination.resumeTabId() == tab.id || (tab.source == tabIdentity(destination, "") &&
            (destination !is Destination.Files || destination.path != null || destination.tourId != null))
    }?.id
    val screenTab get() = state.tabs.group.tabs.find { it.id == screenTabId }
    private var recorded = false
    fun record() { if (!recorded) { recorded = true; persist(state) } }
    private fun persist(next: CodeResumeState) {
        state = next
        context.repository.updateCodeResume(context.route) { next }
    }
    fun update(transform: (CodeResumeState) -> CodeResumeState) {
        val next = transform(state)
        if (next == state) return
        persist(if (screenTabId != null && next.tabs.active?.id == screenTabId) next.captureView() else next)
    }
    fun keep(id: String = state.tabs.group.activeTab) = update { it.copy(tabs = it.tabs.withGroup(it.tabs.group.keep(id))) }
    fun activate(id: String) = showGroup(state.tabs.group.activate(id))
    fun close(ids: Collection<String>) = showGroup(state.tabs.group.close(ids), navigate = screenTabId != null && screenTabId in ids)
    fun reopen() = showGroup(state.tabs.group.reopen())
    private fun showGroup(group: RememberedCodeGroup, navigate: Boolean = true) {
        val previous = state.tabs.active
        val next = state.withGroup(group)
        persist(next)
        if (!navigate) return
        if (screenTabId == next.tabs.active?.id && screenTabId != null) return
        if (previous == null && next.tabs.active == null) return
        screenTabId = null // the departing viewer must not write into the incoming tab
        val target = next.tabs.active?.destination ?: when (val route = previous?.destination ?: destination) {
            is Destination.Files -> route.folderForFile().copy(tourId = null, selectedPath = null)
            else -> Destination.Files(context.route)
        }
        (context.replaceCode ?: context.navigate)(target)
    }
    fun openFile(route: Destination.Files, kept: Boolean, replace: Boolean = true) {
        val next = state.open(route, kept)
        persist(next)
        val target = next.tabs.active?.destination ?: route
        if (target == destination) return
        screenTabId = null
        if (replace) (context.replaceCode ?: context.navigate)(target) else context.navigate(target)
    }
    fun replaceLocation(destination: Destination) {
        if (destination is Destination.Files && destination.path == null && destination.tourId == null) return
        val old = screenTab ?: return
        val next = state.open(destination)
        val replacement = next.tabs.active ?: return
        // Resolving a citation or changing the live/pinned view changes identity in place.
        val group = state.tabs.group
        val tabs = group.tabs.filterNot { it.id == replacement.id && it.id != old.id }.map { tab ->
            if (tab.id == old.id) replacement.copy(kept = old.kept, view = old.view,
                firstVisibleLine = old.firstVisibleLine, listIndex = old.listIndex, pixelOffset = old.pixelOffset,
                horizontalOffset = old.horizontalOffset, selection = old.selection, linkedRange = old.linkedRange) else tab
        }
        val replaced = group.copy(tabs = tabs, activeTab = replacement.id,
            mru = (listOf(replacement.id) + group.recent().filterNot { it == old.id || it == replacement.id }),
            closed = group.closed.filterNot { it.id == replacement.id })
        screenTabId = replacement.id
        persist(state.withGroup(replaced))
    }
    fun selectDiff(path: String, hash: String?, versionKey: String? = null, view: RememberedTabView = RememberedTabView()) {
        val tab = screenTab
        if (destination is Destination.Files) {
            // A tour retains one identity as its steps read different files.
            if (destination.tourId != null && tab != null) update { it.withTab(tab.copy(path = path, lastSeenContentHash = hash ?: tab.lastSeenContentHash)) }
            return
        }
        val source = tabIdentity(destination, "")
        val identity = tabIdentity(destination, path) + (versionKey?.let { ":$it" } ?: "")
        if (tab?.path == path && (tab.id == identity || tab.diffVersionKey == versionKey || (tab.linkedRange != null && tab.diffVersionKey == null))) {
            val updated = tab.copy(destination = tab.destination.withResumeTabId(tab.id), diffVersionKey = versionKey, lastSeenContentHash = hash ?: tab.lastSeenContentHash, view = view)
            persist(state.withGroup(state.tabs.withTab(updated).group))
            return
        }
        val route = when (destination) {
            is Destination.Changes -> destination.copy(diff = null)
            is Destination.WorkingChanges -> destination.copy(diff = null)
            else -> destination
        }.withResumeTabId(identity)
        val existing = state.tabs.group.tabs.find { it.id == identity || (it.source == source && it.path == path && it.diffVersionKey == versionKey) }
        val nextTab = existing?.copy(lastSeenContentHash = hash ?: existing.lastSeenContentHash, view = view) ?: RememberedCodeTab(identity, route, path,
            source = source, side = "after", lastSeenContentHash = hash, diffVersionKey = versionKey, view = view)
        screenTabId = nextTab.id
        persist(state.withGroup(state.tabs.group.open(nextTab)))
    }
    /** A tapped line is only picked while its action bar is open; closing the bar must not leave the highlight behind. */
    fun clearRange(path: String) {
        update { current -> val tab=screenTab; if(tab?.path==path&&tab.selection!=null) current.withTab(tab.copy(selection=null)) else current }
    }
    fun selectRange(path: String, start: Int, end: Int, side: String) {
        update { current -> val tab=screenTab; if(tab?.path==path) current.withTab(tab.copy(selection=CodeResumeRange(start,end,side))) else current }
    }
    fun horizontal(path: String, offset: Int) {
        update { current -> val tab=screenTab; if(tab?.path==path) current.withTab(tab.copy(horizontalOffset=offset)) else current }
    }
    fun place(path: String, index: Int, offset: Int, line: Int = index + 1, hash: String? = null, side: String? = null) {
        update { current ->
            val tab = screenTab ?: return@update current
            if (tab.path != path) current else current.withTab(tab.copy(firstVisibleLine=line,pixelOffset=offset,listIndex=index,lastSeenContentHash=hash ?: tab.lastSeenContentHash,side=side ?: tab.side))
        }
    }
}
internal val LocalCodeResume = compositionLocalOf<CodeResumeSession?> { null }

@Composable internal fun rememberResumedCodeList(path: String, defaultIndex: Int, count: Int, hash: String? = null): LazyListState {
    val resume = LocalCodeResume.current
    val tab = remember(resume,path) { resume?.screenTab?.takeIf { it.path == path } }
    val index = (tab?.firstVisibleLine?.minus(1) ?: defaultIndex).coerceIn(0,(count-1).coerceAtLeast(0))
    val state = rememberLazyListState(index,tab?.pixelOffset?.coerceAtLeast(0) ?: 0)
    LaunchedEffect(resume,path,state) {
        snapshotFlow { state.firstVisibleItemIndex to state.firstVisibleItemScrollOffset }.distinctUntilChanged().collect { (at,offset) ->
            resume?.place(path,at,offset,hash=hash)
        }
    }
    return state
}
