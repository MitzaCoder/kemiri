package io.github.mitzacoder.kemiri.features.changes

import io.github.mitzacoder.kemiri.features.tasks.fuzzyMatch
import io.github.mitzacoder.kemiri.protocol.ChangedFile

internal sealed interface ChangedTreeNode<T> {
    data class Folder<T>(val path: String, val name: String, val children: List<ChangedTreeNode<T>>) : ChangedTreeNode<T>
    data class File<T>(val entry: T) : ChangedTreeNode<T>
}

private class ChangedTreeBranch<T> {
    val folders = mutableMapOf<String, ChangedTreeBranch<T>>()
    val files = mutableListOf<T>()
}

// String ordering is case-sensitive UTF-16, like the web. Kotlin sorting is stable.
internal fun <T> changedFilesTree(files: List<T>, path: (T) -> String): List<ChangedTreeNode<T>> {
    val root = ChangedTreeBranch<T>()
    for (file in files) {
        var branch = root
        for (segment in path(file).split('/').dropLast(1)) {
            branch = branch.folders.getOrPut(segment) { ChangedTreeBranch() }
        }
        branch.files.add(file)
    }
    fun children(branch: ChangedTreeBranch<T>, prefix: String): List<ChangedTreeNode<T>> = buildList {
        for (folder in branch.folders.keys.sorted()) {
            var name = folder
            var child = branch.folders.getValue(folder)
            while (child.files.isEmpty() && child.folders.size == 1) {
                val (segment, descendant) = child.folders.entries.single()
                name += "/$segment"
                child = descendant
            }
            val fullPath = if (prefix.isEmpty()) name else "$prefix/$name"
            add(ChangedTreeNode.Folder(fullPath, name, children(child, fullPath)))
        }
        branch.files.sortedBy { path(it).substringAfterLast('/') }
            .forEach { add(ChangedTreeNode.File(it)) }
    }
    return children(root, "")
}

internal fun <T> ChangedTreeNode<T>.descendantFiles(): List<T> = when (this) {
    is ChangedTreeNode.File -> listOf(entry)
    is ChangedTreeNode.Folder -> children.flatMap { it.descendantFiles() }
}

internal fun <T> changedTreeOrder(files: List<T>, path: (T) -> String): List<T> =
    changedFilesTree(files, path).flatMap { it.descendantFiles() }

internal fun taskReviewGroups(files: List<TaskReviewFile>, partIds: List<String>): Map<List<String>, List<TaskReviewFile>> {
    val order = partIds.withIndex().associate { it.value to it.index }
    val groups = files.groupBy { row -> row.file.partIds.orEmpty().sortedBy { order[it] ?: Int.MAX_VALUE } }
    return groups.entries.sortedBy { order[it.key.firstOrNull()] ?: Int.MAX_VALUE }.associate { it.key to it.value }
}
internal fun taskReviewTreeOrder(files: List<TaskReviewFile>, partIds: List<String>) = taskReviewGroups(files, partIds).values.flatMap { group ->
    changedTreeOrder(group) { it.file.path }
}

internal fun matchesChangedFile(file: ChangedFile, query: String): Boolean = query.isBlank() ||
    fuzzyMatch(file.path, query) != null

internal data class ChangedTreeRow<T>(val node: ChangedTreeNode<T>, val depth: Int)

internal fun <T> visibleChangedFiles(files: List<T>, file: (T) -> ChangedFile, selected: T?, viewed: (T) -> Boolean,
                                     hideViewed: Boolean, filter: String): Set<T> = files.filter {
    (!hideViewed || it == selected || !viewed(it)) && matchesChangedFile(file(it), filter)
}.toSet()

internal fun <T> visibleChangedTreeRows(nodes: List<ChangedTreeNode<T>>, shown: Set<T>, collapsed: Set<String>,
                                        filtering: Boolean, depth: Int = 0): List<ChangedTreeRow<T>> = buildList {
    for (node in nodes) {
        if (!node.descendantFiles().any { it in shown }) continue
        add(ChangedTreeRow(node, depth))
        if (node is ChangedTreeNode.Folder && (filtering || node.path !in collapsed)) {
            addAll(visibleChangedTreeRows(node.children, shown, collapsed, filtering, depth + 1))
        }
    }
}

internal fun <T> nextUnviewedFile(files: List<T>, selected: T?, viewed: (T) -> Boolean): T? {
    val start = files.indexOf(selected) + 1
    return (files.drop(start) + files.take(start)).firstOrNull { !viewed(it) }
}

// Match the web's code-point truncation, preserving the extension where it fits.
internal fun middleTruncate(name: String, maxCharacters: Int): String {
    val codePoints = name.codePoints().toArray()
    if (codePoints.size <= maxCharacters) return name
    if (maxCharacters <= 1) return if (maxCharacters == 1) "…" else ""
    val dot = name.lastIndexOf('.')
    val extensionLength = if (dot > 0) name.codePointCount(dot, name.length) else 0
    val tail = minOf(maxCharacters - 1, maxOf(kotlin.math.ceil((maxCharacters - 1) * 0.65).toInt(), extensionLength))
    val head = maxCharacters - tail - 1
    return String(codePoints, 0, head) + "…" + String(codePoints, codePoints.size - tail, tail)
}

// Fit the shared truncation rule to the actual Compose font and available width.
internal fun middleCutName(name: String, fits: (String) -> Boolean): String {
    if (fits(name)) return name
    var low = 0
    var high = name.codePointCount(0, name.length) - 1
    while (low < high) {
        val middle = (low + high + 1) / 2
        if (fits(middleTruncate(name, middle))) low = middle else high = middle - 1
    }
    return middleTruncate(name, low)
}
