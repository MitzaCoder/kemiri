package io.github.mitzacoder.kemiri.projects

import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.projects.projectDeletionWords
import io.github.mitzacoder.kemiri.protocol.ProjectsDeletionEvent
import org.junit.Assert.*
import org.junit.Test

class ProjectDeletionsTest {
    private val pending = ProjectsDeletionEvent(projectId = "orchard-1", operationId = "a", name = "Orchard", deadline = "2026-01-01T00:00:10Z", status = "pending")
    private fun after(vararg events: ProjectsDeletionEvent) = events.fold(ProjectDeletions()) { state, event -> state.apply(event) }
    private fun words(state: ProjectDeletions) = state.shown.values.map { projectDeletionWords(it).title }

    @Test fun undoneAndFailedDeletionsKeepTheProject() {
        val undone = after(pending, pending.copy(status = "cancelled"))
        assertTrue(undone.removed.isEmpty())
        assertEquals(listOf("Orchard was kept."), words(undone))
        val failed = after(pending, pending.copy(status = "deleting"), pending.copy(status = "failed", problem = "The disk is full."))
        assertTrue(failed.removed.isEmpty())
        assertEquals("The disk is full.", projectDeletionWords(failed.shown.getValue("orchard-1")).detail)
    }

    @Test fun aDeletedProjectIsGoneAtOnceAndStaysGone() {
        val erasing = after(pending, pending.copy(status = "deleting"), pending.copy(status = "deleted", erasing = true))
        assertEquals(setOf("orchard-1"), erasing.removed)
        assertEquals("Kemiri is still freeing space.", projectDeletionWords(erasing.shown.getValue("orchard-1")).detail)
        val finished = erasing.apply(pending.copy(status = "deleted", erasing = false))
        assertEquals(listOf("Orchard was deleted."), words(finished))
        assertEquals("A late message must not bring it back", finished, finished.apply(pending))
    }

    @Test fun aDismissedNoticeComesBackOnlyForANewProblem() {
        val erasing = pending.copy(status = "deleted", erasing = true)
        val quiet = after(erasing).dismiss(erasing)
        assertTrue(quiet.shown.isEmpty())
        assertTrue(quiet.apply(erasing.copy(erasing = false)).shown.isEmpty())
        val stuck = erasing.copy(problem = "A file is in use.")
        val warned = quiet.apply(stuck)
        assertEquals("A file is in use.", projectDeletionWords(warned.shown.getValue("orchard-1")).detail)
        val dismissed = warned.dismiss(stuck)
        assertTrue("Retries report the same problem again", dismissed.apply(stuck).shown.isEmpty())
        assertEquals(1, dismissed.apply(stuck.copy(problem = "The disk is read-only.")).shown.size)
    }

    @Test fun aLostConnectionDropsOnlyWhatTheComputerSendsAgain() {
        assertTrue(after(pending).disconnected().shown.isEmpty())
        assertTrue(after(pending.copy(status = "deleting")).disconnected().shown.isEmpty())
        val erasing = after(pending.copy(status = "deleted", erasing = true)).disconnected()
        assertTrue(erasing.shown.isEmpty())
        assertEquals(setOf("orchard-1"), erasing.removed)
        assertEquals(1, after(pending.copy(status = "failed")).disconnected().shown.size)
    }

    @Test fun twoProjectsCountDownSideBySide() {
        val other = pending.copy(projectId = "box-2", operationId = "b", name = "Empty box")
        val both = after(pending, other, pending.copy(status = "deleted", erasing = false))
        assertEquals(setOf("orchard-1"), both.removed)
        assertEquals("pending", both.shown.getValue("box-2").status)
    }

    @Test fun problemsAreSaidInPlainWords() {
        assertEquals("This computer needs a newer Kemiri.", projectDeletionProblem(ClientException("unknown_request", "Unknown request projects.delete")))
        assertEquals("Another device is deleting it.", projectDeletionProblem(ClientException("project_busy", "Another device is deleting it.")))
    }
}
