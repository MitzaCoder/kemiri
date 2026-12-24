package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.coordinators.*
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.*
import org.junit.Test

class ChatWorkTest {
    private val studio = wireJson.decodeFromString<ThreadSummary>("""{
        "id":"studio","title":"Studio","status":"idle","main":false,"kind":"coordinator","startedBy":"main",
        "scheduleId":null,"conversationId":42,"model":null,"thinkingLevel":null,"onFinish":"record",
        "runningWorkers":0,"ownedTasks":[],"openQuestions":0,"current":null,"summary":null,"failure":null,
        "createdAt":"2026-11-17T09:00:00Z","updatedAt":"2026-11-17T09:00:00Z","finishedAt":null,"archived":false,
        "openTasks":0,"work":"direct"}""")

    @Test fun onlyAnAdvertisedCoordinatorGetsTheChoice() {
        fun computer(vararg features: String) = ConnectionState(hello = HelloResponse(id = "hello",
            server = HelloResponseServer("Example", "1"), features = features.toList()))
        val current = computer("coordinators", "chat-work")
        assertSame(studio, current.chatWork(studio))
        assertNotNull(current.chatWork(studio.copy(main = true, kind = null, work = null)))
        assertNull(current.chatWork(studio.copy(kind = "job")))
        assertNull(current.chatWork(studio.copy(archived = true)))
        assertNull(computer("coordinators").chatWork(studio))
        assertNull(ConnectionState().chatWork(studio))
    }

    @Test fun firstRequestIncludesTheChoiceOnlyOnSupportingComputers() {
        fun create(supported: Boolean, direct: Boolean) = createCoordinatorRequest("project", "Studio", "Kites", emptyList(),
            "#2468ac", null, supported, direct)
        val direct = create(true, true)
        assertEquals("direct", direct.work)
        assertEquals("delegated", create(true, false).work)
        assertNotEquals(direct, create(true, false)) // distinct retry keys
        for (choice in listOf(true, false)) {
            val wire = wireJson.encodeToJsonElement(ThreadsCreateRequest.serializer(), create(false, choice)).jsonObject
            assertFalse("work" in wire)
        }
    }

    @Test fun editsDoNotOverwriteAnUnchangedChoice() {
        assertNull(workField(true, true, studio))
        assertNull(workField(true, false, studio.copy(work = null)))
        assertNull(workField(false, false, studio))
        assertEquals("delegated", workField(true, false, studio))
        assertEquals("direct", workField(true, true, studio.copy(work = "delegated")))
    }

    @Test fun aRefusalIsShownVerbatimAndDisconnectedChoicesAreNeverSent() = runBlocking {
        val refusal = "1 worker still belongs to General. It can switch when it is finished and released."
        assertEquals(refusal, saveWork(ConnectionStatus.Ready) { throw ClientException("busy", refusal) })
        var sent = 0
        for (status in ConnectionStatus.entries.filterNot { it == ConnectionStatus.Ready }) {
            assertEquals(WORK_OFFLINE, saveWork(status) { sent++ })
        }
        assertEquals(0, sent)
        assertNull(saveWork(ConnectionStatus.Ready) { sent++ })
        assertEquals(1, sent)
    }

    @Test fun quietLineKeepsCountsAndShowsWhoBuildsOnlyWhenSupported() {
        val model = WorkerModel("example", "Model A")
        fun line(row: ThreadSummary) = coordinatorQuietLine(row, builder = builderLabel(row, model, emptyList()))
        val delegated = studio.copy(work = "delegated")
        assertEquals("All clear", coordinatorQuietLine(studio))
        assertEquals("All clear · Model A builds", line(delegated))
        assertEquals("2 open · Model B builds", line(delegated.copy(openTasks = 2, workerModel = model.copy(modelId = "Model B"))))
        assertEquals("Workers", builderLabel(delegated, null, emptyList()))
        assertEquals("1 to review · Builds itself", line(studio.copy(attention = ThreadSummaryAttention(0, 0, 0, 1, 0))))
        assertEquals("Builds itself · Working", line(studio.copy(status = "running", state = "working")))
    }
}
