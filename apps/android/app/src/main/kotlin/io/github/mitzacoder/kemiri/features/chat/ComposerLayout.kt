package io.github.mitzacoder.kemiri.features.chat

internal data class ComposerControlLayout(val coordinator: Float, val worker: Float, val workerShowsLabel: Boolean)

/** Measured text already includes the font scale. Keep the main chat label, falling back to the worker glyph first. */
internal fun composerControlLayout(availableDp: Float, coordinatorDp: Float, workerDp: Float?): ComposerControlLayout {
    val width = availableDp.coerceAtLeast(if (workerDp == null) 48f else 96f)
    val coordinator = coordinatorDp.coerceAtLeast(48f)
    if (workerDp == null) return ComposerControlLayout(coordinator.coerceAtMost(width), 0f, false)
    val worker = workerDp.coerceAtLeast(48f)
    val showWorkerLabel = coordinator + worker <= width
    val workerWidth = if (showWorkerLabel) worker else 48f
    return ComposerControlLayout(coordinator.coerceAtMost(width - workerWidth), workerWidth, showWorkerLabel)
}

internal const val COMPOSER_CHIP_CHROME_DP = 50f
internal fun composerControlDescription(label: String, provider: String?, modelId: String?, worker: Boolean, thinking: String?): String =
    "${if(worker) "Worker" else "Main chat"} model: $label" +
        (if(modelId == null) "; using defaults" else "; ${provider.orEmpty()}/$modelId") +
        "; thinking: ${thinking ?: "model default"}"
