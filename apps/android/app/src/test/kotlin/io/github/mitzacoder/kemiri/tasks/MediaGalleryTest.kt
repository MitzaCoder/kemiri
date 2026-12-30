package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.features.tasks.media.*
import io.github.mitzacoder.kemiri.protocol.Artifact
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

private var counter = 0

private fun artifact(
    kind: String = "image",
    name: String? = null,
    title: String? = null,
    tags: List<String>? = null,
): Artifact {
    counter += 1
    return Artifact(
        id = "a$counter", projectId = "p1", name = name ?: "shot$counter.png", title = title, note = null, kind = kind,
        mimeType = "image/png", size = 1000, durationSeconds = null, threadId = "main", workerId = null, taskId = "T1",
        sourcePath = "/work/shot.png", tags = tags, createdAt = Instant.ofEpochSecond(1_794_000_000L + counter).toString(),
    )
}

/** Mirrors apps/web/test/media-gallery.test.ts (and the tag cases of packages/server/test/artifacts.test.ts). */
class MediaGalleryTest {
    @Test fun normalisesTagsTrimLowercaseDedupeCharactersLengthAndCount() {
        assertEquals(listOf("web", "phone", "dark-mode", "a-b"), normalizeTags(listOf("  Web ", "PHONE", "web", "Dark Mode", "a/b", "", "  ", "!!!")))
        assertEquals(ARTIFACT_MAX_TAG_LENGTH, normalizeTag("x".repeat(40))!!.length)
        assertEquals("before", normalizeTag("-before-"))
        assertEquals("v1.2", normalizeTag("v1.2"))
        assertEquals(ARTIFACT_MAX_TAGS, normalizeTags(List(30) { "tag$it" }).size)
        assertEquals(emptyList<String>(), normalizeTags(null))
        assertNull(normalizeTag("***"))
        // A cut that ends on a separator drops it.
        assertEquals("a".repeat(23), normalizeTag("a".repeat(23) + "-bbb"))
    }

    @Test fun splitMediaShowsNewestSavesFirst() {
        val log = artifact(kind = "text", name = "run.log")
        val clip = artifact(kind = "video", name = "clip.webm")
        val shot = artifact()
        val report = artifact(kind = "file", name = "r.pdf")
        val (media, files) = splitMedia(listOf(report, shot, clip, log))
        assertEquals(listOf(shot.id, clip.id), media.map { it.id })
        assertEquals(listOf(report.id, log.id), files.map { it.id })
        assertTrue(isMedia(clip) && isMedia(shot) && !isMedia(log))
    }

    private val items = listOf(
        artifact(tags = listOf("web", "phone", "dark")),
        artifact(tags = listOf("web", "desktop")),
        artifact(tags = listOf("android", "phone")),
        artifact(),
    )

    @Test fun countsEachTagOncePerItemMostUsedFirstThenAlphabetical() {
        assertEquals(
            listOf(TagCount("phone", 2), TagCount("web", 2), TagCount("android", 1), TagCount("dark", 1), TagCount("desktop", 1)),
            tagCounts(items),
        )
        assertEquals(listOf(TagCount("a", 1)), tagCounts(listOf(artifact(tags = listOf("a", "a")))))
        assertEquals(emptyList<TagCount>(), tagCounts(emptyList()))
    }

    @Test fun loadsFullImagesOnlyNearTheActiveSlide() {
        assertEquals(listOf(false, true, true, true, false), listOf(-2, -1, 0, 1, 2).map(::loadsFull))
    }

    @Test fun theDividerClampsToZeroToHundredAndFallsBackToTheMiddleForNonsense() {
        assertEquals(0f, clampPercent(-5f), 0f)
        assertEquals(100f, clampPercent(130f), 0f)
        assertEquals(50f, clampPercent(Float.NaN), 0f)
    }

