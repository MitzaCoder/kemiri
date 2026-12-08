package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.features.changes.changeDiff
import io.github.mitzacoder.kemiri.features.files.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test

class CodeChipsTest {
    @Test fun exactPinnedContextAndHunk() {
        val source = CodeContextSourceProject()
        val anchors = listOf(codeRangeChip("src/example.ts",source,"file",listOf("zero","one","two"),2,3),CodeContextAnchor("src/other.ts",CodeContextSourceRevision(commit="a".repeat(40))))
        assertEquals("[code 1] src/example.ts:2-3 · file\nsource: project folder · uncommitted edits included\n> one\n> two\n\n[code 2] src/other.ts · whole file\nsource: revision " + "a".repeat(40), formattedCodeContext(anchors))
        val diff = changeDiff("one\ntwo\n", "one\nthree\nfour\n")
        val working = CodeContextSourceWorking(root=CodeRootProject())
        val hunk = hunkCodeChips(diff,"src/example.ts",working)
        assertEquals(listOf("before","after"), hunk.map { it.side })
        assertEquals(listOf("two","three\nfour"), hunk.map { it.quotedText })
        val chat = Destination.Chat("backend","project")
        val target = citationDestination(chat,CodeReference("src/example.ts",2,3),hunk) as Destination.WorkingChanges
        assertEquals("after",target.diff?.side)
        assertEquals(3,target.diff?.endLine)
        assertTrue(hiddenCodePath(".private/file.ts"))
        assertNull(codeRangeChip("a.ts", source,"file",listOf("x".repeat(4001)),1,1).quotedText)
    }
    @Test fun taskComparisonPinsAreKeptInCitationsAndModelText() {
        val versions = ChangeVersionPair("a".repeat(40), "b".repeat(40))
        val source = CodeContextSourcePart(taskId="T1",partId="T2",versions=versions)
        val anchor = CodeContextAnchor("src/example.ts",source,side="before",startLine=2,endLine=3)
        assertTrue(formattedCodeContext(listOf(anchor)).contains("versions ${versions.before} → ${versions.after}"))
        val chat = Destination.Chat("backend", "project")
        val target = citationDestination(chat, CodeReference(anchor.path,2,3),listOf(anchor)) as Destination.Changes
        assertEquals("T2",target.taskId)
        assertEquals("T1",target.requestId)
        assertEquals(versions,target.diff?.versions)
        assertEquals("before",target.diff?.side)
        val linked = diffFromQuery(chat,mapOf("changes" to "T1","part" to "T2","diffPath" to anchor.path,"diffLine" to "2-3","diffSide" to "before","diffBefore" to versions.before,"diffAfter" to versions.after))
        assertEquals(target,linked)
    }
}
