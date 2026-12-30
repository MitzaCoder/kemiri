package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.protocol.*
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Rows of one chat with a change taken in, oldest first (`applyChatPagesChange` in `packages/client`). [since] is the start
 * of the loaded range: an older page belongs to history that is not loaded, and comes with it.
 */
internal fun applyChatPagesChange(pages: List<ChatPage>, changed: List<ChatPage>, removed: List<String>, since: Long): List<ChatPage> {
    val next = pages.associateByTo(LinkedHashMap()) { it.id }
    removed.forEach(next::remove)
    for (page in changed) if (time(page.at) >= since) next[page.id] = page else next.remove(page.id)
    return next.values.sortedWith(compareBy({ time(it.at) }, { time(it.savedAt) }, { it.id }))
}

private fun time(value: String): Long = Instant.parse(value).toEpochMilli()

/** The pages of one chat, kept while the backend is, so returning to a chat shows them at once and asks nothing. */
internal class ChatPages(private val read: suspend (since: String?, before: String?) -> ArtifactsChatPagesResponse) {
    private val mutablePages = MutableStateFlow<List<ChatPage>>(emptyList())
    val pages = mutablePages.asStateFlow()
    private val mutableLoaded = MutableStateFlow(false)
    /** False until the first answer: which pages have a card is not known yet. */
    val loaded = mutableLoaded.asStateFlow()
    private val loading = Mutex()
    private val lock = Any()
    private var generation = -1
    private var since = Long.MAX_VALUE
    /** What was pushed while an answer is awaited. It is newer than that answer. */
    private var pushed: MutableList<ArtifactsChatPagesChangedEvent>? = null

    /**
     * Loads the pages from [from] on (null for all). Only what this connection has not answered yet is asked for: nothing
     * when the range is known, the older part when history was loaded, all of it after a reconnect.
     */
    suspend fun load(from: Long?, connection: Int): Unit = loading.withLock {
        val start = from ?: Long.MIN_VALUE
        val extend = connection == generation
        if (extend && start >= since) return
        synchronized(lock) { pushed = mutableListOf() }
        try {
            val found = mutableListOf<ChatPage>()
            var before = if (extend) Instant.ofEpochMilli(since).toString() else null
            do {
                val answer = read(from?.let { Instant.ofEpochMilli(it).toString() }, before)
                found += answer.pages
                before = answer.nextBefore
            } while (before != null)
            synchronized(lock) {
                var next = applyChatPagesChange(if (extend) mutablePages.value else emptyList(), found, emptyList(), start)
                for (event in pushed.orEmpty()) next = applyChatPagesChange(next, event.pages, event.removed, start)
                generation = connection
                since = start
                mutablePages.value = next
                mutableLoaded.value = true
            }
        } finally { synchronized(lock) { pushed = null } }
    }

    fun accept(event: ArtifactsChatPagesChangedEvent) = synchronized(lock) {
        pushed?.add(event)
        mutablePages.value = applyChatPagesChange(mutablePages.value, event.pages, event.removed, since)
    }
}

/** Every chat of one backend whose pages were asked for. The server pushes changes of exactly those. */
internal class ChatPagesStore(private val client: HarnessClient, scope: CoroutineScope) {
    private val chats = ConcurrentHashMap<Pair<String, String>, ChatPages>()

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            client.events.collect { event -> if (event is ArtifactsChatPagesChangedEvent) chats[event.projectId to event.threadId]?.accept(event) }
        }
    }

    fun forgetProject(projectId: String) { chats.keys.removeAll { it.first == projectId } }

    fun chat(projectId: String, threadId: String): ChatPages = chats.computeIfAbsent(projectId to threadId) {
        ChatPages { since, before -> client.request(ArtifactsChatPagesRequest(projectId = projectId, threadId = threadId, since = since, before = before, limit = 200)) }
    }
}
