package io.github.mitzacoder.kemiri.panels

import io.github.mitzacoder.kemiri.features.panels.*
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test
import java.time.ZoneId

/** The Info tab's Glance page wording; mirrors the web's `glance.test.ts`. */
class GlancePresentationTest {
    private fun usage(
        contextTokens: Long? = 412_000, contextWindow: Long? = 1_000_000, backgroundAt: Long? = 500_000, blockingAt: Long? = 750_000,
        compactions: Long = 12, lastCompactionAt: String? = "2026-12-01T09:00:00.000Z",
    ) = ContextUsage(contextTokens, contextWindow, backgroundAt, blockingAt, compactions, lastCompactionAt, false)

    @Test fun tokenCountsReadShortWithMFromAMillion() {
        assertEquals("840", compactTokens(840))
        assertEquals("500k", compactTokens(500_000))
        assertEquals("1M", compactTokens(1_000_000))
        assertEquals("1.5M", compactTokens(1_500_000))
        assertEquals("6,240", bigCount(6240.0))
        assertEquals("1.9B", bigCount(1_900_000_000.0))
        assertEquals("4.1M", bigCount(4_100_000.0))
    }

    @Test fun theContextBlockSaysHowFarTheNextSummaryIsWithBothMarksNamed() {
        val view = contextBlockView(usage())
        assertTrue(view.measured)
        assertEquals("41%", view.percentLabel)
        assertEquals("412k", view.tokens)
        assertEquals("1M", view.window)
        assertEquals(listOf("summary starts · 500k" to false, "waits · 750k" to true), view.marks.map { it.label to it.hard })
        assertEquals(listOf(50.0, 75.0), view.marks.map { it.percent })
        assertEquals("88k to go before the next summary starts.", view.note)
    }

    @Test fun theContextBlockTellsWhenASummaryIsDueOrTheNextMessageWaits() {
        assertTrue(contextBlockView(usage(contextTokens = 520_000)).note.startsWith("A summary is due"))
        assertEquals("The next message waits for a summary.", contextBlockView(usage(contextTokens = 760_000)).note)
        assertEquals("Nothing sent yet.", contextBlockView(usage(contextTokens = null)).note)
        assertEquals("0%", contextBlockView(usage(contextTokens = null)).percentLabel)
    }

    @Test fun withNoModelThereIsNoWindowToMeasure() {
        val view = contextBlockView(usage(contextWindow = null, backgroundAt = null, blockingAt = null))
        assertFalse(view.measured)
        assertTrue(view.marks.isEmpty())
    }

    @Test fun theSummariesRowCountsThemAndSaysWhenTheLastOneWas() {
        val now = java.time.Instant.parse("2026-12-01T12:00:00.000Z").toEpochMilli()
        assertEquals("12 so far · last 3 h ago", summariesRow(usage(), now).value)
        assertEquals("None yet", summariesRow(usage(compactions = 0, lastCompactionAt = null), now).value)
        assertTrue(summariesRow(usage(), now).more.contains("500k"))
    }

    @Test fun theWorthALookRowIsAmberOnlyForMissesWithNoClearCause() {
        val totals = CacheMissTotals(3, 212_000, 1.84, 3, 212_000, 1.84, "2026-12-01T09:00:00.000Z")
        val warn = worthALookRow(totals)!!
        assertEquals("Worth a look", warn.label)
        assertEquals(GlanceTone.Warn, warn.tone)
        assertTrue(warn.usageLink)
        assertEquals("3 cache misses with no clear cause · about $1.84", warn.value)
        assertTrue(warn.more.contains("not a bill"))
        val calm = worthALookRow(totals.copy(misses = 1, unexplained = 0, unexplainedTokens = 0, unexplainedCost = 0.0))!!
        assertEquals("Cache misses", calm.label)
        assertEquals(GlanceTone.Neutral, calm.tone)
        assertFalse(calm.usageLink)
        assertNull(worthALookRow(totals.copy(misses = 0, unexplained = 0)))
        assertNull(worthALookRow(null))
    }

