package io.github.mitzacoder.kemiri.features.tasks.media

import io.github.mitzacoder.kemiri.protocol.Artifact
import java.text.Normalizer
import java.time.Instant

/**
 * The logic behind the picture viewer, outside the composables so the JVM tests can reach it: a port of the web's
 * `lib/media-gallery.ts` (tests mirror `apps/web/test/media-gallery.test.ts`) and of `normalizeTag`/`normalizeTags`
 * from `packages/protocol/src/artifacts.ts`. Design: docs/DESIGN.md "Artifact tags and the picture viewer". What a task's
 * page shows: `TaskFileRules.kt`.
 */

const val BEFORE_TAG = "before"
const val AFTER_TAG = "after"

/** How many slides on each side of the active one load their full image or mount a video player. */
const val SLIDE_LOAD_RADIUS = 1

/**
 * How long the viewer's motion takes, in milliseconds: the same numbers as the web's `MEDIA_MOTION`
 * (`lib/media-gallery.ts`), so both apps feel alike. Quick, with a strong ease-out (cubic-bezier(0.25, 1, 0.5, 1));
 * reduced motion uses none of them.
 */
object MediaMotion {
    /** A programmatic slide change (a thumbnail tap, a neighbour tap, a key). */
    const val slideMs = 220
    /** The thumbnail strip following the current slide. */
    const val stripMs = 180
    /** The picture flying from its place in the task to full screen, and back. */
    const val viewerOpenMs = 260
    const val viewerCloseMs = 210
    val ease = androidx.compose.animation.core.CubicBezierEasing(0.25f, 1f, 0.5f, 1f)
    fun <T> slide() = androidx.compose.animation.core.tween<T>(slideMs, easing = ease)
    fun <T> strip() = androidx.compose.animation.core.tween<T>(stripMs, easing = ease)
}

/** The hello feature that lets the app change an artifact's tags. */
const val ARTIFACT_TAGS_FEATURE = "artifact-tags"

const val ARTIFACT_MAX_TAGS = 12
const val ARTIFACT_MAX_TAG_LENGTH = 24

/** Offered by the tag editor after the task's and the project's tags (the protocol's `SUGGESTED_ARTIFACT_TAGS`). */
val SUGGESTED_ARTIFACT_TAGS = listOf("web", "android", "phone", "desktop", "tablet", "dark", "light", "before", "after")

// --- tags as the server stores them ----------------------------------------------------------------------------------

private val SEPARATORS = Regex("[\\s,;/\\\\]+")
private val FORBIDDEN = Regex("[^\\p{L}\\p{N}\\-_.+:]")
private val EDGE_PUNCTUATION_START = Regex("^[-_.:+]+")
private val EDGE_PUNCTUATION_END = Regex("[-_.:+]+$")

/**
 * One tag in its stored form: trimmed, lowercase, runs of whitespace and separators as one `-`, no characters but
 * letters, digits, `-`, `_`, `.`, `+` and `:`, cut to [ARTIFACT_MAX_TAG_LENGTH]; null when nothing is left.
 */
fun normalizeTag(tag: String): String? {
    val cleaned = Normalizer.normalize(tag, Normalizer.Form.NFKC).trim().lowercase()
        .replace(SEPARATORS, "-")
        .replace(FORBIDDEN, "")
        .replace(EDGE_PUNCTUATION_START, "")
        .replace(EDGE_PUNCTUATION_END, "")
        .take(ARTIFACT_MAX_TAG_LENGTH)
        .replace(EDGE_PUNCTUATION_END, "")
    return cleaned.ifEmpty { null }
}

/** A list of tags as stored: each normalised, duplicates dropped (first wins), at most [ARTIFACT_MAX_TAGS]. */
fun normalizeTags(tags: List<String>?): List<String> {
    val seen = LinkedHashSet<String>()
    for (tag in tags.orEmpty()) {
        normalizeTag(tag)?.let { seen.add(it) }
        if (seen.size >= ARTIFACT_MAX_TAGS) break
    }
    return seen.toList()
}

// --- which artifacts are media ---------------------------------------------------------------------------------------

/** An artifact's tags; none for a row from a server without tags. */
fun Artifact.tagList(): List<String> = tags.orEmpty()

/** Photos, videos, audio and PDFs have a player or a picture; everything else is a plain file. */
fun isMedia(artifact: Artifact): Boolean = artifact.kind in setOf("image", "video", "audio") || artifact.mimeType == "application/pdf"

private fun savedAt(artifact: Artifact): Long = runCatching { Instant.parse(artifact.createdAt).toEpochMilli() }.getOrDefault(Long.MIN_VALUE)

