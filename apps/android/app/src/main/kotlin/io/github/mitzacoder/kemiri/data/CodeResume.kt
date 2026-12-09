package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.chatRoute
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable internal data class CodeResumeRange(val line: Int, val endLine: Int? = null, val side: String? = null)
@Serializable internal data class RememberedCodeTab(
    val id: String, val destination: Destination, val path: String, val source: String = tabIdentity(destination,""), val side: String = "file",
    val firstVisibleLine: Int? = null, val pixelOffset: Int = 0, val horizontalOffset: Int = 0,
    val selection: CodeResumeRange? = null, val linkedRange: CodeResumeRange? = null,
    val kept: Boolean = false, val lastSeenContentHash: String? = null,
    val listIndex: Int? = null, val diffVersionKey: String? = null, val view: RememberedTabView = RememberedTabView(),
)
@Serializable internal data class RememberedCodeGroup(
    val id: String = "primary", val activeTab: String = "", val tabs: List<RememberedCodeTab> = emptyList(),
    val mru: List<String> = emptyList(), val closed: List<RememberedCodeTab> = emptyList(),
) {
    val active get() = tabs.find { it.id == activeTab }
    fun recent() = (listOf(activeTab) + mru + tabs.map { it.id }).distinct().filter { id -> tabs.any { it.id == id } }
    fun activate(id: String) = if (tabs.none { it.id == id }) this else copy(activeTab = id, mru = listOf(id) + recent().filterNot { it == id })
    fun keep(id: String = activeTab) = copy(tabs = tabs.map { if (it.id == id) it.copy(kept = true) else it })
    fun close(ids: Collection<String>): RememberedCodeGroup {
        val remaining = recent().filterNot { it in ids }
        val removed = recent().filter { it in ids }.mapNotNull { id -> tabs.find { it.id == id } }
        return copy(tabs = tabs.filterNot { it.id in ids }, mru = remaining, activeTab = remaining.firstOrNull().orEmpty(),
            closed = (removed + closed.filterNot { it.id in ids }).take(10))
    }
    fun open(tab: RememberedCodeTab, limit: Int = 12): RememberedCodeGroup {
        val ordered = tabs.toMutableList()
        val existing = ordered.indexOfFirst { it.id == tab.id }
        val preview = if (tab.kept) -1 else ordered.indexOfFirst { !it.kept }
        var recent = recent()
        when {
            existing >= 0 -> ordered[existing] = tab.copy(kept = tab.kept || ordered[existing].kept)
            preview >= 0 -> { recent = recent.filterNot { it == ordered[preview].id }; ordered[preview] = tab }
            else -> ordered.add(ordered.indexOfFirst { it.id == activeTab } + 1, tab)
        }
        var next = copy(tabs = ordered, activeTab = tab.id, mru = listOf(tab.id) + recent.filterNot { it == tab.id }, closed = closed.filterNot { it.id == tab.id })
        while (next.tabs.size > limit) {
            val oldest = next.mru.lastOrNull { id -> id != next.activeTab && next.tabs.any { it.id == id && it.kept } } ?: break
            next = next.close(listOf(oldest))
        }
        return next
    }
    fun reopen(limit: Int = 12) = closed.firstOrNull()?.let { open(it.copy(kept = true), limit) } ?: this
    fun move(id: String, index: Int): RememberedCodeGroup {
        val from = tabs.indexOfFirst { it.id == id }
        if (from < 0 || index !in tabs.indices || from == index) return this
        val ordered = tabs.toMutableList()
        ordered.add(index, ordered.removeAt(from).copy(kept = true))
        return copy(tabs = ordered)
    }
}
@Serializable internal data class RememberedCodeTabSet(val activeGroup: String = "primary", val groups: List<RememberedCodeGroup> = emptyList()) {
    val group get() = groups.find { it.id == activeGroup } ?: RememberedCodeGroup(id = activeGroup)
    val active get() = group.active
    fun withGroup(group: RememberedCodeGroup) = copy(groups = groups.filterNot { it.id == group.id } + group)
    fun withTab(tab: RememberedCodeTab) = withGroup(if (group.tabs.any { it.id == tab.id }) group.copy(tabs = group.tabs.map { if (it.id == tab.id) tab else it }) else group.open(tab))
}
@Serializable internal data class RememberedTabView(
    val sourceMode: Boolean? = null, val sinceReview: Boolean = false, val chosenCommit: String? = null,
    val reviewSelection: String? = null, val comparisonVersions: io.github.mitzacoder.kemiri.protocol.ChangeVersionPair? = null,
    val comparisonCommit: String? = null, val comparisonSubject: String? = null,
    val tourStep: String? = null, val tourComparison: String? = null,
)
@Serializable internal data class RememberedChangeTree(val filter: String = "", val hideViewed: Boolean = false,
    val collapsed: List<Pair<String, String>> = emptyList(), val scrollIndex: Int = 0, val scrollOffset: Int = 0)
