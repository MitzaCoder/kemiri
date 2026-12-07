package io.github.mitzacoder.kemiri.changes

import io.github.mitzacoder.kemiri.features.changes.*
import io.github.mitzacoder.kemiri.protocol.ChangedFile
import org.junit.Assert.*
import org.junit.Test

class ChangedFilesTreeTest {
    private fun file(path: String, oldPath: String? = null, additions: Long = 2, deletions: Long = 1) =
        ChangedFile(path, oldPath, if (oldPath == null) "modified" else "renamed", additions, deletions, false)

    // These inputs and expected outputs mirror apps/web/test/changed-file-tree.test.ts.
    @Test fun `folders precede files recursively in case sensitive UTF16 order with stable equal paths`() {
        val paths = listOf("root.ts", "src/a.ts", "src/z/b.ts", "src/Z/a.ts", "a.txt", "src/a.ts", "Other/x", "src/é.ts", "src/A.ts")
        val files = paths.mapIndexed { index, path -> file(path, if (index == 2) "old/z.ts" else null).copy(contentHash = index.toString()) }
        assertEquals(listOf("6", "3", "2", "8", "1", "5", "7", "4", "0"), changedTreeOrder(files) { it.path }.map { it.contentHash })
        assertEquals(emptyList<ChangedFile>(), changedTreeOrder(emptyList<ChangedFile>()) { it.path })
    }

    @Test fun `common prefix and single child chains compact until a branch or file appears`() {
        val files = listOf("src/app/features/catalog/a.ts", "src/app/features/catalog/nested/leaf/b.ts", "src/app/features/billing/c.ts").map { file(it) }
        val root = changedFilesTree(files) { it.path }.single() as ChangedTreeNode.Folder
        assertEquals("src/app/features", root.name)
        assertEquals(listOf(files[2], files[1], files[0]), root.descendantFiles())
        val catalog = root.children[1] as ChangedTreeNode.Folder
        assertEquals("catalog", catalog.name)
        val nested = catalog.children[0] as ChangedTreeNode.Folder
        assertEquals("nested/leaf", nested.name)
        assertEquals("src/app/features/catalog/nested/leaf", nested.path)
        assertEquals(2, catalog.children.size)
    }

    @Test fun `folder totals include viewed and hidden descendants`() {
        val files = listOf(file("src/a"), file("src/nested/b"))
        val folder = changedFilesTree(files) { it.path }.single() as ChangedTreeNode.Folder
        val descendants = folder.descendantFiles()
        assertEquals(2, descendants.size)
        assertEquals(1, descendants.count { it == files[0] })
        assertEquals(4L, descendants.sumOf { it.additions })
        assertEquals(2L, descendants.sumOf { it.deletions })
    }

    @Test fun `request parts follow digest order and duplicate paths keep their identity`() {
        val a = TaskReviewFile(file("src/a.ts").copy(partIds = listOf("A"), commitHash = "one"))
        val b = TaskReviewFile(file("src/a.ts").copy(partIds = listOf("B"), commitHash = "two"))
        val c = TaskReviewFile(file("src/dir/deep.ts").copy(partIds = listOf("A")))
        assertEquals(listOf(a.key, b.key).toSet().size, 2)
        assertEquals(listOf(c, a, b), taskReviewTreeOrder(listOf(a, b, c), listOf("A", "B")))
        assertEquals(listOf(b, c, a), taskReviewTreeOrder(listOf(a, b, c), listOf("B", "A")))
    }

    @Test fun `fuzzy filter matches destination names and opens matching collapsed ancestors`() {
        val renamed = file("src/deep/ui/receipt.html", "old/warehouse.html")
        val other = file("src/deep/api/payment.ts")
        val files = listOf(renamed, other)
        val tree = changedFilesTree(files) { it.path }
        assertFalse(matchesChangedFile(renamed, "WRHSE"))
        assertTrue(matchesChangedFile(renamed, "rct.html"))
        assertFalse(matchesChangedFile(other, "WRHSE"))
        val shown = visibleChangedFiles(files, { it }, null, { false }, false, "rct.html")
        val collapsed = setOf("src/deep", "src/deep/ui")
        val rows = visibleChangedTreeRows(tree, shown, collapsed, filtering = true)
        assertEquals(listOf(0, 1, 2), rows.map { it.depth })
        assertEquals(renamed, (rows.last().node as ChangedTreeNode.File).entry)
        assertEquals(1, visibleChangedTreeRows(tree, shown, collapsed, filtering = false).size)
        assertEquals(2, rows.first().node.descendantFiles().size) // Full folder totals do not change with a filter.
    }

    @Test fun `hide viewed prunes empty folders but keeps the open file and its ancestor`() {
        val files = listOf(file("src/deep/a.ts"), file("other/b.ts"), file("root.md"))
        val shown = visibleChangedFiles(files, { it }, files[0], { it != files[2] }, true, "")
        assertEquals(setOf(files[0], files[2]), shown)
        val rows = visibleChangedTreeRows(changedFilesTree(files) { it.path }, shown, emptySet(), false)
        assertEquals(listOf(0, 1, 0), rows.map { it.depth })
        assertEquals("src/deep", (rows[0].node as ChangedTreeNode.Folder).path)
    }

    @Test fun `fuzzy filter matches full paths and retains selected viewed file only when it matches`() {
        val row = file("src/billing/ReceiptDetails.spec.ts")
        val files = listOf(row)
        fun shown(query: String, hide: Boolean, selected: ChangedFile? = null) = visibleChangedFiles(files, { it }, selected, { true }, hide, query)
        assertEquals(setOf(row), shown("blg rdt", false))
        assertEquals(emptySet<ChangedFile>(), shown("missing", false))
        assertEquals(emptySet<ChangedFile>(), shown("", true))
        assertEquals(setOf(row), shown("spec", true, row))
        assertEquals(emptySet<ChangedFile>(), shown("missing", true, row))
    }

    @Test fun `next unviewed advances and wraps in tree order and stops when complete`() {
        val files = listOf("a", "b", "c")
        assertEquals("c", nextUnviewedFile(files, "a") { it == "b" })
        assertEquals("a", nextUnviewedFile(files, "c") { it == "b" })
        assertNull(nextUnviewedFile(listOf("b"), "b") { true })
        assertNull(nextUnviewedFile(emptyList<String>(), null) { false })
    }

    @Test fun `middle truncation keeps the extension and distinguishing end within measured width`() {
        assertEquals("Receipt.ts", middleTruncate("Receipt.ts", 20))
        assertEquals("Custo…ptDetails.ts", middleTruncate("CustomerPurchaseReceiptDetails.ts", 18))
        assertEquals("A…C.ts", middleTruncate("A😀B😀C.ts", 6))
        assertEquals("…", middleTruncate("abcdef", 1))
        assertEquals("", middleTruncate("abcdef", 0))
        val name = "theme-receipt-template-dialog.component.html"
        assertEquals(name, middleCutName(name) { it.length <= 100 })
        val cut = middleCutName(name) { it.length <= 28 }
        assertTrue(cut.startsWith("theme-"))
        assertTrue(cut.endsWith(".component.html"))
        assertTrue(cut.contains('…'))
        assertTrue(cut.length <= 28)
        assertEquals("…", middleCutName(name) { it.length <= 1 })
        val folder = middleCutName("apps/storefront/src/features/receipt") { it.length <= 18 }
        assertTrue(folder.endsWith("/receipt"))
        assertFalse(middleCutName("abc😀def.html") { it.codePointCount(0, it.length) <= 10 }.contains('\uFFFD'))
    }
}
