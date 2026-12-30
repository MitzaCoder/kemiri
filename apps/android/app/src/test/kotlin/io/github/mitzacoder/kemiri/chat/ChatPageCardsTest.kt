package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.data.ChatPages
import io.github.mitzacoder.kemiri.data.applyChatPagesChange
import io.github.mitzacoder.kemiri.protocol.*
import java.io.File
import java.time.Instant
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class ChatPageCardsTest {
    private fun time(minute: Int) = Instant.parse("2026-01-01T10:00:00Z").plusSeconds(minute * 60L)
    private fun page(id: String, minute: Int, version: Long = 1, latest: Long = version, group: String = "task:T1", job: ChatPageJob? = null) = ChatPage(
        id = "$id~$version", artifactId = id, version = version, at = time(minute).toString(), savedAt = time(minute).toString(), title = id, sentence = null,
        headings = emptyList(), name = "$id.html", kind = "text", mimeType = "text/html", size = 1, durationSeconds = null, picture = null, workerId = "w",
        taskId = "T1", taskTitle = "Beds", group = group, latestVersion = latest, pinned = false, job = job)

    @Test fun sharedCards() {
        val cases = Json.parseToJsonElement(File("../../../fixtures/chat-pages.json").readText()).jsonArray
        assertTrue(cases.isNotEmpty())
        for (case in cases.map { it.jsonObject }) {
            val pages = case["pages"].objects().map { p ->
                page(p.s("artifactId"), 0, p.s("version").toLong(), p.s("latestVersion").toLong(), p.s("group")).copy(id = p.s("id"), at = p.s("at"))
            }
            val messages = case["messages"].objects().map { ChatPageMessage(isoMs(it.s("at")), it.s("owner") == "true") }
            val expected = case["cards"].objects().map { card ->
                listOf(card.s("key"), isoMs(card.s("at")), card.getValue("pages").jsonArray.map { it.jsonPrimitive.content }, card.s("folded") == "true")
            }
            assertEquals(case.s("name"), expected, chatPageCards(pages, messages).map { card -> listOf(card.key, card.at, card.pages.map { it.id }, card.folded) })
        }
    }

    @Test fun sharedPlaces() {
        val cases = Json.parseToJsonElement(File("../../../fixtures/chat-page-rows.json").readText()).jsonArray
        assertTrue(cases.isNotEmpty())
        for (case in cases.map { it.jsonObject }) {
            val rows = case["items"].objects().flatMap(::fixtureRows)
            val pages = case["pages"].objects().map { p ->
                val job = p["job"].obj()?.let { ChatPageJob(it.s("threadId"), it.s("title")) }
                page(p.s("artifactId"), 0, p.s("version").toLong(), p.s("latestVersion").toLong(), p.s("group"), job)
                    .copy(at = p.s("at"), workerId = p.getValue("workerId").jsonPrimitive.contentOrNull)
            }
            val times = rowTimesByKey(rows, emptyMap())
            val items = cleanTranscript(rows)
            fun cards(clean: Boolean) = chatPageCards(pagesWithCards(pages, times.values.firstOrNull(), clean), chatPageMessages(items, times))
            fun name(key: String) = if (key.startsWith("pages:")) key else key.substringBefore(':')
            fun expected(view: String) = case[view]?.jsonArray?.map { it.jsonPrimitive.content }
            val clean = CleanTranscriptList(withPageCards(items, cards(true), times), emptyMap(), null).rows
            assertEquals(case.s("name"), expected("clean"), clean.map { name(it.key) })
            expected("full")?.let { full ->
                assertEquals(case.s("name"), full, withPageCardRows(advancedTranscript(rows, emptySet()), cards(false), times).map { name(it.key) }.distinct())
            }
        }
    }

    private fun owner(minute: Int) = ChatRow("user-$minute", listOf(ChatPart("user-$minute", "user", "Go on", harnessInput = "owner", timestamp = time(minute).toEpochMilli())))
    private fun report(minute: Int) = ChatRow("report-$minute", listOf(ChatPart("report-$minute", "notice", "[worker bed reported]\n\nReady.", harnessInput = "report", harnessSource = "bed", timestamp = time(minute).toEpochMilli())))
    private fun reply(minute: Int, text: String = "Here it is.") = listOf(
        ChatRow("think-$minute", listOf(ChatPart("think-$minute", "thinking", "Hm"))),
        ChatRow("text-$minute", listOf(ChatPart("text-$minute", "text", text)), TurnMeta(timestamp = time(minute).toEpochMilli())))

    private fun clean(rows: List<ChatRow>, vararg pages: ChatPage, running: Boolean = false): List<String> {
        val items = cleanTranscript(rows, running = running)
        val times = rowTimesByKey(rows, emptyMap())
        val cards = chatPageCards(pages.toList(), chatPageMessages(items, times))
        return CleanTranscriptList(withPageCards(items, cards, times), emptyMap(), null).rows.map { it.key }
    }

    @Test fun theActivityLineStaysAboveTheCardAndIsNotSplit() {
        // The page is saved shortly before the worker's report, or between two reports of one line.
        assertEquals(listOf("user-0", "fold:report-21", "pages:a~1", "text-22"), clean(listOf(owner(0), report(21)) + reply(22), page("a", 20)))
        assertEquals(listOf("user-0", "fold:report-30", "pages:a~1"), clean(listOf(owner(0), report(10), report(30)), page("a", 20)))
        // The line of running work stays last.
        val call = ChatRow("call", listOf(ChatPart("call", "tool", name = "read", status = "running")))
        assertEquals(listOf("user-0", "pages:a~1", "working:call"), clean(listOf(owner(0), call), page("a", 20), running = true))
    }

    @Test fun quietRepliesAndReportsDoNotSeparateOrFoldPages() {
        val rows = listOf(owner(0), report(11)) + reply(12, "[quiet]") + report(21)
        assertEquals(listOf("user-0", "fold:report-21", "pages:a~1"), clean(rows, page("a", 10), page("b", 20)))
        assertEquals(listOf("user-0", "fold:report-11", "pages:a~1", "text-12", "fold:report-21", "pages:b~1"),
            clean(listOf(owner(0), report(11)) + reply(12) + report(21), page("a", 10), page("b", 20)))
    }

    @Test fun aJobsPageFollowsItsFinishedNotice() {
        fun notice(minute: Int, id: String, kind: String) = ChatRow("$id-$kind", listOf(ChatPart("$id-$kind", "notice", "Done.", harnessInput = kind, harnessSource = id, timestamp = time(minute).toEpochMilli() + 5)))
        val rows = listOf(owner(0), notice(20, "other", "finished"), notice(20, "seeds", "finished"), owner(30))
        val seeds = page("a", 20, group = "job:seeds", job = ChatPageJob("seeds", "Seeds"))
        assertEquals(listOf("user-0", "other-finished", "seeds-finished", "pages:a~1", "user-30"), clean(rows, seeds))
        // Without its notice in the loaded rows it stands at its time.
        assertEquals(listOf("user-0", "pages:a~1", "user-30"), clean(listOf(owner(0), owner(30)), seeds))
        val advanced = withPageCardRows(rows, chatPageCards(listOf(seeds), emptyList()), rowTimesByKey(rows, emptyMap()))
        assertEquals(listOf("user-0", "other-finished", "seeds-finished", "pages:a~1", "user-30"), advanced.map { it.key })
    }

    @Test fun changesKeepTheLoadedRangeAndItsOrder() {
        val since = time(5).toEpochMilli()
        val list = applyChatPagesChange(listOf(page("b", 20)), listOf(page("a", 10), page("old", 1)), emptyList(), since)
        assertEquals(listOf("a~1", "b~1"), list.map { it.id })
        assertEquals(listOf("b~1"), applyChatPagesChange(list, emptyList(), listOf("a~1"), since).map { it.id })
    }

    @Test fun asksOnlyForWhatThisConnectionHasNotAnswered() = runBlocking {
        val asked = mutableListOf<Pair<String?, String?>>()
        lateinit var chat: ChatPages
        var push: ArtifactsChatPagesChangedEvent? = null
        val all = listOf(page("a", 1), page("b", 11), page("c", 21))
        chat = ChatPages { since, before ->
            asked += since to before
            push?.let(chat::accept)
            // One page per answer, newest first.
            val found = all.filter { (since == null || Instant.parse(it.at) >= Instant.parse(since)) && (before == null || Instant.parse(it.at) < Instant.parse(before)) }.reversed()
            ArtifactsChatPagesResponse(id = "x", pages = found.take(1), nextBefore = found.first().at.takeIf { found.size > 1 })
        }
        chat.load(time(10).toEpochMilli(), 1)
        assertEquals(listOf(time(10).toString() to null, time(10).toString() to time(21).toString()), asked)
        assertEquals(listOf("b~1", "c~1"), chat.pages.value.map { it.id })
        asked.clear()
        chat.load(time(10).toEpochMilli(), 1)
        chat.load(time(15).toEpochMilli(), 1)
        assertEquals(emptyList<Any>(), asked)
        chat.load(time(0).toEpochMilli(), 1)
        assertEquals(listOf(time(0).toString() to time(10).toString()), asked)
        assertEquals(listOf("a~1", "b~1", "c~1"), chat.pages.value.map { it.id })
        // After a reconnect everything is asked again, and what is pushed meanwhile is newer than the answer.
        push = ArtifactsChatPagesChangedEvent(projectId = "p", threadId = "main", pages = listOf(page("d", 30)), removed = listOf("b~1"))
        chat.load(time(0).toEpochMilli(), 2)
        assertEquals(listOf("a~1", "c~1", "d~1"), chat.pages.value.map { it.id })
    }

    @Test fun theReadersPlaceIsHeldWhenTheListWouldMoveIt() {
        val before = listOf("user", "pages:a", "text", "end")
        fun hold(screen: List<RowOnScreen>, after: List<String>, refolded: Set<String> = emptySet(), anchored: Boolean = true) = rowToHold(screen, anchored, before, after, refolded)?.key
        val onCard = listOf(RowOnScreen("user", -20), RowOnScreen("pages:a", 30), RowOnScreen("text", 400))
        // An activity line appears above the card that is being read.
        assertEquals("pages:a", hold(onCard, listOf("user", "fold", "pages:a", "text", "end")))
        // Rows above the screen or below the card need nothing.
        assertNull(hold(onCard, listOf("older", "user", "pages:a", "text", "end")))
        assertNull(hold(onCard, listOf("user", "pages:a", "fold", "text", "end")))
        val underTheEdge = listOf(RowOnScreen("pages:a", -200), RowOnScreen("text", 150))
        assertEquals("text", hold(underTheEdge, before, refolded = setOf("pages:a")))
        assertNull(hold(listOf(RowOnScreen("pages:a", 0), RowOnScreen("text", 350)), before, refolded = setOf("pages:a")))
        // The card joined an older page and has another key, or was deleted.
        assertEquals("text", hold(underTheEdge, listOf("pages:z", "text", "end")))
        // The list holds the line about earlier messages, not the row under it.
        assertEquals("user", hold(onCard, listOf("older") + before, anchored = false))
    }

    @Test fun titlesOfSeveralPagesAndRememberedFolds() {
        val pages = listOf("Long rows", "Keyhole beds", "Square feet").map { page(it, 1) }
        val card = chatPageCards(pages, emptyList()).single()
        assertEquals("Beds", pageCardOrigin(card) { it.taskTitle })
        assertNull(pageCardOrigin(card) { it.title })
        assertEquals("3 pages", pageCardCount(card))
        assertEquals("3 files", pageCardCount(card.copy(pages = pages.take(2) + page("list", 1).copy(name = "list.md", mimeType = "text/markdown"))))
        assertEquals("Long rows, Keyhole beds and Square feet", pageCardNames(pages))
        assertEquals("a, b, c and 2 more", pageCardNames(listOf("a", "b", "c", "d", "e").map { page(it, 1) }))
        assertEquals(mapOf("b" to true, "a" to false), rememberFold(rememberFold(rememberFold(mapOf("x" to true), "a", true, false, 2), "b", true, false, 2), "a", false, true, 2))
        // Folded and opened again: nothing to remember.
        assertEquals(emptyMap<String, Boolean>(), rememberFold(rememberFold(emptyMap(), "a", true, false), "a", false, false))
    }
}
