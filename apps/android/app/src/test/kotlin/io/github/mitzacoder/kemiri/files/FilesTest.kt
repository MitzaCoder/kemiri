package io.github.mitzacoder.kemiri.files

import io.github.mitzacoder.kemiri.data.TimeFormat
import io.github.mitzacoder.kemiri.data.newestRecentFiles
import io.github.mitzacoder.kemiri.data.localizedTimeFormatter
import io.github.mitzacoder.kemiri.features.changes.*
import io.github.mitzacoder.kemiri.features.files.*
import io.github.mitzacoder.kemiri.navigation.BackStack
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import java.time.ZoneId
import java.util.Locale

class FilesTest {
    private val chat = Destination.Chat("sample", "bakery", threadId = "stock")
    private val project = CodeRootProject()
    private val worker = CodeRootWorker(workerId = "fern")
    private val thread = CodeRootThread(threadId = "stock")

    @Test fun `missing link opens only a complete unique suffix and retains its source and range`() {
        val path = "nested/sample.ts"
        val match = FileFindEntry("module/$path", "file", emptyList())
        val response = FilesFindResponse(id = "sample", entries = listOf(match), indexedCount = 1, matchCount = 1, truncated = false, cancelled = false, suffixMatch = true)
        val unique = codeLinkSuffixMatches(path, response)?.unique
        assertEquals(match.path, unique)
        val route = Destination.Files(chat, root = worker).open(path, 2, 5)
        val opened = route.open(requireNotNull(unique), route.line, route.endLine)
        assertEquals(worker, opened.root)
        assertEquals(2, opened.line)
        assertEquals(5, opened.endLine)
        assertEquals("module/nested", opened.folder)
        assertNull(codeLinkSuffixMatches(path, response.copy(suffixMatch = null)))
        assertNull(codeLinkSuffixMatches(path, response.copy(cancelled = true)))
        assertNull(codeLinkSuffixMatches(path, response.copy(truncated = true))?.unique)
        val multiple = codeLinkSuffixMatches(path, response.copy(entries = listOf(match, match.copy(path = "other/$path")), matchCount = 2))
        assertEquals(2, multiple?.paths?.size)
        assertNull(multiple?.unique)
        assertEquals(emptyList<String>(), codeLinkSuffixMatches(path, response.copy(entries = emptyList(), matchCount = 0))?.paths)
    }

    @Test fun `opening a search result and drilling into folders preserves Back history`() {
        val root = Destination.Files(chat, root = worker, taskId = "T12")
        val folder = root.browse("docs/recipes")
        val file = folder.open("src/hours.ts", 24)
        val trail = BackStack().push(chat).push(root).push(folder).push(file)
        val restored = Json.decodeFromString<BackStack>(Json.encodeToString(trail))
        assertEquals(file.folderForFile(), restored.back().current)
        assertEquals(folder, restored.back().back().current)
        assertEquals(24, file.line)
        assertEquals("src", file.folder)
        assertEquals("T12", file.switchRoot(project).taskId)
        assertEquals("src", file.switchRoot(project).folder)
        assertEquals(file.path, file.switchRoot(project).path)
        assertEquals(listOf("Root" to "", "docs" to "docs", "recipes" to "docs/recipes"), checkoutBreadcrumb(folder.folder))
    }

    @Test fun `a file opened from chat returns to its marked folder before chat`() {
        val file = Destination.Files(chat, root = worker).open("src/deep/cache.ts", 2)
        val trail = BackStack().push(chat).push(file)
        assertEquals(file.folderForFile(), trail.back().current)
        assertEquals("src/deep/cache.ts", (trail.back().current as Destination.Files).selectedPath)
        assertEquals(chat, trail.back().back().current)
        val next = file.open("src/deep/other.ts")
        val fromFolder = trail.back().push(next)
        assertEquals(next.folderForFile(), fromFolder.back().current)
        assertEquals(chat, fromFolder.back().back().current)
        val corrected = file.open("other/cache.ts", 2)
        assertEquals(corrected.folderForFile(), trail.replaceSibling(corrected).back().current)
        assertEquals(chat, trail.replaceSibling(corrected).back().back().current)
    }

