package io.github.mitzacoder.kemiri.features.tasks.media

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.features.tasks.TaskType
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.theme.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/**
 * A task's pictures and recordings full screen (web `MediaViewer`): one per screen width, an image zoomed and panned
 * ([MediaZoomImage]), a recording playing, a pair compared or each half alone, the caption with the details and tags, and the
 * thumbnail strip. It opens with a shared-element flight: the picture grows from where it was on the page ([rects]) to its
 * fitted place, and goes back there on close (back, the close button, or a swipe down at fit, which carries the picture on
 * from where the finger let go). [currentId] is the file or half in view, which [onCurrent] keeps, also through a rotation.
 * With [reducedMotion] it only fades. Always dark, whatever the theme.
 */
@Composable
internal fun MediaViewer(
    context: ProjectScreenContext,
    files: List<TaskFile>,
    currentId: String,
    partName: (Artifact) -> String?,
    actions: FileActions,
    reducedMotion: Boolean,
    rects: PictureRects,
    onMissing: (Artifact) -> Unit,
    onCurrent: (String) -> Unit,
    onClose: () -> Unit,
) {
    val palette = if (Jarvis.colors.neutral) io.github.mitzacoder.kemiri.data.ThemePalette.Neutral else io.github.mitzacoder.kemiri.data.ThemePalette.Jarvis
    val dark = remember(palette) { harnessColors(palette, true) }
    var closeRequest by remember { mutableStateOf(0) }
    Dialog(onDismissRequest = { closeRequest++ }, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val view = LocalView.current
        SideEffect {
            (view.parent as? DialogWindowProvider)?.window?.let { window ->
                WindowCompat.getInsetsController(window, view).apply {
                    isAppearanceLightStatusBars = false
                    isAppearanceLightNavigationBars = false
                }
            }
        }
        CompositionLocalProvider(LocalJarvisColors provides dark, LocalContentColor provides Color.White) {
            MaterialTheme(colorScheme = harnessColorScheme(dark), typography = HarnessTypography) {
                ViewerContent(context, files, currentId, partName, actions, reducedMotion, rects, onMissing, onCurrent, onClose, closeRequest)
            }
        }
    }
}

/** How a pair is shown. */
private enum class PairView { Before, Compare, After }

