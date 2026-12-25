package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.protocol.*
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

/** The same cases as the web's `admin-transcript.test.ts`. */
class AdminCardPlacementTest {
    private val request = AdminRequest(requestId = "req", callId = "one", projectId = "demo", conversationId = 1,
        threadId = "main", argv = listOf("/bin/echo"), reason = "Test", cwd = "/tmp", timeoutSeconds = 10,
        fingerprint = "", pins = emptyList(), createdAt = "", expiresAt = "", tries = 0, status = "waiting")
    private fun time(minute: Int) = Instant.parse("2026-01-01T10:00:00Z").plusSeconds(minute * 60L)
    private fun finished(minute: Int, id: String = "req", worker: String? = null) =
        request.copy(requestId = id, workerId = worker, status = "ran", finishedAt = time(minute).toString())

    private fun notice(minute: Int, label: String, text: String) = ChatRow("$label-$minute", listOf(
        ChatPart("$label-$minute", "notice", text, harnessInput = label, harnessSource = "bed", timestamp = time(minute).toEpochMilli())))
    private fun report(minute: Int) = notice(minute, "report", "[worker bed reported]\n\nReady.")
    private fun checkIn(minute: Int) = notice(minute, "checkin", "[check-in] 1 worker running:\n- bed")
    private fun board(minute: Int) = notice(minute, "board", "[board] The bed task moved to review.")
    /** A reply is two rows, and only the last one says when the turn began. */
    private fun reply(minute: Int) = listOf(
        ChatRow("think-$minute", listOf(ChatPart("think-$minute", "thinking", "Hm"))),
        ChatRow("text-$minute", listOf(ChatPart("text-$minute", "text", "Noted. The plan is in the shared table now.",
            timestamp = time(minute + 3).toEpochMilli())), TurnMeta(timestamp = time(minute).toEpochMilli())))
    private val page = listOf(report(10)) + reply(11) + checkIn(20) + board(30) + reply(31)

    /** Both steps as the chat runs them, as row keys and the cards below the last row. */
    private fun place(rows: List<ChatRow>, vararg requests: AdminRequest, live: Boolean = true): Pair<List<ChatRow>, List<String>> {
        val (atCalls, remaining) = placeAdminRequests(rows, requests.toList()) { it.workerId == null }
        val (placed, atEnd) = placeByFinishTime(atCalls, remaining, live)
        return placed to atEnd.map { it.requestId }
    }
    private val none = emptyList<String>()

    @Test fun finishedBeforeAPageOfOnlyAutomaticMessagesIsNotDrawn() {
        assertEquals(page to none, place(page, finished(5)))
    }

    @Test fun loadingTheEarlierPageBringsTheCardBackAtItsCall() {
        val call = ChatRow("call-one", listOf(ChatPart("call-one", "tool", name = "sudo", status = "done")), TurnMeta(timestamp = time(1).toEpochMilli()))
        val (rows, atEnd) = place(listOf(call) + page, finished(5))
        assertEquals(listOf("call-one", "admin:req") + page.map { it.key }, rows.map { it.key })
        assertEquals(none, atEnd)
    }

    @Test fun anotherChatsRequestGoesBeforeTheNextNewerRowOfAnyKind() {
        val (rows, atEnd) = place(page, finished(25, "b", "pump"), finished(22, "a", "pump"), finished(15, "c", "pump"), finished(10, "d", "pump"))
        assertEquals(listOf("report-10", "admin:d", "think-11", "text-11", "admin:c", "checkin-20", "admin:a", "admin:b", "board-30", "think-31", "text-31"), rows.map { it.key })
        assertEquals(none, atEnd)
        // Clean folds the automatic rows, never the card, and no reply takes the card as its own.
        val clean = CleanTranscriptList(cleanTranscript(rows), emptyMap(), null)
        assertEquals(listOf("fold:report-10", "admin:d", "text-11", "admin:c", "fold:checkin-20", "admin:a", "admin:b", "fold:board-30", "text-31"), clean.rows.map { it.key })
        assertEquals(rows.map { it.key }, advancedTranscript(rows, emptySet()).map { it.key })
        assertNull(turnOrbs(rows)[1])
    }

    @Test fun finishingInsideAReplyWaitsForTheRowAfterIt() {
        // The text row is newer than the finish, but the reply began before it.
        assertEquals(listOf("req"), place(page, finished(32)).second)
        assertEquals("admin:req", place(page + report(40), finished(32)).first.dropLast(1).last().key)
    }

    @Test fun anUnfinishedRequestStaysBelowTheLastRow() {
        assertEquals(page to listOf("req", "run"), place(page, request, request.copy(requestId = "run", status = "running")))
        assertEquals(listOf("req"), place(emptyList(), request, live = false).second)
    }

    @Test fun aCardStaysWhenItFinishesAndMovesUpAsSoonAsAnythingNewerArrives() {
        assertEquals(place(page, request), place(page, finished(40)))
        for (newer in listOf(listOf(report(41)), listOf(checkIn(41)), listOf(board(41)), reply(41))) {
            val (rows, atEnd) = place(page + newer, finished(40))
            assertEquals(page.map { it.key } + "admin:req" + newer.map { it.key }, rows.map { it.key })
            assertEquals(none, atEnd)
        }
    }

    @Test fun aMessageToAnotherChatSplitsTheReplyAroundIt() {
        val peer = ChatRow("peer", listOf(ChatPart("peer", "peerMessage", peerMessageId = "m", timestamp = time(35).toEpochMilli())))
        val (thinking, text) = reply(31)
        val rows = listOf(report(10), thinking, peer, text.copy(parts = text.parts.map { it.copy(timestamp = time(36).toEpochMilli()) }))
        assertEquals(listOf("report-10", "think-31", "admin:req", "peer", "text-31"), place(rows, finished(33)).first.map { it.key })
    }

    @Test fun anEmptyChatKeepsACardThatJustFinishedAndDrawsNoneWhileItsFirstPageLoads() {
        assertEquals(listOf("req"), place(emptyList(), finished(40)).second)
        assertEquals(none, place(emptyList(), finished(40), live = false).second)
    }
}