    @Test fun `root picker lists project then isolated workers and background checkouts`() {
        val isolated = Json.decodeFromString<WorkerSummary>("""{"id":"fern","title":"Bake a sample","status":"done","model":{"provider":"faux","modelId":"faux-1"},"thinkingLevel":null,"isolation":"workspace","workspacePath":"/example/scratch","conversationId":42,"spawnedByCallId":null,"createdAt":"","updatedAt":"","lastReport":null,"failure":null}""")
        val job = Json.decodeFromString<ThreadSummary>("""{"id":"stock","title":"Count supplies","status":"done","main":false,"startedBy":"main","scheduleId":null,"conversationId":43,"model":null,"thinkingLevel":null,"onFinish":"record","runningWorkers":0,"ownedTasks":[],"openQuestions":0,"current":null,"summary":null,"failure":null,"createdAt":"","updatedAt":"","finishedAt":null,"archived":false}""")
        val choices = checkoutChoices(listOf(isolated, isolated.copy(id = "removed", workspacePath = null), isolated.copy(id = "shared", isolation = "shared")),
            listOf(job, job.copy(id = "archived", archived = true), job.copy(id = "main", main = true)))
        assertEquals(listOf(project, worker, thread), choices.map { it.root })
        assertEquals(worker, preferredCheckout(isolated, job.id))
        assertEquals(thread, preferredCheckout(null, job.id))
        assertEquals(project, preferredCheckout(null, "main"))
    }

    @Test fun `catalog identifies a worker checkout and keeps the disk root when viewing its commit`() {
        val workspace = CodeRootWorkspace(workspaceId = "fern")
        val hash = "a".repeat(40)
        val source = CodeSource(workspace, "Hours page", "working", workerId = "fern", taskId = "T12", step = "Check hours", commit = hash, ahead = 2, behind = 1, uncommitted = 3)
        assertEquals(source, selectedCodeSource(worker, listOf(source)))
        assertEquals("Working · Check hours", sourceSentence(source, "working", false))
        assertEquals("3 files not committed", uncommittedSentence(source))
        val revision = Destination.Files(chat, root = CodeRootRevision(commit = hash), diskRoot = workspace).open("src/hours.ts")
        assertEquals(workspace, revision.diskRoot)
        assertNull(revision.switchRoot(project).diskRoot)
        assertEquals(revision, Json.decodeFromString<Destination>(Json.encodeToString<Destination>(revision)))
    }

    @Test fun `source groups retain old work and use board state only on older backends`() {
        val source = CodeSource(CodeRootWorkspace(workspaceId = "sample"), "Sample", "finished", taskId = "T1", taskState = "done", landedOnMain = false)
        assertEquals(SourceGroup.Old, sourceGroup(source, sourceTaskState(source, "review", true)))
        assertEquals(SourceGroup.Finished, sourceGroup(source, sourceTaskState(source, "review", false)))
        assertEquals(SourceGroup.Old, sourceGroup(source.copy(taskId = null), null))
        assertEquals(SourceGroup.Old, sourceGroup(source.copy(landedOnMain = true, uncommitted = 0), "review"))
        assertEquals(SourceGroup.Working, sourceGroup(source.copy(group = "working"), "review"))
        assertEquals(SourceGroup.Background, sourceGroup(source.copy(group = "background"), "done"))
        assertEquals(SourceGroup.Branches, sourceGroup(source.copy(group = "branch"), null))
        assertEquals(SourceGroup.Project, sourceGroup(source.copy(group = "project"), null))
        assertTrue(holdsUnlandedWork(source))
        assertFalse(holdsUnlandedWork(source.copy(landedOnMain = null)))
        assertTrue(matchesSource(source, "t1"))
        assertTrue(isCommitQuery("abcd1234"))
        assertTrue(isCommitQuery("qpxmrv"))
        assertFalse(isCommitQuery("settings search"))
    }

    @Test fun `source mascots represent task state and never invent one for an unknown source`() {
        val source = CodeSource(CodeRootWorkspace(workspaceId = "sample"), "Sample", "finished", taskId = "T1")
        assertEquals(io.github.mitzacoder.kemiri.ui.components.TaskMascotKind.Review, sourceMascotKind(source, "review"))
        assertEquals(io.github.mitzacoder.kemiri.ui.components.TaskMascotKind.Working, sourceMascotKind(source.copy(group = "working"), null))
        assertEquals(io.github.mitzacoder.kemiri.ui.components.TaskMascotKind.Done, sourceMascotKind(source, "done"))
        assertNull(sourceMascotKind(source, null))
        assertNull(sourceMascotKind(source.copy(taskId = null), "review"))
    }

