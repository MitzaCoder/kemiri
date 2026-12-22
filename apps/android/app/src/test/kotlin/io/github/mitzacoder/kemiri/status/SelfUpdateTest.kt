package io.github.mitzacoder.kemiri.status

import io.github.mitzacoder.kemiri.features.status.rolledBackCardText
import io.github.mitzacoder.kemiri.features.status.selfUpdateInProgress
import io.github.mitzacoder.kemiri.protocol.ServerStatus
import io.github.mitzacoder.kemiri.protocol.ServerUpdateRequest
import io.github.mitzacoder.kemiri.data.wireJson
import kotlinx.serialization.encodeToString
import org.junit.Assert.*
import org.junit.Test

class SelfUpdateTest {
    @Test fun activeAndTerminalPhases() {
        listOf("preparing", "waiting", "restarting", "checking").forEach { assertTrue(selfUpdateInProgress(it)) }
        listOf(null, "idle", "cancelled", "failed", "rolled_back", "succeeded").forEach { assertFalse(selfUpdateInProgress(it)) }
    }
    @Test fun requestsCarryTheConfirmedVersionNotAUrl() {
        val encoded = wireJson.encodeToString(ServerUpdateRequest(id = "test", action = "force", version = "v0.1.0-pilot.3"))
        assertTrue(encoded.contains("server.update"))
        assertTrue(encoded.contains("v0.1.0-pilot.3"))
        assertFalse(encoded.contains("releaseBase"))
    }
    private fun card(message: String) = rolledBackCardText(message, "v0.1.0-pilot.11", "v0.1.0-pilot.12")
    @Test fun rolledBackCardShowsWhatTheSupervisorSaysHappenedToTheData() {
        listOf(
            "v0.1.0-pilot.12 didn’t work. Kemiri returned to v0.1.0-pilot.11, the last working version. Your data is safe.",
            "v0.1.0-pilot.12 didn’t work. Kemiri returned to v0.1.0-pilot.11 and restored the backups. It was set aside in this folder: /sample/quarantine",
            "v0.1.0-pilot.12 didn’t work. Kemiri returned to v0.1.0-pilot.11 and left your data as it was.",
            "Not enough free disk space to update. Free some space, then update again.",
        ).forEach { assertEquals(it, card(it)) }
    }
    @Test fun rolledBackCardClaimsNothingAboutDataAfterAnOlderSupervisor() {
        val neutral = "v0.1.0-pilot.12 didn’t work. Kemiri returned to v0.1.0-pilot.11, the last working version."
        assertEquals(neutral, card("Update failed, rolled back: supervisor interrupted during restart"))
        assertEquals(neutral, card(""))
    }
}
