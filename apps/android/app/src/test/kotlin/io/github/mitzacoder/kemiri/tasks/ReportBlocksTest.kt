package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.features.tasks.*
import io.github.mitzacoder.kemiri.features.tasks.media.reportProofArtifact
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.protocol.ArtifactVersion
import io.github.mitzacoder.kemiri.protocol.BoardTaskReport
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class ReportBlocksTest {
    private val mirrors = BoardTaskReport(now = "", results = "Results mirror", next = "Next mirror",
        revision = 1L, updatedAt = null, updatedBy = null, summary = "Summary mirror", notDone = "Not done mirror", steps = "Steps mirror")
    private fun report(blocks: String) = mirrors.copy(blocks = Json.parseToJsonElement(blocks))
    private fun blocks(report: BoardTaskReport, section: ReportSectionKind) =
        (readReportSection(report, section) as ReportSectionContent.Blocks).blocks

    @Test fun decodesEveryKindInSourceOrderWithoutItsMirror() {
        val report = report("""{
            "summary":[{"kind":"outcome","text":"The **desk** is open."}],
            "results":[
                {"kind":"markdown","text":"# Prior notes\n\nExisting text."},
                {"kind":"finding","title":"Names match","text":"The names on both signs match."},
                {"kind":"setup","title":"Morning","facts":[{"label":"Site","value":"Linden Hall"},{"label":"Desk","value":"East doors"}]},
                {"kind":"proof","text":"The replay shows the handoff.","artifactRef":{"artifactId":"booking-replay","version":2}},
                {"kind":"cleanup","text":"The team removed the test slips."},
                {"kind":"risk","title":"Small group","text":"The team has not tested with a crowd."},
                {"kind":"metric","label":"Wait","value":12.5,"unit":"seconds","context":"One *morning* session."}
            ],
            "notDone":[{"kind":"risk","title":"Late arrivals","text":"The team has not tested the side door."}],
            "next":[{"kind":"nextAction","text":"The clerk will check the [map](https://example.test/map)."}],
            "steps":[{"kind":"step","text":"Print the sign."}]
        }""")
        assertEquals(listOf(ReportBlock.Outcome("The **desk** is open.")), blocks(report, ReportSectionKind.Summary))
        assertEquals(listOf(
            ReportBlock.Markdown("# Prior notes\n\nExisting text."),
            ReportBlock.Finding("Names match", "The names on both signs match."),
            ReportBlock.Setup("Morning", listOf(ReportBlock.Setup.Fact("Site", "Linden Hall"), ReportBlock.Setup.Fact("Desk", "East doors"))),
            ReportBlock.Proof("The replay shows the handoff.", ReportBlock.Proof.ArtifactRef("booking-replay", 2L)),
            ReportBlock.Cleanup("The team removed the test slips."),
            ReportBlock.Risk("Small group", "The team has not tested with a crowd."),
            ReportBlock.Metric("Wait", 12.5, "seconds", "One *morning* session."),
        ), blocks(report, ReportSectionKind.Results))
        assertEquals(listOf(ReportBlock.Risk("Late arrivals", "The team has not tested the side door.")), blocks(report, ReportSectionKind.NotDone))
        assertEquals(listOf(ReportBlock.NextAction("The clerk will check the [map](https://example.test/map).")), blocks(report, ReportSectionKind.Next))
        assertEquals(listOf(ReportBlock.Step("Print the sign.", null, null)), blocks(report, ReportSectionKind.Steps))
    }

    @Test fun unknownOrMalformedBlocksReplaceTheEntireSectionWithItsMirror() {
        val invalidBlocks = listOf(
            """{"kind":"futureKind","text":"Do not show this."}""",
            """{"kind":"finding","title":"Missing its body"}""",
            """{"kind":"setup","title":"Morning","facts":[{"label":"Site","value":42}]}""",
            """{"kind":"setup","title":"Morning","facts":[]}""",
            """{"kind":"proof","text":"Replay.","artifactRef":{"artifactId":"replay~1"}}""",
            """{"kind":"proof","text":"Replay.","artifactRef":{"artifactId":"replay","version":1.5}}""",
            """{"kind":"metric","label":"Wait","value":1e309}""",
            """{"kind":"metric","label":"Wait","value":"5"}""",
            """{"kind":"metric","label":"Wait","value":5,"unit":null}""",
            """{"kind":"step","text":"Do not allow steps in Results."}""",
            """{"kind":"outcome","text":"  "}""",
            """{"kind":"outcome","text":"Two\nlines"}""",
            """{"kind":"outcome","text":"# Not inline"}""",
            """{"kind":"outcome","text":"Broken [link](javascript:alert(1))."}""",
            """{"kind":"outcome","text":"Use <em>a tag</em>."}""",
            """{"kind":"outcome","text":"Image: ![Map](https://example.test/map.png)."}""",
            """{"kind":"outcome","text":"A [signed link](https://example.test/artifacts/replay?token=synthetic)."}""",
            """{"kind":"outcome","text":"No extra fields.","extra":true}""",
            "null", "42", "[]",
        )
        for (invalid in invalidBlocks) {
            val report = report("""{"results":[{"kind":"outcome","text":"Never show a partial list."},$invalid],"next":[{"kind":"nextAction","text":"The clerk will check."}]}""")
            assertEquals(invalid, ReportSectionContent.Mirror(mirrors.results), readReportSection(report, ReportSectionKind.Results))
            assertEquals(listOf(ReportBlock.NextAction("The clerk will check.")), blocks(report, ReportSectionKind.Next))
        }
    }

    @Test fun absentEmptyOrInvalidPayloadDoesNotBreakTheBaseReport() {
        val raw = """{"now":"","results":"Results mirror","next":"Next mirror","revision":1,"updatedAt":null,"updatedBy":null,"blocks":"new envelope"}"""
        val opaque = Json.decodeFromString<BoardTaskReport>(raw)
        for (report in listOf(opaque, mirrors, report("[]"), report("null"), report("""{"results":[],"summary":42}"""))) {
            assertEquals(ReportSectionContent.Mirror(mirrors.results), readReportSection(report, ReportSectionKind.Results))
        }
        assertFalse(readReportSection(mirrors.copy(steps = " \n"), ReportSectionKind.Steps).hasContent)
        assertEquals(ReportSectionContent.Mirror(mirrors.summary.orEmpty()), readReportSection(report("""{"summary":[${List(3) { """{"kind":"outcome","text":"Ready."}""" }.joinToString()}]}"""), ReportSectionKind.Summary))
    }

    @Test fun keepsEveryCopyCharacterIncludingWhitespaceAndFenceLikeText() {
        val command = "  printf 'Ready'\r\n\tsecond line\n```\n\n"
        val encoded = Json.encodeToString(command)
        val report = report("""{"steps":[{"kind":"step","text":"Make a sign.","copyText":$encoded,"language":"sh"}]}""")
        assertEquals(ReportBlock.Step("Make a sign.", command, "sh"), blocks(report, ReportSectionKind.Steps).single())
    }

    @Test fun typedNextStaysOutsideReviewEvenWhenItNeedsItsMirror() {
        assertEquals(ReportNextPlacement.Review, reportNextPlacement(mirrors, review = true))
        assertEquals(ReportNextPlacement.Next, reportNextPlacement(mirrors, review = false))
        assertNull(reportNextPlacement(mirrors.copy(next = ""), review = true))
        assertEquals(ReportNextPlacement.Review, reportNextPlacement(report("""{"next":[]}"""), review = true))
        for (payload in listOf("""[{"kind":"nextAction","text":"The clerk will check."}]""", """[{"kind":"futureKind"}]""", "42")) {
            assertEquals(ReportNextPlacement.Next, reportNextPlacement(report("""{"next":$payload}"""), review = true))
        }
    }

    private fun artifact(id: String, kind: String = "image", version: Long? = null) = Artifact(
        id, "project", "replay.png", "Booking replay", null, kind, "image/png", 1, null,
        "main", null, "task", sourcePath = "replay.png", createdAt = "2026-01-01T00:00:00Z", version = version,
    )

    @Test fun headingsParagraphsListsAndTablesAreReadAsWritten() {
        val report = report("""{"results":[
            {"kind":"heading","text":"What customers see"},{"kind":"text","text":"They choose a **time**."},
            {"kind":"list","items":["Bread","1. Rolls"]},{"kind":"list","items":["Mix","Bake"],"ordered":true},
            {"kind":"table","columns":["Day","Orders","Note"],"rows":[["Friday","120","Rain | wind"],["Saturday","-",""]]}
        ]}""")
        val table = ReportBlock.Table(listOf("Day", "Orders", "Note"), listOf(listOf("Friday", "120", "Rain | wind"), listOf("Saturday", "-", "")))
        assertEquals(listOf(ReportBlock.Heading("What customers see"), ReportBlock.Paragraph("They choose a **time**."),
            ReportBlock.Bullets(listOf("Bread", "1. Rolls"), false), ReportBlock.Bullets(listOf("Mix", "Bake"), true), table), blocks(report, ReportSectionKind.Results))
        assertEquals(listOf(false, true, false), numericColumns(table))
        assertEquals("| Day | Orders | Note |\n| --- | ---: | --- |\n| Friday | 120 | Rain \\| wind |\n| Saturday | - |  |", tableMarkdown(table))
        for (invalid in listOf(
            """{"kind":"list","items":[]}""", """{"kind":"list","items":["<b>Bread</b>"]}""", """{"kind":"list","items":["Bread"],"ordered":"yes"}""",
            """{"kind":"table","columns":["Day"],"rows":[["Friday","120"]]}""", """{"kind":"table","columns":["Day"],"rows":[["![Map](https://example.test/map.png)"]]}""",
            """{"kind":"heading","text":"Two\nlines"}""")) {
            assertEquals(invalid, ReportSectionContent.Mirror(mirrors.results), readReportSection(report("""{"results":[$invalid]}"""), ReportSectionKind.Results))
        }
    }

    @Test fun anOldFindingStartsItsParagraphLikeASentence() {
        assertEquals("Your place is kept.", boldStart(" Your place is kept "))
        assertEquals("Really?", boldStart("Really?"))
        assertEquals("2 \\* 3 \\_ is \\<six\\>.", boldTitleMarkdown(boldStart("2 * 3 _ is <six>")))
    }

    @Test fun proofOpensThePinnedVersionRatherThanLatest() {
        val latest = artifact("a", version = 2L)
        val old = ArtifactVersion("a~1", latest.projectId, "old.png", "Earlier replay", null, latest.kind,
            latest.mimeType, latest.size, null, latest.threadId, null, latest.taskId, sourcePath = latest.sourcePath, createdAt = latest.createdAt, version = 1L)
        assertEquals(latest, reportProofArtifact(ReportBlock.Proof.ArtifactRef("a", null), listOf(latest)))
        assertNull(reportProofArtifact(ReportBlock.Proof.ArtifactRef("a", 1L), listOf(latest)))
        assertEquals("a~2", reportProofArtifact(ReportBlock.Proof.ArtifactRef("a", 2L), listOf(latest))?.id)
        assertEquals("Earlier replay", reportProofArtifact(ReportBlock.Proof.ArtifactRef("a", 1L), listOf(latest.copy(versions = listOf(old))))?.title)
    }
}
