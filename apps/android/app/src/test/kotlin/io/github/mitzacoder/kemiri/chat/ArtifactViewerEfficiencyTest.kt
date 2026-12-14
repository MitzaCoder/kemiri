package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.data.ClientException
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.protocol.ArtifactsUrlResponse
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.*
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.*
import org.junit.Test

class ArtifactViewerEfficiencyTest {
    private fun htmlArtifact(version: Long = 1, size: Long = 262_144, createdAt: String = "2026-01-01T00:00:00Z") = Artifact(
        id = "art-html",
        projectId = "proj",
        name = "report.html",
        title = null,
        note = null,
        kind = "text",
        mimeType = "text/html",
        size = size,
        durationSeconds = null,
        threadId = "main",
        workerId = null,
        taskId = null,
        sourcePath = "report.html",
        createdAt = createdAt,
        version = version,
        versionCount = version,
    )

    private fun videoArtifact(version: Long = 1) = Artifact(
        id = "art-video",
        projectId = "proj",
        name = "demo.mp4",
        title = null,
        note = null,
        kind = "video",
        mimeType = "video/mp4",
        size = 4_000_000,
        durationSeconds = 12.0,
        threadId = "main",
        workerId = null,
        taskId = null,
        sourcePath = "demo.mp4",
        createdAt = "2026-01-01T00:00:00Z",
        version = version,
        versionCount = version,
    )

