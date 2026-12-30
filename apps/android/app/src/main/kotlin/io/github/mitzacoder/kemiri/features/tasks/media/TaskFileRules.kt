package io.github.mitzacoder.kemiri.features.tasks.media

import io.github.mitzacoder.kemiri.features.chat.isHtmlArtifact
import io.github.mitzacoder.kemiri.features.files.isCodeTour
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.protocol.BoardTaskReport
import java.time.Instant
import kotlinx.serialization.json.*

/**
 * Which files of a task the page shows, in which order and under which name: a port of the web's `lib/task-files.ts`.
 * docs/DESIGN.md "The files of a task" has the rules and `fixtures/task-files.json` the examples both apps test.
 */
internal enum class TaskFileKind(val wire: String, val filterLabel: String) {
    Page("page", "Pages"), Pair("pair", "Before and after"), Recording("recording", "Recordings"), Picture("picture", "Pictures"), Document("document", "Documents")
}

/** One thing to look at. A [before] picture and its after are one, known by the after. */
internal data class TaskFile(val kind: TaskFileKind, val artifact: Artifact, val before: Artifact? = null, val title: String = "") {
    val id get() = artifact.id
    val isDocument get() = kind == TaskFileKind.Document
    val opensInViewer get() = kind == TaskFileKind.Pair || kind == TaskFileKind.Recording || kind == TaskFileKind.Picture
    fun shows(artifactId: String) = id == artifactId || before?.id == artifactId
}

internal const val FRONT_FILES = 4
internal const val DOCUMENTS_SHOWN = 3
/** Fewer files than this are quicker to look through than to filter. */
internal const val FILTER_FROM = 13

/** The files a report shows itself, in its order. Any block that names an artifact counts. */
internal fun citedArtifactIds(report: BoardTaskReport): List<String> {
    val ids = LinkedHashSet<String>()
    fun collect(value: JsonElement?) {
        when (value) {
            is JsonObject -> { (value["artifactId"] as? JsonPrimitive)?.takeIf { it.isString }?.let { ids += it.content }; value.values.forEach(::collect) }
            is JsonArray -> value.forEach(::collect)
            else -> Unit
        }
    }
    val blocks = report.blocks as? JsonObject
    for (section in listOf("summary", "results", "notDone")) collect(blocks?.get(section))
    return ids.toList()
}

private fun fileKind(artifact: Artifact): TaskFileKind = when {
    isHtmlArtifact(artifact.name, artifact.mimeType) -> TaskFileKind.Page
    artifact.kind == "video" -> TaskFileKind.Recording
    artifact.kind == "image" -> TaskFileKind.Picture
    else -> TaskFileKind.Document
}

private fun millis(at: String): Long = runCatching { Instant.parse(at).toEpochMilli() }.getOrDefault(0)
private fun savedAt(artifact: Artifact) = millis(artifact.createdAt)
private fun firstSavedAt(artifact: Artifact) = millis(artifact.versions?.firstOrNull()?.createdAt ?: artifact.createdAt)

/** Names a missing file until a new version of it is saved. */
internal fun versionKey(artifact: Artifact): String = "${artifact.id}~${artifact.version ?: 1}"

private const val SAVE_BATCH_GAP_MS = 10 * 60_000L

/** Files saved together keep the order they were saved in, because the main view usually comes first. */
private fun saveBatches(artifacts: List<Artifact>): Map<String, Int> {
    var batch = 0
    var previous: Long? = null
    return artifacts.sortedBy(::savedAt).associate { artifact ->
        val at = savedAt(artifact)
        if (previous?.let { at - it > SAVE_BATCH_GAP_MS } != false) batch++
        previous = at
        artifact.id to batch
    }
}

/** What a file tells about the result now, best first. */
private enum class Standing { Cited, ResultPage, After, PlanPage, Unmarked, HeldBackPage, Before, Missing }

private class Ranked(val file: TaskFile, val citedAt: Int, val standing: Standing, val subject: String, val isPhone: Boolean)

internal fun orderTaskFiles(artifacts: List<Artifact>, cited: List<String> = emptyList(), missing: Set<String> = emptySet()): List<TaskFile> {
    val pairs = comparePairs(artifacts.filter { versionKey(it) !in missing })
    val files = artifacts.mapNotNull { artifact ->
        val pair = pairs[artifact.id]
        if (pair != null && pair.after.id != artifact.id) null
        else TaskFile(if (pair != null) TaskFileKind.Pair else fileKind(artifact), artifact, pair?.before)
    }
    val firstAfter = artifacts.filter { AFTER_TAG in it.tagList() }.minOfOrNull(::firstSavedAt) ?: Long.MAX_VALUE
    val batches = saveBatches(artifacts)
    fun standing(file: TaskFile, citedAt: Int): Standing {
        val artifact = file.artifact
        val tags = artifact.tagList()
        return when {
            versionKey(artifact) in missing -> Standing.Missing
            citedAt >= 0 -> Standing.Cited
            file.kind == TaskFileKind.Page -> when {
                artifact.showInChat == false -> Standing.HeldBackPage
                // A page made before the first picture of the result was a plan or a study.
                firstAfter != Long.MAX_VALUE && savedAt(artifact) < firstAfter -> Standing.PlanPage
                else -> Standing.ResultPage
            }
            file.kind == TaskFileKind.Pair || AFTER_TAG in tags -> Standing.After
            BEFORE_TAG in tags -> Standing.Before
            else -> Standing.Unmarked
        }
    }
    val ranked = files.map { file ->
        val citedAt = cited.indexOfFirst(file::shows)
        Ranked(file, citedAt, standing(file, citedAt), titleSubject(file.artifact).ifEmpty { pictureSubject(file.artifact) }, "phone" in file.artifact.tagList())
    }.sortedWith(compareBy<Ranked> { it.file.isDocument }
        .thenBy { it.standing }
        .thenBy { if (it.standing == Standing.Cited) it.citedAt else 0 }
        .thenBy { !it.file.artifact.partIds.isNullOrEmpty() }
        .thenBy { it.file.kind }
        .thenBy { it.file.artifact.title.isNullOrBlank() }
        .thenByDescending { batches.getValue(it.file.id) }
        .thenBy { savedAt(it.file.artifact) }
        .thenBy { it.file.id })

    // The same view in dark, on a phone or again must not fill the row: each subject comes once before any repeats.
    val ordered = ranked.groupBy { it.file.isDocument to it.standing }.values.flatMap { group ->
        if (group[0].standing == Standing.Cited || group[0].file.isDocument) return@flatMap group
        // A wide picture stands for its subject before a phone one of the same.
        val leaders = group.groupBy { it.subject }.values.map { same -> same.find { !it.isPhone && it.file.kind == same[0].file.kind } ?: same[0] }
        val leading = leaders.toSet()
        leaders + group.filter { it !in leading }
    }
    return withTitles(ordered.map { it.file })
}

