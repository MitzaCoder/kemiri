package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.navigation.ChatHighlight
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.tasks.task
import org.junit.Assert.*
import org.junit.Test

class CodeChatSheetTest {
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
}
