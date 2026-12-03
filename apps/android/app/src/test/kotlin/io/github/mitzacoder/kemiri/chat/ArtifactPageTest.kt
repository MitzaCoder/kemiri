package io.github.mitzacoder.kemiri.features.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * An HTML artifact's page: the settings its WebView gets, the Page/Source choice, the link policy out of it and the
 * preview limit. The WebView itself needs a device; everything decided before one exists is here.
 */
class ArtifactPageTest {
    @Test fun preludeFollowsThemeAndPrintsWithoutABridge() {
        val html = artifactPageDocument("<!doctype html><html lang=\"en\" data-theme=\"light\"><head><style>body{color:red}</style></head><body>Report</body></html>", true, mapOf("tone-bg" to "#09090f", "font-sans" to "system-ui"))
        assertTrue(html.startsWith("<!doctype html><html lang=\"en\" data-theme=\"dark\">"))
        assertTrue(html.contains(":where(:root){--tone-bg:#09090f;"))
        assertTrue(html.contains("<style>body{color:red}</style>"))
        assertTrue(html.contains("window.print()"))
        assertTrue(html.contains("aiki-artifact:print"))
        assertTrue(html.contains("@media print"))
        assertFalse(html.contains("Content-Security-Policy"))
    }

    @Test fun bundledCodeFontIsEmbeddedWithoutChangingOriginOrFilePolicy() {
        val css = "@font-face{font-family:Iosevka;src:url(data:font/woff2;base64,AA==)}"
        val font = io.github.mitzacoder.kemiri.ui.theme.CodeFont.Iosevka
        val html = artifactPageDocument("<pre>code</pre>", false, mapOf("font-mono" to font.artifactFamily), true, fontCss = css)
        assertTrue(html.contains(css))
        assertTrue(html.contains("--font-mono:${font.artifactFamily};"))
        assertTrue(html.contains("font-family:var(--font-mono,monospace)"))
        assertTrue(ARTIFACT_CSP.contains("font-src data:"))
        assertFalse(artifactPagePolicy().fileAccess)
        assertFalse(artifactPagePolicy().contentAccess)
    }

    @Test fun nativeMenuReplacesOnlyTheInjectedPrintButton() {
        val source = "<h1>Report</h1><script>window.example = true</script>"
        val html = artifactPageDocument(source, false, emptyMap(), true, showPrintButton = false)
        assertTrue(html.contains(source))
        assertTrue(html.contains(ARTIFACT_CSP))
        assertTrue(html.contains("window.print=function(){location.href='aiki-artifact:print'}"))
        assertFalse(html.contains("document.createElement('button')"))
    }

    @Test fun cspIsOptInAndFirstInHead() {
        val html = artifactPageDocument("<html><head><script>fetch('https://example.com')</script></head><body>Report</body></html>", false, emptyMap(), true)
        assertTrue(html.startsWith("<!doctype html><html data-theme=\"light\"><head><meta http-equiv=\"Content-Security-Policy\""))
        assertTrue(html.indexOf(ARTIFACT_CSP) < html.indexOf("<script>fetch"))
        assertTrue(ARTIFACT_CSP.contains("connect-src 'none'"))
        assertTrue(ARTIFACT_CSP.contains("form-action 'none'"))
        assertTrue(ARTIFACT_CSP.contains("https://cdnjs.cloudflare.com"))
    }

    @Test fun quotedAttributesCannotSwallowThePrelude() {
        val source = """<html lang="en" data-note=" data-theme='light' >"><head data-note=">"><script>fetch('https://example.com')</script></head><body>Report</body></html>"""
        val html = artifactPageDocument(source, true, emptyMap(), true)
        assertTrue(html.contains("""data-note=" data-theme='light' >" data-theme="dark">"""))
        assertTrue(html.indexOf(ARTIFACT_CSP) < html.indexOf("<script>fetch"))
    }

    @Test fun policyPrecedesScriptsBeforeAMalformedHead() {
        val html = artifactPageDocument("<html><script>fetch('https://example.com')</script><head></head></html>", false, emptyMap(), true)
        assertTrue(html.indexOf(ARTIFACT_CSP) < html.indexOf("<script>fetch"))
    }

