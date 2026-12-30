package io.github.mitzacoder.kemiri.data

import android.content.SharedPreferences
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive

/**
 * Projects of one computer whose data this device must let go of. [matches] may only be true for a project that computer
 * said is deleted or left out of a list it just sent, never because the computer is away.
 */
internal class GoneProjects(
    val backendKey: String,
    /** The ones known by ID, for data that does not say which computer it belongs to. */
    val ids: Set<String>,
    val matches: (projectId: String) -> Boolean,
) {
    fun matches(backendKey: String?, projectId: String?) = backendKey == this.backendKey && projectId != null && matches(projectId)

    /** For a key written as computer, project and the rest, such as `https://host|project|main`. */
    fun matchesKey(key: String, separator: Char = '|'): Boolean {
        val prefix = backendKey + separator
        return key.startsWith(prefix) && matches(key.substring(prefix.length).substringBefore(separator))
    }

    /** For a key written as a JSON list that starts with computer and project. */
    fun matchesJsonKey(key: String): Boolean {
        val parts = runCatching { wireJson.parseToJsonElement(key) as? JsonArray }.getOrNull() ?: return false
        fun part(index: Int) = (parts.getOrNull(index) as? JsonPrimitive)?.takeIf { it.isString }?.content
        return matches(part(0), part(1))
    }
}

internal fun SharedPreferences.removeKeys(matches: (String) -> Boolean) {
    val found = all.keys.filter(matches)
    if (found.isNotEmpty()) edit().apply { found.forEach(::remove) }.apply()
}

private fun <T> Map<String, Map<String, T>>.without(gone: GoneProjects): Map<String, Map<String, T>> {
    val projects = this[gone.backendKey] ?: return this
    val left = projects.filterKeys { !gone.matches(it) }
    return if (left.size == projects.size) this else if (left.isEmpty()) this - gone.backendKey else this + (gone.backendKey to left)
}

/** Everything in the settings that is kept per project. The other settings stay. */
internal fun DeviceSettings.without(gone: GoneProjects): DeviceSettings = copy(
    seenReplies = seenReplies.without(gone),
    projectTasksView = projectTasksView.without(gone),
    projectGraphMode = projectGraphMode.without(gone),
    projectBubbleCamera = projectBubbleCamera.without(gone),
    taskFamilyExpansion = taskFamilyExpansion.without(gone),
    lastOpenedProject = lastOpenedProject?.takeUnless { gone.matches(it.backendKey, it.projectId) },
    notifications = notifications.copy(
        timedProjectMutes = notifications.timedProjectMutes.without(gone),
        mutedProjects = notifications.mutedProjects.mapValues { (backend, projects) -> projects.filterNot { gone.matches(backend, it) } }.filterValues { it.isNotEmpty() },
    ),
)

/** The projects of one computer that the settings mention. */
internal fun DeviceSettings.projectsOf(backendKey: String): Set<String> = buildSet {
    for (kept in listOf(seenReplies, projectTasksView, projectGraphMode, projectBubbleCamera, taskFamilyExpansion, notifications.timedProjectMutes)) addAll(kept[backendKey]?.keys.orEmpty())
    addAll(notifications.mutedProjects[backendKey].orEmpty())
    lastOpenedProject?.takeIf { it.backendKey == backendKey }?.let { add(it.projectId) }
}
