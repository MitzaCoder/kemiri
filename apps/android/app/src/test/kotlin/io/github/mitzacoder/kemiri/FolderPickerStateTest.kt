package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.features.settings.*
import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test

class FolderPickerStateTest {
    @Test fun modesKeepPathsAndOldBackendFilteringSeparateFromSearch() {
        assertEquals(FolderPickerMode.Browse, folderPickerMode("", true))
        assertEquals(FolderPickerMode.Browse, folderPickerMode("  ", false))
        assertEquals(FolderPickerMode.Search, folderPickerMode("hrb", true))
        assertEquals(FolderPickerMode.Filter, folderPickerMode("hrb", false))
        for (supports in listOf(true, false)) {
            assertEquals(FolderPickerMode.Path, folderPickerMode("~/code", supports))
            assertEquals(FolderPickerMode.Path, folderPickerMode("/tmp", supports))
        }
    }

    @Test fun absoluteHomePathsSearchWithoutTheHomePrefix() {
        assertEquals("~/code/harbor", homeSearchQuery(" /mock/demo/code/harbor ", "/mock/demo"))
        assertEquals(FolderPickerMode.Search, folderPickerMode("/mock/demo/code/harbor", true, "/mock/demo"))
        assertEquals(FolderPickerMode.Path, folderPickerMode("/mock/demo/code/harbor", false, "/mock/demo"))
        assertEquals(FolderPickerMode.Path, folderPickerMode("/mock/demo-other/code", true, "/mock/demo"))
        assertNull(homeSearchQuery("/mock/demo", "/mock/demo"))
        assertNull(homeSearchQuery("~/code", "/mock/demo"))
    }

    @Test fun highlightsSplitAcrossParentAndFolderNameAndSkipHiddenHomePrefix() {
        val path = "/mock/demo/code/harbor"
        val parts = matchedFolderPath(path, "/mock/demo", listOf(PathMatchRange(1, 4), PathMatchRange(11, 13), PathMatchRange(14, 17), PathMatchRange(19, 20)))
        assertEquals("~/code", parts.parent.text)
        assertEquals(listOf(2..3, 5..5), parts.parent.ranges)
        assertEquals("harbor", parts.name.text)
        assertEquals(listOf(0..0, 3..3), parts.name.ranges)
    }

    @Test fun offsetsUseUtf16AndClipInvalidRanges() {
        val parts = matchedFolderPath("/data/😀repo", "/mock/demo", listOf(PathMatchRange(6, 8), PathMatchRange(9, 100), PathMatchRange(-8, -1)))
        assertEquals("😀repo", parts.name.text)
        assertEquals(listOf(0..1, 3..5), parts.name.ranges)
        assertEquals("/data", parts.parent.text)
        assertTrue(parts.parent.ranges.isEmpty())
    }

    @Test fun homeAbbreviationRespectsDirectoryBoundary() {
        assertEquals("~", homeRelativePath("/mock/demo", "/mock/demo"))
        assertEquals("~/work", homeRelativePath("/mock/demo/work", "/mock/demo"))
        assertEquals("/mock/demo-other", homeRelativePath("/mock/demo-other", "/mock/demo"))
        assertEquals("/", matchedFolderPath("/root", null, emptyList()).parent.text)
    }

    @Test fun typedPathsResolveAgainstBackendHomeEvenWithoutCompletion() {
        assertEquals("/mock/demo", absolutePickerPath("~", "/mock/demo"))
        assertEquals("/mock/demo/code/", absolutePickerPath("~/code/", "/mock/demo"))
        assertEquals("/code", absolutePickerPath("~/code", "/"))
        assertEquals("/other", absolutePickerPath("/other", null))
        assertNull(absolutePickerPath("~/code", null))
        assertNull(absolutePickerPath("~other", "/mock/demo"))
    }

    private fun answer(building: Boolean = false, cancelled: Boolean = false, truncated: Boolean = false, matches: Long = 0, entries: List<FolderSearchEntry> = emptyList()) =
        FilesystemSearchResponse(id = "search", entries = entries, indexedCount = 200, matchCount = matches, building = building, truncated = truncated, cancelled = cancelled)

    @Test fun partialAndCancelledResponsesNeverBecomeNoMatches() {
        val waiting = FolderSearchStatus()
        assertFalse(waiting.noMatches)
        val partial = waiting.accept(answer(building = true))
        assertTrue(partial.building)
        assertFalse(partial.noMatches)
        assertEquals(partial, partial.accept(answer(cancelled = true)))
        val finished = partial.accept(answer())
        assertFalse(finished.building)
        assertTrue(finished.noMatches)
    }

    @Test fun limitAndRealResultsAreDistinguishedFromEmpty() {
        val entry = FolderSearchEntry("harbor", "/mock/demo/harbor", true, "git", isProject = false, ranges = emptyList())
        val limited = FolderSearchStatus().accept(answer(matches = 101, entries = listOf(entry)))
        assertTrue(limited.limited)
        assertFalse(limited.noMatches)
        assertTrue(FolderSearchStatus().accept(answer(truncated = true)).limited)
        assertFalse(FolderSearchStatus().accept(answer(matches = 1, entries = listOf(entry))).limited)
    }
}
