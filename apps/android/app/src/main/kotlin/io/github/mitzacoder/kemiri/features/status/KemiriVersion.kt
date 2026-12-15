package io.github.mitzacoder.kemiri.features.status

import io.github.mitzacoder.kemiri.protocol.ServerStatus

fun versionLabel(version: String): String =
    if (Regex("^v?\\d+\\.\\d+\\.\\d+.*").matches(version)) "v${version.removePrefix("v")}" else version

/** Status knows the running release; hello alone only knows the protocol package version. */
fun backendVersion(helloVersion: String?, status: ServerStatus?): String? {
    status?.updates?.takeIf { it.schemaVersion == 1L }?.installedVersion?.takeIf { it.isNotBlank() }?.let { return versionLabel(it) }
    status?.release?.let { release ->
        return if (Regex("^v?\\d+\\.\\d+\\.\\d+(?:-[\\w.-]+)?$").matches(release.name)) versionLabel(release.name) else release.commit.take(7)
    }
    if (status != null) return "dev"
    return helloVersion?.takeIf { it.isNotBlank() }?.let(::versionLabel)
}

fun kemiriVersionLabel(helloVersion: String?, status: ServerStatus?): String {
    val identity = backendVersion(helloVersion, status)?.let { "Kemiri $it" } ?: "Kemiri"
    val update = status?.updates?.takeIf(::visibleReleaseUpdate)?.available
    return if (update != null) "$identity → ${versionLabel(update.version)} available" else identity
}

/** The footer's compact version; an available update keeps its full announcement. */
fun shortKemiriVersionLabel(label: String): String =
    if (label.contains(" available")) label else label.removePrefix("Kemiri ").ifEmpty { label }