    @Test fun `source sentences avoid misleading raw distance and missing facts`() {
        val source = CodeSource(CodeRootWorkspace(workspaceId = "sample"), "Sample", "finished", ahead = 2, behind = 19, landedOnMain = false, uncommitted = 1)
        assertEquals("2 commits not on main yet", comparisonSentence(source, true))
        assertEquals("1 file not committed", uncommittedSentence(source))
        assertNull(uncommittedSentence(source.copy(uncommitted = 0)))
        assertEquals("Work landed on main", comparisonSentence(source.copy(landedOnMain = true), true))
        assertEquals("Not checked yet", comparisonSentence(source.copy(landedOnMain = null), true))
        assertEquals("Not checked yet", comparisonSentence(source.copy(ahead = null), false))
        assertEquals("Same as main", comparisonSentence(source.copy(ahead = 0, behind = 0, landedOnMain = true), true))
        assertEquals("19 commits behind main", comparisonSentence(source.copy(group = "project", ahead = 0), true))
    }

    @Test fun `capped source distance is separate from landing and warns on stale checkouts`() {
        val distance = CodeSourceDistance(1, 1000, false, true)
        val source = CodeSource(CodeRootThread(threadId = "sample"), "Sample", "background", distance = distance, landedOnMain = false)
        assertEquals("1 commit not on main yet · over 1,000 commits behind main", comparisonSentence(source, true))
        assertEquals("1 commit ahead · over 1,000 commits behind main", comparisonSentence(source.copy(landedOnMain = null), true))
        assertEquals("Work landed on main · 1 commit ahead · over 1,000 commits behind main", comparisonSentence(source.copy(landedOnMain = true), true))
        assertEquals("Working · Check · 1 commit not on main yet · over 1,000 commits behind main", sourceSentence(source.copy(group = "working", step = "Check"), null, true))
        assertEquals("Code here may be older than main", olderCodeHint(source))
        assertNull(olderCodeHint(source.copy(distance = distance.copy(behind = 50, behindCapped = false))))
        assertNull(olderCodeHint(source.copy(root = CodeRootRevision(commit = "a".repeat(40)))))
        assertEquals("Up to date with main", comparisonSentence(source.copy(distance = CodeSourceDistance(0, 0, false, false)), true))
        assertNull(olderCodeHint(source.copy(distance = null)))
    }

    @Test fun `search keys ignore blank input and keep delayed results scoped to checkout and query`() {
        assertNull(fileSearchKey(project, "   "))
        assertEquals(FileSearchRequestKey(project, "bread"), fileSearchKey(project, " bread "))
        assertNotEquals(fileSearchKey(project, "bread"), fileSearchKey(worker, "bread"))
        assertNotEquals(fileSearchKey(project, "bread"), fileSearchKey(project, "rolls"))
        assertEquals(256, searchFileQuery("a".repeat(400))?.length)
    }

    @Test fun `quick open parses line and column hints including incomplete hints`() {
        assertEquals(QuickOpenQuery("tst", 42), parseQuickOpenQuery(" tst:42 "))
        assertEquals(QuickOpenQuery("src:old/file", 1), parseQuickOpenQuery("src:old/file:1"))
        assertEquals(QuickOpenQuery("", 42), parseQuickOpenQuery(":42"))
        for (query in listOf("name:0", "name:-1", "name:42x", "name:2147483648")) {
            assertEquals(QuickOpenQuery(query, null), parseQuickOpenQuery(query))
        }
        assertEquals(QuickOpenQuery("web/card.ts", null), parseQuickOpenQuery("web/card.ts:"))
        for (suffix in listOf(":12", ":12:", ":12:5")) {
            assertEquals(QuickOpenQuery("web/card.ts", 12), parseQuickOpenQuery("web/card.ts$suffix"))
        }
        assertEquals(QuickOpenQuery("src:old/file", 1), parseQuickOpenQuery("src:old/file:1:5"))
        assertEquals(QuickOpenQuery("", null), parseQuickOpenQuery("  "))
    }

    @Test fun `recent file history is unique newest first and bounded to 50`() {
        val paths = (1..50).map { "src/file$it" }
        assertEquals(listOf("src/file20") + paths.filterNot { it == "src/file20" }, newestRecentFiles(paths, "src/file20"))
        assertEquals(listOf("README.md") + paths.take(49), newestRecentFiles(paths, "README.md"))
        assertEquals(listOf("README.md"), newestRecentFiles(emptyList(), "README.md"))
    }