/** Save time, then ID: the order the web's `byTimeThenId` gives. */
val byTimeThenId: Comparator<Artifact> = Comparator { left, right ->
    val a = savedAt(left)
    val b = savedAt(right)
    val byTime = if (a == Long.MIN_VALUE || b == Long.MIN_VALUE) 0 else a.compareTo(b)
    if (byTime != 0) byTime else left.id.compareTo(right.id)
}

data class MediaSplit(val media: List<Artifact>, val files: List<Artifact>)

/** Both lists show newest saves first. createdAt belongs to the current version, not the stable ID. */
fun splitMedia(artifacts: List<Artifact>): MediaSplit = MediaSplit(
    media = artifacts.filter(::isMedia).sortedWith(byTimeThenId.reversed()),
    files = artifacts.filterNot(::isMedia).sortedWith(byTimeThenId.reversed()),
)

// --- counting tags ------------------------------------------------------------------------------------------

data class TagCount(val tag: String, val count: Int)

/** Every tag in the list with how many items carry it: most used first, then alphabetical. */
fun tagCounts(items: List<Artifact>): List<TagCount> {
    val counts = LinkedHashMap<String, Int>()
    for (item in items) for (tag in item.tagList().toSet()) counts[tag] = (counts[tag] ?: 0) + 1
    return counts.map { TagCount(it.key, it.value) }.sortedWith(compareByDescending<TagCount> { it.count }.thenBy { it.tag })
}

/** Whether a slide, [distance] steps from the active one, loads its full image or mounts a player. */
fun loadsFull(distance: Int): Boolean = Math.abs(distance) <= SLIDE_LOAD_RADIUS

// --- before and after ------------------------------------------------------------------------------------------------

data class ComparePair(val before: Artifact, val after: Artifact)

private val EXTENSION = Regex("\\.[^.]*$")
private val NAME_SEPARATORS = Regex("[-_\\s]+")
private val NOT_WORD = Regex("[^\\p{L}\\p{N}]+")

/** What a picture shows by its file name, without the tags in it: "cart--web-phone-after.png" is "cart". */
fun pictureSubject(item: Artifact): String {
    val stem = item.name.replace(EXTENSION, "")
    val subject = stem.substringBefore("--")
    if (subject != stem && subject.isNotEmpty()) return subject
    val tags = item.tagList() + BEFORE_TAG + AFTER_TAG
    return stem.split(NAME_SEPARATORS).filter { it.lowercase() !in tags }.joinToString("-").ifEmpty { stem }
}

/** What a picture shows by its title, without the tags in it; empty without a title. */
fun titleSubject(item: Artifact): String {
    val tags = item.tagList() + BEFORE_TAG + AFTER_TAG
    return item.title.orEmpty().lowercase().split(NOT_WORD).filter { it.isNotEmpty() && it !in tags }.joinToString(" ")
}

/** The tags besides before and after, sorted: what two items must share to be a pair. */
private fun otherTagsKey(item: Artifact): String =
    item.tagList().filter { it != BEFORE_TAG && it != AFTER_TAG }.sorted().joinToString("\u0000")

/**
 * The before/after pairs among [items], by artifact ID (both members of a pair map to it). Only images are paired. A
 * `before` and an `after` of one task are a pair when their other tags are the same set. Several with the same other tags
 * pair by file name, then by title, in save order. What is left pairs only when it is one of each. An item with both tags,
 * or without a partner, is unpaired.
 */
fun comparePairs(items: List<Artifact>): Map<String, ComparePair> {
    class Group { val befores = ArrayList<Artifact>(); val afters = ArrayList<Artifact>() }
    val groups = LinkedHashMap<Pair<String?, String>, Group>()
    for (item in items.sortedWith(byTimeThenId)) {
        if (item.kind != "image") continue
        val before = BEFORE_TAG in item.tagList()
        if (before == AFTER_TAG in item.tagList()) continue
        val group = groups.getOrPut(item.taskId to otherTagsKey(item)) { Group() }
        (if (before) group.befores else group.afters).add(item)
    }
    val pairs = LinkedHashMap<String, ComparePair>()
    for (group in groups.values) {
        fun join(before: Artifact, after: Artifact) {
            val pair = ComparePair(before, after)
            pairs[before.id] = pair
            pairs[after.id] = pair
            group.befores -= before
            group.afters -= after
        }
        for (nameOf in listOf(::pictureSubject, ::titleSubject)) for (after in group.afters.toList()) {
            val name = nameOf(after)
            if (name.isNotEmpty()) group.befores.find { nameOf(it) == name }?.let { join(it, after) }
        }
        // Different names can still be one view, but only when there is no choice.
        if (group.befores.size == 1 && group.afters.size == 1) join(group.befores[0], group.afters[0])
    }
    return pairs
}

