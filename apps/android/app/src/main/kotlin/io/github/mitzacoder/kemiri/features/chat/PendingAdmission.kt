package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.protocol.WorkerDefaults
import io.github.mitzacoder.kemiri.protocol.CodeContextAnchor
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID

/**
 * Small saved-state record: text, the quotes and task it goes with, and dedup identity survive process recreation; image
 * bytes never enter a Bundle (only a digest of all of them, in order). A retry sends exactly what the first try did, under the same request ID.
 */
@Serializable
internal data class PendingAdmission(
    val scope: String,
    val requestId: String,
    val text: String,
    val imageDigest: String?,
    val workerDefaults: WorkerDefaults,
    /** The board task the message is about (`submit.taskId`); the server puts `[task T4] ` in front. */
    val taskId: String? = null,
    /** Quotes from the transcript, sent as blockquotes before [text]. */
    val quotes: List<String> = emptyList(),
    val fileIds: List<String> = emptyList(),
    val codeAnchors: List<CodeContextAnchor> = emptyList(),
) {
    fun save(): String = Json.encodeToString(serializer(),this)
    fun canRetryWithDigest(scope: String, text: String, imageDigest: String?, taskId: String? = null, quotes: List<String> = emptyList(), fileIds: List<String> = emptyList(), codeAnchors: List<CodeContextAnchor> = emptyList()): Boolean =
        this.scope == scope && this.text == text && this.imageDigest == imageDigest && this.taskId == taskId && this.quotes == quotes && this.fileIds == fileIds && this.codeAnchors == codeAnchors
    fun canRetry(scope: String, text: String, images: List<JsonObject>, taskId: String? = null, quotes: List<String> = emptyList(), fileIds: List<String> = emptyList(), codeAnchors: List<CodeContextAnchor> = emptyList()): Boolean =
        canRetryWithDigest(scope, text, digest(images), taskId, quotes, fileIds, codeAnchors)
    /** Quotes follow a pinned Discuss header so both clients can still recognize the message. */
    val message: String get() {
        if (quotes.isEmpty()) return text
        val discussion = discussionReference(text) ?: return messageWithQuotes(quotes, text)
        return discussionText(discussion.header, messageWithQuotes(quotes, discussion.body))
    }
    /** The content the request carries: the text, then each image in order; null when [images] are not the ones this admission was made with. */
    fun content(images: List<JsonObject>): JsonElement? {
        if(imageDigest != digest(images)) return null
        val sent = message
        return if(images.isEmpty()) JsonPrimitive(sent) else buildJsonArray {
            if(sent.isNotBlank()) add(buildJsonObject { put("type","text"); put("text",sent) })
            images.forEach { add(it) }
        }
    }
    companion object {
        fun create(scope: String,text: String,images: List<JsonObject>,defaults: WorkerDefaults,id: String = UUID.randomUUID().toString(),taskId: String? = null,quotes: List<String> = emptyList(),fileIds: List<String> = emptyList(),codeAnchors: List<CodeContextAnchor> = emptyList()) =
            PendingAdmission(scope,id,text,digest(images),defaults,taskId,quotes,fileIds,codeAnchors)
        fun restore(saved: String?): PendingAdmission? = saved?.let { runCatching { Json.decodeFromString(serializer(),it) }.getOrNull() }
        internal fun digest(images: List<JsonObject>): String? = images.takeIf { it.isNotEmpty() }?.let { list ->
            // Fixed field order, independent of JsonObject construction order; the order of the images counts.
            val md = MessageDigest.getInstance("SHA-256")
            list.forEachIndexed { index, item ->
                if (index > 0) md.update(0x01)
                md.update(item.s("mimeType").toByteArray(Charsets.UTF_8))
                md.update(0x00)
                md.update(item.s("data").toByteArray(Charsets.UTF_8))
            }
            md.digest().joinToString("") { byte -> "%02x".format(byte) }
        }
        /** Computes the identical image digest directly from raw draft bytes without building JsonObjects or joining strings. */
        internal fun digestOfDraftImages(images: List<DraftImage>): String? {
            val ready = images.filter { it.bytes != null }
            if (ready.isEmpty()) return null
            val encoder = Base64.getEncoder()
            val md = MessageDigest.getInstance("SHA-256")
            ready.forEachIndexed { index, image ->
                if (index > 0) md.update(0x01)
                md.update(image.ref.mimeType.toByteArray(Charsets.UTF_8))
                md.update(0x00)
                md.update(encoder.encode(image.bytes!!))
            }
            return md.digest().joinToString("") { byte -> "%02x".format(byte) }
        }
    }
}
