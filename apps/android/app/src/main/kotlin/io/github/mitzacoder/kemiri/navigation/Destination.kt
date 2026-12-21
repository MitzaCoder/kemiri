package io.github.mitzacoder.kemiri.navigation

import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.settings.AdvancedGroup
import io.github.mitzacoder.kemiri.features.settings.GeneralPage
import io.github.mitzacoder.kemiri.features.settings.ProjectSection
import io.github.mitzacoder.kemiri.protocol.CodeRoot
import io.github.mitzacoder.kemiri.protocol.ChangeVersionPair
import io.github.mitzacoder.kemiri.protocol.CodeRootProject
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerialName

// These serial names are persisted; a Kotlin namespace rename must not change them.
@Serializable
sealed interface Destination {
    /** The projects home (web `/`): every backend's projects, Add a project, and the first-run backend form. */
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.Destination.Home") data object Home : Destination
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.Destination.Usage") data object Usage : Destination
    @Serializable data class ComputerUsage(val backendKey: String) : Destination
    @Serializable data object ArtifactLibrary : Destination
    @Serializable data class Inspector(val chat: Chat) : Destination
    @Serializable data class ArtifactStudio(val chat: Chat, val artifactId: String) : Destination
    /** General settings (web `/settings/...`): a section of this device's settings, a backend's page, or its Accounts; null is the list. */
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.Destination.Settings") data class Settings(val page: GeneralPage = GeneralPage()) : Destination
    /** A project's settings (web `.../settings/<section>`); null is the list. [scheduleId] is the schedule a notification named. */
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.Destination.ProjectSettings") data class ProjectSettings(val chat: Chat, val section: ProjectSection? = null, val scheduleId: String? = null, val unavailableSection: String? = null, val advancedGroup: AdvancedGroup? = null) : Destination
    /** A conversation. [highlight] is a one-shot place to scroll to; screens read it from [ProjectScreenContext.highlight]. */
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.Destination.Chat") data class Chat(
        val backendKey: String,
        val projectId: String,
        val threadId: String? = null,
        val workerId: String? = null,
        val highlight: ChatHighlight? = null,
    ) : Destination
    @Serializable data class Answers(val chat: Chat, val answerId: String? = null, val resolveNotificationOwner: Boolean = false) : Destination
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.Destination.Panel") data class Panel(val chat: Chat, val tab: PanelTab = PanelTab.Info, val allJobs: Boolean = false, val pullRef: String? = null) : Destination
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.Destination.Artifact") data class Artifact(val chat: Chat, val artifactId: String) : Destination
    /** A task's sheet over the chat it was opened from (the web's `?task=` on main's or a thread's page); back closes it. */
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.Destination.Task") data class Task(val chat: Chat, val taskId: String, val fromTaskId: String? = null, val attentionQuestionId: String? = null, val resolveNotificationOwner: Boolean = false) : Destination
    @Serializable data class PullReview(val chat: Chat, val ref: String, val resumeTabId: String? = null) : Destination
    @Serializable data class TaskChangesIndex(val chat: Chat) : Destination
    @Serializable @SerialName("io.github.mitzacoder.kemiri.navigation.Destination.Changes")
    data class Changes(val chat: Chat, val taskId: String, val title: String, val commitHash: String? = null, val requestId: String? = null, val diff: DiffLocation? = null, val resumeTabId: String? = null) : Destination
    @Serializable @SerialName("io.github.mitzacoder.kemiri.navigation.Destination.Files")
    data class Files(val chat: Chat, val root: CodeRoot = CodeRootProject(), val folder: String = "", val path: String? = null,
                     val line: Int? = null, val taskId: String? = null, val diskRoot: CodeRoot? = null, val endLine: Int? = null, val commit: String? = null, val tourId: String? = null,
                     val selectedPath: String? = null) : Destination {
        fun browse(folder: String) = copy(folder = folder, path = null, line = null, endLine = null, selectedPath = null)
        fun open(path: String, line: Int? = null, endLine: Int? = null) = copy(folder = path.substringBeforeLast('/', ""), path = path, line = line, endLine = endLine, selectedPath = null)
        fun switchRoot(root: CodeRoot) = copy(root = root, diskRoot = null, commit = null)
        fun folderForFile(): Files = path?.let { browse(it.substringBeforeLast('/', "")).copy(selectedPath = it, tourId = null) } ?: this
    }
    @Serializable @SerialName("io.github.mitzacoder.kemiri.navigation.Destination.WorkingChanges")
    data class WorkingChanges(val chat: Chat, val root: CodeRoot, val title: String, val taskId: String? = null, val diff: DiffLocation? = null, val resumeTabId: String? = null) : Destination
    /**
     * A backend's terminals (web `/b/<backend>/terminal`): [projectId] and [workerId] pick where a new terminal opens (the
     * project's folder, a worker's workspace); [session] attaches one by name. Not a chat: it has its own header.
     */
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.Destination.Terminal") data class Terminal(
        val backendKey: String,
        val projectId: String? = null,
        val workerId: String? = null,
        val session: String? = null,
    ) : Destination
}

