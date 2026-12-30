package io.github.mitzacoder.kemiri.features.tasks.media

import android.content.Context
import io.github.mitzacoder.kemiri.features.chat.imageUrl
import androidx.compose.runtime.*
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.positionOnScreen
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.memory.MemoryCache
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import io.github.mitzacoder.kemiri.data.ClientException
import io.github.mitzacoder.kemiri.data.ConnectionStatus
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.features.chat.MEDIA_RETRY_LIMIT
import io.github.mitzacoder.kemiri.features.chat.artifactRefreshDelay
import io.github.mitzacoder.kemiri.features.chat.artifactVersionAddress
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.protocol.ArtifactsUrlRequest
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive

/** Lucide icons the viewer needs that `Lucide` does not have (@lucide/svelte, ISC license; see LUCIDE-LICENSE.txt). */
internal object MediaIcons {
    val ArrowLeftRight = LucideIcon("arrow-left-right", "M8 3 4 7l4 4", "M4 7h16", "m16 21 4-4-4-4", "M20 17H4")
    val ChevronsLeftRight = LucideIcon("chevrons-left-right", "m9 7-5 5 5 5", "m15 7 5 5-5 5")
    val ZoomIn = LucideIcon("zoom-in", "M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0", "M21 21L16.65 16.65", "M11 8L11 14", "M8 11L14 11")
    val ZoomOut = LucideIcon("zoom-out", "M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0", "M21 21L16.65 16.65", "M8 11L14 11")
    val Fit = LucideIcon("maximize", "M8 3H5a2 2 0 0 0-2 2v8", "M21 8V5a2 2 0 0 0-2-2h-3", "M3 16v3a2 2 0 0 0 2 2h3", "M16 21h3a2 2 0 0 0 2-2v-3")
}

/**
 * A signed URL for an artifact's bytes, minted only while [enabled] (a picture far from the one in view asks for nothing)
 * and renewed before it expires. [MediaUrl.failed] asks for a fresh one a bounded number of times; [MediaUrl.loaded]
 * resets that count. [refused] says that the backend does not know the file. The URL lives in this composition only, never in
 * saved state.
 */
@Stable
internal class MediaUrl(val value: String?, val refused: Boolean, private val onFailed: () -> Unit, private val onLoaded: () -> Unit) {
    fun failed() = onFailed()
    fun loaded() = onLoaded()
}

@Composable
internal fun rememberMediaUrl(context: ProjectScreenContext, artifact: Artifact, enabled: Boolean): MediaUrl {
    val client = context.backend.client
    val backend = context.backend.config.key
    val contentId = artifactVersionAddress(artifact)
    val connection by client.state.collectAsStateWithLifecycle()
    val online = connection.status == ConnectionStatus.Ready
    var url by remember(backend, artifact.projectId, contentId) { mutableStateOf<String?>(null) }
    var refused by remember(backend, artifact.projectId, contentId) { mutableStateOf(false) }
    var renewals by remember(backend, artifact.projectId, contentId) { mutableIntStateOf(0) }
    var failures by remember(backend, artifact.projectId, contentId) { mutableIntStateOf(0) }
    LaunchedEffect(client, artifact.projectId, contentId, enabled, online, renewals) {
        if (!enabled) { url = null; return@LaunchedEffect }
        if (!online) return@LaunchedEffect
        try {
            while (isActive) {
                val signed = client.request(ArtifactsUrlRequest(projectId = artifact.projectId, artifactId = contentId))
                url = signed.url
                delay(artifactRefreshDelay(signed.expiresAt, System.currentTimeMillis()))
            }
        } catch (e: CancellationException) { throw e }
        catch (e: ClientException) { refused = e.code == "unknown_artifact" }
        catch (_: Exception) { /* The tile stays; a reconnect or a new composition tries again. */ }
    }
    return remember(url, refused) { MediaUrl(url, refused, { if (failures < MEDIA_RETRY_LIMIT) { failures++; renewals++ } }, { failures = 0 }) }
}

/** The memory-cache key of an artifact's picture as the slide shows it; the viewer shows it as a placeholder. */
internal fun slideCacheKey(artifact: Artifact) = "media-slide:${artifact.projectId}:${artifactVersionAddress(artifact)}"

/**
 * A picture request for a signed URL. Never on disk (the URL is a capability); in memory under a key that does not
 * hold the URL, so a renewed URL does not reload what is already shown, and the viewer can show the slide's picture
 * while the full one loads.
 */
internal fun mediaRequest(android: Context, url: String, artifact: Artifact, full: Boolean): ImageRequest =
    ImageRequest.Builder(android).data(artifact.imageUrl(url, thumbnail = !full))
        .diskCachePolicy(CachePolicy.DISABLED)
        .memoryCachePolicy(CachePolicy.ENABLED)
        .memoryCacheKey(if (full) "media-full:${artifact.projectId}:${artifactVersionAddress(artifact)}" else slideCacheKey(artifact))
        .apply { if (full) placeholderMemoryCacheKey(MemoryCache.Key(slideCacheKey(artifact))) }
        .build()

/** Known shapes (width divided by height), so a picture shown before stands right from the start. */
internal object PictureShapes {
    private val ratios = java.util.concurrent.ConcurrentHashMap<String, Float>()
    private fun key(artifact: Artifact) = "${artifact.projectId}:${versionKey(artifact)}"
    fun get(artifact: Artifact): Float? = ratios[key(artifact)]
    fun put(artifact: Artifact, ratio: Float) { ratios[key(artifact)] = ratio }
    /** A size of the right shape, where only the shape matters. */
    fun natural(artifact: Artifact): Pair<Float, Float>? = get(artifact)?.let { it to 1f }
}

/** Where the files' pictures are on screen, for the viewer's flight in and out. */
internal class PictureRects {
    private val places = HashMap<String, Rect>()

    fun place(id: String, coordinates: LayoutCoordinates) {
        if (!coordinates.isAttached) return
        val at = coordinates.positionOnScreen()
        places[id] = Rect(at.x, at.y, coordinates.size.width.toFloat(), coordinates.size.height.toFloat())
    }

    fun forget(id: String) { places.remove(id) }

    /** The picture's rectangle, or null when it is not composed or not in view. */
    fun picture(id: String, screenWidth: Float, screenHeight: Float): Rect? = places[id]?.takeUnless {
        it.left + it.width < 0f || it.left > screenWidth || it.top + it.height < 0f || it.top > screenHeight
    }
}
