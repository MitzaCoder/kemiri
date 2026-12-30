package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.chat.ParkedChats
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

class ParkedChatsTest {
    private val target = ConversationTarget("p")

    @Test fun returningShowsTheKeptTranscriptAndAsksOnlyForNewerEntries() = runBlocking<Unit> {
        ChatServer().use { server ->
            val chats = ParkedChats()
            val shown = chats.take(target) { ConversationWatch(server.client, target) }
            server.answer(1..3)
            withTimeout(3_000) { shown.watch.state.first { it.status == WatchStatus.Live } }

            chats.park(target, shown)
            server.await("conversation.unwatch", 1)
            assertEquals(listOf(1L, 2L, 3L), shown.watch.state.value.entries.map { it.id })

            val back = chats.take(target) { error("The parked chat must be reused") }
            assertSame(shown, back)
            val request = server.await("conversation.watch", 2)
            assertEquals(3L, request.getValue("from").jsonPrimitive.long)
            // The server has not answered yet, and the transcript is already there without a reconnecting banner.
            assertEquals(WatchStatus.Resuming, back.watch.state.value.status)
            assertEquals(listOf(1L, 2L, 3L), back.watch.state.value.entries.map { it.id })

            server.answer(3..5)
            val live = withTimeout(3_000) { back.watch.state.first { it.status == WatchStatus.Live } }
            assertEquals(listOf(1L, 2L, 3L, 4L, 5L), live.entries.map { it.id })
            chats.close()
        }
    }

    @Test fun anAbsenceLongerThanTheWindowLeavesNoHiddenGap() = runBlocking<Unit> {
        ChatServer().use { server ->
            val chats = ParkedChats()
            val shown = chats.take(target) { ConversationWatch(server.client, target) }
            server.answer(1..3)
            withTimeout(3_000) { shown.watch.state.first { it.status == WatchStatus.Live } }
            chats.park(target, shown)
            server.await("conversation.unwatch", 1)
            chats.take(target) { error("The parked chat must be reused") }
            server.await("conversation.watch", 2)
            server.answer(200..202, before = 199)
            val live = withTimeout(3_000) { shown.watch.state.first { it.status == WatchStatus.Live } }
            assertEquals(listOf(200L, 201L, 202L), live.entries.map { it.id })
            assertTrue("The skipped entries can still be paged in", live.canLoadEarlier)
            chats.close()
        }
    }

    @Test fun theOldestParkedChatAndDeletedOnesAreClosed() = runBlocking<Unit> {
        ChatServer().use { server ->
            val chats = ParkedChats(limit = 2)
            val kept = listOf("a", "b", "c").associateWith { id ->
                val chat = ConversationTarget("p", id)
                chats.take(chat) { ConversationWatch(server.client, chat) }
            }
            for ((id, chat) in kept) chats.park(ConversationTarget("p", id), chat)
            suspend fun stopped(id: String) = withTimeout(3_000) { kept.getValue(id).watch.state.first { it.status == WatchStatus.Stopped } }
            stopped("a")
            chats.forget("p", listOf("b"))
            stopped("b")
            assertNotEquals(WatchStatus.Stopped, kept.getValue("c").watch.state.value.status)
            chats.forgetProject("another")
            assertNotEquals(WatchStatus.Stopped, kept.getValue("c").watch.state.value.status)
            chats.forgetProject("p")
            stopped("c")
            chats.close()
        }
    }

    /** Answers `conversation.watch` only when the test says so. */
    private class ChatServer : Closeable {
        private val requests = CopyOnWriteArrayList<JsonObject>()
        private val server = MockWebServer()
        @Volatile private var socket: WebSocket? = null
        private var answered = 0
        val client: HarnessClient

        init {
            server.enqueue(MockResponse.Builder().webSocketUpgrade(object : MockServerWebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) {
                    socket = webSocket
                    val request = wireJson.parseToJsonElement(text).jsonObject
                    requests.add(request)
                    when (request.getValue("type").jsonPrimitive.content) {
                        "hello" -> reply(request, """"protocolVersion":1,"server":{"name":"stub","version":"1"},"features":["conversation","threads"]""")
                        "conversation.unwatch" -> reply(request, """"watchId":${request.getValue("watchId")}""")
                    }
                }
            }).build())
            server.start()
            client = HarnessClient(BackendConfig("test", server.url("/").toString()))
            client.connect()
            runBlocking { withTimeout(3_000) { client.state.first { it.status == ConnectionStatus.Ready } } }
        }

        private fun reply(request: JsonObject, fields: String) {
            socket!!.send("""{"type":${request.getValue("type")},"id":${request.getValue("id")},$fields}""")
        }

        suspend fun await(type: String, count: Int): JsonObject = withTimeout(3_000) {
            fun matching() = requests.filter { it.getValue("type").jsonPrimitive.content == type }
            while (matching().size < count) delay(5)
            matching()[count - 1]
        }

        suspend fun answer(ids: IntRange, before: Int? = null) {
            val request = await("conversation.watch", ++answered)
            val entries = ids.joinToString(",") { """{"id":$it,"conversationId":1,"kind":"pi.user"}""" }
            reply(request, """"watchId":"w$answered","conversationId":1,"view":{"conversation":{"id":1},"entries":[$entries],"before":$before,"docs":{}}""")
        }

        override fun close() { client.close(); server.close() }
    }
}
