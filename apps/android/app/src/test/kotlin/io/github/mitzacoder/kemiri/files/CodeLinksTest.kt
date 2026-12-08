package io.github.mitzacoder.kemiri.files

import androidx.compose.ui.text.TextLinkStyles
import io.github.mitzacoder.kemiri.features.chat.inline
import io.github.mitzacoder.kemiri.features.files.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.*
import org.commonmark.parser.Parser
import org.junit.Assert.*
import org.junit.Test

class CodeLinksTest {
    @Test fun referencesUseInclusiveLinesAndOptionalGitIds() {
        for (text in listOf("src/oven.ts:8", "src/oven.ts:8-12", "src/oven.ts:8-12@deadbeef", "src/oven:timer.ts:5-5", "docs/recipe notes.md:2")) {
            assertEquals(text, parseCodeReference(text)?.format())
        }
        assertEquals(CodeReference("src/oven.ts", 1, 2, "abcdef"), parseCodeReference("src/oven.ts:1-2@ABCDEF"))
    }
    @Test fun invalidLinesRootsAndCommitExpressionsDoNotProduceLinks() {
        for (text in listOf("src/a.ts:0", "src/a.ts:2-1", "src/a.ts:1-0", "src/a.ts:1000000000", "src/a.ts:1@main", "src/a.ts:1@abc", "src/a.ts:1@abcd~1", "C:/src/a.ts:1", "C:src/a.ts:1", "C:\\src\\a.ts:1", "/src/a.ts:1", "../src/a.ts:1", "src/.git/config:1", "src/.jj/repo:1", "https://example.test/a.ts:1")) {
            assertNull(text, parseCodeReference(text))
            assertTrue(text, fileReferences(text).isEmpty())
        }
    }
    @Test fun prosePreservesOffsetsLabelsAndPunctuation() {
        val text = "Read `src/oven:timer.ts:8-12@deadbeef`, then (README.md:2)."
        val refs = fileReferences(text)
        assertEquals(listOf("src/oven:timer.ts:8-12@deadbeef", "README.md:2"), refs.map { text.substring(it.offset, it.offset + it.label.length) })
        assertEquals(CodeReference("src/oven:timer.ts", 8, 12, "deadbeef"), refs.first().reference)
        assertEquals(listOf(CodeReference("src/oven.ts", 8), CodeReference("README.md", 3)), fileReferences("Try (src/oven.ts:8) and `README.md:3`. https://bakery.example.test/x:4 ../missing.txt:2").map { it.reference })
    }
    @Test fun explicitLinksDecodeRelativePathsOnly() {
        assertEquals(CodeReference("docs/recipe notes.md", 2, 5, "deadbeef"), parseCodeHref("kemiri:code/docs/recipe%20notes.md?at=deadbeef#L2-L5"))
        assertEquals(CodeReference("docs/café+tea.md", 1), parseCodeHref("kemiri:code/docs/caf%C3%A9+tea.md#L1"))
        for (href in listOf("kemiri:code/%2e%2e/src/a.ts#L1", "kemiri:code/C%3A/a.ts#L1", "kemiri:code/src/.git/config#L1", "kemiri:code/src/a.ts?project=other#L1", "kemiri:code/src/a.ts#L3-L1", "kemiri:code/%zz#L1", "kemiri:code/%FF#L1", "https://example.test/src/a.ts#L1")) assertNull(href, parseCodeHref(href))
    }
    @Test fun fileQueryKeepsSourceTaskAndRange() {
        val chat = Destination.Chat("backend", "bakery")
        fun parse(vararg fields: Pair<String, String>) = filesFromQuery(chat, mapOf(*fields), "T4")
        assertEquals(Destination.Files(chat, CodeRootWorker(workerId = "bread-baker"), folder = "docs", path = "docs/cake recipe.md", line = 17, taskId = "T4"), parse("file" to "docs/cake recipe.md", "line" to "17", "root" to "worker:bread-baker"))
        assertEquals(Destination.Files(chat, taskId = "T4"), parse("file" to "", "root" to "project"))
        for ((root, expected) in listOf("workspace:job/baker" to CodeRootWorkspace(workspaceId = "job/baker"), "revision:${"a".repeat(40)}" to CodeRootRevision(commit = "a".repeat(40)))) {
            assertEquals(Destination.Files(chat, expected, "src", "src/oven.ts", 7, "T4"), parse("file" to "src/oven.ts", "root" to root, "line" to "7"))
        }
        val route = parse("file" to "src/oven:timer.ts", "line" to "7-11", "at" to "deadbeef", "root" to "worker:bread", "fileRoot" to "project", "diffLine" to "3")!!
        assertEquals(Destination.Files(chat, folder = "src", path = "src/oven:timer.ts", line = 7, endLine = 11, commit = "deadbeef", taskId = "T4"), route)
        assertNull(route.browse("src").endLine)
        assertNull(route.open("README.md").endLine)
        assertNull(route.switchRoot(CodeRootProject()).commit)
        for (range in listOf("0", "3-1", "1-0", "1-", "1-1000000000")) assertNull(parse("file" to "src/oven.ts", "line" to range))
        for (root in listOf("worker:../bread", "workspace:../baker", "revision:main")) assertNull(parse("file" to "src/bread", "root" to root))
        assertNull(parse("file" to "../bread"))
        assertNull(parse("diffPath" to "README.md", "diffLine" to "1-3"))
    }
    @Test fun markdownLinksProseInlineCodeAndExplicitHrefsButNotExistingLinks() {
        val linker = CodeTextLinker(TextLinkStyles()) {}
        val text = inline(Parser.builder().build().parse("Read src/oven.ts:8-12, `docs/recipe notes.md:2`, [pin](kemiri:code/src/oven.ts?at=deadbeef#L2-L5), [README.md:3](https://example.test)."), listOf(linker))
        val links = text.getLinkAnnotations(0, text.length)
        assertEquals(listOf("src/oven.ts:8-12", "docs/recipe notes.md:2", "pin", "README.md:3"), links.map { text.text.substring(it.start, it.end) })
        assertEquals(3, links.count { it.item is androidx.compose.ui.text.LinkAnnotation.Clickable })
    }
}