/**
 * The tags of the other half of a pair after one half's tags changed from [previous] to [next]. A pair needs the same tags on
 * both halves, so both take the change, except for the marks that say which half is which.
 */
fun tagsOfOtherHalf(other: List<String>, previous: List<String>, next: List<String>): List<String> {
    fun isMark(tag: String) = tag == BEFORE_TAG || tag == AFTER_TAG
    val kept = other.filter { isMark(it) || it in next || it !in previous }
    return kept + next.filter { !isMark(it) && it !in previous && it !in kept }
}

/** The share of the width the divider sits at, 0 to 100. */
fun clampPercent(value: Float): Float = if (value.isFinite()) value.coerceIn(0f, 100f) else 50f

/** The divider's position after a key, or null for a key that does nothing. Shift takes a bigger step. */
fun dividerAfterKey(position: Float, key: String, shift: Boolean): Float? {
    val step = if (shift) 10f else 2f
    return when (key) {
        "ArrowLeft", "ArrowDown" -> clampPercent(position - step)
        "ArrowRight", "ArrowUp" -> clampPercent(position + step)
        "PageDown" -> clampPercent(position - 10f)
        "PageUp" -> clampPercent(position + 10f)
        "Home" -> 0f
        "End" -> 100f
        else -> null
    }
}

// --- editing tags ----------------------------------------------------------------------------------------------------

/** Every tag across artifacts, most used first: what the project already calls things. */
fun projectTags(artifacts: List<Artifact>): List<String> = tagCounts(artifacts).map { it.tag }

/**
 * Tags to offer for what was typed: those starting with it first, then those containing it. From the task's tags, then
 * the project's, then the suggested ones; those already on the artifact are left out. An empty query offers the first
 * few in that order.
 */
fun suggestTags(query: String, current: List<String>, task: List<String>, project: List<String>, limit: Int = 8): List<String> {
    val typed = normalizeTag(query).orEmpty()
    val have = current.toSet()
    val seen = HashSet<String>()
    val candidates = ArrayList<String>()
    for (tag in task + project + SUGGESTED_ARTIFACT_TAGS) {
        if (tag in have || !seen.add(tag)) continue
        candidates.add(tag)
    }
    if (typed.isEmpty()) return candidates.take(limit)
    val starts = candidates.filter { it.startsWith(typed) }
    val contains = candidates.filter { !it.startsWith(typed) && it.contains(typed) }
    return (starts + contains).take(limit)
}

/** The tags after adding what was typed (it may hold several, separated by commas), normalised and capped. */
fun addTags(current: List<String>, typed: String): List<String> = normalizeTags(current + typed.split(',', ';'))

fun removeTag(current: List<String>, tag: String): List<String> = current.filter { it != tag }

// --- the shared-element flight ---------------------------------------------------------------------------------------

data class Rect(val left: Float, val top: Float, val width: Float, val height: Float)

data class Flight(val x: Float, val y: Float, val scaleX: Float, val scaleY: Float)

/** Where an image of [natural] size shows inside [box] fitted, not scaled up past its pixels when [cap]. */
fun containedRect(naturalWidth: Float, naturalHeight: Float, box: Rect, cap: Boolean = false): Rect {
    if (naturalWidth <= 0f || naturalHeight <= 0f || box.width <= 0f || box.height <= 0f) return box
    val ratio = minOf(box.width / naturalWidth, box.height / naturalHeight, if (cap) 1f else Float.POSITIVE_INFINITY)
    val width = naturalWidth * ratio
    val height = naturalHeight * ratio
    return Rect(box.left + (box.width - width) / 2f, box.top + (box.height - height) / 2f, width, height)
}

/**
 * The transform (origin at the element's top left) that makes what is visible at [to] look like it is at [from]: the
 * start of a flight from a slide into the viewer, or the end of one back. [element] is the animated element's own
 * rectangle; it is [to] when the element is the picture itself, and larger when the picture sits inside it (a pane that
 * fills the screen around an image). Scales are separate so a mismatched shape still lands.
 */
fun flightTransform(from: Rect, to: Rect, element: Rect = to): Flight {
    val scaleX = if (to.width > 0f) from.width / to.width else 1f
    val scaleY = if (to.height > 0f) from.height / to.height else 1f
    return Flight(
        x = from.left - element.left - (to.left - element.left) * scaleX,
        y = from.top - element.top - (to.top - element.top) * scaleY,
        scaleX = scaleX,
        scaleY = scaleY,
    )
}
