package io.github.mitzacoder.kemiri.features.chat

import java.util.Base64
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val IMAGE_CACHE_MAX_BYTES = 24 * 1024 * 1024

internal object TranscriptImageCache {
    private val entries = LinkedHashMap<String, ByteArray>(32, 0.75f, true)
    private var totalBytes = 0

    @Synchronized fun clear() { entries.clear(); totalBytes = 0 }

    @Synchronized fun get(key: String): ByteArray? = entries[key]

    @Synchronized fun put(key: String, bytes: ByteArray) {
        if (bytes.size > IMAGE_CACHE_MAX_BYTES / 4) return
        entries.remove(key)?.let { totalBytes -= it.size }
        entries[key] = bytes
        totalBytes += bytes.size
        val iterator = entries.entries.iterator()
        while (totalBytes > IMAGE_CACHE_MAX_BYTES && iterator.hasNext()) {
            totalBytes -= iterator.next().value.size
            iterator.remove()
        }
    }
}

internal sealed interface LoadedTranscriptImage {
    data object Loading : LoadedTranscriptImage
    data class Ready(val bytes: ByteArray) : LoadedTranscriptImage
    data object Failed : LoadedTranscriptImage
}

internal suspend fun loadTranscriptImageBytes(image: TranscriptImage, client: HarnessClient?): ByteArray? {
    val inline = image.data
    if (!inline.isNullOrEmpty()) {
        return withContext(Dispatchers.Default) {
            runCatching { Base64.getMimeDecoder().decode(inline) }.getOrNull()
        }
    }
    val url = image.url ?: return null
    if (!ATTACHMENT_IMAGE_URL_REGEX.matches(url) || client == null) return null
    val cacheKey = "${client.backend.key}|$url"
    TranscriptImageCache.get(cacheKey)?.let { return it }
    return withContext(Dispatchers.IO) {
        runCatching {
            client.attachmentRequest(url).use { response ->
                response.body.bytes().also { bytes ->
                    if (bytes.isNotEmpty()) TranscriptImageCache.put(cacheKey, bytes)
                }
            }
        }.getOrNull()
    }
}

/**
 * Renders transcript images (legacy inline base64 and backend-relative attachment URLs).
 * Referenced images fetch on demand when composed and open in [ImageViewer] on tap.
 */
@Composable
internal fun TranscriptImageStrip(
    images: List<TranscriptImage>,
    client: HarnessClient?,
    alignment: Alignment.Horizontal = Alignment.Start,
    modifier: Modifier = Modifier,
) {
    var opened by remember { mutableStateOf<Pair<ByteArray, String>?>(null) }
    val android = LocalContext.current
    Column(
        modifier.fillMaxWidth(),
        horizontalAlignment = alignment,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        images.forEachIndexed { index, image ->
            val label = image.name ?: "Image ${index + 1} of ${images.size}"
            val state by produceState<LoadedTranscriptImage>(
                initialValue = LoadedTranscriptImage.Loading,
                key1 = image.url ?: image.data,
                key2 = client?.backend?.key,
            ) {
                val bytes = loadTranscriptImageBytes(image, client)
                value = if (bytes != null && bytes.isNotEmpty()) LoadedTranscriptImage.Ready(bytes) else LoadedTranscriptImage.Failed
            }
            val shape = RoundedCornerShape(14.dp)
            when (val current = state) {
                is LoadedTranscriptImage.Ready -> AsyncImage(
                    model = current.bytes,
                    contentDescription = label,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxWidth(if (alignment == Alignment.End) .85f else 1f)
                        .heightIn(max = 320.dp)
                        .clip(shape)
                        .border(1.dp, Jarvis.colors.border, shape)
                        .clickable(role = Role.Button, onClickLabel = "View $label larger") {
                            opened = current.bytes to label
                        },
                )
                LoadedTranscriptImage.Loading -> Box(
                    Modifier
                        .size(width = 160.dp, height = 100.dp)
                        .clip(shape)
                        .background(Jarvis.colors.surface2)
                        .border(1.dp, Jarvis.colors.border, shape),
                    contentAlignment = Alignment.Center,
                ) {
                    CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = Jarvis.colors.fgSubtle)
                }
                LoadedTranscriptImage.Failed -> Box(
                    Modifier
                        .size(width = 120.dp, height = 80.dp)
                        .clip(shape)
                        .background(Jarvis.colors.surface2)
                        .border(1.dp, Jarvis.colors.border, shape),
                    contentAlignment = Alignment.Center,
                ) {
                    LucideGlyph(Lucide.Image, size = 20.dp, tint = Jarvis.colors.fgSubtle, contentDescription = "$label is not available")
                }
            }
        }
    }
    opened?.let { (bytes, title) ->
        val request = remember(android, bytes) { ImageRequest.Builder(android).data(bytes).build() }
        ImageViewer(request = request, title = title, onClose = { opened = null })
    }
}
