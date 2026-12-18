package io.github.mitzacoder.kemiri.features.chat

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSpec
import io.github.mitzacoder.kemiri.data.HarnessClient
import java.io.IOException
import kotlinx.coroutines.runBlocking
import okhttp3.Response

/** Progressive media only. Pin every seek to the original authenticated path, not a URL found in the upload. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
internal class AttachmentDataSource(private val client: HarnessClient, private val path: String) : BaseDataSource(true) {
    private var response: Response? = null
    override fun getUri(): Uri = Uri.parse(path)
    override fun open(dataSpec: DataSpec): Long {
        transferInitializing(dataSpec)
        val result = try {
            runBlocking { client.attachmentRequest(path, start = dataSpec.position) }
        } catch (e: Exception) { throw IOException("Media unavailable", e) }
        if (dataSpec.position > 0 && result.code != 206) {
            result.close()
            throw IOException("Seeking unavailable")
        }
        response = result
        transferStarted(dataSpec)
        return result.body.contentLength()
    }
    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        val count = response?.body?.byteStream()?.read(buffer, offset, length) ?: return C.RESULT_END_OF_INPUT
        if (count > 0) bytesTransferred(count)
        return count
    }
    override fun close() {
        response?.let { it.close(); transferEnded() }
        response = null
    }
}
