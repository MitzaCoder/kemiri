package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.data.*
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.junit.Assert.*
import org.junit.Test

class DeviceAuthConcurrencyTest {
    private class MemoryStore(var saved: SavedDeviceAuth? = null) : DeviceAuthStorage {
        override suspend fun read(origin: String): SavedDeviceAuth? = saved
        override suspend fun write(origin: String, auth: SavedDeviceAuth) { saved = auth }
    }

    @Test fun signedOutDoesNotStallWhilePreparePollsForApproval() = runBlocking {
        val claim = PendingDeviceClaim("poll-claim", "aiki_c1." + "A".repeat(43), "pair", "grant-1", "aiki_p1." + "A".repeat(43))
        val store = MemoryStore(SavedDeviceAuth("backend", pending = claim))
        val redeemReached = CountDownLatch(1)
        MockWebServer().use { server ->
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse = when (request.url.encodedPath) {
                    "/auth/status" -> MockResponse.Builder().body("""{"backendId":"backend","mode":"required","authVersion":1}""").build()
                    "/auth/pairings/redeem" -> {
                        redeemReached.countDown()
                        MockResponse.Builder().body("""{"claimId":"${claim.id}","state":"pending","credentials":null}""").build()
                    }
                    "/auth/claims/poll" -> MockResponse.Builder().body("""{"claimId":"${claim.id}","state":"pending","credentials":null}""").build()
                    else -> MockResponse.Builder().code(404).body("{}").build()
                }
            }
            server.start()
            val origin = server.url("/").toString().trimEnd('/')
            val auth = DeviceAuth(origin, store, label = "Test phone")
            val preparing = launch(Dispatchers.Default) {
                runCatching { auth.prepare() }
            }
            try {
                assertTrue("prepare() should enter redeem polling", redeemReached.await(5, TimeUnit.SECONDS))
                delay(50)
                val started = System.nanoTime()
                withTimeout(500) {
                    auth.signedOut("Signed out while waiting")
                }
                val elapsedMs = (System.nanoTime() - started) / 1_000_000L
                println("BENCH DeviceAuth signedOut while prepare() polls: elapsedMs=$elapsedMs")
                assertEquals("Signed out while waiting", store.saved?.signedOut)
                assertNull(store.saved?.pending)
                assertTrue("signedOut took ${elapsedMs}ms", elapsedMs < 500)
            } finally {
                preparing.cancelAndJoin()
            }
        }
    }

    @Test fun refreshDoesNotStallWhileRedeemPollsForApproval() = runBlocking {
        val store = MemoryStore(SavedDeviceAuth("backend", sessionId = "session", sessionToken = "aiki_s1.session.retained", rotateAfter = "2030-01-31T00:00:00Z"))
        val redeemReached = CountDownLatch(1)
        MockWebServer().use { server ->
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val body = request.body?.utf8()?.let { wireJson.parseToJsonElement(it).jsonObject }
                    return when (request.url.encodedPath) {
                        "/auth/pairings/redeem" -> {
                            redeemReached.countDown()
                            MockResponse.Builder().body("""{"claimId":"${body!!.string("claimId")}","state":"pending","credentials":null}""").build()
                        }
                        "/auth/claims/poll" -> MockResponse.Builder().body("""{"claimId":"${body!!.string("claimId")}","state":"pending","credentials":null}""").build()
                        "/auth/session/refresh" -> MockResponse.Builder().body("""{"backendId":"backend","sessionId":"session","accessToken":"fresh-access","accessExpiresAt":"2030-01-01T00:15:00Z","rotateAfter":"2030-01-31T00:00:00Z"}""").build()
                        else -> MockResponse.Builder().code(404).body("{}").build()
                    }
                }
            }
            server.start()
            val origin = server.url("/").toString().trimEnd('/')
            val auth = DeviceAuth(origin, store, label = "Test phone")
            val link = DevicePairingLink("backend", origin, "grant-2", "aiki_p1." + "B".repeat(43))
            val redeeming = launch(Dispatchers.Default) {
                runCatching { auth.redeem(link, "", {}) }
            }
            try {
                assertTrue("redeem() should enter approval polling", redeemReached.await(5, TimeUnit.SECONDS))
                delay(50)
                val started = System.nanoTime()
                val token = withTimeout(500) { auth.refresh() }
                val elapsedMs = (System.nanoTime() - started) / 1_000_000L
                println("BENCH DeviceAuth refresh while redeem() polls: elapsedMs=$elapsedMs")
                assertEquals("fresh-access", token)
            } finally {
                redeeming.cancelAndJoin()
            }
        }
    }

    @Test fun concurrentPrepareJoinsActiveRedeemWithoutDuplicateRedeemRequest() = runBlocking {
        val store = MemoryStore()
        val redeemCalls = AtomicInteger(0)
        val allowApproval = AtomicBoolean(false)
        val waitingStarted = CountDownLatch(1)
        MockWebServer().use { server ->
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val body = request.body?.utf8()?.let { wireJson.parseToJsonElement(it).jsonObject }
                    return when (request.url.encodedPath) {
                        "/auth/status" -> MockResponse.Builder().body("""{"backendId":"backend","mode":"required","authVersion":1}""").build()
                        "/auth/pairings/redeem" -> {
                            redeemCalls.incrementAndGet()
                            MockResponse.Builder().body("""{"claimId":"${body!!.string("claimId")}","state":"pending","credentials":null}""").build()
                        }
                        "/auth/claims/poll" -> {
                            val claimId = body!!.string("claimId")
                            if (allowApproval.get()) {
                                MockResponse.Builder().body("""{"claimId":"$claimId","state":"approved","credentials":{"backendId":"backend","sessionId":"s2","sessionToken":"aiki_s1.s2.secret","accessToken":"joined-access","accessExpiresAt":"2030-01-01T00:15:00Z","rotateAfter":"2030-01-31T00:00:00Z"}}""").build()
                            } else {
                                MockResponse.Builder().body("""{"claimId":"$claimId","state":"pending","credentials":null}""").build()
                            }
                        }
                        "/auth/claims/ack" -> MockResponse.Builder().body("""{"ok":true}""").build()
                        else -> MockResponse.Builder().code(404).body("{}").build()
                    }
                }
            }
            server.start()
            val origin = server.url("/").toString().trimEnd('/')
            val auth = DeviceAuth(origin, store, label = "Test phone")
            val link = DevicePairingLink("backend", origin, "grant-3", "aiki_p1." + "C".repeat(43))
            var preparedDeferred: Deferred<String?>? = null
            val redeeming = launch(Dispatchers.Default) {
                auth.redeem(link, "", onWaiting = { waitingStarted.countDown() }, onStaged = {
                    preparedDeferred = async(Dispatchers.Default) { auth.prepare() }
                })
            }
            assertTrue(waitingStarted.await(5, TimeUnit.SECONDS))
            delay(100)
            allowApproval.set(true)
            withTimeout(5_000) {
                redeeming.join()
                assertEquals("joined-access", preparedDeferred!!.await())
            }
            assertEquals("Concurrent prepare() must join the active redeem rather than sending a second redeem", 1, redeemCalls.get())
        }
    }

    @Test fun lateApprovalAfterSignOutDoesNotOverwriteSignedOutState() = runBlocking {
        val claim = PendingDeviceClaim("race-claim", "aiki_c1." + "D".repeat(43), "pair", "grant-4", "aiki_p1." + "D".repeat(43))
        val store = MemoryStore(SavedDeviceAuth("backend", pending = claim))
        val redeemEntered = CountDownLatch(1)
        val releaseRedeem = CountDownLatch(1)
        MockWebServer().use { server ->
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse = when (request.url.encodedPath) {
                    "/auth/status" -> MockResponse.Builder().body("""{"backendId":"backend","mode":"required","authVersion":1}""").build()
                    "/auth/pairings/redeem" -> {
                        redeemEntered.countDown()
                        releaseRedeem.await(5, TimeUnit.SECONDS)
                        MockResponse.Builder().body("""{"claimId":"${claim.id}","state":"approved","credentials":{"backendId":"backend","sessionId":"late","sessionToken":"aiki_s1.late.secret","accessToken":"late-access","accessExpiresAt":"2030-01-01T00:15:00Z","rotateAfter":"2030-01-31T00:00:00Z"}}""").build()
                    }
                    else -> MockResponse.Builder().code(404).body("{}").build()
                }
            }
            server.start()
            val origin = server.url("/").toString().trimEnd('/')
            val auth = DeviceAuth(origin, store, label = "Test phone")
            val prepareResult = async(Dispatchers.Default) { runCatching { auth.prepare() } }
            assertTrue(redeemEntered.await(5, TimeUnit.SECONDS))
            withTimeout(500) { auth.signedOut("Signed out mid-redeem") }
            releaseRedeem.countDown()
            val outcome = withTimeout(5_000) { prepareResult.await() }
            assertTrue("prepare() must fail after sign-out", outcome.isFailure)
            assertEquals("Signed out mid-redeem", store.saved?.signedOut)
            assertNull("Late approval must not overwrite signed-out storage with a session token", store.saved?.sessionToken)
        }
    }
}