private val STATE_AT_END = Regex("\\s*(?:[,:–—-]|\\()\\s*(?:before|after)\\)?\\s*$", RegexOption.IGNORE_CASE)
private val STATE_WORD_AT_END = Regex("[\\s,:–—(-]+(?:before|after)\\)?\\s*$", RegexOption.IGNORE_CASE)
private val STATE_AT_START = Regex("^\\s*(?:before|after)\\s*[:–—-]\\s*", RegexOption.IGNORE_CASE)
private val WORD_SEPARATORS = Regex("[-_\\s]+")

private fun plainTitle(file: TaskFile): String {
    val given = file.artifact.title?.trim().orEmpty()
    if (given.isEmpty()) {
        if (!file.opensInViewer) return file.artifact.name
        return pictureSubject(file.artifact).replace(WORD_SEPARATORS, " ").trim().ifEmpty { file.artifact.name }.replaceFirstChar(Char::uppercaseChar)
    }
    val before = file.before ?: return given
    val ofAfter = given.replace(STATE_WORD_AT_END, "")
    // "The form before" and "The form after" share a name; "The form before and after" is one.
    if (ofAfter != given && ofAfter == before.title?.trim().orEmpty().replace(STATE_WORD_AT_END, "")) return ofAfter
    return given.replace(STATE_AT_START, "").replace(STATE_AT_END, "").trim().ifEmpty { given }
}

/** Files of one name get the tags that tell them apart. */
private fun withTitles(files: List<TaskFile>): List<TaskFile> {
    val titles = files.map(::plainTitle)
    val named = files.indices.groupBy { titles[it] }
    return files.mapIndexed { at, file ->
        val same = named.getValue(titles[at])
        val telling = if (same.size == 1) emptyList() else file.artifact.tagList().filter { tag ->
            !same.all { tag in files[it].artifact.tagList() } && !(file.kind == TaskFileKind.Pair && tag == AFTER_TAG)
        }
        file.copy(title = (listOf(titles[at]) + telling).joinToString(", "))
    }
}

/**
 * The large picture and the small ones. Files already in the row keep their places while they exist, so a new file never
 * swaps the picture somebody looks at; it takes a free place or waits in See all.
 */
internal fun frontRow(files: List<TaskFile>, shownIds: List<String> = emptyList(), isMissing: (TaskFile) -> Boolean = { false }): List<TaskFile> {
    val candidates = files.filterNot { it.isDocument }
    val kept = shownIds.mapNotNull { id -> candidates.find { it.shows(id) && !isMissing(it) } }
    return (kept + candidates).distinctBy { it.id }.take(FRONT_FILES)
}

internal data class KindFilter(val kind: TaskFileKind, val count: Int)

internal fun kindFilters(files: List<TaskFile>): List<KindFilter> {
    if (files.size < FILTER_FROM) return emptyList()
    return TaskFileKind.entries.map { kind -> KindFilter(kind, files.count { it.kind == kind }) }.filter { it.count > 0 }.takeIf { it.size > 1 }.orEmpty()
}

private val EXTENSION = Regex("\\.([A-Za-z0-9]{1,6})$")

/** What a file is, in a word or two. */
internal fun fileKindWords(file: TaskFile): String = when (file.kind) {
    TaskFileKind.Pair -> "Before and after"
    TaskFileKind.Page -> "Page"
    TaskFileKind.Recording -> "Recording"
    TaskFileKind.Picture -> "Picture"
    TaskFileKind.Document -> when {
        file.artifact.isCodeTour() -> "Code tour"
        file.artifact.kind == "audio" -> "Sound"
        else -> EXTENSION.find(file.artifact.name)?.groupValues?.get(1)?.uppercase() ?: "File"
    }
}

private val ONLY_STATE = Regex("(?:before|after)\\.?", RegexOption.IGNORE_CASE)

/** The words saved with a file, unless they only repeat its state. */
internal fun noteOf(artifact: Artifact): String? = artifact.note?.trim()?.takeIf { it.isNotEmpty() && !ONLY_STATE.matches(it) }
