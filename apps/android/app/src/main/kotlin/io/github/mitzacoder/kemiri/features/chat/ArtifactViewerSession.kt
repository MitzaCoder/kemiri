package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.data.ClientException
import io.github.mitzacoder.kemiri.features.files.isCodeTour
import io.github.mitzacoder.kemiri.protocol.Artifact
import io.github.mitzacoder.kemiri.protocol.ArtifactsUrlResponse
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive

/** Identifies the immutable bytes of one viewed artifact version so unchanged text/HTML is never re-downloaded. */
internal data class ArtifactContentKey(
    val address: String,
    val size: Long,
    val createdAt: String,
    val mimeType: String,
)

internal fun artifactContentKey(artifact: Artifact): ArtifactContentKey = ArtifactContentKey(
    address = artifactVersionAddress(artifact),
    size = artifact.size,
    createdAt = artifact.createdAt,
    mimeType = artifact.mimeType,
)

/** Only streamed/rendered remote media need periodic signed-URL renewal while open. */
internal fun artifactNeedsSignedUrlRenewal(kind: String): Boolean =
    kind == "video" || kind == "audio" || kind == "image"

internal fun artifactUrlExpiringSoon(expiresAt: String, now: Long, marginMs: Long = 5_000L): Boolean {
    val expires = runCatching { Instant.parse(expiresAt).toEpochMilli() }.getOrNull() ?: return true
    return expires - now <= marginMs
}

internal data class ArtifactViewerState(
    val latestArtifact: Artifact? = null,
    val signed: ArtifactsUrlResponse? = null,
    val signedAddress: String? = null,
    val text: String? = null,
    val textTruncated: Boolean = false,
    val loadedTextKey: ArtifactContentKey? = null,
    val imageRevision: Int = 0,
    val error: String? = null,
    val deleted: Boolean = false,
)

/**
 * Coordinates metadata refresh, text/HTML download, and media signed-URL renewal for one open [ArtifactScreen].
 *
 * Text and HTML artifacts are downloaded once per immutable [ArtifactContentKey]: signed-link expiry ticks and
 * foreground `ON_START` transitions never re-download unchanged bytes (up to 20 MiB for HTML pages).
 */
