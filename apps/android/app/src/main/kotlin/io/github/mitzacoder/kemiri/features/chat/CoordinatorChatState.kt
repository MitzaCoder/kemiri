package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.mapSaver
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.BackendSession
import io.github.mitzacoder.kemiri.data.ConversationTarget
import io.github.mitzacoder.kemiri.data.ConversationWatch
import io.github.mitzacoder.kemiri.data.WatchState
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.navigation.screenStateKey
import io.github.mitzacoder.kemiri.protocol.ThreadsMessagesResponseMessagesItem
import java.io.Closeable
import kotlinx.coroutines.CoroutineScope

/** Oldest first. The shown coordinator is always the newest. */
internal fun <T> visitCoordinator(recents: List<T>, shown: T, limit: Int): List<T> =
    if (recents.lastOrNull() == shown) recents else (recents.filterNot { it == shown } + shown).takeLast(limit)

internal class CoordinatorChatState(
    val watch: ConversationWatch,
    val watchState: State<WatchState>,
    val list: LazyListState,
    val scroll: TranscriptScrollState,
    val draft: ChatDraftState,
    val scope: CoroutineScope,
    private val admission: SnapshotStateMap<String, String>,
    private val routeKey: String,
    val resends: ChatResends,
    val shownRows: ShownRows,
) {
    var pending: String?
        get() = admission["pending:$routeKey"]
        set(value) { if (value == null) admission.remove("pending:$routeKey") else admission["pending:$routeKey"] = value }
    var files: String
        get() = admission["files:$routeKey"] ?: "[]"
        set(value) { if (value == "[]") admission.remove("files:$routeKey") else admission["files:$routeKey"] = value }

    val submitting = mutableStateOf(false)
    val attaching = mutableStateOf(false)
    val error = mutableStateOf<String?>(null)
}

/** What a chat keeps while another project is on screen: its transcript, reading place and unsent-message states. */
internal class RetainedChat(val watch: ConversationWatch) {
    val list = LazyListState()
    val scroll = TranscriptScrollState()
    val resends = ChatResends()
    val shownRows = ShownRows()
}

/** The chats of one backend that are off screen, paused, least recent first. A chat on screen is never in here. */
internal class ParkedChats(private val limit: Int = 6) : Closeable {
    private val chats = LinkedHashMap<ConversationTarget, RetainedChat>()
    private var closed = false

    /** The parked chat, resumed, or a new one. The caller owns it until it parks or closes it. */
    @Synchronized fun take(target: ConversationTarget, create: () -> ConversationWatch): RetainedChat =
        chats.remove(target)?.also { it.watch.resume() } ?: RetainedChat(create())

    @Synchronized fun park(target: ConversationTarget, chat: RetainedChat) {
        if (closed) { chat.watch.close(); return }
        chat.watch.pause()
        chats.remove(target)?.watch?.close()
        chats[target] = chat
        while (chats.size > limit) chats.remove(chats.keys.first())?.watch?.close()
    }

    fun forget(projectId: String, threadIds: Collection<String>) = forget { it.projectId == projectId && it.threadId in threadIds }
    fun forgetProject(projectId: String) = forget { it.projectId == projectId }

    @Synchronized private fun forget(matches: (ConversationTarget) -> Boolean) {
        for (target in chats.keys.filter(matches)) chats.remove(target)?.watch?.close()
    }

    @Synchronized override fun close() {
        closed = true
        chats.values.forEach { it.watch.close() }
        chats.clear()
    }
}

/** Owns a chat while it is composed, including compositions that never reach the screen. */
private class ChatOnScreen(private val backend: BackendSession, private val target: ConversationTarget) : RememberObserver {
    val chat = backend.parkedChats.take(target) { ConversationWatch(backend.client, target) }
    override fun onRemembered() {}
    override fun onAbandoned() = leave()
    override fun onForgotten() = leave()
    private fun leave() {
        val deleted = backend.projectRemoved(target.projectId) || target.threadId in backend.deletions.value.removed[target.projectId].orEmpty()
        if (target.workerId != null || deleted) chat.watch.close() else backend.parkedChats.park(target, chat)
    }
}

/** The ordinary chat and code sheet share pending admission identities and unsent file references. */
internal val LocalChatAdmissions = compositionLocalOf<SnapshotStateMap<String, String>?> { null }

@Composable
internal fun rememberChatAdmissions(): SnapshotStateMap<String, String> = rememberSaveable(saver = mapSaver(
    save = { it.toMap() },
    restore = { persisted -> mutableStateMapOf<String, String>().apply { persisted.forEach { (key, value) -> put(key, value as String) } } },
)) { mutableStateMapOf<String, String>() }

@Composable
internal fun rememberCoordinatorChat(
    context: ProjectScreenContext,
    retain: Boolean,
    messages: Map<String, ThreadsMessagesResponseMessagesItem>,
    memoryNotes: Boolean,
): Pair<CoordinatorChatState, List<ChatRow>> {
    val client = context.backend.client
    var recents by remember(client, context.route.projectId) { mutableStateOf(emptyList<ConversationTarget>()) }
    val admission = LocalChatAdmissions.current ?: rememberChatAdmissions()
    val target = context.target
    val deletions by context.backend.deletions.collectAsStateWithLifecycle()
    val remaining = recents.filterNot { it.threadId in deletions.removed[it.projectId].orEmpty() }
    val visited = if (retain) visitCoordinator(remaining, target, 4) else remaining
    SideEffect { recents = visited }
    var selected: Pair<CoordinatorChatState, List<ChatRow>>? = null
    for (retained in (visited + target).distinct()) key(client, retained) {
        val kept = remember { ChatOnScreen(context.backend, retained) }.chat
        val watch = kept.watch
        val watchState = watch.state.collectAsStateWithLifecycle()
        val route = context.route.copy(threadId = retained.threadId, workerId = retained.workerId)
        val draft = rememberChatDraft(context.copy(route = route))
        val scope = rememberCoroutineScope()
        val chat = remember(watch, draft) { CoordinatorChatState(watch, watchState, kept.list, kept.scroll, draft, scope, admission, route.screenStateKey(), kept.resends, kept.shownRows) }
        val state = watchState.value
        LaunchedEffect(chat, state.status, state.view?.queued, state.entries) { chat.resends.observe(state) }
        val liveDoc = state.view?.docs?.get("pi.live")
        val keepWarm = state.view?.keepWarm
        val rows = remember(state.entries, liveDoc, keepWarm, messages, memoryNotes) {
            transcript(state.entries, liveDoc, keepWarm.orEmpty(), messages, memoryNotes && retained.workerId == null)
        }
        if (retained == target) selected = chat to rows
    }
    return checkNotNull(selected)
}
