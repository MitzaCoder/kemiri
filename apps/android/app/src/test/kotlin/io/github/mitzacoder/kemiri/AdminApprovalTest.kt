package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.admin.literal
import io.github.mitzacoder.kemiri.features.admin.uncheckedReason
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.features.notifications.*
import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.spec.ECGenParameterSpec
import java.util.Base64

class AdminApprovalTest {
    private val digest = "f6fb9f1f9b25e350f048dbc013acff482d3662cca0b8c01589db145d07807a4d"
    private val request = AdminRequest(requestId = "req", projectId = "demo", conversationId = 1,
        threadId = "main", argv = listOf("/bin/echo", "one two"), reason = "Test", cwd = "/tmp",
        timeoutSeconds = 10, fingerprint = digest, pins = listOf(AdminPin("/bin/echo", "/usr/bin/echo", 0, 33261, "abc")),
        createdAt = "", expiresAt = "", tries = 0, status = "waiting")
    @Test fun sudoStaysVisibleBeforeAndAfterReply() {
        val tool = ChatPart("call-one", "tool", name = "sudo", status = "running")
        val waiting = request.copy(callId = "one")
        val (live, pending) = placeAdminRequests(groupParts(listOf(tool)), listOf(waiting))
        assertTrue(pending.isEmpty())
        val active = CleanTranscriptList(cleanTranscript(live, running = true), emptyMap(), null)
        assertEquals(waiting, active.rows.single().adminRequest)

        val finished = request.copy(status = "ran") // Restored history without a stored call ID.
        val rows = groupParts(listOf(ChatPart("other", "tool", name = "board"),
            tool.copy(status = "done", text = """{"requestId":"req"}"""), ChatPart("reply", "text", "Done.")))
        val (restored, remaining) = placeAdminRequests(rows, listOf(finished))
        assertTrue(remaining.isEmpty())
        assertEquals(listOf("other", "admin:req", "reply"), restored.map { it.key })
        val clean = CleanTranscriptList(cleanTranscript(restored), emptyMap(), null)
        assertEquals(listOf("admin:req", "reply"), clean.rows.map { it.key })
    }

    private val sheet = AdminBeginResponse(id = "begin", attempt = "attempt", publicKey = "",
        aad = """["req","$digest","device",1,"attempt"]""", expiresAt = "", computer = "demo", user = "sam")

    @Test fun approvalMatchesServerJsonAndDisplayedArguments() {
        request.verifyApproval(sheet, "device")
        assertThrows(IllegalArgumentException::class.java) { request.copy(argv = listOf("/bin/echo", "one", "two")).verifyApproval(sheet, "device") }
        assertThrows(IllegalArgumentException::class.java) { request.verifyApproval(sheet, "other") }
        assertThrows(IllegalArgumentException::class.java) { request.copy(tries = 1).verifyApproval(sheet, "device") }
        assertEquals("\"a\\n\\u202e\"", literal("a\n\u202e"))
        assertEquals("\"\"", literal(""))
    }

    @Test fun uncheckedPinsKeepTheServerFieldOrderAndSayWhy() {
        val pin = AdminPin("/etc/demo", "/etc/demo", 0, 33056, "", unchecked = "unreadable", size = 12, stamp = "1:2:3:4")
        val json = """{"argv":["/bin/echo"],"reason":"Test","cwd":"/tmp","timeoutSeconds":10,"pins":[""" +
            """{"path":"/etc/demo","realPath":"/etc/demo","uid":0,"mode":33056,"sha256":"","unchecked":"unreadable","size":12,"stamp":"1:2:3:4"}]}"""
        val fingerprint = MessageDigest.getInstance("SHA-256").digest(json.encodeToByteArray())
            .joinToString("") { "%02x".format(it) }
        val sealed = request.copy(argv = listOf("/bin/echo"), pins = listOf(pin), fingerprint = fingerprint)
        sealed.verifyApproval(sheet.copy(aad = """["req","$fingerprint","device",1,"attempt"]"""), "device")
        assertTrue(uncheckedReason(pin).startsWith("Only root can read it."))
        assertTrue(uncheckedReason(pin.copy(unchecked = "too_large", size = 2_100_000_000)).startsWith("Too large to check (2.1 GB)."))
        assertEquals("Inside a folder only root can open. Nothing about it is checked.", uncheckedReason(pin.copy(unchecked = "hidden")))
    }

    @Test fun passwordIsClearedOnBothPathsAndEnvelopeUsesRawPoint() {
        val peer = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val challenge = sheet.copy(publicKey = Base64.getEncoder().encodeToString(peer.public.encoded.takeLast(65).toByteArray()))
        val password = "sample".encodeToByteArray()
        val envelope = Base64.getDecoder().decode(challenge.sealPassword(password))
        assertEquals(65 + 12 + password.size + 16, envelope.size)
        assertEquals(4, envelope.first().toInt())
        assertArrayEquals(ByteArray(password.size), password)
        val invalid = "invalid\n".encodeToByteArray()
        assertThrows(IllegalArgumentException::class.java) { challenge.sealPassword(invalid) }
        assertArrayEquals(ByteArray(invalid.size), invalid)
    }

    @Test fun administratorNoticeNeverOffersQuestionActions() {
        val id = java.util.UUID.randomUUID().toString()
        val payload = NotificationPayload(kind = "board_question", title = "", body = "", backendKey = "demo",
            projectId = "demo", workerId = null, scheduleId = null, tag = "admin:$id", at = "")
        assertEquals(id, payload.adminRequestId)
        assertNull(pushQuestionActions(payload))
        assertNull(payload.copy(kind = "reply").adminRequestId)
        assertNull(payload.copy(tag = "admin:other").adminRequestId)
    }
}
