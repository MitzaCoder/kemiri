package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.buildAnnotatedString
import java.text.BreakIterator
import java.util.Locale

private const val BREAK_AFTER = ",/?&=:;_"
private const val BREAK_OPPORTUNITY = '\u200B'
private const val NO_BREAK = '\u2060'

/** An invisible hint at a UTF-16 boundary, used only in the layout probe. */
internal data class MarkdownBreakHint(val offset: Int, val character: Char)

internal fun markdownBreakHints(text: String, ranges: List<IntRange>): List<MarkdownBreakHint> {
    if (ranges.isEmpty()) return emptyList()
    val naturalBreaks = BreakIterator.getLineInstance(Locale.ROOT).apply { setText(text) }
    val naturalOffsets = generateSequence(naturalBreaks.first()) { naturalBreaks.next().takeUnless { it == BreakIterator.DONE } }.toSet()
    // Code can also be a link. Use at most one hint at each boundary.
    return buildMap {
        for (range in ranges) for (offset in range.first + 1..range.last) {
            val before = text[offset - 1]
            val after = text[offset]
            if (before.isWhitespace() || after.isWhitespace()) continue
            if (before in BREAK_AFTER || after == '.') put(offset, BREAK_OPPORTUNITY)
            else if (offset in naturalOffsets) put(offset, NO_BREAK)
        }
    }.map { (offset, character) -> MarkdownBreakHint(offset, character) }.sortedBy { it.offset }
}

/**
 * Keep a field such as `edge-03.example.com` together when the preceding comma can wrap it. If the first layout
 * had to split a field anyway, allow its dots before falling back to an arbitrary split.
 */
internal fun markdownCodeBreakHints(text: String, hints: List<MarkdownBreakHint>, rowStarts: List<Int> = emptyList()): List<MarkdownBreakHint> {
    fun fieldBoundary(offset: Int) = text[offset - 1] in BREAK_AFTER || text[offset - 1].isWhitespace() || text[offset].isWhitespace()
    val emergencyBreaks = rowStarts.filter { it in 1 until text.length && !fieldBoundary(it) }
    val fieldBoundaries = if (emergencyBreaks.isEmpty()) emptyList() else (1 until text.length).filter(::fieldBoundary)
    fun fieldAt(offset: Int) = fieldBoundaries.binarySearch(offset).let { if (it >= 0) it else -it - 1 }
    val fieldsWithEmergencyBreaks = emergencyBreaks.map(::fieldAt).toSet()
    return hints.map { hint ->
        if (hint.character == BREAK_OPPORTUNITY && text[hint.offset] == '.' && !fieldBoundary(hint.offset) &&
            fieldAt(hint.offset) !in fieldsWithEmergencyBreaks) hint.copy(character = NO_BREAK) else hint
    }
}

/**
 * Layout-only copy. Map the measured row breaks back to source offsets so the displayed/selectable text never
 * contains the hints (and any real zero-width characters in the source are kept).
 */
internal class MarkdownBreakProbe(text: AnnotatedString, private val hints: List<MarkdownBreakHint>) {
    private val hintOffsets = IntArray(hints.size) { it + hints[it].offset }
    val text: AnnotatedString = buildAnnotatedString {
        var start = 0
        for ((offset, character) in hints) {
            append(text.text, start, offset)
            append(character)
            start = offset
        }
        append(text.text, start, text.length)
        for (span in text.spanStyles) {
            addStyle(span.item, probeOffset(span.start), probeOffset(span.end))
        }
        for (span in text.getLinkAnnotations(0, text.length)) {
            span.item.styles?.style?.let { addStyle(it, probeOffset(span.start), probeOffset(span.end)) }
        }
    }

    fun probeOffset(sourceOffset: Int): Int {
        val index = hints.binarySearchBy(sourceOffset) { it.offset }
        return sourceOffset + if (index >= 0) index + 1 else -index - 1
    }

    fun sourceOffset(probeOffset: Int): Int {
        val index = hintOffsets.binarySearch(probeOffset)
        return probeOffset - if (index >= 0) index else -index - 1
    }
}

/** Separate layout paragraphs put breaks at these offsets without inserting anything into the source. */
internal fun AnnotatedString.withMarkdownRowBreaks(
    offsets: List<Int>, paragraphStyleAt: (Int) -> ParagraphStyle = { ParagraphStyle() },
): AnnotatedString = if (offsets.isEmpty()) this else buildAnnotatedString {
    append(this@withMarkdownRowBreaks)
    var start = 0
    for (end in offsets) {
        addStyle(paragraphStyleAt(start), start, end)
        start = end
    }
    addStyle(paragraphStyleAt(start), start, length)
}

internal fun markdownCharacterCount(text: String): Int = text.codePointCount(0, text.length)
internal fun hasInlineCodeCopy(text: String): Boolean = markdownCharacterCount(text) >= 40
