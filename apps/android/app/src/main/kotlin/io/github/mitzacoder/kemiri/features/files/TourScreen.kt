package io.github.mitzacoder.kemiri.features.files

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.features.changes.*
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.UUID

@Composable internal fun TourOverview(context: ProjectScreenContext, artifact: Artifact, text: String, truncated: Boolean) {
    val tour = remember(text, truncated) { if (truncated) null else runCatching { readCodeTour(text) }.getOrNull() }
    if (tour == null) { ChangesNotice("This is not a complete, validated code tour."); return }
    Text(tour.title, style = MaterialTheme.typography.headlineSmall)
    Text(tour.summary)
    TourWrittenAgainst(tour)
    Text("${tour.path.size} steps · ${tour.path.sumOf { it.sides.size }} side paths", style = MaterialTheme.typography.labelMedium)
    Button({ context.navigate(Destination.Files(context.route, taskId = artifact.taskId ?: artifact.madeForTaskId,
        tourId = artifactVersionAddress(artifact))) }) { Text("Follow tour") }
}

@Composable private fun TourWrittenAgainst(tour: CodeTour) {
    Text("Read from code · Nothing was run", style = MaterialTheme.typography.labelMedium, color = Jarvis.colors.fgMuted)
    Text("Written against commit ${tour.commit}", style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted)
}

private val tourHttp = OkHttpClient()