@Serializable internal data class CodeResumeState(
    val tabs: RememberedCodeTabSet = RememberedCodeTabSet(), val showHidden: Boolean = false, val wrap: Boolean = true,
    val dockHeight: String = "Peek", val sourceMode: Boolean? = null, val changeTree: RememberedChangeTree = RememberedChangeTree(),
    val sinceReview: Boolean = false, val chosenCommit: String? = null, val reviewSelection: String? = null,
    val comparisonVersions: io.github.mitzacoder.kemiri.protocol.ChangeVersionPair? = null, val comparisonCommit: String? = null, val comparisonSubject: String? = null,
    val tourStep: String? = null, val tourComparison: String? = null, val emptyDestination: Destination? = null, val folderIndex: Int = 0, val folderOffset: Int = 0,
) {
    fun withTab(tab: RememberedCodeTab) = copy(tabs = tabs.withTab(tab))
    fun captureView(): CodeResumeState = tabs.active?.let { withTab(it.copy(view = RememberedTabView(sourceMode, sinceReview, chosenCommit,
        reviewSelection, comparisonVersions, comparisonCommit, comparisonSubject, tourStep, tourComparison))) } ?: this
    fun withGroup(group: RememberedCodeGroup): CodeResumeState {
        val view = group.active?.view ?: RememberedTabView()
        return copy(tabs = tabs.withGroup(group), sourceMode = view.sourceMode, sinceReview = view.sinceReview,
            chosenCommit = view.chosenCommit, reviewSelection = view.reviewSelection, comparisonVersions = view.comparisonVersions,
            comparisonCommit = view.comparisonCommit, comparisonSubject = view.comparisonSubject, tourStep = view.tourStep, tourComparison = view.tourComparison)
    }
    fun open(destination: Destination, kept: Boolean = false): CodeResumeState {
        val saved = if (tabs.group.mru.isEmpty() && tabs.active != null) {
            // T606 saved a single location, including a folder before any file was read.
            val legacy = captureView()
            val old = legacy.tabs.active!!
            val route = old.destination
            if ((route is Destination.Files && route.path == null && route.tourId == null) || route is Destination.TaskChangesIndex) {
                legacy.withGroup(RememberedCodeGroup(id = legacy.tabs.activeGroup))
            } else if (route is Destination.Files && route.tourId != null) {
                val tour = old.copy(id = tabIdentity(route, ""), kept = true)
                legacy.withGroup(RememberedCodeGroup(id = legacy.tabs.activeGroup).open(tour))
            } else legacy
        } else this
        val group = saved.tabs.group
        val explicit = destination.resumeTabId()
        if (explicit != null && group.tabs.any { it.id == explicit }) return saved.withGroup(group.activate(explicit))
        if (destination is Destination.TaskChangesIndex || (destination is Destination.Files && destination.path == null && destination.tourId == null))
            return if (group.tabs.isEmpty()) saved.copy(emptyDestination = destination) else saved
        val path = when (destination) {
            is Destination.Files -> destination.path ?: ""
            is Destination.Changes -> destination.diff?.path.orEmpty()
            is Destination.WorkingChanges -> destination.diff?.path.orEmpty()
            else -> ""
        }
        val tour = (destination as? Destination.Files)?.tourId != null
        if (path.isEmpty() && !tour) {
            // The first diff is chosen after the review's listing arrives.
            val previous = group.recent().mapNotNull { id -> group.tabs.find { it.id == id } }
                .firstOrNull { it.source == tabIdentity(destination, "") }
            return if (previous != null) saved.withGroup(group.activate(previous.id)) else saved.copy(sourceMode = null, sinceReview = false, chosenCommit = null, reviewSelection = null, comparisonVersions = null, comparisonCommit = null, comparisonSubject = null, tourStep = null, tourComparison = null)
        }
        val linked = when (destination) {
            is Destination.Files -> destination.line?.let { CodeResumeRange(it, destination.endLine) }
            is Destination.Changes -> destination.diff?.let { CodeResumeRange(it.line, it.endLine, it.side) }
            is Destination.WorkingChanges -> destination.diff?.let { CodeResumeRange(it.line, it.endLine, it.side) }
            else -> null
        }
        val comparison = (destination as? Destination.Changes)?.diff
        val version = comparison?.let { if (it.versions != null || it.commitHash != null) Json.encodeToString(listOf(it.versions?.before, it.versions?.after, it.commitHash)) else null }
        val id = tabIdentity(destination, path) + (version?.let { ":$it" } ?: "")
        val previous = group.tabs.find { it.id == id } ?: if (destination !is Destination.Files) group.recent().mapNotNull { candidate -> group.tabs.find { it.id == candidate } }.firstOrNull {
            it.path == path && it.source == tabIdentity(destination, "") && it.view.comparisonVersions == (destination as? Destination.Changes)?.diff?.versions &&
                it.view.comparisonCommit == (destination as? Destination.Changes)?.diff?.commitHash
        } else null
        val tab = if (previous != null && (linked == null || previous.linkedRange == linked)) previous.copy(kept = previous.kept || kept)
        else RememberedCodeTab(previous?.id ?: id, destination, path, side = linked?.side ?: if (destination is Destination.Files) "file" else "after",
            linkedRange = linked, kept = kept || tour || previous?.kept == true,
            diffVersionKey = previous?.diffVersionKey,
            view = previous?.view ?: RememberedTabView(comparisonVersions = comparison?.versions, comparisonCommit = comparison?.commitHash))
        return saved.withGroup(group.open(tab))
    }

}
internal fun tabIdentity(destination: Destination, path: String): String = when(destination) {
    is Destination.Files -> Json.encodeToString(listOf("files", wireJson.encodeToString(CodeRootSerializer(), destination.root), destination.commit.orEmpty(), destination.tourId.orEmpty(), if (destination.tourId != null) "" else path))
    is Destination.Changes -> Json.encodeToString(listOf("changes",destination.taskId,destination.commitHash.orEmpty(),path))
    is Destination.WorkingChanges -> Json.encodeToString(listOf("working",wireJson.encodeToString(CodeRootSerializer(),destination.root),path))
    is Destination.PullReview -> Json.encodeToString(listOf("pull",destination.ref,path))
    else -> "changes-index"
}
// Use the generated sealed serializer, not a checkout display label, for source identity.
private fun CodeRootSerializer() = io.github.mitzacoder.kemiri.protocol.CodeRoot.serializer()
internal fun Destination.resumeTabId(): String? = when (this) {
    is Destination.Changes -> resumeTabId
    is Destination.WorkingChanges -> resumeTabId
    is Destination.PullReview -> resumeTabId
    else -> null
}
internal fun Destination.withResumeTabId(id: String): Destination = when (this) {
    is Destination.Changes -> copy(resumeTabId = id)
    is Destination.WorkingChanges -> copy(resumeTabId = id)
    is Destination.PullReview -> copy(resumeTabId = id)
    else -> this
}
internal fun codeResumeScope(chat: Destination.Chat) = Json.encodeToString(listOf(chat.backendKey,chat.projectId,chat.threadId ?: "main"))
@Serializable internal data class RememberedCodeScope(val key: String, val state: CodeResumeState)
internal fun rememberCodeScope(previous: List<RememberedCodeScope>, key: String, state: CodeResumeState): List<RememberedCodeScope> =
    (listOf(RememberedCodeScope(key,state)) + previous.filter { it.key != key }).take(24)
internal fun codeResumeDestination(scopes: List<RememberedCodeScope>, chat: Destination.Chat, changesOnly: Boolean = false): Destination? =
    scopes.find { it.key == codeResumeScope(chat) }?.state?.let { it.tabs.active?.destination ?: it.emptyDestination }?.takeIf {
        it.chatRoute()?.let(::codeResumeScope) == codeResumeScope(chat) && (!changesOnly || it !is Destination.Files)
    }
