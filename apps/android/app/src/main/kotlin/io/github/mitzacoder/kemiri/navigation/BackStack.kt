package io.github.mitzacoder.kemiri.navigation

import io.github.mitzacoder.kemiri.data.ProjectLocation
import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.features.settings.ComputerSection
import io.github.mitzacoder.kemiri.features.settings.computerPage
import io.github.mitzacoder.kemiri.features.settings.GeneralPage
import io.github.mitzacoder.kemiri.features.settings.GeneralSection
import io.github.mitzacoder.kemiri.features.settings.ProjectSection
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException

/** A removed destination anywhere in the saved visit invalidates its stack and settings indices. */
internal fun restoreBackStack(saved: String): BackStack = try {
    wireJson.decodeFromString(BackStack.serializer(), saved)
} catch (_: SerializationException) {
    BackStack()
}

/** A visit includes cross-tree settings detours, but never stores form fields or credentials. */
@Serializable
data class SettingsVisit(val originIndex: Int?, val fallback: Destination, val projectContext: ProjectLocation? = null)

/** Width-independent navigation. Persist this whole value, not just the visible destination. */
@Serializable
data class BackStack(
    val entries: List<Destination> = listOf(Destination.Home),
    val settingsVisit: SettingsVisit? = null,
) {
    init { require(entries.isNotEmpty()) }
    val current: Destination get() = entries.last()
    val canGoBack: Boolean get() = entries.size > 1

    fun push(child: Destination): BackStack {
        if (child == current) return this
        val visit = if (child.isSettings()) settingsVisit ?: if (current.isSettings()) {
            SettingsVisit(null, current.settingsFallback())
        } else SettingsVisit(entries.lastIndex, child.settingsFallback()) else null
        return capped(withFileFolder(entries, child) + child, visit?.withProject(child, current))
    }

    /** Bind an older notification once, never a normal sheet or a notification with an explicit sender. */
    fun resolveNotificationOwner(coordinatorId: String): BackStack {
        val parent = entries.getOrNull(entries.lastIndex - 1) as? Destination.Chat ?: return this
        val chat = parent.copy(threadId = coordinatorId.takeUnless { it == io.github.mitzacoder.kemiri.protocol.MAIN_THREAD_ID })
        val detail = when (val route = current) {
            is Destination.Task -> if (route.resolveNotificationOwner) route.copy(chat = chat, resolveNotificationOwner = false) else return this
            is Destination.Answers -> if (route.resolveNotificationOwner) route.copy(chat = chat, resolveNotificationOwner = false) else return this
            else -> return this
        }
        return copy(entries = entries.dropLast(2) + chat + detail)
    }

    fun replaceSibling(sibling: Destination): BackStack {
        if (sibling == current) return this
        val visit = if (sibling.isSettings()) settingsVisit ?: SettingsVisit(null, if (current.isSettings()) current.settingsFallback() else sibling.settingsFallback()) else null
        val previous = entries.dropLast(1)
        // Resolving a pinned revision or correcting a code link also corrects its Back folder.
        val currentFile = current as? Destination.Files
        val history = if (currentFile?.path != null && sibling is Destination.Files && sibling.path != null &&
            previous.lastOrNull() == currentFile.folderForFile()) previous.dropLast(1) else previous
        return capped(withFileFolder(history, sibling) + sibling, visit?.withProject(sibling, current))
    }

    /** A tab switch changes the visible code destination, never its Back history. */
    fun replaceCodeTab(destination: Destination): BackStack {
        val previous = entries.dropLast(1)
        val folder = previous.lastOrNull() as? Destination.Files
        val history = if (destination is Destination.Files && destination.path == null && destination.tourId == null &&
            folder?.copy(selectedPath = null) == destination.copy(selectedPath = null)) previous.dropLast(1) else previous
        return copy(entries = history + destination)
    }

    /** Resolve only a newly opened index, never an Up, Back or restored entry. */
    fun withSettingsDefault(split: Boolean): BackStack {
        if (!split) return this
        val section = when (val destination = current) {
            is Destination.Settings -> when {
                destination.page == GeneralPage() -> Destination.Settings(GeneralPage(GeneralSection.Appearance))
                destination.page.backendKey != null && destination.page.activeComputerSection == null && destination.page.unavailableSection == null ->
                    Destination.Settings(computerPage(destination.page.backendKey, ComputerSection.Overview))
                else -> return this
            }
            is Destination.ProjectSettings -> if (destination.section == null && destination.scheduleId == null && destination.unavailableSection == null) {
                destination.copy(section = ProjectSection.entries.first())
            } else return this
            else -> return this
        }
        return replaceSibling(section)
    }

    fun switchSettingsScope(destination: Destination, split: Boolean): BackStack {
        require(current.isSettings() && destination.isSettings())
        return replaceSibling(destination).withSettingsDefault(split)
    }

    /** Old saved visits have no explicit project context. Recover it from their existing entries. */
    fun settingsProjectContext(): ProjectLocation? = current.settingsProject()
        ?: settingsVisit?.projectContext
        ?: entries.dropLast(1).asReversed().firstNotNullOfOrNull { it.settingsProject() }
        ?: settingsVisit?.originIndex?.let(entries::getOrNull)?.chatRoute()?.location()

    fun back(): BackStack = if (canGoBack) trimTo(entries.lastIndex - 1) else this

    fun up(parent: Destination): BackStack {
        val start = if (settingsVisit != null) settingsVisit.originIndex?.plus(1) ?: 0 else entries.lastIndex
        val parentIndex = (entries.lastIndex downTo start).firstOrNull { entries[it] == parent }
        return if (parentIndex != null) trimTo(parentIndex) else replaceSibling(parent)
    }

    fun close(): BackStack {
        val origin = settingsVisit?.originIndex
        return if (origin != null && origin in 0 until entries.lastIndex) trimTo(origin)
        else if (settingsVisit != null) BackStack(listOf(settingsVisit.fallback))
        else copy(entries = entries.dropLast(1) + current.settingsFallback())
    }

    /** Takes every screen of a deleted project out, whether it was open or further back. */
    fun withoutProject(project: ProjectLocation): BackStack {
        val kept = mutableListOf<Destination>()
        var origin: Int? = null
        entries.forEachIndexed { index, entry ->
            if (entry.projectLocation() == project) return@forEachIndexed
            // Two visits to one screen with the project between them become one.
            if (kept.lastOrNull() != entry) kept += entry
            if (index == settingsVisit?.originIndex) origin = kept.lastIndex
        }
        if (kept.size == entries.size && settingsVisit?.projectContext != project && settingsVisit?.fallback?.projectLocation() != project) return this
        if (kept.isEmpty()) return BackStack()
        val visit = settingsVisit?.takeIf { kept.last().isSettings() }?.let {
            SettingsVisit(origin, it.fallback.takeUnless { route -> route.projectLocation() == project } ?: Destination.Home, it.projectContext?.takeUnless { context -> context == project })
        }
        return BackStack(kept, visit)
    }

    private fun withFileFolder(history: List<Destination>, destination: Destination): List<Destination> {
        if (destination !is Destination.Files || destination.path == null || destination.tourId != null) return history
        val folder = destination.folderForFile()
        val last = history.lastOrNull() as? Destination.Files
        return if (last?.copy(selectedPath = null) == folder.copy(selectedPath = null)) history.dropLast(1) + folder
        else history + folder
    }

    private fun trimTo(index: Int): BackStack = copy(
        entries = entries.take(index + 1),
        settingsVisit = settingsVisit?.takeUnless { it.originIndex != null && index <= it.originIndex },
    )

    private fun capped(next: List<Destination>, visit: SettingsVisit?): BackStack {
        val removed = (next.size - 30).coerceAtLeast(0)
        return BackStack(next.takeLast(30), visit?.copy(originIndex = visit.originIndex?.minus(removed)?.takeIf { it >= 0 }))
    }
}