@Composable internal fun TourScreen(context: ProjectScreenContext, route: Destination.Files, modifier: Modifier, back: () -> Unit) {
    val id = requireNotNull(route.tourId)
    val client = context.backend.client
    val project = route.chat.projectId
    val connection by client.state.collectAsStateWithLifecycle()
    var attempt by remember { mutableIntStateOf(0) }
    val read by key(id, project, connection.generation, attempt) {
        produceState<ChangesRead<CodeTour>>(ChangesRead.Loading) {
            value = fetchChanges {
                val url = client.request(ArtifactsUrlRequest(projectId = project, artifactId = id)).url
                val text = withContext(Dispatchers.IO) {
                    tourHttp.newCall(Request.Builder().url(url).build()).execute().use { response ->
                        check(response.isSuccessful) { "Could not read the tour (${response.code})." }
                        val bytes = response.body.byteStream().readAtMost(ARTIFACT_TEXT_LIMIT + 1)
                        check(bytes.size <= ARTIFACT_TEXT_LIMIT) { "This tour is too large to read." }
                        bytes.toString(Charsets.UTF_8)
                    }
                }
                runCatching { readCodeTour(text) }.getOrElse { error("This is not a validated code tour. Save it with artifact_save first.") }
            }
        }
    }
    Column(modifier.windowInsetsPadding(WindowInsets.statusBars).fillMaxSize()) {
        when (val loaded = read) {
            is ChangesRead.Ready -> TourReader(context, route, loaded.document, back)
            else -> {
                Row(verticalAlignment = Alignment.CenterVertically) { JarvisIconButton(Lucide.ArrowLeft, "Back", back); Text("Code tour") }
                if (loaded is ChangesRead.Failed) ChangesNotice(loaded.message) { attempt++ } else ChangesLoading()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun ColumnScope.TourReader(context: ProjectScreenContext, route: Destination.Files, tour: CodeTour, back: () -> Unit) {
    val id = requireNotNull(route.tourId)
    val client = context.backend.client
    val project = route.chat.projectId
    val connection by client.state.collectAsStateWithLifecycle()
    val canCompare = connection.supports("tour-reanchor")
    val resume = LocalCodeResume.current
    var stepId by rememberSaveable(id) { mutableStateOf(resume?.state?.tourStep ?: tour.path.first().id) }
    val position = tour.position(stepId)
    val step = position.step
    val pinnedRoot = CodeRootRevision(commit = tour.commit)
    var comparisonKey by rememberSaveable(id) { mutableStateOf(resume?.state?.tourComparison) }
    LaunchedEffect(resume,stepId,comparisonKey) { resume?.update { it.copy(tourStep=stepId,tourComparison=comparisonKey) } }
    val comparisonRoot = if (canCompare) comparisonKey?.let(::parseCodeRoot) else null
    var revision by remember { mutableIntStateOf(0) }
    var stepsOpen by remember { mutableStateOf(false) }
    var sourcesOpen by remember { mutableStateOf(false) }
    val comparison by key(id, comparisonRoot, revision, connection.generation) {
        produceState<ChangesRead<TourReanchorResponse>>(ChangesRead.Loading) {
            if (comparisonRoot != null) value = fetchChanges {
                client.request(TourReanchorRequest(projectId = project, artifactId = id, root = comparisonRoot))
            }
        }
    }
    val result = (comparison as? ChangesRead.Ready)?.document
    val root = result?.root ?: comparisonRoot ?: pinnedRoot
    val matches = result?.matches.orEmpty().associateBy { it.stepId }
    val match = matches[step.id]
    val reference = if (comparisonRoot != null) match?.reference(root) else step.reference(tour.commit)
    val fileRoute = route.copy(root = root, tourId = null).let { file -> reference?.let { file.open(it.path, it.line, it.endLine) } ?: file }
    val read by key(root, reference, revision, connection.generation) {
        produceState<ChangesRead<FilesReadResponse>>(ChangesRead.Loading) {
            if (reference != null) value = fetchChanges { client.request(FilesReadRequest(projectId = project, root = root, path = reference.path)) }
        }
    }
    val document = (read as? ChangesRead.Ready)?.document
    LaunchedEffect(resume,reference?.path,document?.hash) { reference?.let { resume?.selectDiff(it.path,document?.hash) } }
    val hashChanged = tourHashChanged(step, match, document)
    val quote = savedTourQuote(step, match, document, read is ChangesRead.Failed)
    val scope = rememberCoroutineScope()
    var repairState by remember(result) { mutableStateOf("idle") }
    val repairRequestId = remember(result) { "tour-repair-${UUID.randomUUID()}" }
    val changed = matches.values.count { it.status == "stale" || it.status == "moved" }
    var tray by remember(stepId) { mutableStateOf(false) }
    var more by remember { mutableStateOf(false) }
    val wrap = LocalCodeViewWrap.current
    Row(Modifier.fillMaxWidth().height(56.dp), verticalAlignment = Alignment.CenterVertically) {
        JarvisIconButton(Lucide.ArrowLeft, "Close tour", back)
        Column(Modifier.weight(1f).fillMaxHeight().clickable { if (canCompare) sourcesOpen = true }.padding(horizontal = 4.dp), verticalArrangement = Arrangement.Center) {
            Text(reference?.path?.substringAfterLast('/') ?: "Code tour", style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(if (comparisonRoot == null) "As written · ${tour.commit.take(12)}" else "Looking at · ${root.label()}", style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted, maxLines = 1)
        }
        OpenCodeTabsButton()
        Box {
            JarvisIconButton(Lucide.MoreHorizontal, "Tour actions", { more = true })
            DropdownMenu(more, { more = false }) {
                DropdownMenuItem(text = { Text("Tour details") }, onClick = { more = false; stepsOpen = true })
                DropdownMenuItem(text = { Text("Wrap lines") }, leadingIcon = { Checkbox(wrap.wraps, null) }, onClick = { wrap.toggle(); more = false })
                DropdownMenuItem(text = { Text("Review comments") }, enabled = document?.text != null, onClick = { tray = true; more = false })
                DropdownMenuItem(text = { Text("Show in folder") }, enabled = reference != null, onClick = { more = false; context.navigate(fileRoute.folderForFile()) })
                DropdownMenuItem(text = { Text("Open file outside tour") }, enabled = reference != null, onClick = { more = false; if (resume != null) resume.openFile(fileRoute, kept = false) else context.navigate(fileRoute) })
            }
        }
    }
    HorizontalDivider(color = Jarvis.colors.border)
    TourMap(tour, position, matches, { stepId = it }, { stepsOpen = true })
    Text("Read from code · Nothing was run", Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted)
    if (canCompare) Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        TextButton({ comparisonKey = if (comparisonRoot == null) "project" else null }) { Text(if (comparisonRoot == null) "Show on current code" else "As written") }
        if (comparisonRoot != null) {
            TextButton({ revision++ }) { Text("Refresh") }
            Text("${matches.values.count { it.status == "moved" }} moved · ${matches.values.count { it.status == "stale" }} stale", style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.warning)
        }
    }
    if (changed > 0 && result?.taskId != null && connection.supports("conversation")) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(enabled = repairState !in setOf("sending", "sent"), onClick = {
                repairState = "sending"
                scope.launch {
                    try {
                        submitReview(context, route.chat.copy(threadId = null, workerId = null), tourRepairMessage(tour, id, root, result.matches), result.taskId, repairRequestId)
                        repairState = "sent"
                    } catch (e: CancellationException) { throw e }
                    catch (_: Exception) { repairState = "failed" }
                }
            }) { Text(when (repairState) { "sending" -> "Sending…"; "sent" -> "Repair requested"; "failed" -> "Retry repair request"; else -> "Ask agent to repair" }) }
            if (repairState == "failed") Text("Not confirmed", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelSmall)
        }
    }
    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
        val available = maxHeight
        Column(Modifier.fillMaxSize()) {
            Column(Modifier.weight(1f).fillMaxWidth()) {
                if (quote != null) {
                    Text("Saved quote · ${tour.commit.take(12)}", Modifier.padding(horizontal = 12.dp), color = Jarvis.colors.warning, style = MaterialTheme.typography.labelMedium)
                    Text(quote, Modifier.fillMaxWidth().heightIn(max = available * .18f).verticalScroll(rememberScrollState()).background(Jarvis.colors.surface).padding(8.dp),
                        fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
                    if (reference != null) Text(if (hashChanged) "Code changed since checked · not verified" else if (comparisonRoot != null) "Current code · near saved range, not verified" else "As written code unavailable or not verified", Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.warning)
                }
                when {
                    comparisonRoot != null && comparison is ChangesRead.Loading -> ChangesLoading()
                    comparisonRoot != null && comparison is ChangesRead.Failed -> ChangesNotice("Could not compare this source. Refresh or choose As written.") { revision++ }
                    reference == null -> ChangesNotice(if (step.at == null) "No repository code at this step." else "No current code to show at this anchor.")
                    else -> key(root, reference.path) {
                        val shown = if (hashChanged) fileRoute.copy(line = null, endLine = null) else fileRoute
                        // Never reveal a sensitive file through a tour. Ordinary file navigation is separate.
                        if (document?.sensitive == true) ChangesNotice("This file is hidden by default.")
                        else CheckoutFileViewer(context, shown, reference.path, read, {}, { revision++ }, true, {}, tray, { tray = it })
                    }
                }
            }
            key(stepId) { TourExplanation(tour, position, match, available * .50f, { stepId = it }) }
        }
    }
    if (stepsOpen) ModalBottomSheet({ stepsOpen = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item { Text(tour.title, style = MaterialTheme.typography.titleLarge); Text(tour.summary); TourWrittenAgainst(tour) }
            tour.path.forEachIndexed { index, row ->
                item { TourJumpRow("${index + 1}. ${row.title}", row, matches[row.id], row.id == stepId) { stepId = row.id; stepsOpen = false } }
                row.sides.forEach { side ->
                    item { Text("  ${side.kind.replaceFirstChar { it.uppercase() }} · ${side.title}", color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium) }
                    side.path.forEach { child -> item { TourJumpRow("    ↳ ${child.title}", child, matches[child.id], child.id == stepId) { stepId = child.id; stepsOpen = false } } }
                }
            }
        }
    }
    if (sourcesOpen) {
        val catalog by produceState<ChangesRead<CodeSourcesListResponse>>(ChangesRead.Loading, revision) { value = fetchChanges { client.request(CodeSourcesListRequest(projectId = project)) } }
        val board by context.board.view.collectAsStateWithLifecycle()
        CodeSourcePicker(context, catalog, root, emptyList(), connection.supports("code-sources-facts"), true,
            board.tasks.associate { it.id to (it.state?.kind ?: it.status) }, { revision++ }, { sourcesOpen = false },
            { TourWrittenAgainst(tour) }, {}, null, null, { selected -> sourcesOpen = false; comparisonKey = selected.takeUnless { it == pinnedRoot }?.rootKey() })
    }
}

@Composable private fun TourMap(tour: CodeTour, position: TourPosition, matches: Map<String, TourStepMatch>, select: (String) -> Unit, open: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(tour.title, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        TextButton(open) { Text("Steps ${position.mainIndex + 1}/${tour.path.size} ▾") }
    }
    val lanes = tour.lanes.ifEmpty { listOf(TourLane("", "Path")) }
    Column(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 10.dp)) {
        lanes.forEach { lane ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(lane.label, Modifier.width(62.dp), style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted)
                tour.path.forEachIndexed { index, step ->
                    val belongs = lanes.size == 1 || step.lane == lane.id || (step.lane == null && lane == lanes.first())
                    if (!belongs) Spacer(Modifier.size(22.dp)) else {
                        val chosen = index == position.mainIndex
                        val mark = matches[step.id].mark()
                        val color = if (mark == "Stale") Jarvis.colors.warning else if (mark == "Moved") Jarvis.colors.accent2 else MaterialTheme.colorScheme.primary
                        Box(Modifier.size(22.dp).background(if (chosen) color.copy(alpha = .23f) else Jarvis.colors.surface, RoundedCornerShape(5.dp))
                            .clickable { select(step.id) }.semantics { contentDescription = "Step ${index + 1}, ${step.title}${mark?.let { ", $it" }.orEmpty()}" }, contentAlignment = Alignment.Center) {
                            Text(if (mark == "Stale") "!" else if (mark == "Moved") "↗" else "${index + 1}", style = MaterialTheme.typography.labelSmall, color = color)
                        }
                    }
                }
            }
        }
    }
}

