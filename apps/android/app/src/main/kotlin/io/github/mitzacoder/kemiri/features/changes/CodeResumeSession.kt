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
    private var recorded = false
    fun record() { if (!recorded) { recorded = true; context.repository.updateCodeResume(context.route) { it.open(destination) } } }
    fun update(transform: (CodeResumeState) -> CodeResumeState) {
        val next = transform(state)
        if (next == state) return
        state = next
        context.repository.updateCodeResume(context.route,transform)
    }
    fun replaceLocation(destination: Destination) { update { it.copy(tabs=RememberedCodeTabSet()).open(destination) } }
    fun selectDiff(path: String, hash: String?) {
        update { current ->
            val tab = current.tabs.active ?: return@update current
            if (tab.path == path) current.withTab(tab.copy(lastSeenContentHash = hash ?: tab.lastSeenContentHash))
            else {
                val route = when(val destination = tab.destination) {
                    is Destination.Changes -> destination.copy(diff=null)
                    is Destination.WorkingChanges -> destination.copy(diff=null)
                    else -> destination
                }
                current.withTab(tab.copy(id=tabIdentity(route,path),destination=route,path=path,firstVisibleLine=null,listIndex=null,pixelOffset=0,selection=null,linkedRange=null,lastSeenContentHash=hash))
            }
        }
    }
    fun selectRange(path: String, start: Int, end: Int, side: String) {
        update { current -> val tab=current.tabs.active; if(tab?.path==path) current.withTab(tab.copy(selection=CodeResumeRange(start,end,side))) else current }
    }
    fun horizontal(path: String, offset: Int) {
        update { current -> val tab=current.tabs.active; if(tab?.path==path) current.withTab(tab.copy(horizontalOffset=offset)) else current }
    }
    fun place(path: String, index: Int, offset: Int, line: Int = index + 1, hash: String? = null, side: String? = null) {
        update { current ->
            val tab = current.tabs.active ?: return@update current
            if (tab.path != path) current else current.withTab(tab.copy(firstVisibleLine=line,pixelOffset=offset,listIndex=index,lastSeenContentHash=hash ?: tab.lastSeenContentHash,side=side ?: tab.side))
        }
    }
}
internal val LocalCodeResume = compositionLocalOf<CodeResumeSession?> { null }

@Composable internal fun rememberResumedCodeList(path: String, defaultIndex: Int, count: Int, hash: String? = null): LazyListState {
    val resume = LocalCodeResume.current
    val tab = remember(resume,path) { resume?.state?.tabs?.active?.takeIf { it.path == path } }
    val index = (tab?.firstVisibleLine?.minus(1) ?: defaultIndex).coerceIn(0,(count-1).coerceAtLeast(0))
    val state = rememberLazyListState(index,tab?.pixelOffset?.coerceAtLeast(0) ?: 0)
    LaunchedEffect(resume,path,state) {
        snapshotFlow { state.firstVisibleItemIndex to state.firstVisibleItemScrollOffset }.distinctUntilChanged().collect { (at,offset) ->
            resume?.place(path,at,offset,hash=hash)
        }
    }
    return state
}