internal class ArtifactViewerSession(
    private val now: () -> Long = { System.currentTimeMillis() },
    private val waitDelay: suspend (Long) -> Unit = { delay(it) },
) {
    private val mutableState = MutableStateFlow(ArtifactViewerState())
    val state: StateFlow<ArtifactViewerState> = mutableState.asStateFlow()

    fun discard() {
        mutableState.value = ArtifactViewerState(deleted = true)
    }

    /** Clears rendered content immediately when the user selects another version. */
    fun clearForVersionSwitch() {
        mutableState.update {
            it.copy(signed = null, signedAddress = null, text = null, textTruncated = false, loadedTextKey = null, error = null)
        }
    }

    /** Applies a live metadata event; returns true when the retained version list or latest version changed. */
    fun onArtifactChanged(artifact: Artifact): Boolean {
        if (mutableState.value.deleted) return false
        val previous = mutableState.value.latestArtifact
        mutableState.update { it.copy(latestArtifact = artifact) }
        return previous == null || previous.version != artifact.version || previous.versions != artifact.versions
    }

    suspend fun sync(
        projectId: String,
        artifactId: String,
        selectedVersion: Long?,
        cached: Artifact?,
        forceReload: Boolean,
        listMetadata: suspend () -> List<Artifact>,
        mintUrl: suspend (address: String) -> ArtifactsUrlResponse,
        downloadText: suspend (url: String, html: Boolean, size: Long) -> ArtifactPreview?,
        onMetadataResolved: (Artifact) -> Unit = {},
        onDeleted: () -> Unit = {},
    ) {
        if (mutableState.value.deleted) return
        var viewingText = false
        try {
            var listSucceeded = false
            val recent = try {
                listMetadata().also { listSucceeded = true }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                emptyList()
            }
            if (mutableState.value.deleted) return
            val listed = recent.find { it.id == artifactId }
            val resolvedLatest = listed
                ?: mutableState.value.latestArtifact
                ?: cached
                ?: artifactForViewing(projectId, artifactId, recent)
            if (resolvedLatest.size >= 0) onMetadataResolved(resolvedLatest)
            val viewed = selectedArtifactVersion(resolvedLatest, selectedVersion)
            val address = if (viewed.isCodeTour()) artifactVersionAddress(viewed) else viewed.id
            val contentKey = artifactContentKey(viewed)

            if (viewed.kind == "text") {
                viewingText = true
                val current = mutableState.value
                val alreadyLoaded = !forceReload && current.text != null && current.loadedTextKey == contentKey
                if (alreadyLoaded) {
                    mutableState.update {
                        it.copy(latestArtifact = resolvedLatest, signed = null, signedAddress = null, error = null)
                    }
                    if (listSucceeded && listed == null) {
                        // Metadata did not include this artifact; probe existence without downloading bytes.
                        try {
                            mintUrl(address)
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: ClientException) {
                            if (e.code == "unknown_artifact") {
                                discard()
                                onDeleted()
                            }
                        } catch (_: Exception) {
                            // Keep already-loaded text visible across transient network blips.
                        }
                    }
                    return
                }
                mutableState.update {
                    it.copy(
                        latestArtifact = resolvedLatest,
                        signed = null,
                        signedAddress = null,
                        text = null,
                        textTruncated = false,
                        loadedTextKey = null,
                        error = null,
                    )
                }
                val html = isHtmlArtifact(viewed.name, viewed.mimeType)
                var preview: ArtifactPreview? = null
                for (attempt in 0..2) {
                    val url = mintUrl(address).url
                    if (mutableState.value.deleted) return
                    preview = downloadText(url, html, viewed.size)
                    if (preview != null) break
                }
                val loaded = checkNotNull(preview) { "Text preview unavailable" }
                if (!mutableState.value.deleted) {
                    mutableState.update {
                        it.copy(text = loaded.text, textTruncated = loaded.truncated, loadedTextKey = contentKey, error = null)
                    }
                }
                return
            }

            if (artifactNeedsSignedUrlRenewal(viewed.kind) || viewed.mimeType == "application/pdf") {
                val current = mutableState.value
                val reusableSigned = current.signed?.takeIf {
                    !forceReload && current.signedAddress == address && !artifactUrlExpiringSoon(it.expiresAt, now())
                }
                mutableState.update {
                    it.copy(
                        latestArtifact = resolvedLatest,
                        signed = reusableSigned,
                        signedAddress = if (reusableSigned != null) address else null,
                        text = null,
                        textTruncated = false,
                        loadedTextKey = null,
                        error = null,
                    )
                }
                if (reusableSigned != null) {
                    waitDelay(artifactRefreshDelay(reusableSigned.expiresAt, now()))
                }
                while (currentCoroutineContext().isActive) {
                    val renewed = mintUrl(address)
                    if (mutableState.value.deleted) return
                    mutableState.update {
                        it.copy(
                            signed = renewed,
                            signedAddress = address,
                            imageRevision = it.imageRevision + 1,
                            error = null,
                        )
                    }
                    waitDelay(artifactRefreshDelay(renewed.expiresAt, now()))
                }
                return
            }

            mutableState.update {
                it.copy(
                    latestArtifact = resolvedLatest,
                    signed = null,
                    signedAddress = null,
                    text = null,
                    textTruncated = false,
                    loadedTextKey = null,
                    error = null,
                )
            }
            if (listSucceeded && listed == null) {
                mintUrl(address)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: ClientException) {
            if (e.code == "unknown_artifact") {
                discard()
                onDeleted()
            } else {
                mutableState.update {
                    it.copy(
                        textTruncated = if (it.text == null) false else it.textTruncated,
                        error = if (viewingText && it.text == null) "Text preview unavailable. Reconnect or retry." else "Could not load artifact. Reconnect or retry.",
                    )
                }
            }
        } catch (_: Exception) {
            mutableState.update {
                it.copy(
                    textTruncated = if (it.text == null) false else it.textTruncated,
                    error = if (viewingText && it.text == null) "Text preview unavailable. Reconnect or retry." else "Could not load artifact. Reconnect or retry.",
                )
            }
        }
    }
}
