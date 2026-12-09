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
    val listIndex: Int? = null,
)
@Serializable internal data class RememberedCodeGroup(val id: String = "primary", val activeTab: String, val tabs: List<RememberedCodeTab>)
@Serializable internal data class RememberedCodeTabSet(val activeGroup: String = "primary", val groups: List<RememberedCodeGroup> = emptyList()) {
    val active: RememberedCodeTab? get() = groups.find { it.id == activeGroup }?.let { group -> group.tabs.find { it.id == group.activeTab } }
    fun withTab(tab: RememberedCodeTab) = RememberedCodeTabSet(groups = listOf(RememberedCodeGroup(activeTab = tab.id, tabs = listOf(tab))))
}
@Serializable internal data class RememberedChangeTree(val filter: String = "", val hideViewed: Boolean = false,
    val collapsed: List<Pair<String, String>> = emptyList(), val scrollIndex: Int = 0, val scrollOffset: Int = 0)
@Serializable internal data class CodeResumeState(
    val tabs: RememberedCodeTabSet = RememberedCodeTabSet(), val showHidden: Boolean = false, val wrap: Boolean = true,
    val dockHeight: String = "Peek", val sourceMode: Boolean? = null, val changeTree: RememberedChangeTree = RememberedChangeTree(),
    val sinceReview: Boolean = false, val chosenCommit: String? = null, val reviewSelection: String? = null,
    val comparisonVersions: io.github.mitzacoder.kemiri.protocol.ChangeVersionPair? = null, val comparisonCommit: String? = null, val comparisonSubject: String? = null,
    val tourStep: String? = null, val tourComparison: String? = null, val folderIndex: Int = 0, val folderOffset: Int = 0,
) {
    fun withTab(tab: RememberedCodeTab) = copy(tabs = tabs.withTab(tab))
    fun open(destination: Destination): CodeResumeState {
        val active = tabs.active
        // Back through a containing folder or earlier browsing screen does not replace the last read file.
        val previousFile = active?.destination as? Destination.Files
        if (destination is Destination.Files && destination.path == null && destination.tourId == null &&
            previousFile?.path != null && previousFile.root == destination.root) return this
        if (destination is Destination.TaskChangesIndex && (active?.destination is Destination.Changes || active?.destination is Destination.WorkingChanges)) return this
        val path = when(destination) {
            is Destination.Files -> destination.path ?: destination.selectedPath.orEmpty()
            is Destination.Changes -> destination.diff?.path.orEmpty()
            is Destination.WorkingChanges -> destination.diff?.path.orEmpty()
            else -> ""
        }
        val linked = when(destination) {
            is Destination.Files -> destination.line?.let { CodeResumeRange(it,destination.endLine) }
            is Destination.Changes -> destination.diff?.let { CodeResumeRange(it.line,it.endLine) }
            is Destination.WorkingChanges -> destination.diff?.let { CodeResumeRange(it.line,it.endLine) }
            else -> null
        }
        val id = tabIdentity(destination,path)
        if (active?.id == id && active.linkedRange == linked) return withTab(active.copy(destination = destination))
        // A remembered diff selection is not necessarily part of its route. Keep it on reopening that review.
        if (active?.destination == destination && (destination !is Destination.Files || destination.tourId != null)) return this
        val sameSource = active?.destination?.let { tabIdentity(it, "") } == tabIdentity(destination, "")
        return copy(sourceMode = if (sameSource && active?.path == path) sourceMode else null,
            sinceReview = sameSource && sinceReview, chosenCommit = chosenCommit.takeIf { sameSource },
            reviewSelection = reviewSelection.takeIf { sameSource }, changeTree = if (sameSource) changeTree else RememberedChangeTree(),
            comparisonVersions=comparisonVersions.takeIf { sameSource },comparisonCommit=comparisonCommit.takeIf { sameSource },comparisonSubject=comparisonSubject.takeIf { sameSource },
            tourStep = tourStep.takeIf { sameSource }, tourComparison = tourComparison.takeIf { sameSource },
            folderIndex = if (sameSource) folderIndex else 0, folderOffset = if (sameSource) folderOffset else 0)
            .withTab(RememberedCodeTab(id,destination,path,side = when(destination){is Destination.Files -> "file"; is Destination.Changes -> destination.diff?.side ?: "after"; is Destination.WorkingChanges -> destination.diff?.side ?: "after"; else -> "after"}, linkedRange=linked))
    }
}
internal fun tabIdentity(destination: Destination, path: String): String = when(destination) {
    is Destination.Files -> Json.encodeToString(listOf("files", wireJson.encodeToString(CodeRootSerializer(), destination.root), destination.commit.orEmpty(), destination.tourId.orEmpty(), path))
    is Destination.Changes -> Json.encodeToString(listOf("changes",destination.taskId,destination.commitHash.orEmpty(),path))
    is Destination.WorkingChanges -> Json.encodeToString(listOf("working",wireJson.encodeToString(CodeRootSerializer(),destination.root),path))
    is Destination.PullReview -> Json.encodeToString(listOf("pull",destination.ref,path))
    else -> "changes-index"
}
// Use the generated sealed serializer, not a checkout display label, for source identity.
private fun CodeRootSerializer() = io.github.mitzacoder.kemiri.protocol.CodeRoot.serializer()
internal fun codeResumeScope(chat: Destination.Chat) = Json.encodeToString(listOf(chat.backendKey,chat.projectId,chat.threadId ?: "main"))
@Serializable internal data class RememberedCodeScope(val key: String, val state: CodeResumeState)
internal fun rememberCodeScope(previous: List<RememberedCodeScope>, key: String, state: CodeResumeState): List<RememberedCodeScope> =
    (listOf(RememberedCodeScope(key,state)) + previous.filter { it.key != key }).take(24)
internal fun codeResumeDestination(scopes: List<RememberedCodeScope>, chat: Destination.Chat, changesOnly: Boolean = false): Destination? =
    scopes.find { it.key == codeResumeScope(chat) }?.state?.tabs?.active?.destination?.takeIf {
        it.chatRoute()?.let(::codeResumeScope) == codeResumeScope(chat) && (!changesOnly || it !is Destination.Files)
    }