    @Test fun theDividerMovesWithTheArrowsShiftForMoreHomeAndEndAndStopsAtTheEnds() {
        assertEquals(52f, dividerAfterKey(50f, "ArrowRight", false)!!, 0f)
        assertEquals(40f, dividerAfterKey(50f, "ArrowLeft", true)!!, 0f)
        assertEquals(100f, dividerAfterKey(99f, "ArrowRight", true)!!, 0f)
        assertEquals(0f, dividerAfterKey(50f, "Home", false)!!, 0f)
        assertEquals(100f, dividerAfterKey(50f, "End", false)!!, 0f)
        assertNull(dividerAfterKey(50f, "x", false))
    }

    @Test fun suggestsFromTheTaskThenTheProjectThenTheSuggestedTagsMinusTheOnesAlreadyOn() {
        fun suggest(query: String, limit: Int = 8) = suggestTags(query, current = listOf("web"), task = listOf("dark", "web"), project = listOf("storybook", "phone"), limit = limit)
        assertEquals(listOf("dark", "storybook", "phone", "android"), suggest("", 4))
        assertEquals(listOf("phone"), suggest("pho"))
        // Starting with it first, then merely containing it.
        assertEquals(listOf("phone", "desktop"), suggest("p"))
        assertEquals(listOf("dark"), suggest("ar"))
        assertEquals(emptyList<String>(), suggest("zzz"))
        assertEquals(listOf("dark"), suggest("  DAR "))
    }

    @Test fun putsWhatStartsWithTheTextBeforeWhatOnlyContainsIt() {
        assertEquals(listOf("dark2", "dark", "xdark"), suggestTags("dark", current = emptyList(), task = listOf("xdark", "dark2"), project = emptyList()))
    }

    @Test fun addsTypedTagsNormalisedSeveralAtOnceWithoutDuplicates() {
        assertEquals(listOf("web", "phone", "dark"), addTags(listOf("web"), " Phone, DARK ,web"))
        assertEquals(listOf("web"), addTags(listOf("web"), "  "))
        assertEquals(listOf("phone"), removeTag(listOf("web", "phone"), "web"))
    }

    @Test fun listsTheProjectsTagsMostUsedFirst() {
        assertEquals(listOf("b", "a"), projectTags(listOf(artifact(tags = listOf("b", "a")), artifact(tags = listOf("b")))))
    }

    @Test fun findsWhereAPictureShowsInsideABox() {
        val box = Rect(10f, 20f, 400f, 200f)
        assertEquals(Rect(110f, 20f, 200f, 200f), containedRect(100f, 100f, box))
        assertEquals(Rect(10f, 95f, 400f, 50f), containedRect(800f, 100f, box))
        // Capped: a small picture is not blown up.
        assertEquals(Rect(160f, 95f, 100f, 50f), containedRect(100f, 50f, box, cap = true))
        assertSame(box, containedRect(0f, 0f, box))
    }

    @Test fun theFlightMakesTheEndRectangleLookLikeTheStartOne() {
        val slide = Rect(100f, 300f, 200f, 100f)
        val full = Rect(0f, 50f, 400f, 200f)
        assertEquals(Flight(100f, 250f, 0.5f, 0.5f), flightTransform(slide, full))
        assertEquals(Flight(0f, 0f, 1f, 1f), flightTransform(full, full))
        assertEquals(1f, flightTransform(slide, Rect(0f, 0f, 0f, 0f)).scaleX, 0f)
        // The picture sits inside a bigger element: the transform still lands the picture on the start rectangle.
        val pane = Rect(0f, 0f, 400f, 300f)
        val picture = Rect(50f, 50f, 300f, 200f)
        val from = Rect(120f, 400f, 150f, 100f)
        val t = flightTransform(from, picture, pane)
        assertEquals(from.left, 50f * t.scaleX + t.x, 1e-3f)
        assertEquals(from.top, 50f * t.scaleY + t.y, 1e-3f)
        assertEquals(from.left + from.width, 350f * t.scaleX + t.x, 1e-3f)
    }

    @Test fun theMotionTimesAreTheWebsMediaMotion() {
        // The same numbers as MEDIA_MOTION in apps/web/src/lib/media-gallery.ts.
        assertEquals(220, MediaMotion.slideMs)
        assertEquals(180, MediaMotion.stripMs)
        assertEquals(260, MediaMotion.viewerOpenMs)
        assertEquals(210, MediaMotion.viewerCloseMs)
    }
}
