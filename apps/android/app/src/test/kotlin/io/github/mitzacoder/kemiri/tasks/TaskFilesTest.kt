package io.github.mitzacoder.kemiri.tasks

import io.github.mitzacoder.kemiri.features.tasks.media.*
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.protocol.ArtifactVersion
import java.io.File
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

/** Which file of a task leads, the order of the rest, their names and pairs. The web's task-files.test.ts reads the same examples. */
class TaskFilesTest {
    private val shared = Json.parseToJsonElement(File("../../../fixtures/task-files.json").readText()).jsonObject
    private fun cases(name: String) = shared.getValue(name).jsonArray.map { it.jsonObject }
    private fun JsonObject.text(key: String) = (get(key) as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.texts(key: String) = get(key)?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty()

    private fun artifactOf(name: String, given: JsonObject = JsonObject(emptyMap())): Artifact {
        fun savedAt(minute: Int) = "2026-06-01T12:%02d:%02d.000Z".format(minute, given["second"]?.jsonPrimitive?.int ?: 0)
        val extension = name.substringAfterLast('.')
        val artifact = Artifact(id = name, projectId = "bakery", name = name, title = given.text("title"), note = null,
            kind = when (extension) { "png" -> "image"; "webm" -> "video"; "zip" -> "file"; else -> "text" },
            mimeType = if (extension == "html") "text/html" else "x/y", size = 1, durationSeconds = null, threadId = "main", workerId = null,
            taskId = given.text("taskId") ?: "T1", sourcePath = name, createdAt = savedAt(given["minute"]?.jsonPrimitive?.int ?: 0),
            tags = if ("tags" in given) given.texts("tags") else Regex("--([a-z-]+)\\.").find(name)?.groupValues?.get(1)?.split("-").orEmpty(),
            partIds = given.texts("partIds").takeIf { "partIds" in given }, showInChat = given["showInChat"]?.jsonPrimitive?.boolean)
        val again = given["savedAgainMinute"]?.jsonPrimitive?.int ?: return artifact
        val first = Json.decodeFromJsonElement(ArtifactVersion.serializer(), JsonObject(Json { encodeDefaults = false }.encodeToJsonElement(Artifact.serializer(), artifact).jsonObject + ("version" to JsonPrimitive(1))))
        return artifact.copy(versions = listOf(first), createdAt = savedAt(again))
    }
    private fun artifactsOf(case: JsonObject) = case.getValue("artifacts").jsonArray.map { artifactOf(it.jsonObject.text("name")!!, it.jsonObject) }
    private fun filesOf(case: JsonObject) = orderTaskFiles(artifactsOf(case))

    @Test fun whichFileLeadsAndTheOrderOfTheRest() {
        for (case in cases("order")) {
            val artifacts = artifactsOf(case)
            val missing = artifacts.filter { it.id in case.texts("missing") }.mapTo(mutableSetOf(), ::versionKey)
            assertEquals(case.text("name"), case.texts("ids"), orderTaskFiles(artifacts, case.texts("cited"), missing).map { it.id })
        }
    }

    @Test fun theFrontRowKeepsWhatTheReaderSeesAndFillsFreePlaces() {
        for (case in cases("frontRow")) assertEquals(case.text("name"), case.texts("ids"), frontRow(filesOf(case), case.texts("shown")).map { it.id })
        val files = orderTaskFiles(listOf(artifactOf("a.png"), artifactOf("b.png")))
        assertEquals(listOf("b.png", "a.png"), frontRow(files, listOf("a.png", "b.png")) { it.id == "a.png" }.map { it.id })
    }

    @Test fun namesKindsNotesAndFilters() {
        for (case in cases("titles")) assertEquals(case.texts("titles"), filesOf(case).map { it.title })
        for (case in shared.getValue("kindWords").jsonArray.map { it.jsonArray }) {
            assertEquals(case[1].jsonPrimitive.content, fileKindWords(orderTaskFiles(listOf(artifactOf(case[0].jsonPrimitive.content))).single()))
        }
        for (case in shared.getValue("notes").jsonArray.map { it.jsonArray }) {
            assertEquals(case[1].jsonPrimitive.contentOrNull, noteOf(artifactOf("a.png").copy(note = case[0].jsonPrimitive.content)))
        }
        for (case in cases("kindFilters")) {
            val expected = case.getValue("filters").jsonArray.map { it.jsonArray }.map { Triple(it[0].jsonPrimitive.content, it[1].jsonPrimitive.content, it[2].jsonPrimitive.int) }
            assertEquals(case.text("name"), expected, kindFilters(filesOf(case)).map { Triple(it.kind.wire, it.kind.filterLabel, it.count) })
        }
    }

    @Test fun theReportsOwnFiles() {
        for (case in cases("citedFiles")) assertEquals(case.texts("ids"), citedArtifactIds(task("T1").report.copy(blocks = case["blocks"].takeIf { it is JsonObject })))
    }

    @Test fun pairsAndTheirTags() {
        for (case in cases("pairs")) {
            val expected = case.getValue("pairs").jsonArray.map { pair -> pair.jsonArray.map { it.jsonPrimitive.content } }.toSet()
            assertEquals(case.text("name"), expected, comparePairs(artifactsOf(case)).values.map { listOf(it.before.id, it.after.id) }.toSet())
        }
        val pair = orderTaskFiles(listOf(artifactOf("form--web-before.png"), artifactOf("form--web-after.png"))).single()
        assertEquals(listOf(TaskFileKind.Pair, "form--web-after.png", "form--web-before.png"), listOf(pair.kind, pair.id, pair.before?.id))
        for (case in cases("tagsOfOtherHalf")) assertEquals(case.texts("tags"), tagsOfOtherHalf(case.texts("other"), case.texts("previous"), case.texts("next")))
    }

    @Test fun whatWasChangedHereShowsBeforeTheNextListAndSurvivesARotation() {
        val state = TaskFilesState(true, TaskFileKind.Pair, OpenedViewer(listOf("a.png", "b.png"), "b.png"), androidx.compose.foundation.lazy.grid.LazyGridState(4, 20))
        state.editedTags["a.png"] = listOf("web")
        state.deletedIds["b.png"] = Unit
        assertEquals(listOf("a.png" to listOf("web")), state.current(listOf(artifactOf("a.png"), artifactOf("b.png"))).map { it.id to it.tags })
        val saved = with(TaskFilesState.Saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(state) }!!
        val restored = TaskFilesState.Saver.restore(saved)!!
        assertEquals(listOf(true, TaskFileKind.Pair, state.viewer, 4), listOf(restored.allOpen, restored.kind, restored.viewer, restored.allScroll.firstVisibleItemIndex))
    }
}
