package io.github.mitzacoder.kemiri.files

import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.CodeRootWorker
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class CodeResumeTest {
    private val chat = Destination.Chat("example", "sample")
    private val file = Destination.Files(chat, root=CodeRootWorker(workerId="demo")).open("src/deep/file.ts",23,28)
    @Test fun `one group and tab retain line selection while the marked Back folder does not replace the file`() {
        val state = CodeResumeState().open(file)
        val tab = requireNotNull(state.tabs.active).copy(firstVisibleLine=123,pixelOffset=5,selection=CodeResumeRange(125,129),lastSeenContentHash="a".repeat(64))
        val saved = state.withTab(tab).copy(showHidden=true,wrap=false,dockHeight="Half")
        val restored = Json.decodeFromString<CodeResumeState>(Json.encodeToString(saved))
        assertEquals(saved,restored)
        assertEquals(listOf(1), restored.tabs.groups.map { it.tabs.size })
        assertEquals(tab,restored.open(file).tabs.active)
        assertEquals(tab,restored.open(file.folderForFile()).tabs.active)
        assertEquals(tab,restored.open(file.browse("")).tabs.active)
        val linked = restored.open(file.open(file.path!!,9))
        assertNull(linked.tabs.active?.firstVisibleLine)
        assertEquals(CodeResumeRange(9),linked.tabs.active?.linkedRange)
    }
    @Test fun `scope isolates coordinators and projects and prunes old records`() {
        val state = CodeResumeState().open(file)
        val first = rememberCodeScope(emptyList(),codeResumeScope(chat),state)
        assertEquals(file,codeResumeDestination(first,chat))
        assertNull(codeResumeDestination(first,chat,changesOnly=true))
        assertNull(codeResumeDestination(first,chat.copy(threadId="inventory")))
        assertNull(codeResumeDestination(first,chat.copy(projectId="other")))
        val many = (1..30).fold(first) { scopes,i -> rememberCodeScope(scopes,"scope-$i",state) }
        assertEquals(24,many.size)
        assertNull(codeResumeDestination(many,chat))
    }
}
