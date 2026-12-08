package io.github.mitzacoder.kemiri.features.files

import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.serialization.Serializable

internal fun Artifact.isCodeTour() = name.endsWith(".tour.json")

@Serializable internal data class CodeTour(val format: String, val title: String, val summary: String, val method: String,
    val commit: String, val base: TourBase, val lanes: List<TourLane> = emptyList(), val path: List<TourStep>) {
    fun steps() = path.flatMap { listOf(it) + it.sides.flatMap(TourSide::path) }
}
@Serializable internal data class TourBase(val root: String, val commit: String, val uncommitted: Boolean)
@Serializable internal data class TourLane(val id: String, val label: String)
@Serializable internal data class TourStep(val id: String, val title: String, val body: String, val lane: String? = null,
    val at: TourAnchor? = null, val pin: TourPin? = null, val arrive: TourArrival? = null,
    val loop: TourLoop? = null, val sides: List<TourSide> = emptyList())
@Serializable internal data class TourAnchor(val path: String, val lines: List<Int>, val symbol: String? = null, val expect: String)
@Serializable internal data class TourPin(val fileHash: String, val rangeHash: String, val quote: String)
@Serializable internal data class TourArrival(val kind: String, val via: String? = null, val found: Boolean? = null)
@Serializable internal data class TourLoop(val backTo: String, val label: String)
@Serializable internal data class TourSide(val kind: String, val title: String, val rejoin: String?, val path: List<TourStep>, val `when`: String? = null)

internal fun readCodeTour(text: String): CodeTour {
    val tour = wireJson.decodeFromString<CodeTour>(text)
    require(tour.format == "kemiri.tour/1" && tour.method == "reading" && tour.base == TourBase("project", tour.commit, false) &&
        Regex("[a-f0-9]{40}|[a-f0-9]{64}").matches(tour.commit) && tour.path.isNotEmpty())
    val steps = tour.steps()
    require(steps.map { it.id }.distinct().size == steps.size)
    require(steps.all { step -> step.at?.let { it.lines.size == 2 && parseCodeReference("${it.path}:${it.lines[0]}-${it.lines[1]}@${tour.commit}") != null && step.pin != null } ?: true })
    require(tour.path.all { parent -> parent.sides.all { side -> side.path.isNotEmpty() && side.path.all { it.sides.isEmpty() } &&
        side.kind in setOf("detour", "branch", "error") && (side.rejoin == null || tour.path.any { it.id == side.rejoin }) &&
        (side.kind != "detour" || side.rejoin == parent.id) } })
    return tour
}

internal data class TourPosition(val step: TourStep, val mainIndex: Int, val path: List<TourStep>, val index: Int,
    val parent: TourStep? = null, val side: TourSide? = null) {
    val previous get() = path.getOrNull(index - 1)?.id ?: parent?.id
    val next get() = path.getOrNull(index + 1)?.id ?: side?.let { it.rejoin ?: parent?.id }
    val returnsToPath get() = side != null && index == path.lastIndex
}
internal fun CodeTour.position(id: String?): TourPosition {
    path.forEachIndexed { index, step ->
        if (step.id == id) return TourPosition(step, index, path, index)
        for (side in step.sides) {
            val child = side.path.indexOfFirst { it.id == id }
            if (child >= 0) return TourPosition(side.path[child], index, side.path, child, step, side)
        }
    }
    return TourPosition(path.first(), 0, path, 0)
}

internal fun TourStep.reference(commit: String) = at?.let { CodeReference(it.path, it.lines[0], it.lines[1], commit) }
internal fun TourStepMatch.reference(root: CodeRoot) = location?.let {
    parseCodeReference("${it.path}:${it.startLine}-${it.endLine}" + ((root as? CodeRootRevision)?.let { revision -> "@${revision.commit}" } ?: ""))
}
internal fun TourStepMatch?.mark() = when (this?.status) { "moved" -> "Moved"; "stale" -> "Stale"; else -> null }
internal fun savedTourQuote(step: TourStep, match: TourStepMatch?, read: FilesReadResponse?, failed: Boolean): String? =
    step.pin?.quote?.takeIf { match?.status == "stale" || failed || (read != null && (read.text == null || read.hash != (match?.location?.fileHash ?: step.pin.fileHash))) }
internal fun tourHashChanged(step: TourStep, match: TourStepMatch?, read: FilesReadResponse?) =
    read?.text != null && read.hash != (match?.location?.fileHash ?: step.pin?.fileHash)

/** Keep the actual task submission text identical to the web's tourRepairMessage. */
internal fun tourRepairMessage(tour: CodeTour, artifactId: String, root: CodeRoot, matches: List<TourStepMatch>): String {
    val source = when (root) {
        is CodeRootRevision -> "commit ${root.commit}"
        is CodeRootProject -> "the current project folder"
        is CodeRootWorkspace -> "workspace ${root.workspaceId}"
        is CodeRootWorker -> "worker ${root.workerId}"
        is CodeRootThread -> "coordinator ${root.threadId}"
        else -> error("Unknown code root")
    }
    val byId = matches.associateBy { it.stepId }
    val lines = tour.steps().mapNotNull { step ->
        val old = step.reference(tour.commit) ?: return@mapNotNull null
        val match = byId[step.id]?.takeUnless { it.status == "unchanged" } ?: return@mapNotNull null
        val current = match.reference(root)?.format() ?: "no current anchor"
        "- ${step.id}: ${step.title} — ${match.status}${match.reason?.let { " ($it)" }.orEmpty()}. As written: ${old.format()}; current${if (match.status == "stale") " (approximate)" else ""}: $current."
    }
    return (listOf("Please repair the code tour \"${tour.title}\" against $source.",
        "Read artifact $artifactId with artifact_read. Re-read the changed steps and their neighboring hops; do not run project code. Save the corrected .tour.json through artifact_save with artifactId: ${artifactId.substringBefore('~')} and this taskId, using the full commit that actually contains the anchors. If relevant changes are uncommitted, explain that instead of committing or inventing a revision. Do not change the repository just to repair a tour.", "") + lines).joinToString("\n")
}