    @Test fun fragmentsReceiveHeadAndTheme() {
        val html = artifactPageDocument("<h1>Example</h1>", false, mapOf("tone-bg" to "red;</style><script>bad()</script>"), true)
        assertTrue(html.startsWith("<!doctype html><html data-theme=\"light\"><head><meta"))
        assertTrue(html.contains("<h1>Example</h1>"))
        assertFalse(html.contains("<script>bad()"))
    }

    @Test fun htmlIsItsOwnKindByTypeOrName() {
        assertTrue(isHtmlArtifact("report.html", "text/html"))
        assertTrue(isHtmlArtifact("page", "text/html; charset=utf-8"))
        assertTrue(isHtmlArtifact("chart.XHTML", "application/octet-stream"))
        assertTrue(isHtmlArtifact("index.htm", ""))
        assertFalse(isHtmlArtifact("report.md", "text/markdown"))
        assertFalse(isHtmlArtifact("log.txt", "text/plain"))
        assertFalse(isHtmlArtifact("data.json", "application/json"))
        assertFalse(isHtmlArtifact("html-notes.txt", "text/plain"))
    }

    @Test fun thePageRunsScriptsWithoutFileContentLocationFormOrMixedContent() {
        val policy = artifactPagePolicy()
        // Charts and counters are scripts; that is the one capability the page keeps.
        assertTrue(policy.javaScript)
        assertFalse(policy.domStorage)
        assertFalse(policy.supportMultipleWindows)
        assertFalse(policy.javascriptCanOpenWindows)
        assertFalse(policy.fileAccess)
        assertFalse(policy.contentAccess)
        assertFalse(policy.fileUrlAccess)
        assertFalse(policy.universalFileUrlAccess)
        assertFalse(policy.geolocation)
        assertFalse(policy.saveFormData)
        assertFalse(policy.savePassword)
        assertFalse(policy.mixedContentAllowed)
        assertTrue(policy.mediaPlaybackNeedsGesture)
    }

    @Test fun aPageOpensRenderedUnlessTheReaderChoseSource() {
        assertEquals(ArtifactPageView.Page, artifactPageView(null, pageTooLarge = false))
        assertEquals(ArtifactPageView.Source, artifactPageView(null, pageTooLarge = true))
        // The reader's own choice wins over the limit, as on the web, so a partial page can still be drawn.
        assertEquals(ArtifactPageView.Page, artifactPageView(ArtifactPageView.Page, pageTooLarge = true))
        assertEquals(ArtifactPageView.Source, artifactPageView(ArtifactPageView.Source, pageTooLarge = false))
    }

    @Test fun theChoiceIsKeptForTheSessionAndNeverWrittenDown() {
        ArtifactPageChoice.clear()
        assertNull(ArtifactPageChoice.remembered())
        ArtifactPageChoice.remember(ArtifactPageView.Source)
        assertEquals(ArtifactPageView.Source, ArtifactPageChoice.remembered())
        // The next artifact opens the way the reader left the last one.
        assertEquals(ArtifactPageView.Source, artifactPageView(ArtifactPageChoice.remembered(), pageTooLarge = false))
        ArtifactPageChoice.remember(ArtifactPageView.Page)
        assertEquals(ArtifactPageView.Page, ArtifactPageChoice.remembered())
        ArtifactPageChoice.clear()
        assertNull(ArtifactPageChoice.remembered())
    }

