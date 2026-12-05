package io.github.mitzacoder.kemiri.features.settings

import io.github.mitzacoder.kemiri.protocol.FilesystemSearchResponse
import io.github.mitzacoder.kemiri.protocol.PathMatchRange

internal enum class FolderPickerMode { Browse, Search, Filter, Path }

internal fun folderPickerMode(query: String, supportsSearch: Boolean, home: String? = null): FolderPickerMode = when {
    query.isBlank() -> FolderPickerMode.Browse
    supportsSearch && homeSearchQuery(query, home) != null -> FolderPickerMode.Search
    query.trimStart().startsWith('/') || query.trimStart().startsWith('~') -> FolderPickerMode.Path
    supportsSearch -> FolderPickerMode.Search
    else -> FolderPickerMode.Filter
}

/** Strip the unindexed home prefix from pasted absolute paths. Explicit ~/ paths still navigate directly. */
internal fun homeSearchQuery(query: String, home: String?): String? {
    val text = query.trim()
    if (home == null || !text.startsWith('/')) return null
    val prefix = home.trimEnd('/') + "/"
    return if (text.startsWith(prefix) && text.length > prefix.length) "~/" + text.removePrefix(prefix) else null
}

internal data class FolderSearchStatus(val answer: FilesystemSearchResponse? = null, val error: String? = null) {
    // A cancelled answer has no useful counts or entries. Keep the previous partial answer, if any.
    fun accept(next: FilesystemSearchResponse) = if (next.cancelled) this else FolderSearchStatus(next)
    val building get() = answer?.building == true
    val noMatches get() = answer?.let { !it.building && it.entries.isEmpty() } == true
    val limited get() = answer?.let { it.truncated || it.matchCount > it.entries.size } == true
}

internal data class MatchedPathPart(val text: String, val ranges: List<IntRange>)
internal data class MatchedFolderPath(val name: MatchedPathPart, val parent: MatchedPathPart)

internal fun homeRelativePath(path: String, home: String?): String = when {
    home == null || home == "/" -> path
    path == home -> "~"
    path.startsWith("$home/") -> "~" + path.removePrefix(home)
    else -> path
}

/** Listing and project creation need absolute paths, even when completion is unavailable. */
internal fun absolutePickerPath(input: String, home: String?): String? = when {
    input.startsWith('/') -> input
    input == "~" -> home
    input.startsWith("~/") -> home?.trimEnd('/')?.plus(input.substring(1))
    else -> null
}

/** Match ranges and Kotlin string offsets both use UTF-16. Clip to each visible part of the path,
 * skipping the absolute home prefix that is replaced by ~. IntRange is inclusive. */
internal fun matchedFolderPath(path: String, home: String?, ranges: List<PathMatchRange>): MatchedFolderPath {
    val slash = path.lastIndexOf('/')
    val nameStart = slash + 1
    val parentEnd = if (slash == 0) 1 else slash.coerceAtLeast(0)
    val parent = path.substring(0, parentEnd)
    val shownParent = homeRelativePath(parent, home)
    fun clip(start: Int, end: Int, offset: Int): List<IntRange> = ranges.mapNotNull { range ->
        val from = range.start.coerceIn(start.toLong(), end.toLong()).toInt()
        val to = range.end.coerceIn(start.toLong(), end.toLong()).toInt()
        if (from < to) (from - start + offset) until (to - start + offset) else null
    }
    val shortened = parent != shownParent
    return MatchedFolderPath(
        MatchedPathPart(path.substring(nameStart), clip(nameStart, path.length, 0)),
        MatchedPathPart(shownParent, clip(if (shortened) home!!.length else 0, parentEnd, if (shortened) 1 else 0)),
    )
}