    private val ledger = Json.parseToJsonElement(
        """{"models":{"a/one":{"input":100,"output":50,"cacheRead":800,"cacheWrite":100,"cost":{"total":1.5}},
            "a/two":{"input":0,"output":10,"cacheRead":0,"cacheWrite":0,"cost":{"total":0.25}}},
            "tools":{"read":{"input":5,"output":0,"cacheRead":0,"cacheWrite":0,"cost":{"total":0}}}}""",
    )

    @Test fun theSpendLedgerAddsUpEveryModelAndToolAndIgnoresWhatIsNotALedger() {
        val spend = spendTotals(ledger)!!
        assertEquals(SpendTotals(1005.0, 60.0, 800.0, 1.75), spend)
        assertNull(spendTotals(Json.parseToJsonElement("""{"models":{},"tools":{}}""")))
        assertNull(spendTotals(null))
        assertNull(spendTotals(Json.parseToJsonElement("""{"models":{"x":"nope"}}""")))
        assertEquals(
            listOf("1,005" to "tokens read", "60" to "tokens written", "80%" to "read from the cache", "$1.75" to "of work at API prices"),
            spendNumbers(spend).map { it.value to it.label },
        )
        assertTrue(spendNumbers(null).isEmpty())
    }

    @Test fun factsAreOnlyToldWhenTheDataSaysThem() {
        assertTrue(funFacts(null, null).isEmpty())
        val facts = funFacts(SpendTotals(1_000_000.0, 4_100_000.0, 900_000.0, 812.0), usage())
        assertTrue(facts.contains("It has written about 3.1 million words: roughly 30 novels."))
        assertTrue(facts.contains("Nine of every ten tokens it read came from the cache."))
        assertTrue(facts.contains("Right now it holds about 310,000 words in mind: roughly 3 novels."))
        assertTrue(facts.contains("It has summarised its own history 12 times."))
        assertTrue(funFacts(SpendTotals(10.0, 100.0, 0.0, 0.0), null).isEmpty())
    }

    @Test fun thePromptMakeupSplitsInstructionsModelNotesAndTheSkillsBlockOutOfTheWhole() {
        val prompt = "x".repeat(4000) + "<available_skills>" + "s".repeat(800) + "</available_skills>" + "y".repeat(400)
        val context = ConversationContext(
            projectId = "p", workerId = null, cwd = "/work/bakery", projectPath = "/work/bakery", homeDir = "/work",
            systemPrompt = prompt, tools = emptyList(), skills = emptyList(),
            contextFiles = listOf(
                ContextFile("/work/bakery/AGENTS.md", "project", "agents", "a".repeat(400)),
                ContextFile("/work/.config/kemiri/models/m.md", "global", "model", "m".repeat(80)),
            ),
        )
        val makeup = promptMakeup(context, 100_000)
        val by = makeup.parts.associate { it.key to it.tokens }
        assertEquals(100L, by[PromptPartKey.Instructions])
        assertEquals(20L, by[PromptPartKey.Model])
        assertEquals(Math.ceil(("<available_skills></available_skills>".length + 800) / 4.0).toLong(), by[PromptPartKey.Skills])
        assertEquals(estimateTokens(prompt), makeup.tokens)
        assertEquals(makeup.tokens, makeup.parts.sumOf { it.tokens })
        assertEquals("1% of the window", makeup.shareLabel)
        assertEquals("", promptMakeup(context, null).shareLabel)
    }

    @Test fun rowSummariesReadAsOneShortLine() {
        assertEquals("3 files · 4.8 KB", instructionsMeta(3, "4.8 KB"))
        assertEquals("1 file · 2.0 KB", instructionsMeta(1, "2.0 KB"))
        assertEquals("none", instructionsMeta(0, "0 B"))
        assertEquals("31 offered · 2 read", skillsMeta(31, 2, 0))
        assertEquals("31 offered · 2 read · 4 held back", skillsMeta(31, 2, 4))
        assertEquals("24 in 6 groups", toolsMeta(24, 6))
        assertEquals("3 in 1 group", toolsMeta(3, 1))
    }

