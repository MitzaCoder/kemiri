package io.github.mitzacoder.kemiri.projects

import io.github.mitzacoder.kemiri.MockServerWebSocketListener
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.protocol.*
import java.io.Closeable
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.WebSocket
import org.junit.Assert.*
import org.junit.Test

/** When a computer may make this device drop a project's data, and when it may not. */
class VanishedProjectTest {
    @Test fun onlyAFreshListSaysThatAProjectIsGone() = runBlocking<Unit> {
        Computer(listOf("orchard-1", "box-2")).use { computer ->
            computer.answers = false
            computer.session().use { session ->
                withTimeout(3_000) { session.client.state.first { it.status == ConnectionStatus.Ready } }
                delay(150)
                assertTrue("The list has not arrived", computer.cleared.isEmpty())
                computer.answers = true
                session.refreshProjects()
                val first = computer.cleared(1)
                assertTrue("Stored for a project deleted while the phone was away", first.matches("old-9"))
                assertFalse(first.matches("orchard-1"))

                computer.projects = listOf("box-2")
                computer.drop()
                withTimeout(3_000) { session.projectsLoaded.first { !it } }
                delay(100)
                assertEquals("Being away clears nothing", 1, computer.cleared.size)
                assertFalse(session.projectRemoved("orchard-1"))

                withTimeout(6_000) { session.projectDeletion.deletions.first { "orchard-1" in it.removed } }
                val second = computer.cleared(2)
                assertEquals(setOf("orchard-1"), second.ids)
                assertTrue(second.matches("orchard-1"))
                assertFalse(second.matches("box-2"))
                assertTrue(session.projects.value.map { it.id } == listOf("box-2"))
            }
        }
    }

    @Test fun aComputerThatCannotBeReachedClearsNothing() = runBlocking<Unit> {
        val cleared = CopyOnWriteArrayList<GoneProjects>()
        val config = BackendConfig("away", "http://127.0.0.1:1")
        BackendSession(config, HarnessClient(config), { cleared += it }).use { session ->
            withTimeout(3_000) { session.client.state.first { it.status == ConnectionStatus.Reconnecting } }
            assertTrue(runCatching { session.confirmProjectGone("orchard-1") }.getOrDefault(false).not())
            assertTrue(cleared.isEmpty())
            assertFalse(session.projectRemoved("orchard-1"))
        }
    }

    @Test fun aComputerWithoutTheFeatureWorksAsBefore() = runBlocking<Unit> {
        Computer(listOf("orchard-1"), features = listOf("projects")).use { computer ->
            computer.session().use { session ->
                withTimeout(3_000) { session.projectsLoaded.first { it } }
                computer.projects = emptyList()
                session.refreshProjects()
                assertTrue(session.projects.value.isEmpty())
                assertFalse(session.confirmProjectGone("orchard-1"))
                assertTrue(computer.cleared.isEmpty())
            }
        }
    }

    @Test fun aDeletionTakesTheProjectOffTheListAndClearsIt() = runBlocking<Unit> {
        Computer(listOf("orchard-1", "box-2")).use { computer ->
            computer.session().use { session ->
                withTimeout(3_000) { session.projectsLoaded.first { it } }
                computer.cleared(1)
                val board = session.board("orchard-1")
                val event = ProjectsDeletionEvent(projectId = "orchard-1", operationId = "a", name = "Orchard", deadline = "2026-01-01T00:00:10Z", status = "pending")
                computer.send(event)
                withTimeout(3_000) { session.projectDeletion.deletions.first { it.shown["orchard-1"]?.status == "pending" } }
                assertSame("Nothing goes during Undo", board, session.existingBoard("orchard-1"))
                computer.send(event.copy(status = "deleted", erasing = true))
                assertEquals(setOf("orchard-1"), computer.cleared(2).ids)
                assertEquals(listOf("box-2"), session.projects.value.map { it.id })
                assertNull(session.existingBoard("orchard-1"))
                // A summary that was already on its way must not bring it back.
                computer.send("""{"type":"project.state","project":${summary("orchard-1")}}""")
                computer.send(event.copy(status = "deleted", erasing = false))
                computer.cleared(3)
                assertEquals(listOf("box-2"), session.projects.value.map { it.id })
            }
        }
    }

    @Test fun aProjectAddedDuringTheReadIsNotMissing() = runBlocking<Unit> {
        Computer(listOf("box-2")).use { computer ->
            computer.session().use { session ->
                withTimeout(3_000) { session.projectsLoaded.first { it } }
                computer.answers = false
                val reading = launch { session.refreshProjects() }
                val request = computer.held()
                computer.send("""{"type":"project.state","project":${summary("new-3")}}""")
                withTimeout(3_000) { session.projects.first { list -> list.any { it.id == "new-3" } } }
                computer.reply(request)
                reading.join()
                assertEquals(setOf("box-2", "new-3"), session.projects.value.map { it.id }.toSet())
                assertFalse(session.projectRemoved("new-3"))
            }
        }
    }

    private class Computer(@Volatile var projects: List<String>, private val features: List<String> = listOf("projects", PROJECT_DELETE_FEATURE)) : Closeable {
        val cleared = CopyOnWriteArrayList<GoneProjects>()
        @Volatile var answers = true
        private val waiting = CopyOnWriteArrayList<JsonObject>()
        @Volatile private var socket: WebSocket? = null
        private val server = MockWebServer()

        init {
            repeat(3) { server.enqueue(MockResponse.Builder().webSocketUpgrade(object : MockServerWebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) {
                    socket = webSocket
                    val request = wireJson.parseToJsonElement(text).jsonObject
                    when (request.getValue("type").jsonPrimitive.content) {
                        "hello" -> webSocket.send("""{"type":"hello","id":${request.getValue("id")},"protocolVersion":1,"server":{"name":"stub","version":"1"},"features":[${features.joinToString { "\"$it\"" }}]}""")
                        "projects.list" -> if (answers) reply(request) else waiting += request
                    }
                }
            }).build()) }
            server.start()
        }

        fun session(): BackendSession {
            val config = BackendConfig("test", server.url("/").toString().trimEnd('/'))
            return BackendSession(config, HarnessClient(config, requestTimeoutMs = 2_000), { cleared += it })
        }
        fun reply(request: JsonObject) { socket!!.send("""{"type":"projects.list","id":${request.getValue("id")},"projects":[${projects.joinToString { summary(it) }}]}""") }
        fun send(text: String) { socket!!.send(text) }
        fun send(event: ProjectsDeletionEvent) = send(wireJson.encodeToString(ProjectsDeletionEvent.serializer(), event))
        fun drop() { socket!!.close(1012, "restart") }
        suspend fun held() = withTimeout(3_000) { while (waiting.isEmpty()) delay(5); waiting.last() }
        suspend fun cleared(count: Int) = withTimeout(3_000) { while (cleared.size < count) delay(5); cleared[count - 1] }
        override fun close() { server.close() }
    }

    private companion object {
        fun summary(id: String) = wireJson.encodeToString(ProjectSummary.serializer(), ProjectSummary(id = id, name = id, path = "/x/$id",
            coordinator = WorkerDefaults(null, null), workerModels = emptyList(), checkIns = ProjectCheckIns(false, 10), state = "closed"))
    }
}
