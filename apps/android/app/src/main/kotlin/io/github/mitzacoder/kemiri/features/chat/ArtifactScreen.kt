package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.files.isCodeTour
import io.github.mitzacoder.kemiri.features.files.TourOverview
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.*
import okhttp3.OkHttpClient
import okhttp3.Request
import java.time.Instant

/** Signed URLs exist only in this composition. No disk/image cache, logging or saved-state tokens. */
@Composable
fun ArtifactScreen(
    context: ProjectScreenContext,
    artifactId: String,
    modifier: Modifier = Modifier,
    version: Long? = null,
    onBack: () -> Unit = {},
    onFullHeightChange: (Boolean) -> Unit = {},
    onDiscuss: ((Artifact) -> Unit)? = null,
    belowViewer: (@Composable (root: Artifact, viewed: Artifact, selectVersion: (Long) -> Unit) -> Unit)? = null,
) {
    val session = remember(context.route, artifactId) { ArtifactViewerSession() }
    val viewer by session.state.collectAsStateWithLifecycle()
    val latestArtifact = viewer.latestArtifact
    var selectedVersion by rememberSaveable(context.route,artifactId,version) { mutableStateOf(version) }
    val artifact = latestArtifact?.let { selectedArtifactVersion(it, selectedVersion) }
    val versions = latestArtifact?.let(::artifactVersions).orEmpty()
    val review = rememberArtifactReview(context, artifact)
    if (review != null && artifact != null) key(artifact.id) { ArtifactReviewSheets(review, context, artifact) }

    val signed = viewer.signed
    val error = viewer.error
    val text = viewer.text
    val textTruncated = viewer.textTruncated
    val imageRevision = viewer.imageRevision
    val deleted = viewer.deleted
    var refresh by remember(context.route,artifactId) { mutableIntStateOf(0) }
    var lastForcedRefresh by remember(context.route,artifactId) { mutableIntStateOf(0) }
    var foregroundCheck by remember(context.route,artifactId) { mutableIntStateOf(0) }
    var imageAttempts by remember(context.route,artifactId) { mutableIntStateOf(0) }
    var imageError by remember(context.route,artifactId) { mutableStateOf<String?>(null) }
    var deletion by remember(context.route,artifactId) { mutableStateOf(ArtifactDeleteState.Idle) }
    var actionStatus by remember(context.route,artifactId) { mutableStateOf<String?>(null) }
    var viewing by remember(context.route,artifactId) { mutableStateOf(false) }
    var videoDuration by remember(context.route,artifactId) { mutableStateOf<Double?>(null) }
    val seeks = remember(context.route,artifactId) { kotlinx.coroutines.flow.MutableSharedFlow<Int>(extraBufferCapacity = 1) }
    val scope = rememberCoroutineScope()
    val clipboard = androidx.compose.ui.platform.LocalClipboard.current
    fun copy(value: String) { scope.launch {
        clipboard.setClipEntry(androidx.compose.ui.platform.ClipEntry(android.content.ClipData.newPlainText("Artifact", value)))
        actionStatus = "Copied."
    } }
    fun discard() {
        ChatArtifactMetadata.remove(context.backend.config.key,context.route.projectId,artifactId)
        session.discard()
        deletion = ArtifactDeleteState.Gone
        imageError = null; actionStatus = null
    }
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val pin = rememberArtifactPinAction(context, latestArtifact)
    val projects by context.backend.projects.collectAsStateWithLifecycle()
    val blockArtifactRequests = projects.find { it.id == context.route.projectId }?.let { it.blockArtifactRequests == true } ?: true
    LaunchedEffect(context.backend.client,artifactId) {
        context.backend.client.events.collect { event ->
            if(event is ArtifactsChangedEvent && event.projectId == context.route.projectId && event.artifact.id == artifactId) {
                if (event.deleted) discard()
                else if (!session.state.value.deleted) {
                    ChatArtifactMetadata.keep(context.backend.config.key, event.artifact)
                    // A living mark or a tag change does not change the viewed bytes.
                    if (session.onArtifactChanged(event.artifact)) foregroundCheck++
                }
            }
        }
    }
    val ready = connection.status == ConnectionStatus.Ready
    LaunchedEffect(context.route,artifactId,ready,connection.generation,refresh,foregroundCheck,deleted,selectedVersion) {
        if(deleted || !ready) return@LaunchedEffect
        val forceReload = refresh != lastForcedRefresh || imageError != null
        lastForcedRefresh = refresh
        if (forceReload) {
            imageAttempts = 0
            imageError = null
        }
        val cached = ChatArtifactMetadata.find(context.backend.config.key,context.route.projectId,artifactId)
        session.sync(
            projectId = context.route.projectId,
            artifactId = artifactId,
            selectedVersion = selectedVersion,
            cached = cached,
            forceReload = forceReload,
            listMetadata = { context.backend.client.request(ArtifactsListRequest(projectId = context.route.projectId, artifactId = artifactId)).artifacts },
            mintUrl = { address -> context.backend.client.request(ArtifactsUrlRequest(projectId = context.route.projectId, artifactId = address)) },
            downloadText = { readUrl, html, size ->
                withContext(Dispatchers.IO) {
                    artifactHttp.newCall(Request.Builder().url(readUrl).build()).execute().use { response ->
                        if (response.code in listOf(401, 403, 410)) null else {
                            check(response.isSuccessful)
                            artifactPreview(response.body.byteStream().readAtMost(artifactTextReadLimit(html) + 1), html, size)
                        }
                    }
                }
            },
            onMetadataResolved = { resolved -> ChatArtifactMetadata.keep(context.backend.config.key, resolved) },
            onDeleted = { discard() },
        )
    }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle,artifactId) {
        var backgrounded = false
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_STOP) backgrounded = true
            else if (event == androidx.lifecycle.Lifecycle.Event.ON_START && backgrounded) {
                backgrounded = false
                foregroundCheck++
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    if (deletion == ArtifactDeleteState.Confirming || deletion == ArtifactDeleteState.Sending) {
        AlertDialog(onDismissRequest = { deletion = deletion.cancel() },
            title = { Text("Delete artifact?") },
            text = { Text("Delete ${artifact?.name ?: "this file"} from the backend? This cannot be undone. Copies you already saved are not removed.") },
            dismissButton = { TextButton(enabled = deletion != ArtifactDeleteState.Sending, onClick = { deletion = deletion.cancel() }) { Text("Keep it") } },
            confirmButton = { TextButton(enabled = deletion.canSubmit(connection.status == ConnectionStatus.Ready), onClick = {
                if (!deletion.canSubmit(connection.status == ConnectionStatus.Ready)) return@TextButton
                deletion = ArtifactDeleteState.Sending
                scope.launch {
                    try {
                        context.backend.client.request(ArtifactsDeleteRequest(projectId = context.route.projectId, artifactId = artifactId))
                        discard()
                    } catch (e: CancellationException) { throw e }
                    catch (e: Exception) {
                        if (e is ClientException && e.code == "unknown_artifact") discard()
                        else if (!deleted) {
                            deletion = ArtifactDeleteState.Idle
                            actionStatus = "Deletion was not confirmed. Refresh to check before trying again. It will not be retried automatically."
                        }
                    }
                }
            }) { Text(if(deletion == ArtifactDeleteState.Sending) "Deleting…" else "Delete", color = MaterialTheme.colorScheme.error) } })
    }
    val partName by remember(context.board, artifact?.taskId) {
        context.board.select { board -> artifact?.taskId?.let { board.task(it) }?.takeIf { it.requestId != null }?.title }
    }.collectAsStateWithLifecycle(initialValue = null)
    val fullHeight = belowViewer == null && !deleted && artifact?.let { artifactUsesFullHeight(it.kind, it.name, it.mimeType) } == true
    SideEffect { onFullHeightChange(fullHeight) }
    // HTML is a document viewport, not media inside a scrolling details sheet. The caller supplies system insets.
    if (fullHeight) {
        Column(modifier.fillMaxSize()) {
            if (connection.status != ConnectionStatus.Ready) Text("Offline · reconnect to refresh or delete this artifact.",
                Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.bodySmall)
            error?.let {
                Text(it, Modifier.padding(horizontal = 12.dp), color = MaterialTheme.colorScheme.error)
                TextButton(onClick = { refresh++ }) { Text("Retry") }
            }
            text?.let { loaded ->
                ArtifactTextPreview(artifact?.name ?: "Text", loaded, html = true, truncated = textTruncated,
                    size = artifact?.size ?: -1, blockRequests = blockArtifactRequests, fillHeight = true, modifier = Modifier.weight(1f),
                    copy = { copy(loaded) }, onReviewSelection = review?.let { state -> { selection -> state.comment(selection) } },
                    reviewCount = review?.review?.comments?.size ?: 0, reviewComments = review?.review?.comments.orEmpty(),
                    onReviewPin = { review?.preview(it) }, onReviewTray = { review?.showTray() },
                    htmlActions = { dismiss ->
                        partName?.let { Text("From “$it”", Modifier.widthIn(max = 256.dp).padding(horizontal = 12.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted) }
                        val index = versions.indexOfFirst { it.id == artifact?.id }
                        if (versions.size > 1) {
                            DropdownMenuItem(text = { Text("Previous version") }, enabled = index > 0, onClick = { selectedVersion = versions[index - 1].version; dismiss() })
                            Text("v${artifact?.version ?: 1} of ${latestArtifact?.versionCount ?: versions.size}", Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.bodySmall)
                            DropdownMenuItem(text = { Text("Next version") }, enabled = index < versions.lastIndex, onClick = { selectedVersion = versions[index + 1].version; dismiss() })
                        }
                        ArtifactDownloadAction(context, artifact, artifact?.id ?: artifactId, canSave = deletion != ArtifactDeleteState.Sending, menuItem = true)
                        if (onDiscuss != null) DropdownMenuItem(text = { Text("Continue in chat") }, onClick = { dismiss(); onDiscuss(artifact) })
                        if (pin != null) DropdownMenuItem(text = { Text("${pin.label} ${if (pin.label == "Pin") "to" else "from"} project") },
                            enabled = pin.enabled, onClick = { dismiss(); pin.invoke() })
                        DropdownMenuItem(text = { Text("Delete…") }, onClick = { dismiss(); deletion = ArtifactDeleteState.Confirming })
                        DropdownMenuItem(text = { Text("Close") }, onClick = { dismiss(); onBack() })
                    })
            } ?: Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        }
        return
    }
    // Other media keep the scrolling details sheet and its fixed download footer.
    Column(modifier.fillMaxSize()) {
            if (belowViewer == null && !deleted && versions.size > 1 && artifact != null) {
                val index = versions.indexOfFirst { it.id == artifact.id }
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center) {
                    IconButton(enabled = index > 0, onClick = { selectedVersion = versions[index - 1].version; session.clearForVersionSwitch() }) {
                        Text("←", modifier = Modifier.semantics { contentDescription = "Previous version" })
                    }
                    Text("v${artifact.version ?: 1} of ${latestArtifact?.versionCount ?: versions.size} · ${io.github.mitzacoder.kemiri.features.tasks.relativeTime(artifact.createdAt)}",
                        style = MaterialTheme.typography.bodySmall)
                    IconButton(enabled = index < versions.lastIndex, onClick = { selectedVersion = versions[index + 1].version; session.clearForVersionSwitch() }) {
                        Text("→", modifier = Modifier.semantics { contentDescription = "Next version" })
                    }
                }
                HorizontalDivider(color = Jarvis.colors.border)
            }
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (deleted) {
                Text("Artifact unavailable", style = MaterialTheme.typography.titleLarge)
                Text("This artifact was deleted or is no longer available. Saved copies are unchanged.")
                return@Column
            }
            if (connection.status != ConnectionStatus.Ready) Text("Offline · reconnect to refresh or delete this artifact.", style = MaterialTheme.typography.bodySmall)
            error?.let { Text(it,color = MaterialTheme.colorScheme.error); TextButton(onClick = { imageAttempts = 0; imageError = null; refresh++ }) { Text("Retry") } }
            imageError?.let {
                Text(it,color = MaterialTheme.colorScheme.error)
                TextButton(onClick = { imageAttempts = 0; imageError = null; refresh++ }) { Text("Retry image") }
            }
            val url = signed?.url
            if (artifact?.mimeType == "application/pdf" && url != null) SignedPdfPages(url)
            else when (artifact?.kind) {
                "text" -> text?.let { loaded ->
                    val tourArtifact = artifact.takeIf { it.isCodeTour() }
                    if (tourArtifact != null) TourOverview(context, tourArtifact, loaded, textTruncated) else {
                    val markdown = isMarkdownArtifact(artifact.name, artifact.mimeType)
                    val html = isHtmlArtifact(artifact.name, artifact.mimeType)
                    ArtifactTextPreview(artifact.name, loaded, markdown = markdown, html = html, truncated = textTruncated,
                        size = artifact.size, blockRequests = blockArtifactRequests, copy = { copy(loaded) },
                        onReviewSelection = review?.let { state -> { selection -> state.comment(selection) } },
                        reviewCount = review?.review?.comments?.size ?: 0,
                        reviewComments = review?.review?.comments.orEmpty(), onReviewPin = { review?.preview(it) },
                        onReviewTray = { review?.showTray() })
                    }
                } ?: if (error == null) Text("Loading text…") else Unit
                "image", "video", "audio" -> if (url != null) when (artifact.kind) {
                    "image" -> {
                        val android = LocalContext.current
                        val request = remember(url,imageRevision) { coil3.request.ImageRequest.Builder(android).data(artifact.imageUrl(url, thumbnail = false)).diskCachePolicy(coil3.request.CachePolicy.DISABLED).memoryCachePolicy(coil3.request.CachePolicy.DISABLED).build() }
                        if (viewing) ImageViewer(request, artifactTitle(artifact)) { viewing = false }
                        AsyncImage(model = request,contentDescription = "${artifact.name}, opens full screen",modifier = Modifier.fillMaxWidth().heightIn(min = 180.dp, max = 480.dp)
                                .clip(RoundedCornerShape(16.dp)).clickable(onClickLabel = "Open full screen") { viewing = true },
                            onSuccess = { imageError = null; imageAttempts = 0 },
                            onError = {
                                imageError = "Image preview could not load."
                                if(imageCanRenew(imageAttempts)) { imageAttempts++; refresh++ }
                            })
                    }
                    "video" -> key(artifact.id) {
                        val memoryKey = videoKey(context.route.projectId, artifact.id)
                        val playsOn = remember { InlineVideos.playsOn(memoryKey) }
                        ArtifactMedia(url, { refresh++ }, memoryKey = memoryKey, seeks = seeks, onDuration = { videoDuration = it }, autoplay = playsOn)
                    }
                    "audio" -> key(artifact.id) { ArtifactMedia(url, { refresh++ }, audioOnly = true) }
                } else if (error == null) CircularProgressIndicator()
                null -> if (error == null) CircularProgressIndicator()
                else -> ArtifactFileRow(artifact)
            }
            if(artifact?.size == -1L) Text("Metadata is outside the recent list. You can still save this artifact by its ID.",style = MaterialTheme.typography.bodySmall)
            artifact?.takeIf { belowViewer == null || it.kind == "video" }?.let { item ->
                // A video's note links its times ("at 1:05") to the player.
                val linkers = LocalTextLinkers.current
                val noteStyles = noteTimeLinkStyles()
                val noteLinker = remember(videoDuration, noteStyles) { NoteTimeLinker(videoDuration, noteStyles) { seeks.tryEmit(it) } }
                if (item.kind == "video") CompositionLocalProvider(LocalTextLinkers provides listOf(noteLinker) + linkers) { ArtifactDetails(item, partName, ::copy) }
                else ArtifactDetails(item, partName, ::copy)
            }
            val root = latestArtifact
            if (belowViewer != null && root != null && artifact != null) {
                belowViewer(root, artifact) { version ->
                    if (version != (artifact.version ?: 1)) { session.clearForVersionSwitch(); selectedVersion = version }
                }
            }
            actionStatus?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        }
        if (!deleted) {
            HorizontalDivider(color = Jarvis.colors.border)
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { deletion = ArtifactDeleteState.Confirming }, enabled = artifact != null && deletion != ArtifactDeleteState.Sending,
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error), modifier = Modifier.semantics { contentDescription = "Delete artifact" }) {
                    LucideGlyph(ArtifactGlyphs.Trash, size = 16.dp); Spacer(Modifier.width(6.dp)); Text("Delete")
                }
                if (onDiscuss != null && artifact != null) TextButton(onClick = { onDiscuss(artifact) }) { Text("Continue in chat") }
                Spacer(Modifier.weight(1f))
                Column(horizontalAlignment = Alignment.End) { ArtifactDownloadAction(context, artifact, artifact?.id ?: artifactId, canSave = deletion != ArtifactDeleteState.Sending) }
            }
        }
    }
}
private val artifactHttp = OkHttpClient.Builder().build()
internal fun artifactRefreshDelay(expiresAt: String, now: Long): Long {
    val expires = runCatching { Instant.parse(expiresAt).toEpochMilli() }.getOrDefault(now + 60000)
    return (expires - now - 5000).coerceIn(1000,3600000)
}

@Composable
internal fun SignedPdfPages(url: String) = PdfPages(url) {
    artifactHttp.newCall(Request.Builder().url(url).build()).execute()
}
