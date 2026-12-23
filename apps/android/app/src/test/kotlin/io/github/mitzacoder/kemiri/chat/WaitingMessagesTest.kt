package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.data.WatchState
import io.github.mitzacoder.kemiri.data.WatchStatus
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class WaitingMessagesTest {
    private val input = QueuedInput(8, "local", "steer", "same")
    private val remote = input.copy(id = 7, requestId = null, mode = "followUp")
    private val send = LocalSend(PendingAdmission("test", "local", "same", null, WorkerDefaults(null, null)), emptyList(), emptyList(), emptyList())
    private fun view(vararg queue: QueuedInput) = WatchState(WatchStatus.Live,
        ConversationView(conversation = ConversationRecord(1), entries = emptyList(), docs = emptyMap(), queued = queue.toList()))
    private val entry = EntryRecord(42, 1, "pi.user", model = listOf(buildJsonObject {
        put("role", "user"); put("content", "[task T1] same")
    }))

    @Test fun orderMatchesWebAndWatchCanBeatTheReply() {
        val failed = send.copy(admission = send.admission.copy(requestId = "failed"))
        val sending = send.copy(admission = send.admission.copy(requestId = "new"))
        val lost = remote.copy(id = 6)
        val messages = waitingMessages(listOf(input, remote), emptyList(), listOf(send, sending), listOf(lost), failed, emptySet())
        assertEquals(listOf("input-6", "msg-failed", "input-7", "msg-local", "msg-new"), messages.map { it.key })
        assertEquals(listOf(Delivery.Withdrawn, Delivery.Failed, Delivery.Waiting, Delivery.Waiting, Delivery.Sending), messages.map { it.delivery })
        assertEquals("same\n\ndraft", messages[2].restoredText("draft"))
    }

    @Test fun placementTakesOverEvenBeforeWatchListsTheSubmission() {
        val admitted = send.copy(submissionId = 8)
        val messages = waitingMessages(null, emptyList(), listOf(admitted), emptyList(), null, emptySet())
        assertEquals(Delivery.Waiting, messages.single().delivery)
        assertEquals(messageKey("local", 8), messages.single().key)
        for (placed in listOf(entry.copy(submissionId = 8), entry.copy(requestId = "local"))) {
            assertTrue(waitingMessages(listOf(input), listOf(placed), listOf(admitted), emptyList(), null, emptySet()).isEmpty())
        }
        assertTrue(waitingMessages(null, listOf(entry.copy(requestId = "local")), emptyList(), emptyList(), send, emptySet()).isEmpty())
    }

    @Test fun onlyNewUntaggedEntriesMatchOnceAndNeverAcrossRequestIds() {
        val previous = listOf(remote, input)
        fun gone(e: EntryRecord, seen: Long = 41) = withdrawnInputs(previous, emptyList(), listOf(e), seen)
        assertEquals(previous, gone(entry, 42))
        assertEquals(listOf(input), gone(entry))
        assertEquals(listOf(remote), gone(entry.copy(submissionId = 8)))
        assertEquals(previous, gone(entry.copy(submissionId = 9)))
        assertEquals(listOf(input), withdrawnInputs(listOf(input), emptyList(), listOf(entry.copy(requestId = "different")), 41))
    }

    @Test fun anotherDeviceSurvivesFreshWatchButDisconnectIsNotWithdrawal() {
        val photo = remote.copy(images = 1, resend = ResendInput("same", imageIds = listOf("a".repeat(32))))
        val tracker = ChatResends()
        tracker.observe(view(photo))
        tracker.observe(WatchState(WatchStatus.Reconnecting))
        tracker.observe(view())
        assertTrue(tracker.withdrawn.isEmpty())
        val message = waitingMessages(listOf(photo), emptyList(), emptyList(), emptyList(), null, emptySet()).single()
        assertEquals(messageKey(null, 7), message.key)
        assertEquals("/attachments/demo/1/${"a".repeat(32)}", message.previews("demo", 1).single().url)
        tracker.observe(view(photo))
        tracker.forget(photo)
        tracker.observe(view())
        assertTrue(tracker.withdrawn.isEmpty())
        tracker.observe(view(input))
        tracker.observe(view())
        assertEquals(input, tracker.withdrawn["resend-queue-8"])
    }

    @Test fun reportsAndCheckInsAreNotTypingUnlessImagesAreAttached() {
        val note = remote.copy(text = "[check-in]\nReady")
        val image = note.copy(images = 1)
        assertEquals(listOf(image, input), typedQueue(listOf(note, input, image, note.copy(text = "[reports] T1 Next stale: review"))))
    }
    @Test fun handoffUsesTheKeyAlreadyShownEvenWithOnlyASubmissionTag() {
        val tracker = ChatResends()
        tracker.observe(view(input, remote))
        assertEquals("msg-local", tracker.entryKey(entry.copy(submissionId = 8)))
        assertEquals("input-7", tracker.entryKey(entry.copy(submissionId = 7)))
        val noRequest = input.copy(requestId = null)
        val waiting = waitingMessages(listOf(noRequest), emptyList(), listOf(send.copy(submissionId = 8)), emptyList(), null, emptySet())
        assertEquals("msg-local", waiting.single().key)
    }

    @Test fun imageMetadataIsNotASecondFileAfterRestart() {
        val id = "a".repeat(32)
        val metadata = """{"id":"$id","name":"herbs.png","size":32,"mimeType":"image/png","url":"/attachments/demo/1/$id","path":"herbs.png"}"""
        val photo = input.copy(text = "same\n[aiki-files-v1]\n$metadata\n[/aiki-files-v1]", images = 1,
            resend = ResendInput("same", imageIds = listOf(id)))
        val message = WaitingMessage(Delivery.Waiting, photo, null)
        assertEquals("same", message.text)
        assertTrue(message.files.isEmpty())
        assertEquals(1, message.previews("demo", 1).size)
        assertEquals(id, WaitingMessage(Delivery.Waiting, photo.copy(images = null, resend = null), null).files.single().id)
    }
}