    @Test fun `highlight ranges clip across folder and file name and use UTF-16 offsets`() {
        val path = "src/😀task.ts"
        val name = path.substringAfterLast('/')
        val ranges = listOf(PathMatchRange(1, 5), PathMatchRange(6, 8), PathMatchRange(11, 999), PathMatchRange(9, 9))
        assertEquals(listOf(1..2), localHighlightRanges(ranges, 0, 3))
        assertEquals(listOf(0..0, 2..3, 7..8), localHighlightRanges(ranges, path.length - name.length, name.length))
        assertEquals(listOf(0..1), localHighlightRanges(listOf(PathMatchRange(4, 6)), 4, name.length))
    }

    @Test fun `tool paths are made relative only to the known checkout`() {
        assertEquals("src/hours.ts", pathInCheckout("/example/work/src/hours.ts", "/example/work"))
        assertEquals("src/hours.ts", pathInCheckout("./src/hours.ts", null))
        for (path in listOf("../outside", "/example/work-other/foo", ".git/config", "vendor/.JJ/store", "src//menu", "C:/other/file")) {
            assertNull(path, pathInCheckout(path, "/example/work"))
        }
    }

    @Test fun `sensitive binary and oversized states do not render text`() {
        val file = FilesReadResponse(id = "read", size = 2_097_152, modifiedAt = "", text = "sample", hash = "a".repeat(64))
        assertEquals(CheckoutFile.Sensitive, checkoutFile(file.copy(sensitive = true)))
        assertEquals(CheckoutFile.Binary("image/example"), checkoutFile(file.copy(binary = true, mimeType = "image/example")))
        assertEquals(CheckoutFile.TooLarge(file.size), checkoutFile(file.copy(tooLarge = true)))
        assertEquals("2.0 MiB", fileBytes(file.size))
        assertEquals(CheckoutFile.Text("sample", "a".repeat(64)), checkoutFile(file))
        assertEquals(CheckoutFile.Unavailable, checkoutFile(file.copy(text = null)))
    }

    @Test fun `working header shows base and read time and refresh retains only an existing file`() {
        val file = ChangedFile(path = "src/hours.ts", status = "modified", additions = 2, deletions = 1, binary = false)
        val listing = ChangesListResponse(id = "list", commits = emptyList(), files = listOf(file), truncated = false,
            baseCommit = "d".repeat(40), readAt = "2026-01-01T20:07:29.233Z")
        fun clock(choice: TimeFormat) = localizedTimeFormatter(locale = Locale.US, choice = choice)
            .withZone(ZoneId.of("Europe/Paris"))
        val hour24 = clock(TimeFormat.Hour24)
        val hour12 = clock(TimeFormat.Hour12)
        assertEquals(listOf("1 file · +2 −1", "against dddddddd · as of 21:07"), workingChangeMetadata(listing, hour24))
        assertEquals("against dddddddd · as of 09:07 PM", workingChangeMetadata(listing, hour12).last().replace('\u202f', ' ').replace('\u00a0', ' '))
        assertEquals("against empty base", workingChangeMetadata(listing.copy(baseCommit = null, readAt = null), hour24).last())
        assertEquals("against dddddddd", workingChangeMetadata(listing.copy(readAt = "unavailable"), hour24).last())
        val another = file.copy(path = "docs/menu.md")
        assertEquals(file, selectChangedFile(listOf(another, file), file.path))
        assertEquals(another, selectChangedFile(listOf(another), file.path))
        assertNull(selectChangedFile(emptyList(), file.path))
        assertEquals(worker, ChangeRequestSourceWorking(root = worker).root)
    }

    @Test fun `file review uses the web header and marks ambiguous or removed quotes outdated`() {
        val old = CodeReviewSource("file", root = "project", path = "menu.md", hash = "a".repeat(64))
        val source = old.copy(hash = "b".repeat(64))
        val comment = CodeComment("one", old, CodeAnchor("menu.md", "file", 1, 1, "Bread"), note = "Fresh daily?")
        val updated = reconcileFileComments(listOf(comment), source, listOf("Menu", "Bread")).single()
        assertEquals(2, updated.anchor.startLine)
        assertFalse(updated.outdated)
        assertEquals("Code review (file project/menu.md@${source.hash})\n\n1. Note · menu.md · file line 2\n> Bread\n\nFresh daily?",
            formatCodeReview(source, CodeReview(listOf(updated))))
        assertTrue(reconcileFileComments(listOf(comment), source, listOf("Rolls")).single().outdated)
    }
}
