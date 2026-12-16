package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.navigation.*
import org.junit.Assert.*
import org.junit.Test

class NavigationPresentationTest {
    @Test fun backgroundNavigationTitleKeepsStableThreadFeatureIdentity() {
        assertEquals("Background jobs", PanelTab.Threads.label)
        assertEquals("threads", PanelTab.Threads.feature)
        assertEquals("Board", PanelTab.Board.label)
        assertEquals("Artifacts", PanelTab.Artifacts.label)
    }
    @Test fun resolvedSelectionRequiresAnAvailableTab() {
        val tabs = listOf(PanelTab.Info, PanelTab.Board, PanelTab.Artifacts)
        assertEquals(PanelTab.Board, resolvedPanelTab(PanelTab.Board, tabs))
        assertNull(resolvedPanelTab(PanelTab.Board, emptyList()))
    }
    @Test fun tabReplacementPreservesBackendThreadAndWorkerIdentity() {
        val route = Destination.Chat("https://test.invalid", "p", "background", "worker")
        val switched = Destination.Panel(route, PanelTab.Board).copy(tab = PanelTab.Artifacts)
        assertEquals(route, switched.chat)
        assertEquals(route.screenStateKey(), switched.screenStateKey())
    }
}
