package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.protocol.ThreadsDeletionEvent

/** Per connection. Only one deletion can be in flight in a project. No deleted names are saved. */
internal data class CoordinatorDeletions(
    val active: Map<String, ThreadsDeletionEvent> = emptyMap(),
    val removed: Map<String, Set<String>> = emptyMap(),
    val notice: String? = null,
) {
    fun apply(event: ThreadsDeletionEvent): CoordinatorDeletions {
        val project = event.projectId
        val finished = copy(active = active - project)
        return when (event.status) {
            "pending", "deleting" -> copy(active = active + (project to event))
            "deleted" -> finished.copy(
                removed = removed + (project to (removed[project].orEmpty() + event.threadIds)),
                notice = if (event.cleanupPending == true) "Deleted. The backend still has files to clean up." else notice,
            )
            "failed" -> finished.copy(notice = "Coordinator deletion failed. Check Manage coordinators.")
            else -> finished
        }
    }
}