    @Test fun htmlArtifactDownloadsOnceAcrossForegroundRestartsAndNeverLoopsSignedUrlRenewals() = runBlocking {
        val bodyV1 = "<html><body>" + "x".repeat(256 * 1024) + "</body></html>"
        val bodyV2 = "<html><body>updated v2</body></html>"
        var currentBody = bodyV1
        val httpGets = AtomicInteger(0)
        val urlMints = AtomicInteger(0)
        MockWebServer().use { server ->
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    httpGets.incrementAndGet()
                    return MockResponse.Builder().body(currentBody).build()
                }
            }
            server.start()
            val http = OkHttpClient()
            try {
                val delayCalls = AtomicInteger(0)
                val session = ArtifactViewerSession(waitDelay = { delayCalls.incrementAndGet() })
                var meta = htmlArtifact(version = 1, size = bodyV1.length.toLong())
                suspend fun runSync(forceReload: Boolean = false) {
                    session.sync(
                        projectId = "proj",
                        artifactId = meta.id,
                        selectedVersion = null,
                        cached = null,
                        forceReload = forceReload,
                        listMetadata = { listOf(meta) },
                        mintUrl = { address ->
                            val n = urlMints.incrementAndGet()
                            ArtifactsUrlResponse(id = "r-$n", url = server.url("/artifact/$address?sig=$n").toString(), expiresAt = "2026-01-01T00:10:00Z")
                        },
                        downloadText = { url, html, size ->
                            withContext(Dispatchers.IO) {
                                http.newCall(Request.Builder().url(url).build()).execute().use { response ->
                                    if (response.code in listOf(401, 403, 410)) null else {
                                        check(response.isSuccessful)
                                        artifactPreview(response.body.byteStream().readAtMost(artifactTextReadLimit(html) + 1), html, size)
                                    }
                                }
                            }
                        },
                    )
                }

                // Initial open: downloads once and returns without entering a signed-URL renewal loop.
                runSync()
                assertEquals(bodyV1, session.state.value.text)
                assertEquals(1, httpGets.get())
                assertEquals(1, urlMints.get())
                assertEquals(0, delayCalls.get())

                // 5 foreground ON_STOP -> ON_START returns with unchanged metadata: 0 extra HTTP downloads and 0 extra URL mints.
                repeat(5) {
                    runSync(forceReload = false)
                    assertEquals(bodyV1, session.state.value.text)
                }
                assertEquals(1, httpGets.get())
                assertEquals(1, urlMints.get())
                println("BENCH ArtifactViewerSession HTML open + 5 foreground ON_START cycles: httpGets=${httpGets.get()} urlMints=${urlMints.get()} renewalTicks=${delayCalls.get()}")

                // Artifact updated to v2: downloads v2 exactly once.
                currentBody = bodyV2
                meta = htmlArtifact(version = 2, size = bodyV2.length.toLong(), createdAt = "2026-01-01T00:05:00Z")
                runSync(forceReload = false)
                assertEquals(bodyV2, session.state.value.text)
                assertEquals(2, httpGets.get())
                assertEquals(2, urlMints.get())

                // Explicit Retry (forceReload = true): re-downloads once.
                runSync(forceReload = true)
                assertEquals(3, httpGets.get())
                assertEquals(3, urlMints.get())
            } finally {
                http.dispatcher.executorService.shutdownNow()
                http.connectionPool.evictAll()
            }
        }
    }

    @Test fun htmlArtifactDeletedWhileBackgroundedDiscardsWithoutRedownloadingBody() = runBlocking {
        val httpGets = AtomicInteger(0)
        val session = ArtifactViewerSession()
        val meta = htmlArtifact(version = 1, size = 12)
        session.sync(
            projectId = "proj",
            artifactId = meta.id,
            selectedVersion = null,
            cached = null,
            forceReload = false,
            listMetadata = { listOf(meta) },
            mintUrl = { ArtifactsUrlResponse(id = "r1", url = "https://example.test/v1", expiresAt = "2026-01-01T00:10:00Z") },
            downloadText = { _, _, _ -> httpGets.incrementAndGet(); ArtifactPreview("<html></html>", false) },
        )
        assertEquals(1, httpGets.get())
        assertEquals("<html></html>", session.state.value.text)

        var deletedCallback = false
        session.sync(
            projectId = "proj",
            artifactId = meta.id,
            selectedVersion = null,
            cached = meta,
            forceReload = false,
            listMetadata = { emptyList() },
            mintUrl = { throw ClientException("unknown_artifact", "Deleted") },
            downloadText = { _, _, _ -> httpGets.incrementAndGet(); ArtifactPreview("never", false) },
            onDeleted = { deletedCallback = true },
        )
        assertTrue(session.state.value.deleted)
        assertTrue(deletedCallback)
        assertNull(session.state.value.text)
        assertEquals("Deletion check must not re-download artifact body", 1, httpGets.get())
    }

    @Test fun videoArtifactRenewsOnTimerAndReusesValidSignedUrlOnForegroundReturn() = runBlocking {
        var nowMs = java.time.Instant.parse("2026-01-01T00:00:00Z").toEpochMilli()
        val urlMints = AtomicInteger(0)
        val waitDelays = mutableListOf<Long>()
        val meta = videoArtifact()
        val session = ArtifactViewerSession(
            now = { nowMs },
            waitDelay = { ms ->
                waitDelays.add(ms)
                nowMs += ms
                if (waitDelays.size >= 2) throw CancellationException("stop test loop")
            },
        )
        runCatching {
            session.sync(
                projectId = "proj",
                artifactId = meta.id,
                selectedVersion = null,
                cached = null,
                forceReload = false,
                listMetadata = { listOf(meta) },
                mintUrl = {
                    val n = urlMints.incrementAndGet()
                    val exp = java.time.Instant.ofEpochMilli(nowMs + 600_000L).toString()
                    ArtifactsUrlResponse(id = "v-$n", url = "https://example.test/video?sig=$n", expiresAt = exp)
                },
                downloadText = { _, _, _ -> fail("Video must not call text download"); null },
            )
        }
        assertEquals("Video must mint initial URL and renew once when timer fires", 2, urlMints.get())
        assertEquals("https://example.test/video?sig=2", session.state.value.signed?.url)

        // Foreground return while URL #2 still has plenty of time left: waits instead of immediately re-minting.
        val beforeForegroundMints = urlMints.get()
        nowMs = java.time.Instant.parse(session.state.value.signed!!.expiresAt).toEpochMilli() - 300_000L
        val session2Delays = mutableListOf<Long>()
        val foregroundJob = launch {
            session.sync(
                projectId = "proj",
                artifactId = meta.id,
                selectedVersion = null,
                cached = null,
                forceReload = false,
                listMetadata = { listOf(meta) },
                mintUrl = {
                    val n = urlMints.incrementAndGet()
                    ArtifactsUrlResponse(id = "v-$n", url = "https://example.test/video?sig=$n", expiresAt = "2026-01-01T01:00:00Z")
                },
                downloadText = { _, _, _ -> null },
            )
        }
        // waitDelay cancels on the very first wait in our test harness (since waitDelays.size >= 2), so no immediate re-mint occurs.
        foregroundJob.join()
        assertEquals("Foreground return with unexpired video URL must not immediately re-mint", beforeForegroundMints, urlMints.get())
        assertTrue(session2Delays.isEmpty())
    }
}
