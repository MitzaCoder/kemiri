package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.protocol.EntryRecord
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ChatTranscriptTest {
    private fun entry(id: Long, kind: String, message: String, data: String? = null) = EntryRecord(id, 1, kind, listOf(Json.parseToJsonElement(message)), data?.let(Json::parseToJsonElement))
    @Test fun realThreadInputWhitespaceAndNestedFailureAreNotUserText() {
        for (text in listOf("  [thread poster finished]\nDone", "[thread poster failed: bad [input]]", " [from poster] hello", "[thread poster waiting]future")) {
            val message = buildJsonObject { put("role", "user"); put("content", text) }
            assertEquals(text, "notice", transcript(listOf(EntryRecord(1, 1, "pi.user", listOf(message))), null).single().parts.single().kind)
        }
    }
    @Test fun malformedThreadMarkersStayUserTextAndImagesPreventInjection() {
        for(text in listOf("[from ] hello", "[thread] hello", "[board]game")) {
            val message = buildJsonObject { put("role","user"); put("content",text) }
            assertEquals("user",transcript(listOf(EntryRecord(1,1,"pi.user",listOf(message))),null).single().parts.single().kind)
        }
        val image = entry(1,"pi.user","""{"role":"user","content":[{"type":"text","text":"[thread poster finished] Done"},{"type":"image","data":"abc","mimeType":"image/png"}]}""")
        assertEquals(listOf("user","image"),transcript(listOf(image),null).flatMap { it.parts }.map { it.kind })
    }
    @Test fun completeWorkerFailuresKeepNestedBracketsAndMultilineReasonsOutOfUserBubbles() {
        assertEquals(WorkerNotice("failure","w","denied [403]\nretry failed [timeout]"),parseWorkerNotice("  [worker w failed: denied [403]\nretry failed [timeout]]  "))
        assertEquals(WorkerNotice("report","w","Ordinary report"),parseWorkerNotice(" [worker w reported]\nOrdinary report "))
        for(text in listOf("[worker w failed: denied [403]]", "  [worker w failed: denied [403]\nretry failed [timeout]]  ", "[worker w failed: reason ends in reported]]", " [worker w reported]\nOrdinary report")) {
            val message = buildJsonObject { put("role","user"); put("content",text) }
            val part = transcript(listOf(EntryRecord(1,1,"pi.user",listOf(message))),null).single().parts.single()
            assertEquals(text,"notice",part.kind)
            assertEquals(text,part.text)
        }
        val image = entry(1,"pi.user","""{"role":"user","content":[{"type":"text","text":"[worker w failed: denied [403]]"},{"type":"image","data":"abc","mimeType":"image/png"}]}""")
        assertEquals(listOf("user","image"),transcript(listOf(image),null).flatMap { it.parts }.map { it.kind })
        for(text in listOf("ordinary typed text", "[worker w failed: denied] extra", "[worker w pending]")) {
            val message = buildJsonObject { put("role","user"); put("content",text) }
            assertEquals("user",transcript(listOf(EntryRecord(1,1,"pi.user",listOf(message))),null).single().parts.single().kind)
        }
    }
    @Test fun settledWinsOverLiveAndDetailsBelongToMessage() {
        val call = entry(1,"pi.assistant","""{"role":"assistant","content":[{"type":"toolCall","id":"a","name":"bash","arguments":{"command":"pwd"}}]}""")
        val result = entry(2,"pi.tool-result","""{"role":"toolResult","toolCallId":"a","content":[{"type":"text","text":"output"}],"details":{"exit":2},"isError":true}""", """{"diagnostics":[{"code":"exit_code","message":"Command exited with code 2"}]}""")
        val live = Json.parseToJsonElement("""{"tools":[{"callId":"a","name":"bash","status":"running","output":"old"}]}""")
        val rows = transcript(listOf(call,result),live)
        assertEquals(1,rows.size)
        val tool = rows.single().parts.single()
        assertEquals("output",tool.text)
        assertEquals("exited",tool.status)
        assertEquals(2,tool.details?.jsonObject?.get("exit")?.jsonPrimitive?.int)
    }
    @Test fun codingGroupsKeepThinkingInsideButNotAfter() {
        val parts = listOf(ChatPart("a","tool",name="read"),ChatPart("b","thinking"),ChatPart("c","tool",name="edit"),ChatPart("d","thinking"),ChatPart("e","tool",name="board"))
        assertEquals(listOf(3,1,1),groupParts(parts).map { it.parts.size })
    }
    @Test fun labelledInputsOverrideTheLegacyPrefix() {
        val message = """{"role":"user","content":"[board] test"}"""
        fun part(label: String) = transcript(listOf(entry(1,"pi.user",message,"""{"harnessInput":"$label","sourceId":"reader"}""")),null).single().parts.single()
        assertEquals("user", part("owner").kind)
        assertEquals(InjectedInput.CheckIn("[board] test"), injectedInput(part("checkin")))
        assertEquals(InjectedInput.Report(WorkerNotice("failure", "reader", "[board] test")), injectedInput(part("failure")))
        assertTrue(isQuietReply("[quiet]"))
        assertTrue(isQuietReply("[quiet] unison next."))
        assertTrue(isQuietReply("[qui"))
        assertFalse(isQuietReply("[quiet] Should I merge?"))
        assertFalse(isQuietReply("[quiet] Warning: disk is full"))
        assertFalse(isQuietReply("[quiet] one\ntwo"))
        assertFalse(isQuietReply("Done. [quiet]"))
        assertEquals("unison", stripQuietMarker("[quiet] unison"))
        assertEquals("", stripQuietMarker(" [qui"))
        assertEquals("[1] item", stripQuietMarker("[1] item"))
    }
    @Test fun injectedInputsAndImageOnlyInputsAreNotLost() {
        val rows = transcript(listOf(entry(1,"pi.user","""{"role":"user","content":"[worker abc reported]\nDone"}"""),entry(2,"pi.user","""{"role":"user","content":[{"type":"image","data":"abc","mimeType":"image/png"}]}""")),null)
        assertEquals("notice",rows[0].parts.single().kind)
        assertEquals("image",rows[1].parts.single().kind)
    }
    @Test fun liveMessageReplacedByIdenticalSettledMessage() {
        val message = """{"role":"assistant","timestamp":123,"content":[{"type":"text","text":"hello"}]}"""
        assertEquals(1, transcript(listOf(entry(1,"pi.assistant",message)),Json.parseToJsonElement("""{"generation":{"message":$message}}""")).size)
    }
    @Test fun codemodeFlattensOnlyParseableSingleCallsAndClassifiesNestedExit() {
        val nested = Json.parseToJsonElement("""{"id":1,"name":"bash","args":"{\"command\":\"pwd\"}","status":"ok"}""").jsonObject
        val script = ChatPart("s","tool","Script completed\nWall time 1 seconds\nOutput:\nhello", "codemode","done",Json.parseToJsonElement("""{"code":"return await tools.bash({command:'pwd'})"}"""), nested = listOf(nested))
        val flat = unwrapScript(script)
        assertEquals("bash",flat.name)
        assertEquals("hello",flat.text)
        assertNotNull(flat.viaScript)
        assertEquals("exited",nestedCallStatus(Json.parseToJsonElement("""{"status":"error","error":"Command exited with code 2"}""").jsonObject))
        assertEquals("cancelled",nestedCallStatus(Json.parseToJsonElement("""{"status":"cancelled"}""").jsonObject))
        assertEquals("codemode",unwrapScript(script.copy(nested = listOf(nested,nested))).name)
    }
    @Test fun orphanResultsAndInterruptedCallsRemainVisible() {
        assertEquals("done",transcript(listOf(entry(1,"pi.tool-result","""{"role":"toolResult","toolCallId":"x","toolName":"read","content":"ok","details":{"diff":"here"}}""")),null).single().parts.single().status)
        assertEquals("interrupted",transcript(listOf(entry(1,"pi.assistant","""{"role":"assistant","content":[{"type":"toolCall","id":"x","name":"read"}]}""")),null).single().parts.single().status)
    }
    @Test fun consecutiveIdenticalErrorsCollapseWithoutCrossingTurns() {
        fun error(id: Long, detail: String) = entry(id, "pi.assistant", """{"role":"assistant","content":[],"stopReason":"error","errorMessage":"$detail"}""")
        val breaks = entry(5, "pi.user", """{"role":"user","content":"Try something else"}""")
        val rows = transcript(listOf(error(1, "fetch failed"), error(2, "fetch failed"), error(3, "bad key"), error(4, "fetch failed"), breaks, error(6, "fetch failed")), null)
        val errors = rows.flatMap { it.parts }.filter { it.status == "error" }
        assertEquals(listOf(2, 1, 1, 1), errors.map { it.errorCount })
        assertEquals("The model request failed 2 times.", errors.first().text)
        assertEquals("fetch failed", errors.first().detail)
    }

    @Test fun outageAndTerminalFailureKeepRawTextInDetails() {
        val outage = Json.parseToJsonElement("""{"providerOutage":{"label":"Anthropic","error":"fetch failed","tries":4,"retryAt":1000}}""")
        val notice = transcript(emptyList(), outage).single().parts.single()
        assertTrue(notice.text.startsWith("Can't reach Anthropic."))
        assertEquals(4, notice.tries)
        assertEquals("fetch failed", notice.detail)
        val failure = Json.parseToJsonElement("""{"runFailure":{"reason":"network_error","first":1,"providerLabel":"Anthropic","assistantError":"Could not reach the model provider.","detail":"fetch failed"}}""")
        val assistant = entry(1, "pi.assistant", """{"role":"assistant","content":[],"stopReason":"error","errorMessage":"Could not reach the model provider."}""")
        val terminal = transcript(listOf(assistant), failure).single().parts.single()
        assertEquals("The last run stopped because it couldn't reach Anthropic.", terminal.text)
        assertEquals("fetch failed", terminal.detail)
    }

    @Test fun toolResultsAndUserMessagesReadReferencedAndInlineImagesAndRejectUnsafeUrls() {
        val url = "/attachments/proj-1/1/${"a".repeat(32)}"
        val call = entry(1, "pi.assistant", """{"role":"assistant","content":[{"type":"toolCall","id":"c1","name":"read","arguments":{"path":"shot.png"}},{"type":"toolCall","id":"c2","name":"read","arguments":{"path":"legacy.png"}}]}""")
        val refResult = entry(2, "pi.tool-result", """{"role":"toolResult","toolCallId":"c1","toolName":"read","content":[{"type":"image","mimeType":"image/png","url":"$url","attachmentId":"${"a".repeat(32)}","size":2048,"name":"shot.png"},{"type":"image","mimeType":"image/png","url":"https://evil.example/x.png"},{"type":"image","mimeType":"image/png","url":"/attachments/../escape"}]}""")
        val inlineResult = entry(3, "pi.tool-result", """{"role":"toolResult","toolCallId":"c2","toolName":"read","content":[{"type":"image","mimeType":"image/png","data":"QUJD"}]}""")
        val userRef = entry(4, "pi.user", """{"role":"user","content":[{"type":"image","mimeType":"image/webp","url":"$url","name":"pasted.webp"}]}""")

        val rows = transcript(listOf(call, refResult, inlineResult, userRef), null)
        val parts = rows.flatMap { it.parts }
        val firstTool = parts.first { it.key == "call-c1" }
        assertEquals(listOf(TranscriptImage(url = url, mimeType = "image/png", name = "shot.png", size = 2048L)), firstTool.images)

        val secondTool = parts.first { it.key == "call-c2" }
        assertEquals(listOf(TranscriptImage(data = "QUJD", mimeType = "image/png")), secondTool.images)

        val userImage = parts.last { it.kind == "image" }
        assertEquals(listOf(TranscriptImage(url = url, mimeType = "image/webp", name = "pasted.webp")), userImage.images)
    }

}
