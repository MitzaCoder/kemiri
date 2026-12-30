package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.protocol.ThreadsMessagesResponseMessagesItem
import kotlinx.serialization.json.*
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** The rows of one transcript item in `fixtures/clean-chat.json` and `fixtures/chat-page-rows.json`. */
internal fun fixtureRows(item: JsonObject): List<ChatRow> {
    val key = item.s("key")
    val kind = item.s("kind")
    if (kind == "turn") {
        val parts = item["parts"].objects().map { p ->
            val type = p.s("type")
            if (type in setOf("error", "stopped")) ChatPart("$key-end", "notice", status = type)
            else ChatPart("$key:${p.s("key")}", type, p.s("text"), p.s("name"), if (p.s("isError") == "true") "error" else p.s("status"), arguments = p["arguments"], sourceEntryId = p["answerId"]?.let { 42L })
        }
        val rows = groupParts(parts)
        return rows.mapIndexed { index, row -> row.copy(key = "$key:$index", turn = if (index == rows.lastIndex) TurnMeta(timestamp = item.s("timestamp").toLongOrNull()) else null) }
    }
    val text = when (kind) {
        "checkin" -> "[check-in]\n${item.s("body")}"
        "board" -> "[board] ${item.s("summary")}"
        "report" -> if (item.s("ok") == "true") "[worker ${item.s("workerId")} reported]" else "[worker ${item.s("workerId")} failed: unavailable]"
        "thread" -> "[thread ${item.s("threadId")} ${item.getValue("notice").jsonObject.s("kind")}]"
        else -> item.s("text")
    }
    val type = when (kind) {
        "checkin", "board", "report", "thread" -> "notice"
        "threadMessage" -> "peerMessage"
        else -> kind
    }
    return listOf(ChatRow(key, listOf(ChatPart(key, type, text, timestamp = item.s("timestamp").toLongOrNull(), peerMessageId = item["message"].obj()?.s("id")))))
}

class CleanTranscriptTest {
    private fun keys(rows: List<ChatRow>) = JsonArray(rows.map { JsonPrimitive(it.key.substringBefore(':')) }.distinct())
    private fun describe(row: CleanRow): JsonElement = when (row) {
        is CleanRow.Original -> JsonPrimitive(row.row.key)
        is CleanRow.Pages -> JsonPrimitive(row.card.key)
        is ActivityFold -> buildJsonObject {
            put("fold", row.headline.row.key)
            put("groups", JsonArray(row.groups.map { keys(it.rows) }))
            put("more", row.more)
            row.start?.let { put("start", it) }
            row.end?.let { put("end", it) }
        }
        is CleanRow.Reply -> buildJsonObject {
            put("reply", row.rows.first().key.substringBefore(':'))
            put("before", keys(row.before))
            put("steps", stepCount(row.before + row.rows))
        }
        is CleanRow.Work -> buildJsonObject { put("work", keys(row.rows)) }
        is CleanRow.Working -> buildJsonObject { put("working", row.steps) }
    }

    @Test fun onlyExactQuietRepliesFoldAfterLabelledChecksAndReports() {
        fun project(label: String, text: String) = cleanTranscript(listOf(
            ChatRow("input", listOf(ChatPart("input", "notice", "[board] test", harnessInput = label, harnessSource = "reader"))),
            ChatRow("reply", listOf(ChatPart("reply", "text", text))),
        ))
        for (label in listOf("checkin", "report")) {
            assertEquals(1, project(label, "[quiet]").size)
            assertEquals(2, project(label, "Preview ready.").size)
            assertEquals(2, project(label, "[quiet] Should I merge?").size)
            assertEquals(1, project(label, "[quiet] unison next.").size)
        }
        assertEquals(1, project("failure", "[quiet]").size)
    }

    @Test fun liveStepsOpenInPlaceUntilTheAnswer() {
        val tool = ChatPart("read", "tool", name = "read", status = "running")
        val row = ChatRow("read", listOf(tool))
        val live = cleanTranscript(listOf(row), running = true)
        assertEquals(CleanRow.Working(1, "Reading files…", listOf(row)), live.single())
        val open = CleanTranscriptList(live, emptyMap(), "read")
        assertEquals(row, open.rows.last())
        val done = row.copy(parts = listOf(tool.copy(status = "done")))
        assertEquals("Thinking…", (cleanTranscript(listOf(done), running = true).single() as CleanRow.Working).status)
        val answer = ChatRow("reply", listOf(ChatPart("answer", "text", "Ready.")))
        assertEquals(CleanRow.Reply(listOf(done, answer), emptyList()), cleanTranscript(listOf(done, answer), running = true).single())
    }

    @Test fun sharedConversations() {
        val cases = Json.parseToJsonElement(File("../../../fixtures/clean-chat.json").readText()).jsonArray
        for (case in cases.map { it.jsonObject }) {
            val items = case["items"].objects()
            val peers = items.mapNotNull { it["message"] }.map { Json.decodeFromJsonElement<ThreadsMessagesResponseMessagesItem>(it) }.associateBy { it.id }
            val output = cleanTranscript(items.flatMap(::fixtureRows), peers, case.s("viewing").ifEmpty { "main" }, case.s("running") == "true", saved = setOf(42L))
            assertEquals(case.s("name"), case["expected"], JsonArray(output.map(::describe)))
            case["shown"]?.let { shown ->
                val texts = output.filterIsInstance<CleanRow.Reply>().map { visibleReplyText(it.rows) }
                assertEquals(case.s("name"), shown.jsonArray.map { it.jsonPrimitive.content }, texts)
            }
        }
    }

    @Test fun linksOpenMergedChecksAndSavedAnswersStayVisible() {
        fun check(id: String) = ChatRow(id, listOf(ChatPart(id, "notice", "[check-in]\nworker maps")))
        val answer = ChatRow("answer", listOf(ChatPart("answer", "text", "On track.", sourceEntryId = 42)), TurnMeta())
        val rows = listOf(check("first"), answer, check("last"))
        val items = cleanTranscript(rows)
        assertEquals(listOf("fold:last"), CleanTranscriptList(items, emptyMap(), null).rows.map { it.key })
        assertEquals(listOf("fold:last", "checks:last", "first", "answer", "last"),
            CleanTranscriptList(items, emptyMap(), "answer").rows.map { it.key })
        val saved = cleanTranscript(rows, saved = setOf(42L))
        assertEquals(listOf("fold:first", "answer", "fold:last"), CleanTranscriptList(saved, emptyMap(), null).rows.map { it.key })
    }

    @Test fun toolsAfterTextMoveUnderTheSameFooter() {
        val text = ChatRow("text", listOf(ChatPart("text", "text", "Opening the file.")))
        val tool = ChatRow("read", listOf(ChatPart("read", "tool", name = "read")), TurnMeta(model = "example"))
        val items = cleanTranscript(listOf(text, tool))
        val closed = CleanTranscriptList(items, emptyMap(), null)
        assertEquals("1 step", closed.footers["text"]?.label)
        assertEquals(tool.turn, closed.rows.single().turn)
        val open = CleanTranscriptList(items, emptyMap(), "read")
        assertEquals(listOf("text", "read"), open.rows.map { it.key })
        assertEquals(null, open.rows.last().turn)
    }
}
