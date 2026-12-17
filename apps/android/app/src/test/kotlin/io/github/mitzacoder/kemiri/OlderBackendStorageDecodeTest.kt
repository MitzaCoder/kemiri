package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.features.settings.storageStateLabel
import io.github.mitzacoder.kemiri.protocol.ProjectsStorageResponse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A backend from before `StorageItem.reason` existed leaves the field out; the Storage screen must still open. */
class OlderBackendStorageDecodeTest {
    private fun listing(item: String) =
        """{"type":"projects.storage","id":"1","totalBytes":10,"items":[$item],"measuredAt":"2026-01-01T00:00:00.000Z"}"""

    private val base = """"id":"worker:main/w1","kind":"worker","label":"Fix","path":"/data/w1","bytes":10,"removable":%s,"updatedAt":"2026-01-01T00:00:00.000Z""""

    @Test fun anItemWithoutAReasonDecodes() {
        val decoded = wireJson.decodeFromString(ProjectsStorageResponse.serializer(), listing("{" + base.format("false") + "}"))
        assertNull(decoded.items.single().reason)
        assertEquals("Kept", storageStateLabel(decoded.items.single()))
    }

    @Test fun anItemWithANullOrAGivenReasonStillDecodes() {
        val none = wireJson.decodeFromString(ProjectsStorageResponse.serializer(), listing("{" + base.format("true") + ""","reason":null}"""))
        assertEquals("finished", storageStateLabel(none.items.single()))
        val kept = wireJson.decodeFromString(ProjectsStorageResponse.serializer(), listing("{" + base.format("false") + ""","reason":"Its task is not closed."}"""))
        assertEquals("Its task is not closed.", storageStateLabel(kept.items.single()))
    }
}