/** The project a screen belongs to; null for the device's and a computer's own screens. */
internal fun Destination.projectLocation(): ProjectLocation? = chatRoute()?.location()
    ?: (this as? Destination.Terminal)?.let { terminal -> terminal.projectId?.let { ProjectLocation(terminal.backendKey, it) } }

private fun Destination.Chat.location() = ProjectLocation(backendKey, projectId)
private fun Destination.settingsProject() = (this as? Destination.ProjectSettings)?.chat?.location()
private fun SettingsVisit.withProject(next: Destination, previous: Destination) =
    copy(projectContext = next.settingsProject() ?: projectContext ?: previous.chatRoute()?.location())

fun Destination.isSettings(): Boolean = this is Destination.Settings || this is Destination.ProjectSettings

private fun Destination.settingsFallback(): Destination = when (this) {
    is Destination.ProjectSettings -> Destination.Chat(chat.backendKey, chat.projectId)
    else -> Destination.Home
}

/** External routes have a deliberate base, never a guessed in-memory origin from another visit. */
fun settingsLinkStack(destination: Destination): BackStack = when (destination) {
    is Destination.ProjectSettings -> BackStack(listOf(Destination.Chat(destination.chat.backendKey, destination.chat.projectId))).push(destination)
    is Destination.Settings -> BackStack().push(destination)
    else -> BackStack().push(destination)
}
