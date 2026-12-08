package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.navigation.ChatHighlight
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.tasks.task
import org.junit.Assert.*
import org.junit.Test

class CodeChatSheetTest {
    @Test fun pullReaderKeepsItsOwnDraftAndDeduplicatesCodeChips() {
        val reader = PullReaderChat()
        val chip = CodeContextAnchor(path = "menu.ts", source = CodeContextSourcePull(ref = "example-org/bakery#42"), side = "after", startLine = 1, endLine = 1, quotedText = "const count = 1;")
        assertFalse(reader.coordinatorSelected)
        reader.ask(listOf(chip), "Explain this change.")
        reader.coordinatorSelected = true
        reader.coordinatorSelected = false
        reader.ask(listOf(chip), "Another question")
        assertEquals(listOf(chip), reader.anchors)
        assertEquals("Explain this change.", reader.question)
    }

    @Test fun peekStatusShowsOnlyTheHighestPriority() {
        assertEquals(CodeChatStatus(CodeChatTone.NeedsYou, "Needs you · Confirm rounding"),
            codeChatStatus("Confirm rounding", "Failed", "read", "Done"))
        assertEquals(CodeChatStatus(CodeChatTone.Error, "Error · Failed"), codeChatStatus(null, "Failed", "read", "Done"))
        assertEquals(CodeChatStatus(CodeChatTone.Working, "Working · read"), codeChatStatus(null, null, "read", "Done"))
        assertEquals(CodeChatStatus(CodeChatTone.Unread, "New reply · Done"), codeChatStatus(null, null, null, "Done"))
        assertNull(codeChatStatus(null, null, null, null))
    }

    @Test fun verticalGesturesStepBetweenPeekHalfAndFull() {
        assertEquals(CodeChatHeight.Half, CodeChatHeight.Peek.raised())
        assertEquals(CodeChatHeight.Full, CodeChatHeight.Half.raised())
        assertEquals(CodeChatHeight.Full, CodeChatHeight.Full.raised())
        assertEquals(CodeChatHeight.Half, CodeChatHeight.Full.lowered())
        assertEquals(CodeChatHeight.Peek, CodeChatHeight.Half.lowered())
        assertEquals(CodeChatHeight.Peek, CodeChatHeight.Peek.lowered())
    }

    @Test fun taskCoordinatorWinsOverOriginAndCheckout() {
        val worker = Destination.Chat("backend", "project", "background", "worker", ChatHighlight.Entry(4))
        assertEquals(Destination.Chat("backend", "project", "billing"),
            codeChatRecipient(worker, task("T1").copy(coordinatorId = "billing"), "T1", CodeRootThread(threadId = "other")))
        assertEquals(Destination.Chat("backend", "project"),
            codeChatRecipient(worker, task("T1"), "T1", CodeRootProject()))
    }

    @Test fun filesKeepOriginAndWorkingChangesKeepTheCheckoutConversation() {
        val worker = Destination.Chat("backend", "project", "background", "worker", ChatHighlight.Entry(4))
        assertEquals(Destination.Chat("backend", "project", "background"), codeChatRecipient(worker, null, null, null))
        assertEquals(Destination.Chat("backend", "project", "other"), codeChatRecipient(worker, null, null, CodeRootThread(threadId = "other")))
    }
    @Test fun standaloneCommitCitationDoesNotBecomeATaskReference() {
        val chat = Destination.Chat("backend", "project", "background")
        val hash = "a".repeat(40)
        val standalone = Destination.Changes(chat, hash, "Commit", commitHash = hash)
        assertNull(codeChatTaskId(standalone))
        assertEquals(chat, codeChatRecipient(chat, null, codeChatTaskId(standalone), null))
        assertEquals("T1", codeChatTaskId(Destination.Changes(chat, "T1", "Task", commitHash = hash)))
    }
}
