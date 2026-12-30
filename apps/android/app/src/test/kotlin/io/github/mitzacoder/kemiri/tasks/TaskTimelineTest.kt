package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.data.DeviceSettings
import io.github.mitzacoder.kemiri.data.wireJson
import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test

class TaskTimelineTest {
    @Test fun oldPreferencesDefaultToNewestAndToggleChoiceRoundTrips() {
        val defaults = wireJson.decodeFromString(DeviceSettings.serializer(), "{}")
        assertTrue(defaults.timelineNewestFirst)
        val stored = wireJson.encodeToString(DeviceSettings.serializer(), defaults.copy(timelineNewestFirst = false))
        assertFalse(wireJson.decodeFromString(DeviceSettings.serializer(), stored).timelineNewestFirst)
    }
    @Test fun timelineOrderAndProjectGraphViewRoundTripIndependently() {
        val settings = DeviceSettings(
            timelineNewestFirst = false,
            projectTasksView = mapOf("https://backend.example.test" to mapOf("demo" to "graph")),
        )
        val stored = wireJson.encodeToString(DeviceSettings.serializer(), settings)
        val restored = wireJson.decodeFromString(DeviceSettings.serializer(), stored)
        assertFalse(restored.timelineNewestFirst)
        assertEquals("graph", restored.projectTasksView["https://backend.example.test"]?.get("demo"))
        assertEquals(restored.projectTasksView, restored.copy(timelineNewestFirst = true).projectTasksView)
        assertFalse(restored.copy(projectTasksView = emptyMap()).timelineNewestFirst)
    }
    @Test fun groupsCalendarDaysAcrossMidnightAndDaylightSaving() {
        val zone = ZoneId.of("America/New_York")
        val now = Instant.parse("2026-11-03T05:05:00Z").toEpochMilli()
        assertEquals("Today", timelineDay("2026-11-03T05:00:00Z", now, zone))
        assertEquals("Yesterday", timelineDay("2026-11-03T04:59:00Z", now, zone))
        assertNotEquals("Yesterday", timelineDay("2026-11-01T04:00:00Z", now, zone))
    }
}
