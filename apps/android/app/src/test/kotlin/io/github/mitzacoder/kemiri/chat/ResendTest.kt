package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.data.WatchState
import io.github.mitzacoder.kemiri.data.WatchStatus
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ResendTest {
    private val input = ResendInput("look", "T2", listOf("a".repeat(32)), listOf("b".repeat(32)))
    private val original = EntryRecord(4, 1, "pi.user", resend = input, requestId = "original")
    private val queued = QueuedInput(7, "original", "steer", "look", resend = input)
    private fun answer(reason: String) = EntryRecord(5, 1, "pi.assistant", listOf(buildJsonObject {
        put("role", "assistant"); put("stopReason", reason)
    }))
    private fun state(queue: List<QueuedInput>, entries: List<EntryRecord> = emptyList()) = WatchState(
        WatchStatus.Live, ConversationView(conversation = ConversationRecord(1), entries = entries, docs = emptyMap(), queued = queue), entries,
    )

    @Test fun terminalErrorPreservesInputAndUsesStableAdmissionKey() {
        val entries = listOf(original, answer("error"))
        val retry = failedReplies(entries, null).getValue(4)
        val request = retry.request("demo", "garden")
        assertEquals("resend-entry-4", request.requestId)
        assertEquals(request.requestId, retry.request("demo", "garden").requestId)
        assertEquals(JsonPrimitive(input.text), request.content)
        assertEquals(input.fileIds, request.fileIds)
        assertEquals(input.imageIds, request.imageIds)
        assertEquals(input.taskId, request.taskId)
        assertEquals(true, request.keepDraft)
        assertTrue(failedReplies(entries + answer("stop"), null).isEmpty())
        assertTrue(failedReplies(entries, buildJsonObject { putJsonObject("run") {} }).isEmpty())
        assertTrue(failedReplies(listOf(original, answer("aborted")), null).isEmpty())
    }

    @Test fun repeatedFailureUsesLatestAttemptOnOriginalBubble() {
        val question = original.copy(model = listOf(buildJsonObject { put("role", "user"); put("content", "look"); put("timestamp", 1) }))
        val legacy = question.copy(id = 6, requestId = "resend-entry-4")
        val retry = EntryRecord(8, 1, "kemiri.owner-resend", requestId = "resend-entry-6", data = buildJsonObject { put("at", 42) })
        val entries = listOf(question, answer("error"), legacy, answer("error").copy(id = 7), retry, answer("error").copy(id = 9))
        val part = transcript(entries, null).flatMap { it.parts }.single { it.kind == "user" }
        assertEquals(42L, part.resentAt)
        assertEquals("resend-entry-8", failedReplies(entries, null).getValue(4).id)
        assertTrue(failedReplies(entries + answer("stop").copy(id = 10), null).isEmpty())
    }

    @Test fun queueTracksWithdrawalNotPlacementOrReconnect() {
        val tracker = ChatResends()
        tracker.observe(state(listOf(queued)))
        tracker.observe(state(emptyList(), listOf(original)))
        assertTrue(tracker.withdrawn.isEmpty())
        tracker.observe(state(listOf(queued)))
        tracker.observe(WatchState(WatchStatus.Reconnecting))
        tracker.observe(state(emptyList()))
        assertTrue(tracker.withdrawn.isEmpty())
        tracker.observe(state(listOf(queued)))
        tracker.observe(state(emptyList()))
        assertEquals(queued, tracker.withdrawn["resend-queue-7"])
        tracker.observe(state(emptyList(), listOf(original.copy(requestId = "resend-queue-7"))))
        assertTrue(tracker.withdrawn.isEmpty())
        assertTrue("resend-queue-7" in tracker.accepted)
    }
}
