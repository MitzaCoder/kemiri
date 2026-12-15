package io.github.mitzacoder.kemiri.chat

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withLink
import io.github.mitzacoder.kemiri.features.chat.MarkdownBreakProbe
import io.github.mitzacoder.kemiri.features.chat.hasInlineCodeCopy
import io.github.mitzacoder.kemiri.features.chat.markdownBreakHints
import io.github.mitzacoder.kemiri.features.chat.markdownCodeBreakHints
import io.github.mitzacoder.kemiri.features.chat.withMarkdownRowBreaks
import org.junit.Assert.*
import org.junit.Test

class MarkdownBreaksTest {
    @Test fun probeAddsOneOpportunityAfterSeparatorsAndBeforeDots() {
        val code = "a,b/c?d&e=f:g;h_i.j"
        val hints = markdownBreakHints(code, listOf(code.indices, code.indices))
        val probe = MarkdownBreakProbe(AnnotatedString(code), hints)
        assertEquals("a,|b/|c?|d&|e=|f:|g;|h_|i|.j", probe.text.text.replace('\u200B', '|').replace("\u2060", ""))
        for (offset in 0..code.length) assertEquals(offset, probe.sourceOffset(probe.probeOffset(offset)))
        for ((offset, _) in hints) assertEquals(offset, probe.sourceOffset(probe.probeOffset(offset) - 1))
    }

    @Test fun renderedRowsKeepTheOriginalTextAndLinkForSelection() {
        val url = "https://example.com/🔧?name=a_b&raw=\u200B\u2060"
        val source = buildAnnotatedString { append("Get "); withLink(LinkAnnotation.Url(url)) { append(url) } }
        val hints = markdownBreakHints(source.text, listOf(4 until source.length))
        val probe = MarkdownBreakProbe(source, hints)
        val offsets = hints.map { probe.sourceOffset(probe.probeOffset(it.offset)) }
        val rendered = source.withMarkdownRowBreaks(offsets)
        assertNotEquals(probe.text.text, rendered.text)
        assertEquals(source.text, rendered.text)
        assertEquals(url, rendered.subSequence(4, rendered.length).text)
        assertEquals(source.getLinkAnnotations(0, source.length), rendered.getLinkAnnotations(0, rendered.length))
    }

    @Test fun preferredBreaksDoNotSplitOrdinaryProseOrUnbrokenUnicode() {
        val source = "Skip .here/ then 工具🔧identifier"
        assertTrue(markdownBreakHints(source, emptyList()).isEmpty())
        val start = source.indexOf("工具")
        val hints = markdownBreakHints(source, listOf(start until source.length))
        assertTrue(hints.none { it.character == '\u200B' })
        assertTrue(hints.none { Character.isLowSurrogate(source[it.offset]) })
    }

    @Test fun wrappedHostListsPreferCommasAndKeepExactText() {
        val code = "edge-01.example.com,edge-02.example.com,edge-03.example.com\n"
        val text = AnnotatedString(code)
        val hints = markdownBreakHints(code, listOf(code.indices))
        val commaBreaks = code.indices.filter { code[it] == ',' }.map { it + 1 }
        val primary = markdownCodeBreakHints(code, hints)
        assertEquals(commaBreaks, primary.filter { it.character == '\u200B' }.map { it.offset })
        val probe = MarkdownBreakProbe(text, primary)
        val rendered = text.withMarkdownRowBreaks(commaBreaks.map { probe.sourceOffset(probe.probeOffset(it)) })
        assertEquals(code, rendered.text)
        assertEquals(listOf("edge-01.example.com,", "edge-02.example.com,", "edge-03.example.com\n"),
            rendered.paragraphStyles.map { rendered.text.substring(it.start, it.end) })
    }

    @Test fun dotsCanRescueAHostThatHadToSplitMidWord() {
        val code = "edge.example.com,a-very-long-hostname.example.com"
        val comma = code.indexOf(',') + 1
        val hints = markdownBreakHints(code, listOf(code.indices))
        val opportunities = markdownCodeBreakHints(code, hints, rowStarts = listOf(0, comma, comma + 6))
            .filter { it.character == '\u200B' }.map { it.offset }
        assertEquals(listOf(comma) + code.indices.filter { it > comma && code[it] == '.' }, opportunities)
    }

    @Test fun copyButtonStartsAtFortyCharacters() {
        assertFalse(hasInlineCodeCopy("a".repeat(39)))
        assertTrue(hasInlineCodeCopy("a".repeat(40)))
        assertFalse(hasInlineCodeCopy("🔧".repeat(39)))
        assertTrue(hasInlineCodeCopy("🔧".repeat(40)))
    }
}
