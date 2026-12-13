package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.core.isPermanentWatchError
import io.github.mitzacoder.kemiri.features.apps.ProjectAppsFeed
import io.github.mitzacoder.kemiri.features.settings.McpSession
import io.github.mitzacoder.kemiri.features.status.ServerStatusStore
import io.github.mitzacoder.kemiri.protocol.*
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.*
import kotlinx.coroutines.test.*
import kotlinx.serialization.json.*
import okhttp3.*
import okio.ByteString
import org.junit.Assert.*
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ClientReliabilityTest {
    private class FakeWebSocket(
        private val req: Request,
        val listener: WebSocketListener,
        private val onSendText: (FakeWebSocket, String) -> Unit,
    ) : WebSocket {
        val sentText = CopyOnWriteArrayList<String>()
        @Volatile var closed = false
        @Volatile var closeCode: Int? = null
        @Volatile var closeReason: String? = null

        fun open() {
            val response = Response.Builder()
                .request(req)
                .protocol(Protocol.HTTP_1_1)
                .code(101)
                .message("Switching Protocols")
                .build()
            listener.onOpen(this, response)
        }

        fun deliverText(text: String) {
            listener.onMessage(this, text)
        }

        fun drop(code: Int = 1012, reason: String = "handoff") {
            closed = true
            listener.onClosed(this, code, reason)
        }

        override fun request(): Request = req
        override fun queueSize(): Long = 0
        override fun send(text: String): Boolean {
            if (closed) return false
            sentText.add(text)
            onSendText(this, text)
            return true
        }
        override fun send(bytes: ByteString): Boolean = !closed
        override fun close(code: Int, reason: String?): Boolean {
            closeCode = code
            closeReason = reason
            closed = true
            return true
        }
        override fun cancel() {
            closed = true
        }
    }

    private class FakeTransport(
        private val handler: (socketIndex: Int, socket: FakeWebSocket, req: JsonObject) -> Unit,
    ) : WebSocket.Factory {
        val sockets = CopyOnWriteArrayList<FakeWebSocket>()
        val requests = CopyOnWriteArrayList<Pair<Int, JsonObject>>()

        override fun newWebSocket(request: Request, listener: WebSocketListener): WebSocket {
            val index = sockets.size
            val socket = FakeWebSocket(request, listener) { ws, text ->
                val json = wireJson.parseToJsonElement(text).jsonObject
                requests.add(index to json)
                handler(index, ws, json)
            }
            sockets.add(socket)
            socket.open()
            return socket
        }
    }

    private fun helloFrame(id: String, features: List<String> = listOf("conversation", "mcp-servers", "server-status", "apps")): String =
        """{"type":"hello","id":"$id","protocolVersion":1,"server":{"name":"stub","version":"1"},"features":${features.joinToString(",", "[", "]") { "\"$it\"" }}}"""

    private fun streamingEvent(index: Int): String =
        """{"type":"conversation.view","watchId":"stream-$index","ops":[]}"""

    private fun mcpOAuthChangedEvent(): String =
        """{"type":"mcp.oauth.changed","flow":{"flowId":"f1","serverId":"s1","expiresAt":9999999999.0,"status":"completed"}}"""

    private fun serverStatusFrame(id: String, commit: String): String =
        """{"type":"server.status","id":"$id","status":{"release":{"name":"rel-$commit","commit":"$commit","description":"test","deployedAt":"2026-01-01T00:00:00Z"},"deploy":null,"busy":{"conversations":0,"workers":0},"startedAt":"2026-01-01T00:00:00Z","disks":[]}}"""

    @Test
    fun reentrantCollectorAndBurstDoNotBlockRpcReplies() = runTest {
        val clientDispatcher = StandardTestDispatcher(testScheduler)
        val pendingMcpListIds = mutableListOf<String>()
        val transport = FakeTransport { _, ws, req ->
            val id = req.getValue("id").jsonPrimitive.content
            when (req.getValue("type").jsonPrimitive.content) {
                "hello" -> ws.deliverText(helloFrame(id))
                "mcp.list" -> pendingMcpListIds.add(id)
                "threads.list" -> ws.deliverText("""{"type":"threads.list","id":"$id","threads":[]}""")
            }
        }
        val client = HarnessClient(
            BackendConfig("test", "https://backend.example.test"),
            dispatcher = clientDispatcher,
            requestTimeoutMs = 5_000,
            webSocketFactory = transport,
        )
        val sessionScope = CoroutineScope(SupervisorJob() + clientDispatcher)
        try {
            client.connect()
            runCurrent()
            assertEquals(ConnectionStatus.Ready, client.state.value.status)

            // McpSession subscribes to client.events and triggers reload() on McpOAuthChangedEvent.
            val mcp = McpSession(client, sessionScope)
            runCurrent()

            val socket = transport.sockets.single()
            // 1. Trigger McpSession's event handler so it starts mcp.list RPC.
            socket.deliverText(mcpOAuthChangedEvent())
            runCurrent()
            assertEquals("McpSession should have sent mcp.list", 1, pendingMcpListIds.size)

            // 2. Flood >64 streaming events BEFORE replying to mcp.list.
            repeat(90) { i -> socket.deliverText(streamingEvent(i)) }
            // 3. Now send the mcp.list reply behind the burst.
            socket.deliverText("""{"type":"mcp.list","id":"${pendingMcpListIds.single()}","servers":[],"presets":[]}""")

            // 4. An independent RPC must also succeed without hanging for requestTimeoutMs.
            val independent = async(clientDispatcher) { client.request(ThreadsListRequest(projectId = "p1")) }
            advanceTimeBy(100)
            runCurrent()

            assertTrue("Independent RPC must complete before timeout", independent.isCompleted)
            assertTrue(independent.await().threads.isEmpty())
            assertNull("McpSession reload must not time out", mcp.error.value)
        } finally {
            sessionScope.cancel()
            client.close()
        }
    }

    @Test
    fun stuckEventCollectorCannotBlockRpcReplies() = runTest {
        val clientDispatcher = StandardTestDispatcher(testScheduler)
        val transport = FakeTransport { _, ws, req ->
            val id = req.getValue("id").jsonPrimitive.content
            when (req.getValue("type").jsonPrimitive.content) {
                "hello" -> ws.deliverText(helloFrame(id))
                "threads.list" -> ws.deliverText("""{"type":"threads.list","id":"$id","threads":[]}""")
            }
        }
        val client = HarnessClient(
            BackendConfig("test", "https://backend.example.test"),
            dispatcher = clientDispatcher,
            requestTimeoutMs = 5_000,
            webSocketFactory = transport,
        )
        val stuckGate = CompletableDeferred<Unit>()
        val collectorJob = launch(clientDispatcher) {
            client.events.collect { stuckGate.await() }
        }
        try {
            client.connect()
            runCurrent()
            assertEquals(ConnectionStatus.Ready, client.state.value.status)

            val socket = transport.sockets.single()
            repeat(100) { i -> socket.deliverText(streamingEvent(i)) }
            runCurrent()

            val rpc = async(clientDispatcher) { client.request(ThreadsListRequest(projectId = "p1")) }
            advanceTimeBy(100)
            runCurrent()

            assertTrue("RPC must not block behind a stuck event collector", rpc.isCompleted)
            assertTrue(rpc.await().threads.isEmpty())
        } finally {
            stuckGate.complete(Unit)
            collectorJob.cancel()
            client.close()
        }
    }

    @Test
    fun conversationWatchReattachesWhenReconnectStateConflates() = runTest {
        val clientScheduler = TestCoroutineScheduler()
        val clientDispatcher = StandardTestDispatcher(clientScheduler)
        val watchScheduler = TestCoroutineScheduler()
        val watchDispatcher = StandardTestDispatcher(watchScheduler)

        val transport = FakeTransport { socketIndex, ws, req ->
            val id = req.getValue("id").jsonPrimitive.content
            when (req.getValue("type").jsonPrimitive.content) {
                "hello" -> ws.deliverText(helloFrame(id))
                "conversation.watch" -> {
                    val watchId = "w${socketIndex + 1}"
                    val entries = if (socketIndex == 0) {
                        """[{"id":10,"conversationId":1,"kind":"pi.user"}]"""
                    } else {
                        """[{"id":10,"conversationId":1,"kind":"pi.user"},{"id":11,"conversationId":1,"kind":"pi.assistant"}]"""
                    }
                    ws.deliverText("""{"type":"conversation.watch","id":"$id","watchId":"$watchId","conversationId":1,"view":{"conversation":{"id":1},"entries":$entries,"before":null,"docs":{}}}""")
                }
            }
        }

        val client = HarnessClient(
            BackendConfig("test", "https://backend.example.test"),
            dispatcher = clientDispatcher,
            requestTimeoutMs = 5_000,
            webSocketFactory = transport,
        )
        val watch = ConversationWatch(client, ConversationTarget("p1"), dispatcher = watchDispatcher)
        try {
            // Connect socket 1 -> Ready(gen=1) and let watch attach.
            client.connect()
            clientScheduler.runCurrent()
            assertEquals(ConnectionStatus.Ready, client.state.value.status)
            assertEquals(1, client.state.value.generation)

            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            assertEquals(WatchStatus.Live, watch.state.value.status)
            assertEquals(listOf(10L), watch.state.value.entries.map { it.id })

            // Drop socket 1 and finish reconnecting socket 2 -> Ready(gen=2)
            // BEFORE watchDispatcher runs again, conflating Reconnecting away!
            transport.sockets[0].drop(1012, "network handoff")
            clientScheduler.advanceTimeBy(1_000)
            clientScheduler.runCurrent()
            assertEquals(ConnectionStatus.Ready, client.state.value.status)
            assertEquals(2, client.state.value.generation)

            // Now let ConversationWatch observe the conflated Ready(gen=2) state.
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()

            val watchRequests = transport.requests.filter { it.second["type"]?.jsonPrimitive?.content == "conversation.watch" }
            assertEquals("ConversationWatch must re-attach on generation 2 even when Reconnecting conflated", 2, watchRequests.size)
            assertEquals(1, watchRequests[1].first)
            assertEquals(10L, watchRequests[1].second["from"]?.jsonPrimitive?.long)
            assertEquals(WatchStatus.Live, watch.state.value.status)
            assertEquals(listOf(10L, 11L), watch.state.value.entries.map { it.id })

            // Live updates on the new socket's watch must arrive.
            transport.sockets[1].deliverText(
                """{"type":"conversation.view","watchId":"w2","ops":[["p",["entries"],2,0,[{"id":12,"conversationId":1,"kind":"pi.user"}]]]}"""
            )
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            assertEquals(listOf(10L, 11L, 12L), watch.state.value.entries.map { it.id })
        } finally {
            watch.close()
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            client.close()
        }
    }

    @Test
    fun serverStatusStoreRefreshesWhenReconnectStateConflates() = runTest {
        val clientScheduler = TestCoroutineScheduler()
        val clientDispatcher = StandardTestDispatcher(clientScheduler)
        val storeScheduler = TestCoroutineScheduler()
        val storeDispatcher = StandardTestDispatcher(storeScheduler)

        val transport = FakeTransport { socketIndex, ws, req ->
            val id = req.getValue("id").jsonPrimitive.content
            when (req.getValue("type").jsonPrimitive.content) {
                "hello" -> ws.deliverText(helloFrame(id))
                "server.status" -> {
                    val rev = "rev-${socketIndex + 1}"
                    ws.deliverText(serverStatusFrame(id, rev))
                }
            }
        }

        val client = HarnessClient(
            BackendConfig("test", "https://backend.example.test"),
            dispatcher = clientDispatcher,
            requestTimeoutMs = 5_000,
            webSocketFactory = transport,
        )
        val storeScope = CoroutineScope(SupervisorJob() + storeDispatcher)
        try {
            val store = ServerStatusStore(client, storeScope)
            client.connect()
            clientScheduler.runCurrent()
            storeScheduler.runCurrent()
            clientScheduler.runCurrent()
            storeScheduler.runCurrent()
            assertEquals("rev-1", store.status.value?.release?.commit)

            // Conflate Ready(gen=1) -> Reconnecting -> Ready(gen=2) while storeScope is paused.
            transport.sockets[0].drop(1012, "network handoff")
            clientScheduler.advanceTimeBy(1_000)
            clientScheduler.runCurrent()
            assertEquals(2, client.state.value.generation)

            storeScheduler.runCurrent()
            clientScheduler.runCurrent()
            storeScheduler.runCurrent()
            assertEquals("ServerStatusStore must re-read after conflated reconnect", "rev-2", store.status.value?.release?.commit)
        } finally {
            storeScope.cancel()
            client.close()
        }
    }

    @Test
    fun incomingBufferOverflowFaultsAndReconnectsInsteadOfGrowingUnbounded() = runTest {
        val clientDispatcher = StandardTestDispatcher(testScheduler)
        val transport = FakeTransport { _, ws, req ->
            val id = req.getValue("id").jsonPrimitive.content
            when (req.getValue("type").jsonPrimitive.content) {
                "hello" -> ws.deliverText(helloFrame(id))
                "threads.list" -> ws.deliverText("""{"type":"threads.list","id":"$id","threads":[]}""")
            }
        }
        val client = HarnessClient(
            BackendConfig("test", "https://backend.example.test"),
            dispatcher = clientDispatcher,
            requestTimeoutMs = 5_000,
            webSocketFactory = transport,
            incomingCapacity = 8,
        )
        try {
            client.connect()
            runCurrent()
            assertEquals(1, client.state.value.generation)

            // Deliver more frames than incomingCapacity before the reader coroutine gets a turn.
            val firstSocket = transport.sockets[0]
            repeat(12) { i -> firstSocket.deliverText(streamingEvent(i)) }

            assertEquals("Overflowing incoming must close the socket", 1008, firstSocket.closeCode)
            assertTrue(firstSocket.closed)

            // Client must cleanly reconnect on a fresh socket after overflow.
            advanceTimeBy(1_000)
            runCurrent()
            assertEquals(ConnectionStatus.Ready, client.state.value.status)
            assertEquals(2, client.state.value.generation)

            val rpc = async(clientDispatcher) { client.request(ThreadsListRequest(projectId = "p1")) }
            runCurrent()
            assertTrue(rpc.await().threads.isEmpty())
        } finally {
            client.close()
        }
    }

    @Test
    fun conversationWatchOverflowRecoversInsteadOfSilentlyDroppingDeltas() = runTest {
        val clientScheduler = TestCoroutineScheduler()
        val clientDispatcher = StandardTestDispatcher(clientScheduler)
        val watchScheduler = TestCoroutineScheduler()
        val watchDispatcher = StandardTestDispatcher(watchScheduler)
        var watchCount = 0

        val transport = FakeTransport { _, ws, req ->
            val id = req.getValue("id").jsonPrimitive.content
            when (req.getValue("type").jsonPrimitive.content) {
                "hello" -> ws.deliverText(helloFrame(id))
                "conversation.watch" -> {
                    val number = ++watchCount
                    val entries = if (number == 1) {
                        """[{"id":10,"conversationId":1,"kind":"pi.user"}]"""
                    } else {
                        """[{"id":10,"conversationId":1,"kind":"pi.user"},{"id":20,"conversationId":1,"kind":"pi.assistant"}]"""
                    }
                    ws.deliverText("""{"type":"conversation.watch","id":"$id","watchId":"w$number","conversationId":1,"view":{"conversation":{"id":1},"entries":$entries,"before":null,"docs":{}}}""")
                }
            }
        }

        val client = HarnessClient(
            BackendConfig("test", "https://backend.example.test"),
            dispatcher = clientDispatcher,
            requestTimeoutMs = 5_000,
            webSocketFactory = transport,
        )
        val watch = ConversationWatch(
            client,
            ConversationTarget("p1"),
            dispatcher = watchDispatcher,
            watchBufferCapacity = 4,
        )
        try {
            client.connect()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            assertEquals(WatchStatus.Live, watch.state.value.status)

            // Flood more chord deltas than watchBufferCapacity while watchDispatcher is paused.
            repeat(8) { i ->
                transport.sockets[0].deliverText(
                    """{"type":"conversation.view","watchId":"w1","ops":[["p",["entries"],${1 + i},0,[{"id":${11 + i},"conversationId":1,"kind":"pi.assistant"}]]]}"""
                )
            }
            clientScheduler.runCurrent()

            // Watch drains buffered deltas, detects overflow, and re-attaches cleanly after backoff.
            watchScheduler.runCurrent()
            watchScheduler.advanceTimeBy(1_000)
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()

            assertEquals("Watch overflow must trigger clean re-attach", 2, watchCount)
            assertEquals(WatchStatus.Live, watch.state.value.status)
            assertTrue(watch.state.value.entries.any { it.id == 20L })
        } finally {
            watch.close()
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            client.close()
        }
    }

    @Test
    fun conversationWatchReattachesWhenReconnectConflatesMidAttach() = runTest {
        val clientScheduler = TestCoroutineScheduler()
        val clientDispatcher = StandardTestDispatcher(clientScheduler)
        val watchScheduler = TestCoroutineScheduler()
        val watchDispatcher = StandardTestDispatcher(watchScheduler)

        val transport = FakeTransport { socketIndex, ws, req ->
            val id = req.getValue("id").jsonPrimitive.content
            when (req.getValue("type").jsonPrimitive.content) {
                "hello" -> ws.deliverText(helloFrame(id))
                "conversation.watch" -> {
                    // Hold socket 0's watch reply so socket 0 drops mid-attach; answer socket 1 normally.
                    if (socketIndex == 1) {
                        ws.deliverText("""{"type":"conversation.watch","id":"$id","watchId":"w2","conversationId":1,"view":{"conversation":{"id":1},"entries":[{"id":5,"conversationId":1,"kind":"pi.user"}],"before":null,"docs":{}}}""")
                    }
                }
            }
        }

        val client = HarnessClient(
            BackendConfig("test", "https://backend.example.test"),
            dispatcher = clientDispatcher,
            requestTimeoutMs = 5_000,
            webSocketFactory = transport,
        )
        val watch = ConversationWatch(client, ConversationTarget("p1"), dispatcher = watchDispatcher)
        try {
            client.connect()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            // Socket 0 has a pending conversation.watch request in-flight.
            assertEquals(1, transport.requests.count { it.second["type"]?.jsonPrimitive?.content == "conversation.watch" })

            // Drop socket 0 and complete socket 1 hello while watchDispatcher is paused.
            transport.sockets[0].drop(1012, "handoff mid-attach")
            clientScheduler.advanceTimeBy(1_000)
            clientScheduler.runCurrent()
            assertEquals(2, client.state.value.generation)

            // Resume watchDispatcher: it must attach immediately on socket 1 without waiting for backoff.
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()

            assertEquals(WatchStatus.Live, watch.state.value.status)
            assertEquals(listOf(5L), watch.state.value.entries.map { it.id })
        } finally {
            watch.close()
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            client.close()
        }
    }

    @Test
    fun projectAppsFeedHandlesEventBurstAndConflatedReconnect() = runTest {
        val clientDispatcher = StandardTestDispatcher(testScheduler)
        val feedScheduler = TestCoroutineScheduler()
        val feedDispatcher = StandardTestDispatcher(feedScheduler)

        var appsListCount = 0
        val pendingAppsReplies = mutableListOf<Pair<FakeWebSocket, String>>()
        val transport = FakeTransport { _, ws, req ->
            val id = req.getValue("id").jsonPrimitive.content
            when (req.getValue("type").jsonPrimitive.content) {
                "hello" -> ws.deliverText(helloFrame(id))
                "apps.list" -> {
                    appsListCount++
                    if (appsListCount == 2) {
                        // Hold the event-triggered apps.list so we can flood >64 streaming frames first.
                        pendingAppsReplies.add(ws to id)
                    } else {
                        ws.deliverText("""{"type":"apps.list","id":"$id","apps":[],"detected":[{"port":${3000 + appsListCount}}]}""")
                    }
                }
                "threads.list" -> ws.deliverText("""{"type":"threads.list","id":"$id","threads":[]}""")
            }
        }

        val client = HarnessClient(
            BackendConfig("test", "https://backend.example.test"),
            dispatcher = clientDispatcher,
            requestTimeoutMs = 5_000,
            webSocketFactory = transport,
        )
        val feed = ProjectAppsFeed(client, "p1")
        val feedScope = CoroutineScope(SupervisorJob() + feedDispatcher)
        try {
            client.connect()
            runCurrent()
            feedScope.launch { feed.observe() }
            feedScheduler.runCurrent()
            runCurrent()
            feedScheduler.runCurrent()
            assertEquals(listOf(3001L), feed.list?.detected?.map { it.port })

            // Trigger AppsChangedEvent, flood >64 frames, then answer apps.list + an independent RPC.
            transport.sockets[0].deliverText("""{"type":"apps.changed","projectId":"p1"}""")
            runCurrent()
            feedScheduler.runCurrent()
            runCurrent()
            assertEquals(1, pendingAppsReplies.size)

            repeat(90) { i -> transport.sockets[0].deliverText(streamingEvent(i)) }
            val (ws, appsReqId) = pendingAppsReplies.removeAt(0)
            ws.deliverText("""{"type":"apps.list","id":"$appsReqId","apps":[],"detected":[{"port":3002}]}""")
            val independent = async(clientDispatcher) { client.request(ThreadsListRequest(projectId = "p1")) }
            runCurrent()
            feedScheduler.runCurrent()
            runCurrent()

            assertTrue("Independent RPC must succeed during AppsChangedEvent burst", independent.isCompleted)
            assertTrue(independent.await().threads.isEmpty())
            assertEquals(listOf(3002L), feed.list?.detected?.map { it.port })

            // Now conflate Ready(gen=1) -> Reconnecting -> Ready(gen=2) while feedDispatcher is paused.
            transport.sockets[0].drop(1012, "network handoff")
            advanceTimeBy(1_000)
            runCurrent()
            assertEquals(2, client.state.value.generation)

            feedScheduler.runCurrent()
            runCurrent()
            feedScheduler.runCurrent()
            assertEquals("ProjectAppsFeed must refresh after conflated reconnect", listOf(3003L), feed.list?.detected?.map { it.port })
        } finally {
            feedScope.cancel()
            client.close()
        }
    }

    @Test
    fun permanentAuthAndPermissionWatchErrorsStopRetrying() = runTest {
        for (code in listOf("auth_required", "auth_invalid", "auth_expired", "auth_revoked", "permission_denied")) {
            assertTrue("Expected $code to be treated as a permanent watch error", isPermanentWatchError(code))
        }
        assertFalse(isPermanentWatchError("internal"))
        assertFalse(isPermanentWatchError("timeout"))
        assertFalse(isPermanentWatchError(null))

        val clientScheduler = TestCoroutineScheduler()
        val clientDispatcher = StandardTestDispatcher(clientScheduler)
        val watchScheduler = TestCoroutineScheduler()
        val watchDispatcher = StandardTestDispatcher(watchScheduler)
        var watchRequests = 0

        val transport = FakeTransport { _, ws, req ->
            val id = req.getValue("id").jsonPrimitive.content
            when (req.getValue("type").jsonPrimitive.content) {
                "hello" -> ws.deliverText(helloFrame(id))
                "conversation.watch" -> {
                    watchRequests++
                    ws.deliverText("""{"type":"error","id":"$id","error":{"code":"auth_revoked","message":"Device sign-in revoked"}}""")
                }
            }
        }

        val client = HarnessClient(
            BackendConfig("test", "https://backend.example.test"),
            dispatcher = clientDispatcher,
            requestTimeoutMs = 5_000,
            webSocketFactory = transport,
        )
        val watch = ConversationWatch(client, ConversationTarget("p1"), dispatcher = watchDispatcher)
        try {
            client.connect()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()

            assertEquals(WatchStatus.Ended, watch.state.value.status)
            assertEquals("Device sign-in revoked", watch.state.value.error)
            assertEquals(1, watchRequests)

            // Advancing well past any retry backoff must not send another attach request.
            watchScheduler.advanceTimeBy(30_000)
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            assertEquals(1, watchRequests)
            assertEquals(WatchStatus.Ended, watch.state.value.status)
        } finally {
            watch.close()
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            client.close()
        }
    }

    @Test
    fun conversationWatchCancelsPendingRetryWhenLeavingReady() = runTest {
        val clientScheduler = TestCoroutineScheduler()
        val clientDispatcher = StandardTestDispatcher(clientScheduler)
        val watchScheduler = TestCoroutineScheduler()
        val watchDispatcher = StandardTestDispatcher(watchScheduler)
        var socket0Attempts = 0
        var socket1Attempts = 0

        val transport = FakeTransport { socketIndex, ws, req ->
            val id = req.getValue("id").jsonPrimitive.content
            when (req.getValue("type").jsonPrimitive.content) {
                "hello" -> ws.deliverText(helloFrame(id))
                "conversation.watch" -> {
                    if (socketIndex == 0) {
                        socket0Attempts++
                        ws.deliverText("""{"type":"error","id":"$id","error":{"code":"internal","message":"Temporary outage"}}""")
                    } else {
                        socket1Attempts++
                        if (socket1Attempts == 1) {
                            ws.deliverText("""{"type":"error","id":"$id","error":{"code":"internal","message":"Warming up"}}""")
                        } else if (socket1Attempts == 2) {
                            ws.deliverText("""{"type":"conversation.watch","id":"$id","watchId":"w2","conversationId":1,"view":{"conversation":{"id":1},"entries":[{"id":7,"conversationId":1,"kind":"pi.assistant"}],"before":null,"docs":{}}}""")
                        } else {
                            ws.deliverText("""{"type":"error","id":"$id","error":{"code":"internal","message":"Unexpected"}}""")
                        }
                    }
                }
            }
        }

        val client = HarnessClient(
            BackendConfig("test", "https://backend.example.test"),
            dispatcher = clientDispatcher,
            requestTimeoutMs = 5_000,
            webSocketFactory = transport,
        )
        val watch = ConversationWatch(client, ConversationTarget("p1"), dispatcher = watchDispatcher)
        try {
            client.connect()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            assertEquals(1, socket0Attempts)

            // Push socket 0 backoff past 3 seconds (attempts 0..3 -> next retry delay is 3.2s..4.8s).
            repeat(4) {
                watchScheduler.advanceTimeBy(3_000)
                watchScheduler.runCurrent()
                clientScheduler.runCurrent()
                watchScheduler.runCurrent()
            }
            assertEquals(5, socket0Attempts)
            assertEquals(WatchStatus.Reconnecting, watch.state.value.status)

            // Drop socket 0 so the client leaves Ready before the 3.2s..4.8s retry timer fires.
            transport.sockets[0].drop(1012, "network lost")
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            assertEquals(ConnectionStatus.Reconnecting, client.state.value.status)

            // Reconnect on socket 1: first attach fails transiently, so if the old 3.2s..4.8s retry
            // job was cancelled and backoff reset on leaving Ready, the retry fires within 350ms.
            clientScheduler.advanceTimeBy(1_000)
            clientScheduler.runCurrent()
            assertEquals(ConnectionStatus.Ready, client.state.value.status)
            assertEquals(2, client.state.value.generation)

            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            assertEquals(1, socket1Attempts)

            watchScheduler.advanceTimeBy(350)
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            assertEquals("Cancelled old retry must not block fresh 250ms retry", 2, socket1Attempts)
            assertEquals(WatchStatus.Live, watch.state.value.status)
            assertEquals(listOf(7L), watch.state.value.entries.map { it.id })

            // Now force a pending retry via watchEnded, then close the client so it leaves Ready permanently.
            transport.sockets[1].deliverText("""{"type":"conversation.watchEnded","watchId":"w2","reason":"closed","message":"Session closed"}""")
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            assertEquals(WatchStatus.Reconnecting, watch.state.value.status)

            client.close()
            clientScheduler.runCurrent()
            watchScheduler.runCurrent()
            assertEquals(ConnectionStatus.Closed, client.state.value.status)

            watchScheduler.advanceTimeBy(30_000)
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            assertEquals("Pending retry must stay cancelled after client leaves Ready into Closed", 2, socket1Attempts)
            assertEquals(2, transport.sockets.size)
        } finally {
            watch.close()
            watchScheduler.runCurrent()
            clientScheduler.runCurrent()
            client.close()
        }
    }
}
