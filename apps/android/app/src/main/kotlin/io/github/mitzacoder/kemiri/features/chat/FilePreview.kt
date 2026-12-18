package io.github.mitzacoder.kemiri.features.chat

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.protocol.Artifact
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Response
import java.io.File

private val photoTypes = setOf("image/heic", "image/heif", "image/tiff", "image/tif", "image/avif")
internal fun Artifact.imageUrl(url: String, thumbnail: Boolean): String =
    if (mimeType in photoTypes || mimeType == "application/pdf") url + "&rendition=" + (if (thumbnail) "thumb" else "preview") else url

private fun ChatFile.previewMime(): String {
    if (mimeType.isNotBlank() && mimeType != "application/octet-stream") return mimeType.lowercase()
    return when (name.substringAfterLast('.').lowercase()) {
        "heic", "heif", "avif", "tiff", "tif" -> "image/heif"
        "mp4", "mov", "webm" -> "video/mp4"
        "mp3", "m4a", "wav", "ogg" -> "audio/mpeg"
        "pdf" -> "application/pdf"
        else -> mimeType
    }
}

@Composable
internal fun FilePreview(file: ChatFile, client: HarnessClient) {
    val mime = file.previewMime()
    val audio = mime.startsWith("audio/")
    val video = mime.startsWith("video/")
    if (!audio && !video && mime !in photoTypes && mime != "application/pdf") return
    val android = LocalContext.current
    var open by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    if (failed) return
    if (open && (video || audio)) {
        ArtifactMedia(file.url, { failed = true }, autoplay = true, compact = true, attachmentClient = client, audioOnly = audio,
            frameModifier = Modifier.fillMaxWidth().then(if (video) Modifier.aspectRatio(16f / 9f) else Modifier.height(116.dp)))
        return
    }
    val thumbnail by produceState<ByteArray?>(null, file.url, client) {
        if (!audio) value = previewBytes(client, file.url, "thumb")
    }
    if (thumbnail != null || audio || video) {
        Box(Modifier.fillMaxWidth().clickable(onClickLabel = "Open ${file.name}") { open = true }, contentAlignment = Alignment.Center) {
            thumbnail?.let { AsyncImage(it, "Open ${file.name}", Modifier.fillMaxWidth().height(60.dp)) }
            if (audio) FilledTonalButton(onClick = { open = true }) { Text("Play audio") }
            if (video) FilledIconButton(onClick = { open = true }, modifier = Modifier.align(Alignment.CenterStart).padding(start = 8.dp)) {
                Text("▶", modifier = Modifier.semantics { contentDescription = "Play ${file.name}" })
            }
        }
    }
    if (!open) return
    if (mime == "application/pdf") {
        Dialog(onDismissRequest = { open = false }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
            Surface(Modifier.fillMaxSize()) {
                Column {
                    TextButton(onClick = { open = false }) { Text("Close") }
                    PdfPages(file.url) { client.attachmentRequest(file.url) }
                }
            }
        }
    } else {
        val image by produceState<ByteArray?>(null, file.url, client) {
            value = previewBytes(client, file.url, "preview")
            if (value == null) failed = true
        }
        image?.let { bytes ->
            ImageViewer(remember(bytes) { ImageRequest.Builder(android).data(bytes).build() }, file.name) { open = false }
        } ?: CircularProgressIndicator()
    }
}

private suspend fun previewBytes(client: HarnessClient, path: String, size: String) = withContext(Dispatchers.IO) {
    runCatching { client.attachmentRequest("$path?rendition=$size").use {
        if (it.header("Content-Type") == "image/jpeg") it.body.bytes() else null
    } }.getOrNull()
}

/** PdfRenderer requires a seekable descriptor. Unlink the private copy as soon as the descriptor is open. */
@Composable
internal fun PdfPages(url: String, fetch: suspend () -> Response) {
    val cache = LocalContext.current.cacheDir
    var page by remember(url) { mutableIntStateOf(0) }
    var count by remember(url) { mutableIntStateOf(0) }
    var error by remember(url) { mutableStateOf(false) }
    var bitmap by remember(url) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(url) {
        try {
            withContext(Dispatchers.IO) {
                val file = File.createTempFile("pages", ".pdf", cache)
                val descriptor = try {
                    fetch().use { response ->
                        check(response.isSuccessful)
                        file.outputStream().use { response.body.byteStream().copyTo(it) }
                    }
                    ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
                } finally { file.delete() }
                descriptor.use {
                    PdfRenderer(it).use { pdf ->
                        count = pdf.pageCount
                        check(count > 0)
                        snapshotFlow { page }.collect { index ->
                            bitmap = pdf.openPage(index).use { sheet ->
                                val scale = 2000f / maxOf(sheet.width, sheet.height)
                                Bitmap.createBitmap((sheet.width * scale).toInt(), (sheet.height * scale).toInt(), Bitmap.Config.ARGB_8888).apply {
                                    eraseColor(Color.WHITE)
                                    sheet.render(this, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                }
                            }
                        }
                    }
                }
            }
        } catch (_: Exception) { error = true }
    }
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
        if (error) Text("PDF preview unavailable")
        else if (bitmap == null) CircularProgressIndicator()
        else {
            Image(bitmap!!.asImageBitmap(), "Page ${page + 1}", Modifier.weight(1f).fillMaxWidth())
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(enabled = page > 0, onClick = { page-- }) { Text("Previous") }
                Text("${page + 1} / $count")
                TextButton(enabled = page + 1 < count, onClick = { page++ }) { Text("Next") }
            }
        }
    }
}
