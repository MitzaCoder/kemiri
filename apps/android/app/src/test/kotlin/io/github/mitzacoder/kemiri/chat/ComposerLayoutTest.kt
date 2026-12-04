package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.features.chat.*
import kotlinx.serialization.json.*
import java.io.File
import org.junit.Assert.*
import org.junit.Test

class ComposerLayoutTest {
    @Test fun bothNamesFitOnAnOrdinaryPhone() {
        val layout = composerControlLayout(280f, 150f, 102f)
        assertTrue(layout.workerShowsLabel)
        assertEquals(150f, layout.coordinator)
        assertEquals(102f, layout.worker)
    }
    @Test fun narrowPhonesAndLargeFontsRetainTheWorkerTarget() {
        for (available in listOf(224f, 315f)) {
            val layout = composerControlLayout(available, 320f, 190f)
            assertFalse(layout.workerShowsLabel)
            assertEquals(48f, layout.worker)
            assertEquals(available - 48f, layout.coordinator)
        }
    }
    @Test fun tabletChipsStayAtTheirMeasuredWidths() {
        val layout = composerControlLayout(860f, 150f, 102f)
        assertTrue(layout.workerShowsLabel)
        assertEquals(252f, layout.coordinator + layout.worker)
    }
    @Test fun absentWorkerTakesNoSpace() {
        assertEquals(ComposerControlLayout(150f, 0f, false), composerControlLayout(224f, 150f, null))
    }
    @Test fun longNamesKeepFullAccessibleNameProviderAndEffort() {
        val name = "A very long provider model name that must never widen a chip beyond its assigned column"
        val label = composerControlDescription(name,"provider","model-version-123",true,"high")
        assertTrue(label.contains(name)); assertTrue(label.contains("provider/model-version-123")); assertTrue(label.contains("thinking: high"))
        assertEquals("Worker model: default; using defaults; thinking: high",composerControlDescription("default",null,null,true,"high"))
    }
    @Test fun sharedProviderPrefixVectors() {
        val file = generateSequence(File(System.getProperty("user.dir"))) { it.parentFile }
            .map { it.resolve("packages/protocol/test-vectors/short-model-names.json") }.first { it.isFile }
        for (vector in Json.parseToJsonElement(file.readText()).jsonArray) {
            val row = vector.jsonObject
            assertEquals(row.getValue("short").jsonPrimitive.content,
                shortenSharedModelName(row.getValue("name").jsonPrimitive.content, row.getValue("providerNames").jsonArray.map { it.jsonPrimitive.content }))
        }
    }
    @Test fun viewportAnchorOnlyUpdatesOnResize() {
        val anchor = TranscriptViewportAnchor()
        assertFalse(anchor.resized(800))
        assertTrue(anchor.resized(780))
        assertFalse(anchor.resized(780))
        assertTrue(anchor.resized(800))
    }
}
