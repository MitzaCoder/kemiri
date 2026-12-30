package io.github.mitzacoder.kemiri.features.projects

import io.github.mitzacoder.kemiri.features.status.formatBytes
import io.github.mitzacoder.kemiri.protocol.*
import java.text.NumberFormat

/* The words of the sheet that deletes a project, from its preview. The same as the web's `lib/project-delete.ts`. */

private fun number(n: Long): String = NumberFormat.getIntegerInstance().format(n)
internal fun countOf(n: Long, noun: String) = "${number(n)} $noun" + if (n == 1L) "" else "s"
private fun some(n: Long, noun: String) = if (n > 0) countOf(n, noun) else null
private fun listOfWords(parts: List<String>): String =
    if (parts.size < 2) parts.firstOrNull().orEmpty() else parts.dropLast(1).joinToString(", ") + " and " + parts.last()

/** What goes, without the empty rows. Counts of a store that cannot be read are left out: they would be zeros. */
internal fun erasedRows(preview: ProjectsDeletePreviewResponse): List<Pair<String, String>> = buildList {
    val erased = preview.erased
    fun row(label: String, vararg parts: String?) { parts.filterNotNull().joinToString(" · ").takeIf { it.isNotEmpty() }?.let { add(label to it) } }
    if (preview.storeReadable) {
        val tasks = erased.requests + erased.parts
        row("Chats", listOfWords(listOfNotNull(countOf(erased.coordinators, "coordinator"), some(erased.jobs, "job"), some(erased.workers, "worker"))), some(erased.messages, "message"))
        row("Tasks", tasks.takeIf { it > 0 }?.let(::number), erased.openTasks.takeIf { it > 0 }?.let { "${number(it)} open" })
        row("Answers", erased.answers.takeIf { it > 0 }?.let(::number), some(erased.questions, "question"))
    }
    row("Artifacts", erased.artifacts.takeIf { it > 0 }?.let { "${countOf(it, "file")} in ${countOf(erased.artifactVersions, "version")}" })
    row("Memory", some(erased.memoryNotes, "note"))
    row("Schedules", erased.schedules.takeIf { it > 0 }?.let(::number))
    row("Drafts", erased.drafts.takeIf { it > 0 }?.let(::number))
    row("On disk", (if (erased.sizePartial) "More than " else "") + formatBytes(erased.bytes))
}

private val lossOrder = listOf("uncommitted", "unchecked", "local-files")

/** Work that would be lost, worst first. Commits that are not on the main branch are not lost and not here. */
internal fun lostWork(workspaces: List<ProjectDeletionWorkspace>): List<ProjectDeletionWorkspace> = workspaces.filter { it.state in lossOrder }
    .sortedWith(compareBy<ProjectDeletionWorkspace> { lossOrder.indexOf(it.state) }.thenByDescending { it.uncommittedFiles ?: 0L }.thenBy { it.label })

internal fun lostText(workspace: ProjectDeletionWorkspace): String = when (workspace.state) {
    "uncommitted" -> some(workspace.uncommittedFiles ?: 0L, "file")?.let { "$it never committed" } ?: "Changes never committed"
    "local-files" -> "Files outside version control"
    else -> "Could not be checked, may hold unfinished work"
}

/** A long list in one line, because only its worst rows are open. */
internal fun lostSummary(lost: List<ProjectDeletionWorkspace>): String {
    fun count(state: String, words: String) = lost.count { it.state == state }.takeIf { it > 0 }?.let { "$it $words" }
    return listOfWords(listOfNotNull(count("uncommitted", "with changes never committed"), count("unchecked", "that could not be checked"),
        count("local-files", "with files outside version control"))) + "."
}

/** Workspaces with commits that stay in the repository but are on no main branch yet. */
internal fun unlandedText(workspaces: List<ProjectDeletionWorkspace>): String? {
    val rows = workspaces.filter { it.state == "unlanded" || (it.unlandedCommits ?: 0) > 0 }
    if (rows.isEmpty()) return null
    val known = rows.all { (it.unlandedCommits ?: 0) > 0 }
    val commits = rows.sumOf { it.unlandedCommits ?: 0L }
    val names = if (rows.size > 3) countOf(rows.size.toLong(), "workspace") else listOfWords(rows.map { it.label })
    val one = known && commits == 1L
    return "${if (known) countOf(commits, "commit") else "Commits"} from $names ${if (one) "is" else "are"} not on the main branch. ${if (one) "It stays" else "They stay"} in the repository."
}

/** What is stopped, or null. */
internal fun runningText(running: ProjectsDeletePreviewResponseRunning): String? {
    val agents = running.coordinators + running.jobs + running.workers
    val parts = listOfNotNull(some(agents, "agent"), some(running.apps, "app"), some(running.terminals, "terminal"), some(running.browserTabs, "browser tab"))
    if (parts.isEmpty()) return null
    val one = agents + running.apps + running.terminals + running.browserTabs == 1L
    return "${listOfWords(parts)} ${if (one) "is" else "are"} running and will be stopped."
}

/** What stays, besides the code folder, which has its own place in the sheet. */
internal fun keptRows(preview: ProjectsDeletePreviewResponse, computer: String): List<String> = listOfNotNull(
    unlandedText(preview.workspaces),
    preview.kept.sameFolderProjects.takeIf { it.isNotEmpty() }?.let { "${it.joinToString(", ")} ${if (it.size == 1) "uses the same code and is" else "use the same code and are"} not affected." },
    some(preview.kept.globalNotes, "shared memory note")?.let { "$it, without this project's name." },
    "Its costs, in $computer's Usage under Deleted projects.",
)
