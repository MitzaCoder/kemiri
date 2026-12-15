package io.github.mitzacoder.kemiri.settings

import io.github.mitzacoder.kemiri.features.settings.*
import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test

class StorageBreakdownTest {
    private val totals = StorageTotals(120, 80, 60, 10, 0, 0, 0, 0, 0, 0, 30, 0)
    private val project = ProjectStorageUsage("p", "Bakery", totals.copy(totalBytes = 95, temporaryBytes = 5),
        false, workspaces = emptyList(), largestArtifacts = emptyList(), upgradeCopies = emptyList())
    private val summary = StorageSummary("2026-01-01T00:00:00Z", false, 150, 500, totals, listOf(project))

    @Test fun ignoredFilesAreNotAnotherCategoryAndMixedCostsSplitByProject() {
        val kinds = storageKinds(totals)
        assertEquals(listOf(StorageKind.Workspaces, StorageKind.Temporary, StorageKind.Conversations), kinds)
        assertEquals(totals.totalBytes, kinds.sumOf { it.bytes(totals) })
        assertEquals(listOf(95L, 25L), projectShares(summary).map { it.bytes })
        assertEquals(listOf(ProjectShare(null, "Shared on this computer", 25), ProjectShare("p", "Bakery", 5)),
            projectShares(summary, StorageKind.Temporary))
    }

    @Test fun diskSharesUseBinaryUnitsAndNeverDrawImpossibleProportions() {
        assertEquals("0 B", diskSize(0))
        assertEquals("1.5 KiB", diskSize(1536))
        assertEquals("100 GiB", diskSize(100L shl 30))
        assertEquals(DiskGauge(500, 150, 230), diskGauge(summary, 120))
        assertNull(diskGauge(summary.copy(diskTotalBytes = null), 120))
        assertNull(diskGauge(summary, 420)?.other)
    }

    @Test fun finishedNeverPromisesRemovalAndRunningSuppressesAnOldReason() {
        val workspace = WorkspaceUsage("worker:x", "Checkout", "finished", summary.measuredAt, null, summary.measuredAt, 20, null)
        assertEquals("No recent cleanup decision", workspace.cleanupNote())
        val kept = workspace.copy(keepReason = "Unknown landing.")
        assertEquals("Kept: Unknown landing.", kept.cleanupNote())
        assertEquals("Running", kept.copy(state = "running").cleanupNote())
    }
}