    @Test fun linkPolicyAllowsFragmentsBrowserEmailAndDialOnly() {
        assertEquals(ArtifactLinkAction.Scroll, artifactLinkAction("#update"))
        assertEquals(ArtifactLinkAction.Scroll, artifactLinkAction("about:blank#agent"))
        assertEquals(ArtifactLinkAction.Scroll, artifactLinkAction("#"))
        assertEquals(ArtifactLinkAction.Browser, artifactLinkAction("https://example.com"))
        assertEquals(ArtifactLinkAction.Email, artifactLinkAction("mailto:support@example.com"))
        assertEquals(ArtifactLinkAction.Email, artifactLinkAction("MAILTO:support@example.com"))
        assertEquals(ArtifactLinkAction.Dial, artifactLinkAction("tel:+12025550123"))
        for (url in listOf("https:", "https:missing-host", "mailto:", "tel:", "javascript:alert(1)",
            "intent://example.com", "content://media/1", "file:///tmp/page", "data:text/html,hi",
            "kemiri://connect", "about:blank", "next", "")) {
            assertEquals(url, ArtifactLinkAction.Block, artifactLinkAction(url))
        }
        val html = artifactPageDocument("<a href=\"#update\">Update</a>", false, emptyMap())
        assertTrue(html.contains("scrollIntoView()"))
        assertTrue(html.contains("event.preventDefault()"))
        assertTrue(html.contains("event.defaultPrevented"))
        assertTrue(html.contains("},true)"))
        assertFalse(html.contains("location.hash"))
    }

    @Test fun onlyHttpLinksLeaveTheWebView() {
        assertTrue(isExternalBrowserLink("https://example.com/report?q=1#top"))
        assertTrue(isExternalBrowserLink("http://127.0.0.1:4900/page"))
        assertTrue(isExternalBrowserLink("HTTPS://example.com"))
        assertFalse(isExternalBrowserLink("javascript:alert(1)"))
        assertFalse(isExternalBrowserLink("intent://example.com#Intent;end"))
        assertFalse(isExternalBrowserLink("content://media/external/images/1"))
        assertFalse(isExternalBrowserLink("file:///sdcard/secret.txt"))
        assertFalse(isExternalBrowserLink("about:blank"))
        assertFalse(isExternalBrowserLink("data:text/html,<b>x</b>"))
        assertFalse(isExternalBrowserLink("aiki://connect#v1.abc"))
        assertFalse(isExternalBrowserLink(""))
        assertFalse(isExternalBrowserLink("not a url"))
    }

    @Test fun anHtmlPreviewKeepsThePageLimitAndSaysItIsCutShort() {
        val short = "<!doctype html><p>hi</p>".toByteArray()
        val kept = artifactPreview(short, html = true)
        assertEquals("<!doctype html><p>hi</p>", kept.text)
        assertFalse(kept.truncated)

        val over = ByteArray(ARTIFACT_HTML_PAGE_LIMIT + 1) { 97 }
        val page = artifactPreview(over, html = true)
        assertEquals(ARTIFACT_HTML_PAGE_LIMIT, page.text.length)
        assertTrue(page.truncated)
        val exact = artifactPreview(over.copyOf(ARTIFACT_HTML_PAGE_LIMIT), html = true)
        assertFalse(exact.truncated)
        assertEquals(ARTIFACT_HTML_PAGE_LIMIT, exact.text.length)
        val source = artifactPreview(over, html = false)
        assertEquals(ARTIFACT_TEXT_LIMIT, source.text.length)
        assertTrue(source.truncated)
    }

    @Test fun embeddedImagePagesReadWholeBeyondBothOldLimits() {
        assertEquals(20 * 1024 * 1024, artifactTextReadLimit(true))
        assertEquals(ARTIFACT_TEXT_LIMIT, artifactTextReadLimit(false))
        val content = "<html><p>Café ✓</p><!--" + "x".repeat(2 * 1024 * 1024) + "--><p>end</p></html>"
        val bytes = content.toByteArray(Charsets.UTF_8)
        val page = artifactPreview(java.io.ByteArrayInputStream(bytes).readAtMost(artifactTextReadLimit(true) + 1), true, bytes.size.toLong())
        assertEquals(content, page.text)
        assertFalse(page.truncated)
        assertTrue(artifactPreview(bytes, false).truncated)
    }

    @Test fun aFileTheServerSaysIsLongerIsCutShort() {
        val bytes = "x".toByteArray()
        assertFalse(artifactPreview(bytes, html = false, size = 1).truncated)
        assertTrue(artifactPreview(bytes, html = false, size = 5000).truncated)
        // An unknown size (an older backend row) never invents truncation.
        assertFalse(artifactPreview(bytes, html = false, size = -1).truncated)
    }
}
