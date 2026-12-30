package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test

class TaskTimelineGroupsTest {
    @Test fun emptyGroupsRemainDistinctFromAbsentGroupsOnWire() {
        val json = io.github.mitzacoder.kemiri.data.wireJson
        val flat = json.decodeFromString(BoardTaskTimelineResponse.serializer(), """{"type":"board.task.timeline","id":"r","projectId":"p","taskId":"T1","entries":[],"feedback":[]}""")
        assertNull(flat.groups)
        val empty = json.decodeFromString(BoardTaskTimelineResponse.serializer(), """{"type":"board.task.timeline","id":"r","projectId":"p","taskId":"T1","entries":[],"feedback":[],"groups":[],"timelineRevision":7}""")
        assertEquals(emptyList<BoardTimelineGroup>(), empty.groups)
        assertEquals(7L, empty.timelineRevision)
    }
}
