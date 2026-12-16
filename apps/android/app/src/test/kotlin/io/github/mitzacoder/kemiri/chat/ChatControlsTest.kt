package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.data.wireJson
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ChatControlsTest {
    @Test fun workerDefaultsCannotBeEditedBeforeSnapshotOrWhileSaving() {
        assertFalse(workerDefaultsEditable(loaded = false,ready = true,saving = false))
        assertFalse(workerDefaultsEditable(loaded = true,ready = false,saving = false))
        assertFalse(workerDefaultsEditable(loaded = true,ready = true,saving = true))
        assertTrue(workerDefaultsEditable(loaded = true,ready = true,saving = false))
    }
    @Test fun resettingWorkerOverrideEncodesBothRequiredNulls() {
        val request = WorkersDefaultsSetRequest(projectId = "project",defaults = WorkerDefaults(null,null))
        val defaults = wireJson.encodeToJsonElement(WorkersDefaultsSetRequest.serializer(),request).jsonObject.getValue("defaults").jsonObject
        assertEquals(JsonNull,defaults.getValue("model"))
        assertEquals(JsonNull,defaults.getValue("thinkingLevel"))
    }
    @Test fun coordinatorResetSendsExplicitNullsAndEffortResetPreservesModel() {
        assertEquals(setOf("coordinatorModel","coordinatorThinkingLevel"),coordinatorResetFields(null,null))
        assertEquals(setOf("coordinatorThinkingLevel"),coordinatorResetFields(ModelRef("p","m"),null))
        assertTrue(coordinatorResetFields(ModelRef("p","m"),"high").isEmpty())
    }
}