@Composable
private fun ViewerContent(
    context: ProjectScreenContext,
    files: List<TaskFile>,
    currentId: String,
    partName: (Artifact) -> String?,
    actions: FileActions,
    reducedMotion: Boolean,
    rects: PictureRects,
    onMissing: (Artifact) -> Unit,
    onCurrent: (String) -> Unit,
    onClose: () -> Unit,
    closeRequest: Int,
) {
    val density = LocalDensity.current
    // A phone's bar keeps the pair's choice, Save and Close; the zoom buttons are for wider screens (a pinch and a double tap zoom).
    val wideBar = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 520
    val scope = rememberCoroutineScope()
    val window = LocalWindowInfo.current.containerSize
    val startId = remember { files.find { it.shows(currentId) }?.id }
    val pager = rememberPagerState(initialPage = files.indexOfFirst { it.shows(currentId) }.coerceAtLeast(0)) { files.size }
    val index = pager.currentPage.coerceIn(0, (files.size - 1).coerceAtLeast(0))
    val file = files.getOrNull(index)
    val pairViews = rememberSaveable(saver = pairViewsSaver) { mutableStateMapOf() }
    var selectedVersions by rememberSaveable { mutableStateOf(hashMapOf<String, Long>()) }
    fun viewOf(of: TaskFile): PairView? = if (of.before == null) null else pairViews[of.id] ?: PairView.Compare
    /** The artifact itself, or the half of a pair that stands alone. */
    fun rootOf(of: TaskFile): Artifact = of.before?.takeIf { viewOf(of) == PairView.Before } ?: of.artifact
    fun shownOf(of: TaskFile): Artifact = rootOf(of).let { if (viewOf(of) == PairView.Compare) it else selectedArtifactVersion(it, selectedVersions[it.id]) }
    val current = file?.let(::rootOf)
    val viewed = file?.let(::shownOf)
    val inCompare = file != null && viewOf(file) == PairView.Compare
    val versions = if (inCompare) emptyList() else current?.let(::artifactVersions).orEmpty()
    val versionIndex = versions.indexOfFirst { it.id == viewed?.id }
    val zooms = remember { mutableStateMapOf<String, Zoom>() }
    val zoom = zooms[viewed?.id] ?: ZOOM_FIT
    fun setZoom(next: Zoom) { viewed?.let { zooms[it.id] = next } }
    val zoomable = viewed?.kind == "image" && !inCompare
    val page = remember { ViewerPage() }
    val flight = remember { FlightState() }
    val pull = remember { Animatable(0f) }
    val backdrop = remember { Animatable(0f) }
    val chrome = remember { Animatable(1f) }
    val seeks = remember { MutableSharedFlow<Pair<String, Int>>(extraBufferCapacity = 4) }
    var detailsOpen by rememberSaveable { mutableStateOf(false) }
    var closing by remember { mutableStateOf(false) }
    val dismissDistance = with(density) { 90.dp.toPx() }
    val labels = files.mapIndexed { at, of -> "${fileKindWords(of)} ${at + 1} of ${files.size}: ${of.title}" }

    // A file that joins or leaves the list does not move the reader to another one.
    var anchorId by remember { mutableStateOf(currentId) }
    val latestFiles by rememberUpdatedState(files)
    LaunchedEffect(files.map { it.id }) {
        val at = files.indexOfFirst { it.shows(anchorId) }
        // A picture that became the before of a pair is still the one in view.
        files.getOrNull(at)?.let { if (it.before?.id == anchorId) pairViews[it.id] = PairView.Before }
        if (at >= 0 && at != pager.currentPage) pager.scrollToPage(at)
    }
    LaunchedEffect(pager) { snapshotFlow { pager.settledPage to latestFiles.getOrNull(pager.settledPage)?.let(::rootOf)?.id }.collect { (_, id) ->
        if (id != null) { anchorId = id; onCurrent(id) }
    } }

    // The flight in: once the page in view is measured, from its picture on the page (or a fade when there is none).
    LaunchedEffect(Unit) {
        snapshotFlow { page.pane.width > 0f || viewed?.kind != "image" || inCompare }.collect { measured ->
            if (!measured || flight.shown) return@collect
            val item = viewed ?: return@collect
            delay(16)
            val from = if (item.kind == "image" && !reducedMotion && !inCompare) rects.picture(file.id, window.width.toFloat(), window.height.toFloat()) else null
            if (from == null) {
                flight.progress.snapTo(1f)
                flight.shown = true
                backdrop.animateTo(1f, tween(if (reducedMotion) 0 else MediaMotion.viewerOpenMs * 2 / 3))
            } else {
                val picture = page.picture(PictureShapes.natural(item))
                flight.start = flightTransform(from, picture, page.pane)
                flight.progress.snapTo(0f)
                flight.shown = true
                launch { backdrop.animateTo(1f, tween(MediaMotion.viewerOpenMs)) }
                flight.progress.animateTo(1f, tween(MediaMotion.viewerOpenMs, easing = MediaMotion.ease))
            }
        }
    }

    suspend fun fly(): Unit = kotlinx.coroutines.coroutineScope {
        if (closing) return@coroutineScope
        closing = true
        val item = viewed
        setZoom(ZOOM_FIT)
        val from = if (item?.kind == "image" && !reducedMotion && !inCompare) rects.picture(file.id, window.width.toFloat(), window.height.toFloat()) else null
        launch { chrome.animateTo(0f, tween(if (reducedMotion) 0 else MediaMotion.viewerCloseMs * 2 / 3)) }
        if (from == null || item == null) {
            backdrop.animateTo(0f, tween(if (reducedMotion) 0 else MediaMotion.viewerCloseMs * 3 / 4))
        } else {
            val picture = page.picture(PictureShapes.natural(item))
            flight.start = flightTransform(from, picture, page.pane)
            launch { delay(20); backdrop.animateTo(0f, tween(MediaMotion.viewerCloseMs)) }
            flight.progress.animateTo(0f, tween(MediaMotion.viewerCloseMs, easing = MediaMotion.ease))
        }
        onClose()
    }
    LaunchedEffect(closeRequest) { if (closeRequest > 0) fly() }
    val requestClose = { scope.launch { fly() }; Unit }

    fun step(factor: Float) {
        val box = ZoomSize(page.pane.width, page.pane.height)
        val natural = if (page.naturalWidth > 0f) page.naturalWidth to page.naturalHeight else viewed?.let(PictureShapes::natural)
        val fit = natural?.let { containedRect(it.first, it.second, Rect(0f, 0f, box.width, box.height)) }?.let { ZoomSize(it.width, it.height) } ?: box
        setZoom(zoomAround(zoom, zoom.scale * factor, 0f, 0f, fit, box))
    }

    val pullFraction = (pull.value.coerceAtMost(300f) / 300f)
    // On a phone held sideways the words stand beside the picture, which would have no height left above them.
    val beside = with(density) { window.height.toDp() } < 480.dp && window.width > window.height
    val below: @Composable (Modifier) -> Unit = { size ->
        Column(
            size.alpha(chrome.value * (1f - (pull.value.coerceAtMost(140f) / 140f))).navigationBarsPadding().padding(horizontal = 12.dp).padding(top = 8.dp, bottom = 4.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (file != null && current != null && viewed != null) Box(Modifier.fillMaxWidth().heightIn(max = with(density) { window.height.toDp() } * (if (beside) .6f else .4f)).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
                MediaCaption(
                    file, root = current, artifact = viewed, half = when (viewOf(file)) { null -> null; PairView.Before -> "before"; else -> "after" },
                    partName = partName(file.artifact), actions = actions, detailsOpen = detailsOpen, onDetailsOpen = { detailsOpen = it }, seek = { seeks.tryEmit(viewed.id to it) },
                )
            }
            if (files.size > 1) MediaStrip(context, files, index, reducedMotion, onSelect = { at -> scope.launch { if (reducedMotion) pager.scrollToPage(at) else pager.animateScrollToPage(at) } })
        }
    }

    Box(Modifier.fillMaxSize().semantics { contentDescription = "Pictures and recordings of the task, full screen" }) {
        Box(Modifier.fillMaxSize().background(Color(8, 8, 10).copy(alpha = (0.97f - pullFraction * 0.5f).coerceIn(0f, 1f) * backdrop.value)))
        Column(Modifier.fillMaxSize().imePadding()) {
            // The bar: the position, the pair's choice, zoom, save, close.
            Row(
                Modifier.fillMaxWidth().alpha(chrome.value * (1f - (pull.value.coerceAtMost(140f) / 140f))).statusBarsPadding().padding(horizontal = 8.dp).heightIn(min = 56.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(Modifier.weight(1f).padding(horizontal = 8.dp).semantics { heading() }, verticalAlignment = Alignment.CenterVertically) {
                    // Beside a pair's choice in large text there is no room for the position; the strip below shows it too.
                    if (files.size > 1 && (wideBar || density.fontScale <= 1.3f || file?.before == null)) Text("${index + 1} of ${files.size}", style = TaskType.xsMedium, color = Color.White.copy(alpha = .74f), maxLines = 1)
                }
                if (file?.before != null) Row(Modifier.clip(CircleShape).background(Color.White.copy(alpha = .12f)).selectableGroup()) {
                    PairView.entries.forEach { choice ->
                        val chosen = viewOf(file) == choice
                        Box(Modifier.clip(CircleShape).background(if (chosen) Color.White else Color.Transparent).selectable(chosen, role = Role.RadioButton) { pairViews[file.id] = choice; onCurrent(rootOf(file).id); anchorId = rootOf(file).id }
                            .heightIn(min = 48.dp).padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                            Text(choice.name, style = TaskType.xsSemibold, color = if (chosen) Color(0xFF18181B) else Color.White, maxLines = 1)
                        }
                    }
                }
                if (zoomable && wideBar) {
                    Text("${(zoom.scale * 100).roundToInt()}%", Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.labelMedium, color = Color.White.copy(alpha = .7f))
                    ViewerButton(MediaIcons.ZoomOut, "Zoom out", zoom.scale > ZOOM_MIN) { step(1 / 1.5f) }
                    ViewerButton(MediaIcons.ZoomIn, "Zoom in", zoom.scale < ZOOM_MAX) { step(1.5f) }
                    ViewerButton(MediaIcons.Fit, "Fit", zoom.scale > ZOOM_MIN) { setZoom(ZOOM_FIT) }
                }
                viewed?.let { ArtifactDownloadAction(context, it, it.id, canSave = !closing, barIcon = true) }
                ViewerButton(Lucide.X, "Close", !closing) { requestClose() }
            }

            if (versions.size > 1 && current != null && viewed != null) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                    IconButton(enabled = versionIndex > 0, onClick = { versions[versionIndex - 1].version?.let { selectedVersions = HashMap(selectedVersions).apply { put(current.id, it) } } }) {
                        Text("←", modifier = Modifier.semantics { contentDescription = "Previous version" })
                    }
                    Text("v${viewed.version ?: 1} of ${current.versionCount ?: versions.size} · ${io.github.mitzacoder.kemiri.features.tasks.relativeTime(viewed.createdAt)}", style = TaskType.xsMedium)
                    IconButton(enabled = versionIndex < versions.lastIndex, onClick = { versions[versionIndex + 1].version?.let { selectedVersions = HashMap(selectedVersions).apply { put(current.id, it) } } }) {
                        Text("→", modifier = Modifier.semantics { contentDescription = "Next version" })
                    }
                }
            }

            Row(Modifier.weight(1f).fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                Box(Modifier.weight(1f).fillMaxHeight()) {
                    HorizontalPager(
                        state = pager,
                        modifier = Modifier.fillMaxSize(),
                        userScrollEnabled = !closing && (!zoomable || zoom.scale <= ZOOM_MIN + 0.01f),
                        key = { files.getOrNull(it)?.id ?: it },
                    ) { at ->
                        val of = files.getOrNull(at) ?: return@HorizontalPager
                        val item = shownOf(of)
                        val active = at == index
                        val before = of.before
                        Box(Modifier.fillMaxSize().semantics { contentDescription = labels[at] }, contentAlignment = Alignment.Center) {
                            when {
                                item.kind == "video" -> MediaVideoSlide(
                                    context, item, active = active, near = loadsFull(at - index), onPlayingChange = {},
                                    seeks = remember(item.id) { seeks.filter { it.first == item.id }.map { it.second } }, autoplay = of.id == startId,
                                    modifier = Modifier.padding(horizontal = 8.dp),
                                )
                                !loadsFull(at - index) -> Unit
                                before != null && viewOf(of) == PairView.Compare -> {
                                    // As large as the pictures are, so the marks and the line stand on them.
                                    var ratio by remember(item.id) { mutableFloatStateOf(PictureShapes.get(item) ?: (16f / 9)) }
                                    Box(Modifier.padding(8.dp).aspectRatio(ratio).clip(RoundedCornerShape(8.dp))) {
                                        CompareSlider(context, before, item, reducedMotion, onRatio = { PictureShapes.put(item, it); ratio = it }, onMissing = onMissing)
                                    }
                                }
                                else -> key(item.id) {
                                    MediaZoomImage(
                                        context, item, labels[at], active, zooms[item.id] ?: ZOOM_FIT, { zooms[item.id] = it }, pull, dismissDistance,
                                        onDismiss = { requestClose() }, page = page, flight = flight,
                                    )
                                }
                            }
                        }
                    }
                }
                if (beside) below(Modifier.width(300.dp))
            }

            if (!beside) below(Modifier.fillMaxWidth())
        }
    }
}

private val pairViewsSaver = androidx.compose.runtime.saveable.listSaver<androidx.compose.runtime.snapshots.SnapshotStateMap<String, PairView>, String>(
    save = { views -> views.flatMap { listOf(it.key, it.value.name) } },
    restore = { saved -> mutableStateMapOf<String, PairView>().apply { saved.chunked(2).forEach { (id, view) -> put(id, PairView.valueOf(view)) } } },
)

@Composable
private fun ViewerButton(icon: LucideIcon, label: String, enabled: Boolean, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled) {
        LucideGlyph(icon, size = 20.dp, tint = Color.White.copy(alpha = if (enabled) 1f else .35f), contentDescription = label)
    }
}
