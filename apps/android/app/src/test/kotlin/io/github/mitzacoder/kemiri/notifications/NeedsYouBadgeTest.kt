package io.github.mitzacoder.kemiri.notifications

import io.github.mitzacoder.kemiri.data.ConnectionState
import io.github.mitzacoder.kemiri.features.notifications.*
import io.github.mitzacoder.kemiri.protocol.*
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class NeedsYouBadgeTest {
    private val at = "2026-01-01T00:00:00Z"
    private val card = NotificationPayload("board_question", "Question", "Paper or tin?", "desk", "bakery", null, null,
        tag = "board-question:bakery:Q1", at = at, key = "old")
    private val attention = ProjectAttention(2, 1, 4, 20, null, 2, 1, 10, null, null, null, null, null,
        stepsTasks = 3, failedCoordinators = 1, laterItems = 5)
    private val project = ProjectSummary(id = "bakery", name = "Bakery", path = "/test",
        coordinator = WorkerDefaults(ModelRef("faux", "faux-1"), null), workerModels = emptyList(),
        checkIns = ProjectCheckIns(true, 10), state = "open", attention = attention)

    @Test fun totalUsesAttentionNotNotificationCountAndExcludesArchives() {
        assertEquals(14L, backendNeedsYouTotal(listOf(project, project.copy(archived = true))))
        assertEquals(15L, backendNeedsYouTotal(listOf(project.copy(state = "failed"))))
        val counts = mapOf("desk" to NeedsYouCountSnapshot(14), "lab" to NeedsYouCountSnapshot(3), "removed" to NeedsYouCountSnapshot(9))
        assertEquals(17, needsYouNotificationTotal(counts, setOf("desk", "lab")))
        assertNull(needsYouNotificationTotal(counts, setOf("unknown")))
        assertEquals(Int.MAX_VALUE, needsYouNotificationTotal(mapOf("desk" to NeedsYouCountSnapshot(Long.MAX_VALUE)), setOf("desk")))
    }

    @Test fun delayedPushCannotRollBackTheCountSnapshot() {
        val newer = NeedsYouCountSnapshot(0, 20)
        assertEquals(newer, acceptNeedsYouCount(newer, 4, 19))
        assertEquals(newer, acceptNeedsYouCount(newer, -1, 30))
        assertEquals(newer, acceptNeedsYouCount(newer, 4, null))
        assertEquals(NeedsYouCountSnapshot(2, 30), acceptNeedsYouCount(newer, 2, 30))
    }

    @Test fun zeroClearsOnlyCountedAttentionOnTheSettledBackend() {
        for (kind in listOf("board_question", "task_review", "task_steps", "worker_failed", "thread_failed", "coordinator_failed")) {
            assertTrue(card.copy(kind = kind).clearedByZeroNeedsYou("desk", 0))
            assertFalse(card.copy(kind = kind).clearedByZeroNeedsYou("desk", 1))
            assertFalse(card.copy(kind = kind).clearedByZeroNeedsYou("lab", 0))
        }
        for (kind in listOf("login_prompt", "test", "disk_low", "reply", "deploy_problem"))
            assertFalse(card.copy(kind = kind).clearedByZeroNeedsYou("desk", 0))
        assertTrue(NotificationAttention.NeedsYou.hasNeedsYouNumber())
        assertTrue(NotificationAttention.Problems.hasNeedsYouNumber())
        assertFalse(NotificationAttention.Replies.hasNeedsYouNumber())
    }

    @Test fun exactResolutionClearsSameInstantButNotAReplacementOrAnotherBackend() {
        val target = NotificationPayloadResolvedItem(card.tag, card.at, card.key)
        val cutoff = mapOf(card.tag to Instant.parse(at))
        assertTrue(matchesAlertResolution("desk", listOf(target), cutoff, card))
        assertFalse(matchesAlertResolution("desk", listOf(target), cutoff, card.copy(key = "new")))
        assertFalse(matchesAlertResolution("desk", listOf(target), mapOf(card.tag to Instant.parse(at).plusSeconds(1)), card.copy(key = "new")))
        assertFalse(matchesAlertResolution("desk", listOf(target), cutoff, card.copy(backendKey = "lab")))
        assertFalse(matchesAlertResolution("desk", emptyList(), cutoff, card))
        assertTrue(matchesAlertResolution("desk", emptyList(), mapOf(card.tag to Instant.parse(at).plusSeconds(1)), card))
    }

    @Test fun badgePreferenceIsOptionalAndOnlySentToCapableBackends() {
        val preferences = NotificationSettings().preferencesFor("desk")
        fun connection(features: List<String>) = ConnectionState(hello = HelloResponse(id = "hello", server = HelloResponseServer("test", "0"), features = features))
        assertNull(preferences.forBackend(connection(emptyList())).needsYouBadge)
        assertEquals(true, preferences.forBackend(connection(listOf("notification-needs-you-badge"))).needsYouBadge)
        assertEquals("2 need you · Bakery", needsYouSubtext("Bakery", 2))
        assertEquals("Bakery", needsYouSubtext("Bakery", 0))
    }
}
