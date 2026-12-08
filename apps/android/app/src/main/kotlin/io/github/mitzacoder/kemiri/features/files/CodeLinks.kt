package io.github.mitzacoder.kemiri.features.files

import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.*
import java.net.URLDecoder
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction

internal data class CodeReference(val path: String, val line: Int, val endLine: Int? = null, val commit: String? = null) {
    fun format() = "$path:$line" + (endLine?.let { "-$it" } ?: "") + (commit?.let { "@$it" } ?: "")
}
internal data class CodeReferenceSpan(val reference: CodeReference, val label: String, val offset: Int)

internal fun codeCommit(value: String): String? = value.takeIf { Regex("[a-fA-F0-9]{4,64}").matches(it) }?.lowercase()
internal fun parseCodeLines(value: String): Pair<Int, Int?>? {
    val match = Regex("([1-9][0-9]{0,8})(?:-([1-9][0-9]{0,8}))?").matchEntire(value) ?: return null
    val start = match.groupValues[1].toInt()
    val end = match.groups[2]?.value?.toInt()
    return (start to end).takeUnless { end != null && end < start }
}
internal fun parseCodeReference(value: String): CodeReference? {
    val match = Regex("([^\\r\\n\\u2028\\u2029]+):([0-9-]+)(?:@([a-fA-F0-9]+))?").matchEntire(value) ?: return null
    val path = match.groupValues[1]
    if (!validCheckoutPath(path) || '\r' in path || '\n' in path) return null
    val (line, end) = parseCodeLines(match.groupValues[2]) ?: return null
    val commit = match.groups[3]?.value?.let { codeCommit(it) ?: return null }
    return CodeReference(path, line, end, commit)
}
private val proseCodeReference = Regex("""(?:^|[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff(`\["'])((?:[\p{L}\p{N}._@:-]+/)*[\p{L}\p{N}._@:-]+:[0-9-]+(?:@[a-fA-F0-9]+)?)(?=$|[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff)`\]"',;.!?])""", RegexOption.IGNORE_CASE)
internal fun fileReferences(text: String): List<CodeReferenceSpan> = proseCodeReference.findAll(text).mapNotNull { match ->
    val label = match.groups[1]!!
    val reference = parseCodeReference(label.value) ?: return@mapNotNull null
    if ('/' !in reference.path && '.' !in reference.path) return@mapNotNull null
    CodeReferenceSpan(reference, label.value, label.range.first)
}.toList()

// URI path decoding must preserve '+' and reject malformed percent escapes and UTF-8.
private fun decodeCodeSegment(segment: String): String {
    val encoded = buildString {
        // Percent-encode literal non-ASCII runs before decoding the resulting UTF-8 bytes.
        for (match in Regex("[^\\x00-\\x7F]+|[\\x00-\\x7F]").findAll(segment)) {
            if (match.value.first().code < 128) append(match.value.replace("+", "%2B"))
            else match.value.toByteArray().forEach { append("%%%02X".format(it.toInt() and 255)) }
        }
    }
    val bytes = URLDecoder.decode(encoded, "ISO-8859-1").toByteArray(Charsets.ISO_8859_1)
    return Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString()
}

internal fun parseCodeHref(href: String): CodeReference? {
    val match = Regex("kemiri:code/([^?#]+)(?:\\?at=([a-f0-9]+))?#L([0-9]+)(?:-L([0-9]+))?", RegexOption.IGNORE_CASE).matchEntire(href) ?: return null
    val path = runCatching { match.groupValues[1].split('/').joinToString("/", transform = ::decodeCodeSegment) }.getOrNull() ?: return null
    return parseCodeReference("$path:${match.groupValues[3]}" + (match.groups[4]?.value?.let { "-$it" } ?: "") + (match.groups[2]?.value?.let { "@$it" } ?: ""))
}
internal fun parseCodeRoot(value: String?): CodeRoot? {
    if (value.isNullOrEmpty() || value == "project") return CodeRootProject()
    Regex("workspace:([A-Za-z0-9_-]{1,200}(?:/[A-Za-z0-9_-]{1,200})?)").matchEntire(value)?.let { return CodeRootWorkspace(workspaceId = it.groupValues[1]) }
    Regex("revision:([a-f0-9]{40}|[a-f0-9]{64})").matchEntire(value)?.let { return CodeRootRevision(commit = it.groupValues[1]) }
    val match = Regex("(worker|thread):([A-Za-z0-9_-]{1,200})").matchEntire(value) ?: return null
    return if (match.groupValues[1] == "worker") CodeRootWorker(workerId = match.groupValues[2]) else CodeRootThread(threadId = match.groupValues[2])
}
internal fun filesFromQuery(chat: Destination.Chat, query: Map<String, String>, taskId: String? = null): Destination.Files? {
    val path = query["file"] ?: return null
    val root = parseCodeRoot(query["fileRoot"] ?: query["root"]) ?: return null
    if (path.isNotEmpty() && !validCheckoutPath(path)) return null
    val lines = query["line"]?.takeIf(String::isNotEmpty)?.let { if (path.isEmpty()) return null else parseCodeLines(it) ?: return null }
    val commit = query["at"]?.let { codeCommit(it) ?: return null }
    return Destination.Files(chat, root, taskId = taskId, commit = commit).open(path, lines?.first, lines?.second).let { if (path.isEmpty()) it.copy(path = null) else it }
}

internal fun diffFromQuery(chat: Destination.Chat, query: Map<String,String>): Destination? {
    val path = query["diffPath"]?.takeIf(::validCheckoutPath) ?: return null
    val (line,end) = parseCodeLines(query["diffLine"] ?: return null) ?: return null
    val side = query["diffSide"]?.takeIf { it == "before" || it == "after" } ?: return null
    val before = query["diffBefore"]; val after = query["diffAfter"]; val commitPin = query["diffCommit"]
    fun fullHash(value: String?) = value?.let(::codeCommit)?.takeIf { it.length == 40 || it.length == 64 }
    val versions = if (before != null && after != null && commitPin == null) ChangeVersionPair(fullHash(before) ?: return null, fullHash(after) ?: return null) else null
    val pinnedCommit = if (commitPin != null && before == null && after == null) fullHash(commitPin) ?: return null else null
    if ((before != null || after != null || commitPin != null) && versions == null && pinnedCommit == null) return null
    val location = io.github.mitzacoder.kemiri.navigation.DiffLocation(path,line,end,side,versions,pinnedCommit)
    val changes = query["changes"] ?: return null
    if(changes == "working") return Destination.WorkingChanges(chat,parseCodeRoot(query["root"]) ?: return null,"Uncommitted changes",diff=location)
    if(Regex("T[1-9][0-9]*").matches(changes)) return Destination.Changes(chat,query["part"] ?: changes,"Task ${query["part"] ?: changes}",requestId=changes,diff=location)
    val commit = codeCommit(changes)?.takeIf { it.length == 40 || it.length == 64 } ?: return null
    return Destination.Changes(chat,commit,"Commit",commitHash=commit,diff=location)
}
