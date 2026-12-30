package io.github.mitzacoder.kemiri.projects

import io.github.mitzacoder.kemiri.features.projects.*
import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test

class ProjectDeletePresentationTest {
    private val nothing = ProjectsDeletePreviewResponseErased(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, false)
    private val idle = ProjectsDeletePreviewResponseRunning(0, 0, 0, 0, 0, 0)
    private fun preview(erased: ProjectsDeletePreviewResponseErased = nothing, workspaces: List<ProjectDeletionWorkspace> = emptyList(), readable: Boolean = true) =
        ProjectsDeletePreviewResponse(id = "1", projectId = "p", name = "Orchard", storeReadable = readable, erased = erased, running = idle, workspaces = workspaces,
            kept = ProjectsDeletePreviewResponseKept("~/code/orchard", true, listOf("Orchard tools", "Press"), 3))
    private fun workspace(label: String, state: String, files: Long? = null, commits: Long? = null) =
        ProjectDeletionWorkspace(kind = "job", label = label, path = "/x/$label", state = state, uncommittedFiles = files, unlandedCommits = commits)

    @Test fun workThatWouldBeLostIsNamedWorstFirst() {
        val rows = lostWork(listOf(workspace("Clean", "clean"), workspace("Notes", "local-files"), workspace("Pressing", "unlanded", commits = 2),
            workspace("Selling", "unchecked"), workspace("Pruning", "uncommitted", 1), workspace("Picking", "uncommitted", 3, 1), workspace("Grafting", "uncommitted")))
        assertEquals(listOf("Picking: 3 files never committed", "Pruning: 1 file never committed", "Grafting: Changes never committed",
            "Selling: Could not be checked, may hold unfinished work", "Notes: Files outside version control"), rows.map { "${it.label}: ${lostText(it)}" })
        assertEquals("3 with changes never committed, 1 that could not be checked and 1 with files outside version control.", lostSummary(rows))
    }

    @Test fun commitsAreAmongWhatStays() {
        val two = listOf(workspace("Pressing", "unlanded", commits = 2), workspace("Picking", "uncommitted", 3, 1))
        assertEquals(listOf("3 commits from Pressing and Picking are not on the main branch. They stay in the repository.",
            "Orchard tools, Press use the same code and are not affected.", "3 shared memory notes, without this project's name.",
            "Its costs, in Studio's Usage under Deleted projects."), keptRows(preview(workspaces = two), "Studio"))
        assertEquals("1 commit from Picking is not on the main branch. It stays in the repository.", unlandedText(two.drop(1)))
        assertEquals("Commits from 4 workspaces are not on the main branch. They stay in the repository.", unlandedText(two + workspace("A", "unlanded") + workspace("B", "unlanded")))
        assertNull(unlandedText(listOf(workspace("Clean", "clean"))))
    }

    @Test fun whatGoesIsCountedWithoutEmptyRows() {
        val erased = nothing.copy(coordinators = 4, jobs = 12, messages = 5, requests = 22, parts = 8, openTasks = 6, artifacts = 1, artifactVersions = 2, bytes = 1_200_000_000)
        assertEquals(listOf("Chats" to "4 coordinators and 12 jobs · 5 messages", "Tasks" to "30 · 6 open", "Artifacts" to "1 file in 2 versions", "On disk" to "1.2 GB"), erasedRows(preview(erased)))
    }

    @Test fun anUnreadableStoreShowsNoZeros() {
        assertEquals(listOf("On disk" to "More than 1.2 GB"), erasedRows(preview(nothing.copy(bytes = 1_200_000_000, sizePartial = true), readable = false)))
    }

    @Test fun runningWorkIsCountedTogether() {
        assertNull(runningText(idle))
        assertEquals("1 app is running and will be stopped.", runningText(idle.copy(apps = 1)))
        assertEquals("3 agents, 1 app and 1 terminal are running and will be stopped.", runningText(ProjectsDeletePreviewResponseRunning(1, 1, 1, 1, 1, 0)))
    }
}
