package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.admin.literal
import io.github.mitzacoder.kemiri.features.notifications.*
import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.spec.ECGenParameterSpec
import java.util.Base64

class AdminApprovalTest {
    private val digest = "f6fb9f1f9b25e350f048dbc013acff482d3662cca0b8c01589db145d07807a4d"
    private val request = AdminRequest(requestId = "req", projectId = "demo", conversationId = 1,
        threadId = "main", argv = listOf("/bin/echo", "one two"), reason = "Test", cwd = "/tmp",
        timeoutSeconds = 10, fingerprint = digest, pins = listOf(AdminPin("/bin/echo", "/usr/bin/echo", 0, 33261, "abc")),
        createdAt = "", expiresAt = "", tries = 0, status = "waiting")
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