@Composable private fun TourJumpRow(label: String, step: TourStep, match: TourStepMatch?, selected: Boolean, open: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(if (selected) MaterialTheme.colorScheme.primary.copy(alpha = .12f) else Jarvis.colors.surface, RoundedCornerShape(8.dp))
        .clickable(onClick = open).padding(10.dp)) {
        Text(label, style = MaterialTheme.typography.bodyMedium)
        Text(listOfNotNull(step.lane, step.arrive?.kind, match.mark()).joinToString(" · "), style = MaterialTheme.typography.labelSmall,
            color = if (match?.status == "stale") Jarvis.colors.warning else Jarvis.colors.fgMuted)
    }
}

@Composable private fun TourExplanation(tour: CodeTour, position: TourPosition, match: TourStepMatch?, maxHeight: androidx.compose.ui.unit.Dp, select: (String) -> Unit) {
    val step = position.step
    val threshold = with(LocalDensity.current) { 44.dp.toPx() }
    val latestSelect by rememberUpdatedState(select)
    val swipe = Modifier.pointerInput(position, threshold) {
        var distance = 0f
        detectHorizontalDragGestures(onDragStart = { distance = 0f }, onHorizontalDrag = { change, delta -> change.consume(); distance += delta }, onDragEnd = {
            val neighbor = if (distance < -threshold) position.next else if (distance > threshold) position.previous else null
            neighbor?.let(latestSelect)
        })
    }
    Surface(shape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp), tonalElevation = 3.dp, shadowElevation = 3.dp) {
        Column(Modifier.fillMaxWidth().then(swipe).heightIn(max = maxHeight).padding(horizontal = 12.dp, vertical = 4.dp)) {
            Box(Modifier.align(Alignment.CenterHorizontally).padding(bottom = 4.dp).size(32.dp, 3.dp).background(Jarvis.colors.fgMuted, RoundedCornerShape(3.dp)))
            Text("Step ${position.mainIndex + 1} of ${tour.path.size}" + (position.side?.let { " · ${it.kind} ${position.index + 1}/${position.path.size}" } ?: "") + (match.mark()?.let { " · $it" } ?: ""), style = MaterialTheme.typography.labelSmall, color = if (match?.status == "stale") Jarvis.colors.warning else Jarvis.colors.accent2)
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(step.title, style = MaterialTheme.typography.titleMedium)
                step.arrive?.let { Text(listOfNotNull(it.kind, it.via, if (it.found == true) "Via text found as written" else null).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted) }
                if (match?.status == "stale") Text("This code changed · ${match.reason ?: "unverified"}. The explanation may be out of date.", color = Jarvis.colors.warning, style = MaterialTheme.typography.bodySmall)
                if (match?.status == "moved") Text("Moved to ${match.location?.path}:${match.location?.startLine}–${match.location?.endLine}", color = Jarvis.colors.accent2, style = MaterialTheme.typography.bodySmall)
                step.sides.forEach { side -> OutlinedButton({ select(side.path.first().id) }) { Text("${side.kind.replaceFirstChar { it.uppercase() }} · ${side.title}") } }
                HarnessMarkdown(step.body)
                step.loop?.let { Text("↺ ${it.label}", style = MaterialTheme.typography.bodySmall) }
                TourWrittenAgainst(tour)
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton({ position.previous?.let(select) }, enabled = position.previous != null, contentPadding = PaddingValues(horizontal = 10.dp)) { Text("Previous") }
                Button({ position.next?.let(select) }, enabled = position.next != null, contentPadding = PaddingValues(horizontal = 10.dp)) { Text(if (position.returnsToPath) "Back to path" else "Next") }
                if (position.parent != null && !position.returnsToPath) TextButton({ select(position.parent.id) }) { Text("Back to path") }
            }
        }
    }
}
