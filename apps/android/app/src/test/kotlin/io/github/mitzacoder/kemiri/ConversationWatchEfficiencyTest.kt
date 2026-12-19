package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.protocol.EntryRecord
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.*
import org.junit.Assert.*
import org.junit.Test

class ConversationWatchEfficiencyTest {
    private fun legacyMerge(older: List<EntryRecord>, incoming: List<EntryRecord>): List<EntryRecord> =
        (older.associateBy { it.id } + incoming.associateBy { it.id }).values.sortedBy { it.id }

    private fun entry(id: Long, text: String = "msg $id") = EntryRecord(
        id = id,
        conversationId = 1,
        kind = if (id % 2 == 0L) "pi.assistant" else "pi.user",
        model = listOf(buildJsonObject { put("role", if (id % 2 == 0L) "assistant" else "user"); put("content", text) }),
    )

    @Test fun streamingDocsUpdatesReuseEntriesListWithoutReSorting() = runBlocking {
        val sockets = CopyOnWriteArrayList<WebSocket>()
        val server = MockWebServer()
        fun entryJson(id: Long) = """{"id":$id,"conversationId":1,"kind":"${if (id % 2 == 0L) "pi.assistant" else "pi.user"}","model":[{"role":"${if (id % 2 == 0L) "assistant" else "user"}","content":"message $id"}]}"""
        val windowEntries = (401L..500L).joinToString(",") { entryJson(it) }
        val earlierEntries = (1L..400L).joinToString(",") { entryJson(it) }
        server.enqueue(MockResponse.Builder().webSocketUpgrade(object : MockServerWebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { sockets.add(webSocket) }
            override fun onMessage(ws: WebSocket, text: String) {
                val req = wireJson.parseToJsonElement(text).jsonObject
                val id = req.getValue("id").jsonPrimitive.content
                when (req.getValue("type").jsonPrimitive.content) {
                    "hello" -> ws.send("""{"type":"hello","id":"$id","protocolVersion":1,"server":{"name":"stub","version":"1"},"features":["conversation"]}""")
                    "conversation.watch" -> ws.send("""{"type":"conversation.watch","id":"$id","watchId":"w1","conversationId":1,"view":{"conversation":{"id":1},"entries":[$windowEntries],"before":400,"docs":{"pi.live":{"generation":{"message":{"role":"assistant","content":[{"type":"text","text":"start"}]}}}}}}""")
                    "conversation.page" -> ws.send("""{"type":"conversation.page","id":"$id","entries":[$earlierEntries]}""")
                    "conversation.unwatch" -> ws.send("""{"type":"conversation.unwatch","id":"$id","watchId":"w1"}""")
                }
            }
        }).build())
        server.start()
        val http = OkHttpClient()
        val client = HarnessClient(BackendConfig("test", server.url("/").toString().trimEnd('/')), http)
        try {
            client.connect()
            withTimeout(10_000) { client.state.first { it.status == ConnectionStatus.Ready } }
            val watch = ConversationWatch(client, ConversationTarget("p"))
            try {
                withTimeout(10_000) { watch.state.first { it.status == WatchStatus.Live && it.entries.size == 100 } }
                assertTrue(watch.loadEarlier(400))
                assertEquals(500, watch.state.value.entries.size)
                val entriesBeforeStreaming = watch.state.value.entries
                val viewEntriesBeforeStreaming = watch.state.value.view!!.entries
                val ws = sockets.first()
                var entriesListAllocations = 0
                var lastEntriesRef = entriesBeforeStreaming
                val frames = 120
                val collector = launch {
                    watch.state.collect { s ->
                        if (s.entries !== lastEntriesRef) {
                            entriesListAllocations++
                            lastEntriesRef = s.entries
                        }
                    }
                }
                val startNs = System.nanoTime()
                for (i in 1..frames) {
                    ws.send("""{"type":"conversation.view","watchId":"w1","ops":[["a",["docs","pi.live","generation","message","content",0,"text"]," tok$i"]]}""")
                }
                val finalState = withTimeout(10_000) {
                    watch.state.first {
                        val txt = it.view?.docs?.get("pi.live")?.jsonObject?.get("generation")?.jsonObject?.get("message")?.jsonObject?.get("content")?.jsonArray?.get(0)?.jsonObject?.get("text")?.jsonPrimitive?.content.orEmpty()
                        txt.endsWith(" tok$frames")
                    }
                }
                val elapsedMs = (System.nanoTime() - startNs) / 1_000_000L
                collector.cancel()
                println("BENCH ConversationWatch $frames streaming frames over 500 entries: elapsedMs=$elapsedMs entriesListAllocations=$entriesListAllocations sameEntriesRef=${finalState.entries === entriesBeforeStreaming} sameViewEntriesRef=${finalState.view?.entries === viewEntriesBeforeStreaming}")
                assertSame("Docs-only streaming frames must reuse the retained entries list", entriesBeforeStreaming, finalState.entries)
                assertSame("Docs-only streaming frames must reuse view.entries without re-decoding", viewEntriesBeforeStreaming, finalState.view?.entries)
                assertEquals(0, entriesListAllocations)
            } finally { watch.close() }
        } finally {
            client.close(); server.close()
            http.dispatcher.executorService.shutdownNow(); http.connectionPool.evictAll()
        }
    }

    @Test fun mergeEntriesMatchesLegacySemanticsAndAvoidsReallocationOnIdenticalWindow() {
        val base = (101L..2100L).map { entry(it) }
        val earlier = (1L..100L).map { entry(it) }
        val tailAppend = (2101L..2110L).map { entry(it) }
        val overlappingUpdate = (2001L..2100L).map { if (it == 2050L) entry(it, "updated") else entry(it) } + entry(2101L)
        val identicalSlice = base.subList(1900, 2000)
        val unsortedWithDupes = listOf(entry(2105L, "v1"), entry(150L, "edited"), entry(2105L, "v2"), entry(50L))

        assertEquals(legacyMerge(base, earlier), mergeEntries(base, earlier))
        assertEquals(legacyMerge(base, tailAppend), mergeEntries(base, tailAppend))
        assertEquals(legacyMerge(base, overlappingUpdate), mergeEntries(base, overlappingUpdate))
        assertEquals(legacyMerge(base, unsortedWithDupes), mergeEntries(base, unsortedWithDupes))
        assertSame("Identical incoming window must return existing list without allocation", base, mergeEntries(base, identicalSlice))
        assertSame("Empty incoming list must return existing list", base, mergeEntries(base, emptyList()))

        // Measure 50 overlapping window updates over 2,000 retained entries.
        val legacyStart = System.nanoTime()
        var legacyList = base
        for (i in 1..50) {
            val nextId = 2100L + i
            legacyList = legacyMerge(legacyList, legacyList.takeLast(99) + entry(nextId))
        }
        val legacyMs = (System.nanoTime() - legacyStart) / 1_000_000L

        val fastStart = System.nanoTime()
        var fastList = base
        for (i in 1..50) {
            val nextId = 2100L + i
            fastList = mergeEntries(fastList, fastList.takeLast(99) + entry(nextId))
        }
        val fastMs = (System.nanoTime() - fastStart) / 1_000_000L
        assertEquals(legacyList, fastList)
        println("BENCH mergeEntries 50 window updates over 2000 entries: legacyMs=$legacyMs fastMs=$fastMs")
    }
}