    @Test fun aStartReadsAsTodayAtATimeYesterdayOrADate() {
        val zone = ZoneId.of("UTC")
        val now = java.time.Instant.parse("2026-12-17T16:00:00Z").toEpochMilli()
        assertTrue(startedLabel("2026-12-17T14:02:00Z", now, zone)!!.startsWith("Started today at "))
        assertEquals("Started yesterday", startedLabel("2026-12-16T23:00:00Z", now, zone))
        assertEquals("Started 14 September", startedLabel("2026-09-14T12:00:00Z", now, zone))
        assertNull(startedLabel("not a date", now, zone))
    }

    private fun stats(savedByCache: Double? = 4860.0, workers: Long = 318, summaryTimes: List<String> = listOf("2026-12-01T01:00:00.000Z", "2026-12-01T06:00:00.000Z", "2026-12-01T09:00:00.000Z")) = ContextStats(
        startedAt = "2026-09-10T10:00:00.000Z", requests = 6240, toolCalls = 9870,
        topTools = listOf(ContextStatsTopToolsItem("board", 2410), ContextStatsTopToolsItem("read", 980)), workersStarted = workers,
        messagesSinceSummary = 118, toolCallsSinceSummary = 2310, summaryTimes = summaryTimes, savedByCache = savedByCache,
    )

    @Test fun theFiguresComeInTheDesignOrderFromTheLedgerAndTheStatsTogether() {
        val now = java.time.Instant.parse("2026-12-16T10:00:00.000Z").toEpochMilli()
        val spend = SpendTotals(1_900_000_000.0, 4_100_000.0, 1_824_000_000.0, 812.0)
        assertEquals(
            listOf("97 days old", "6,240 requests", "1.9B tokens read", "4.1M tokens written", "96% read from the cache", "$812 of work at API prices", "$4,860 saved by the cache", "318 workers started", "9,870 tool calls"),
            glanceNumbers(spend, stats(), now).map { "${it.value} ${it.label}" },
        )
        assertTrue(glanceNumbers(null, null, now).isEmpty())
        assertEquals(listOf("old", "requests", "tool calls"), glanceNumbers(null, stats(savedByCache = null, workers = 0), now).map { it.label })
    }

    @Test fun theSummariesRowTellsWhatHappenedSinceAndWhenTheLatestOnesWere() {
        val now = java.time.Instant.parse("2026-12-01T12:00:00.000Z").toEpochMilli()
        val more = summariesRow(usage(), now, stats()).more
        assertTrue(more.contains("Since the last one: 118 messages and 2,310 tool calls."))
        assertTrue(more.contains("The latest were 3 h ago, 6 h ago, 11 h ago."))
        assertTrue(summariesRow(usage(compactions = 0, lastCompactionAt = null), now, stats(summaryTimes = emptyList())).more.contains("So far:"))
    }

    @Test fun requestsADayBecomeBarsWithTheBusiestMarkedAndQuietStretchesReadPlainly() {
        val days = (1..30).map { ContextActivityDaysItem("2026-11-%02d".format(it), if (it == 13) 412L else 40L) }
        val activity = ContextActivity(days, ContextActivityBusiest("2026-11-13", 412), 19 * 3_600_000L, emptyList())
        val view = activityView(activity)!!
        assertEquals(30, view.bars.size)
        assertEquals(1, view.bars.count { it.peak })
        assertEquals("Busiest: 13 Nov, 412 requests", view.peak)
        assertNull(activityView(activity.copy(days = days.map { it.copy(requests = 0) })))
        assertEquals(listOf("Its busiest day was 13 Nov, with 412 requests.", "Its longest quiet stretch was 19 hours."), activityFacts(activity))
        assertEquals("3 days", quietLabel(3 * 86_400_000L))
        assertEquals(listOf("board" to 1f, "read" to 980f / 2410f), toolBars(stats()).map { it.name to it.share })
    }

    @Test fun theWeekSawtoothDrawsPointsAndTheSoftLimit() {
        val points = listOf(100_000L, 400_000L, 480_000L, 90_000L, 200_000L).mapIndexed { i, t -> ContextActivityContextOverTimeItem(i * 1000L, t) }
        val view = sawView(points, usage())!!
        assertEquals(5, view.points.size)
        assertEquals(0f, view.points.first().first, 0f)
        assertTrue(view.guide!! > 0f)
        assertNull(sawView(points.take(2), usage()))
        assertNull(sawView(null, usage()))
    }
}
