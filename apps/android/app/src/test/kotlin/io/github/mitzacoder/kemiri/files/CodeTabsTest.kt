package io.github.mitzacoder.kemiri.files

import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.BackStack
import io.github.mitzacoder.kemiri.navigation.DiffLocation
import java.io.File
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class CodeTabsTest {
    private val chat = Destination.Chat("example", "sample")
    private fun tab(id: String, kept: Boolean) = RememberedCodeTab(id, Destination.Files(chat).open(id), id, kept = kept)

    @Test fun `portable tab rule cases`() {
        val fixture = generateSequence(File(".").absoluteFile) { it.parentFile }
            .map { it.resolve("packages/protocol/test-vectors/code-tabs.json") }.first { it.isFile }
        for (case in Json.parseToJsonElement(fixture.readText()).jsonArray) {
            val vector = case.jsonObject
            val name = vector.getValue("name").jsonPrimitive.content
            val limit = vector.getValue("limit").jsonPrimitive.int
            var group = RememberedCodeGroup()
            for (item in vector.getValue("steps").jsonArray) {
                val step = item.jsonArray
                fun id() = step[1].jsonPrimitive.content
                group = when (step[0].jsonPrimitive.content) {
                    "open" -> group.open(tab(id(), step[2].jsonPrimitive.boolean), limit)
                    "activate" -> group.activate(id())
                    "keep" -> group.keep(id())
                    "close" -> group.close(step[1].jsonArray.map { it.jsonPrimitive.content })
                    "reopen" -> group.reopen(limit)
                    "move" -> group.move(id(), step[2].jsonPrimitive.int)
                    else -> error("Unknown tab step: $step")
                }
            }
            val expected = vector.getValue("expected").jsonObject
            assertEquals(name, expected.getValue("tabs").jsonArray.map { it.jsonArray[0].jsonPrimitive.content to it.jsonArray[1].jsonPrimitive.boolean }, group.tabs.map { it.id to it.kept })
            assertEquals(name, expected.getValue("activeTab").jsonPrimitive.content, group.activeTab)
            assertEquals(name, expected.getValue("mru").jsonArray.map { it.jsonPrimitive.content }, group.mru)
            assertEquals(name, expected.getValue("closed").jsonArray.map { it.jsonPrimitive.content }, group.closed.map { it.id })
        }
    }

    @Test fun `phone limit and reopened positions`() {
        val first = tab("first", true).copy(firstVisibleLine = 48, selection = CodeResumeRange(48, 50))
        val group = (1..12).fold(RememberedCodeGroup().open(first)) { open, i -> open.open(tab("$i", true)) }
        assertEquals(12, group.tabs.size)
        assertEquals(first, group.closed.first())
        assertEquals(first, group.reopen().active)
    }

    @Test fun `switching between file and diff does not add a Back step`() {
        val file = Destination.Files(chat).open("src/source.kt")
        val diff = Destination.WorkingChanges(chat, file.root, "Project")
        val initial = BackStack(listOf(chat)).push(file)
        val changed = initial.replaceCodeTab(diff).replaceCodeTab(file.copy(folder = "other", path = "other/file.kt"))
        assertEquals(initial.back(), changed.back())
        assertEquals(initial.entries.size, changed.entries.size)
    }

    @Test fun `diff locations keep source identity and linked side separate from the line`() {
        val route = Destination.Changes(chat, "T1", "Review", diff = DiffLocation("src/sample.kt", 8, 12, "before"))
        val initial = CodeResumeState().open(route, kept = true)
        val moved = initial.open(route.copy(diff = DiffLocation("src/sample.kt", 40, 43, "after")))
        assertEquals(initial.tabs.active?.id, moved.tabs.active?.id)
        assertEquals(CodeResumeRange(40, 43, "after"), moved.tabs.active?.linkedRange)
        assertTrue(moved.tabs.active!!.kept)
        val compared = moved.open(route.copy(diff = route.diff!!.copy(commitHash = "a".repeat(40))))
        assertEquals(2, compared.tabs.group.tabs.size)
        assertNotEquals(moved.tabs.active?.id, compared.tabs.active?.id)
        val file = compared.open(Destination.Files(chat).open("src/sample.kt"), kept = true)
        assertEquals(3, file.tabs.group.tabs.size)
        val restored = Json.decodeFromString<CodeResumeState>(Json.encodeToString(file))
        assertEquals(file.tabs.group, restored.tabs.group)
    }

    @Test fun `empty group still remembers the browsed folder`() {
        val folder = Destination.Files(chat).browse("src")
        val state = CodeResumeState().open(folder)
        assertTrue(state.tabs.group.tabs.isEmpty())
        assertEquals(folder, codeResumeDestination(rememberCodeScope(emptyList(), codeResumeScope(chat), state), chat))
    }

    @Test fun `return switches view settings and retains position`() {
        val file = Destination.Files(chat).open("source.kt", 17, 19)
        val tour = Destination.Files(chat, tourId = "example-tour")
        val initial = CodeResumeState().open(file, kept = true)
        val state = initial.withTab(initial.tabs.active!!.copy(firstVisibleLine = 40)).copy(sourceMode = true).captureView()
            .open(tour).copy(tourStep = "second").captureView().open(file)
        assertEquals(40, state.tabs.active?.firstVisibleLine)
        assertEquals(CodeResumeRange(17,19), state.tabs.active?.linkedRange)
        assertEquals(true, state.sourceMode)
        val restored = Json.decodeFromString<CodeResumeState>(Json.encodeToString(state)).open(tour)
        assertEquals("second", restored.tourStep)
        assertEquals(2, restored.tabs.group.tabs.size)
    }
}
