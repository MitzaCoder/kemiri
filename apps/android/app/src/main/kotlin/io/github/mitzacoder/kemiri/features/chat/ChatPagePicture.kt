package io.github.mitzacoder.kemiri.features.chat

import android.content.Context
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.SingletonImageLoader
import coil3.compose.AsyncImage
import coil3.compose.asPainter
import coil3.memory.MemoryCache
import coil3.network.HttpException
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import coil3.request.crossfade
import io.github.mitzacoder.kemiri.data.ConnectionStatus
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.protocol.ArtifactsUrlRequest
import io.github.mitzacoder.kemiri.protocol.ChatPage
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.textStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import okhttp3.HttpUrl.Companion.toHttpUrl

/** This version of the page as an artifact, for the parts of the app that take one. */
internal fun ChatPage.asArtifact(projectId: String, threadId: String, versionAddress: Boolean = false) = Artifact(
    id = if (versionAddress) id else artifactId, projectId = projectId, name = name, title = title, note = sentence, kind = kind,
    mimeType = mimeType, size = size, durationSeconds = durationSeconds, threadId = threadId, workerId = workerId, taskId = taskId,
    sourcePath = "", createdAt = savedAt, version = version, pinned = pinned)

/** Pages the server could not draw. It tries again later, so this is forgotten after ten minutes. */
private object UndrawnPages {
    private val since = LruCache<String, Long>(200)
    fun add(key: String) { since.put(key, System.currentTimeMillis()) }
    fun has(key: String) = since.get(key)?.let { System.currentTimeMillis() - it < 600_000 } == true
}

private fun cachedPicture(context: Context, key: String) = SingletonImageLoader.get(context).memoryCache?.get(MemoryCache.Key(key))?.image

/**
 * A page's picture, drawn by the server: 1200 px wide when [large], else 480 px. Without one it shows the page's headings
 * or an icon. A lazy list composes a row only near the screen, so that is when this asks. A picture that was shown before
 * comes from memory in the first frame. The caller gives the size, which never depends on the picture.
 */
@Composable
internal fun ChatPagePicture(context: ProjectScreenContext, page: ChatPage, large: Boolean, modifier: Modifier = Modifier) {
    val threadId = context.route.threadId ?: "main"
    if (!isHtmlArtifact(page.name, page.mimeType)) {
        if (page.kind !in setOf("image", "video", "audio") && page.mimeType != "application/pdf") {
            Box(modifier.background(Jarvis.colors.surface2), contentAlignment = Alignment.Center) { PageIcon(page.kind, large) }
            return
        }
        val artifact = remember(page, threadId) { page.asArtifact(context.route.projectId, threadId, versionAddress = true) }
        ArtifactThumb(context, artifact, modifier, duration = large, play = large)
        return
    }
    val client = context.backend.client
    val connection by client.state.collectAsStateWithLifecycle()
    val android = LocalContext.current
    val still = io.github.mitzacoder.kemiri.features.tasks.rememberReducedMotion()
    val base = artifactThumbnailMemoryKey(context.backend.config.key, context.route.projectId, page.id)
    val key = "$base:${if (large) "large" else "small"}"
    var undrawn by remember(base) { mutableStateOf(UndrawnPages.has(base)) }
    var url by remember(key) { mutableStateOf<String?>(null) }
    var failures by remember(key) { mutableIntStateOf(0) }
    val cached = remember(key) { cachedPicture(android, key) }
    val otherSize = remember(key) { if (cached != null) null else cachedPicture(android, "$base:${if (large) "small" else "large"}") }
    val missing = undrawn || page.picture == null
    val online = connection.status == ConnectionStatus.Ready
    LaunchedEffect(client, key, online, connection.generation, failures, missing) {
        if (missing || cached != null || !online || url != null) return@LaunchedEffect
        try {
            if (failures > 0) delay(1_000L * failures)
            val signed = client.request(ArtifactsUrlRequest(projectId = context.route.projectId, artifactId = page.id))
            url = signed.url.toHttpUrl().newBuilder().setQueryParameter("preview", if (large) "large" else "1").build().toString()
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { /* A reconnect asks again. */ }
    }
    Box(modifier.background(Jarvis.colors.surface2), contentAlignment = Alignment.Center) {
        val shown = cached ?: otherSize
        when {
            missing -> if (large && page.headings.isNotEmpty()) PageHeadings(page.headings)
                else PageIcon(page.kind, large)
            else -> {
                if (shown != null) Image(remember(shown) { shown.asPainter(android) }, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
                val request = remember(url) {
                    url?.let { ImageRequest.Builder(android).data(it).memoryCacheKey(key).diskCachePolicy(CachePolicy.DISABLED)
                        // The card can be moving between its two sizes. The server already chose the pixels.
                        .size(coil3.size.Size.ORIGINAL).crossfade(if (still || shown != null) 0 else 400).build() }
                }
                if (request != null) AsyncImage(request, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop, onError = { error ->
                    if ((error.result.throwable as? HttpException)?.response?.code == 404) { UndrawnPages.add(base); undrawn = true }
                    else if (failures < MEDIA_RETRY_LIMIT) { url = null; failures++ }
                })
            }
        }
    }
}

@Composable
private fun PageIcon(kind: String, large: Boolean) = LucideGlyph(artifactKindIcon(kind), size = if (large) 28.dp else 20.dp, tint = Jarvis.colors.fgMuted)

@Composable
private fun PageHeadings(headings: List<String>) {
    val line = Jarvis.colors.borderStrong
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        headings.forEach { heading ->
            Text(heading, Modifier.drawBehind { drawRect(line, Offset.Zero, Size(2.dp.toPx(), size.height)) }.padding(start = 14.dp),
                style = textStyle(0.875f, 1.5f), color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