/** Where a chat scrolls to and flashes when it opens: a transcript entry (web `#entry-N`) or a thread's newest card (`#thread-<id>`). */
@Serializable
sealed interface ChatHighlight {
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.ChatHighlight.Entry") data class Entry(val entryId: Long) : ChatHighlight
    @Serializable data class Question(val questionId: String, val openedAt: Long) : ChatHighlight
    @Serializable data class PeerMessage(val messageId: String) : ChatHighlight
    @Serializable @SerialName("io.github.mitzacoder.aiki.navigation.ChatHighlight.Thread") data class Thread(val threadId: String) : ChatHighlight
}

/** Folders and the Changes index remain normal browsing destinations, not tabs. */
internal fun Destination.isCodeTab(): Boolean = when (this) {
    is Destination.Files -> path != null || tourId != null
    is Destination.Changes, is Destination.WorkingChanges, is Destination.PullReview -> true
    else -> false
}

/** The chat a destination shows or sits on, without its one-shot highlight; null outside a project. */
fun Destination.chatRoute(): Destination.Chat? = when (this) {
    is Destination.Chat -> copy(highlight = null)
    is Destination.Panel -> chat.copy(highlight = null)
    is Destination.Answers -> chat.copy(highlight = null)
    is Destination.Artifact -> chat.copy(highlight = null)
    is Destination.Inspector -> chat.copy(highlight = null)
    is Destination.ArtifactStudio -> chat.copy(highlight = null)
    is Destination.ProjectSettings -> chat.copy(highlight = null)
    is Destination.Task -> chat.copy(highlight = null)
    is Destination.TaskChangesIndex -> chat.copy(highlight = null)
    is Destination.PullReview -> chat.copy(highlight = null)
    is Destination.Changes -> chat.copy(highlight = null)
    is Destination.Files -> chat.copy(highlight = null)
    is Destination.WorkingChanges -> chat.copy(highlight = null)
    Destination.Home, Destination.Usage, is Destination.ComputerUsage, Destination.ArtifactLibrary, is Destination.Settings, is Destination.Terminal -> null
}
/** Keep the same panel window behind a chain of linked task sheets, including when Back returns to a parent. */
fun panelBehindTask(previous: List<Destination>, task: Destination.Task): Destination.Panel? =
    (previous.asReversed().firstOrNull { it !is Destination.Task } as? Destination.Panel)
        ?.takeIf { it.chat.chatRoute() == task.chat.chatRoute() }

/** `Workers` is the removed Workers tab: a saved route that still names it reads back as Info. */
@OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
@Serializable
enum class PanelTab(val feature: String, val label: String) {
    @kotlinx.serialization.json.JsonNames("Workers") Info("context", "Info"), Memory("memory", "Memory"), Skills("project-skills", "Skills"),
    Board("board", "Board"), Threads("threads", "Background jobs"), Artifacts("artifacts", "Artifacts"), PullRequests("pull-requests", "Pull requests"),
}

fun resolvedPanelTab(requested: PanelTab, available: List<PanelTab>): PanelTab? = requested.takeIf { it in available } ?: available.firstOrNull()

/** A panel and a task sheet share their chat's saved identity, as does a highlight; every other target stays backend/thread/worker scoped. */
fun Destination.screenStateKey(): String = wireJson.encodeToString(
    Destination.serializer(),
    when (this) {
        is Destination.Panel, is Destination.Task, is Destination.Chat -> chatRoute()!!
        else -> this
    },
)

@Serializable data class DiffLocation(val path: String, val line: Int, val endLine: Int? = null, val side: String = "after", val versions: ChangeVersionPair? = null, val commitHash: String? = null)

/** Shared screen seam: all feature workers receive this; reuse backend.client for every request/event. */
data class ProjectScreenContext(
    val repository: HarnessRepository,
    val backend: BackendSession,
    val route: Destination.Chat,
    val navigate: (Destination) -> Unit,
    /** Resolved visible tablet panel, never the stale initial tab. Null for phone overlays. */
    val activePanel: PanelTab? = null,
    /** Where the chat should scroll to once, from the destination; [route] never carries it, so it resets no state. */
    val highlight: ChatHighlight? = null,
    val goBack: (() -> Unit)? = null,
    val taskOrigin: String? = null,
    val attentionQuestionId: String? = null,
    val replaceFiles: ((Destination.Files, Destination.Files) -> Unit)? = null,
    val replaceCode: ((Destination) -> Unit)? = null,
    val chapterSheet: androidx.compose.runtime.MutableState<Boolean>? = null,
) {
    /** The project's live board, shared by every screen of this backend. */
    val board: ProjectBoard get() = backend.board(route.projectId)
    /** Opens a task's sheet over this chat. */
    fun openTask(taskId: String) = openTask(taskId, attentionQuestionId = null)

    fun openTask(taskId: String, attentionQuestionId: String?) =
        navigate(Destination.Task(route, taskId, fromTaskId = taskOrigin, attentionQuestionId = attentionQuestionId))

    val target get() = ConversationTarget(route.projectId, route.threadId, route.workerId)
}
