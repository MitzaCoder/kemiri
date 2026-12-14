package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ChatEfficiencyTest {
    private fun userEntry(id: Long, text: String, anchors: List<CodeContextAnchor> = emptyList()): EntryRecord {
        val data = if (anchors.isEmpty()) null else buildJsonObject {
            put("codeAnchors", io.github.mitzacoder.kemiri.data.wireJson.encodeToJsonElement(kotlinx.serialization.builtins.ListSerializer(CodeContextAnchor.serializer()), anchors))
        }
        return EntryRecord(id, 1, "pi.user", listOf(buildJsonObject { put("role", "user"); put("content", text) }), data)
    }

    private fun assistantEntry(id: Long, text: String): EntryRecord =
        EntryRecord(id, 1, "pi.assistant", listOf(buildJsonObject { put("role", "assistant"); put("content", buildJsonArray { add(buildJsonObject { put("type", "text"); put("text", text) }) }) }))

    @Test fun replyCodeAnchorsMatchesLegacyPerRowScanAndEliminatesQuadraticWork() {
        val anchorA = CodeContextAnchor("src/alpha.kt", CodeContextSourceProject(), side = "after", startLine = 10, endLine = 20)
        val anchorB = CodeContextAnchor("src/beta.kt", CodeContextSourceProject(), side = "file", startLine = 1, endLine = 5)
        val entries = buildList {
            // Leading assistant row before any user row
            add(assistantEntry(1, "greeting"))
            var id = 2L
            repeat(150) { turn ->
                val anchors = when (turn % 3) {
                    0 -> listOf(anchorA)
                    1 -> emptyList()
                    else -> listOf(anchorA, anchorB)
                }
                add(userEntry(id++, "question $turn", anchors))
                // Multiple assistant / tool rows per turn
                add(assistantEntry(id++, "reply $turn a"))
                add(assistantEntry(id++, "reply $turn b"))
            }
            // Image-only user entry (emits no "user" text part) followed by assistant reply
            add(EntryRecord(id++, 1, "pi.user", listOf(buildJsonObject {
                put("role", "user")
                put("content", buildJsonArray { add(buildJsonObject { put("type", "image"); put("data", "QUJD"); put("mimeType", "image/png") }) })
            })))
            add(assistantEntry(id++, "reply after image"))
        }
        val rows = transcript(entries, null)
        assertTrue("Expected >450 rows, got ${rows.size}", rows.size > 450)

        // Exact parity with the old per-item lookup on every single row.
        val precomputed = replyCodeAnchors(rows)
        assertEquals(rows.size, precomputed.size)
        var legacyRowSteps = 0L
        var legacyEntrySteps = 0L
        for (index in rows.indices) {
            val prefix = rows.take(index + 1).asReversed()
            var userEntryId: Long? = null
            for (prev in prefix) {
                legacyRowSteps++
                val found = prev.parts.firstOrNull { it.kind == "user" }?.sourceEntryId
                if (found != null) { userEntryId = found; break }
            }
            var entry: EntryRecord? = null
            for (candidate in entries) {
                legacyEntrySteps++
                if (candidate.id == userEntryId) { entry = candidate; break }
            }
            val legacyAnchors = codeChipsFromEntry(entry?.data)
            assertEquals("Mismatch at row $index", legacyAnchors, precomputed[index])
        }

        // Measure 200 streaming frames rendering 20 visible tail rows.
        val visibleIndices = (rows.size - 20) until rows.size
        val frames = 200
        var legacyWork = 0L
        val legacyStart = System.nanoTime()
        repeat(frames) {
            for (index in visibleIndices) {
                val userEntry = rows.take(index + 1).asReversed().firstNotNullOfOrNull { prev ->
                    legacyWork++
                    prev.parts.firstOrNull { it.kind == "user" }?.sourceEntryId
                }
                val entry = entries.firstOrNull {
                    legacyWork++
                    it.id == userEntry
                }
                codeChipsFromEntry(entry?.data)
            }
        }
        val legacyMs = (System.nanoTime() - legacyStart) / 1_000_000L

        var fastWork = 0L
        val fastStart = System.nanoTime()
        repeat(frames) {
            val table = replyCodeAnchors(rows)
            fastWork += rows.size
            for (index in visibleIndices) {
                val anchors = table[index]
                assertNotNull(anchors)
                fastWork++
            }
        }
        val fastMs = (System.nanoTime() - fastStart) / 1_000_000L
        println("BENCH ChatScreen replyCodeAnchors ($frames frames x 20 visible rows over ${rows.size} rows): legacyWork=$legacyWork legacyMs=$legacyMs fastWork=$fastWork fastMs=$fastMs (full-pass legacyRowSteps=$legacyRowSteps legacyEntrySteps=$legacyEntrySteps)")
        assertTrue("Precomputed O(N)+O(1) lookup must do far fewer steps than legacy per-row scan ($fastWork vs $legacyWork)", fastWork < legacyWork / 10)
    }

    @Test fun groupPartsAvoidsDropCopiesAcrossLongThinkingAndCodingRuns() {
        val parts = buildList {
            add(ChatPart("t0", "tool", name = "read"))
            repeat(200) { add(ChatPart("th-$it", "thinking", text = "step $it")) }
            add(ChatPart("t1", "tool", name = "edit"))
            repeat(50) { add(ChatPart("th-tail-$it", "thinking", text = "tail $it")) }
            add(ChatPart("t2", "tool", name = "board"))
        }
        val rows = groupParts(parts)
        assertEquals(listOf(202, 50, 1), rows.map { it.parts.size })
    }

    @Test fun draftImageDigestMatchesImageBlocksAndKeystrokesAvoidBase64Encoding() {
        val img1Bytes = ByteArray(256 * 1024) { (it * 31).toByte() }
        val img2Bytes = ByteArray(256 * 1024) { (it * 17 + 5).toByte() }
        val img3Bytes = ByteArray(256 * 1024) { (it * 13 + 9).toByte() }
        val img4Bytes = ByteArray(256 * 1024) { (it * 7 + 3).toByte() }
        val draftImages = listOf(
            DraftImage(DraftAttachment("id1", "image/png", img1Bytes.size.toLong(), "a.png"), img1Bytes),
            DraftImage(DraftAttachment("id2", "image/jpeg", img2Bytes.size.toLong(), "b.jpg"), img2Bytes),
            DraftImage(DraftAttachment("id3", "image/webp", img3Bytes.size.toLong(), "c.webp"), img3Bytes),
            DraftImage(DraftAttachment("id4", "image/png", img4Bytes.size.toLong(), "d.png"), img4Bytes),
        )
        val blocks = draftImages.map { imageBlock(it.ref.mimeType, it.bytes!!) }
        val admission = PendingAdmission.create("scope", "original draft", blocks, WorkerDefaults(null, null), id = "req-1")

        // Exact SHA-256 parity across 0, 1, multiple, and unloaded (bytes == null) images.
        assertNull(PendingAdmission.digestOfDraftImages(emptyList()))
        assertNull(PendingAdmission.digestOfDraftImages(listOf(DraftImage(DraftAttachment("pending", "image/png", 10), null))))
        assertEquals(admission.imageDigest, PendingAdmission.digestOfDraftImages(draftImages))
        assertEquals(
            PendingAdmission.create("scope", "x", blocks.take(1), WorkerDefaults(null, null), id = "req-2").imageDigest,
            PendingAdmission.digestOfDraftImages(draftImages.take(1)),
        )
        assertNotEquals(admission.imageDigest, PendingAdmission.digestOfDraftImages(draftImages.reversed()))

        // Measure 50 draft keystrokes while retrying a pending admission with 4 x 256 KiB images.
        val keystrokes = 50
        var legacyBase64Calls = 0
        val legacyStart = System.nanoTime()
        for (k in 1..keystrokes) {
            val typed = if (k == keystrokes) "original draft" else "editing $k"
            val encodedBlocks = draftImages.map {
                legacyBase64Calls++
                imageBlock(it.ref.mimeType, it.bytes!!)
            }
            val matches = admission.canRetry("scope", typed, encodedBlocks)
            assertEquals(k == keystrokes, matches)
        }
        val legacyMs = (System.nanoTime() - legacyStart) / 1_000_000L

        var keystrokeBase64Calls = 0
        val cachedDigest = PendingAdmission.digestOfDraftImages(draftImages)
        val fastStart = System.nanoTime()
        for (k in 1..keystrokes) {
            val typed = if (k == keystrokes) "original draft" else "editing $k"
            val matches = admission.canRetryWithDigest("scope", typed, cachedDigest)
            assertEquals(k == keystrokes, matches)
        }
        val fastMs = (System.nanoTime() - fastStart) / 1_000_000L
        println("BENCH ChatScreen draft keystrokes ($keystrokes edits, 4x256KiB images): legacyBase64Calls=$legacyBase64Calls legacyMs=$legacyMs keystrokeBase64Calls=$keystrokeBase64Calls fastMs=$fastMs")
        assertEquals(200, legacyBase64Calls)
        assertEquals(0, keystrokeBase64Calls)
    }
}
