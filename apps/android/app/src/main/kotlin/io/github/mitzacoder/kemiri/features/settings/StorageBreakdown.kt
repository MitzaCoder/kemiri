package io.github.mitzacoder.kemiri.features.settings

import io.github.mitzacoder.kemiri.protocol.*
import java.util.Locale

/** Binary units throughout, including free disk space. */
internal fun diskSize(bytes: Long): String {
    val units = listOf("B", "KiB", "MiB", "GiB", "TiB", "PiB")
    var size = bytes.toDouble()
    var unit = 0
    while (size >= 1024 && unit < units.lastIndex) { size /= 1024; unit++ }
    return String.format(Locale.ROOT, if (unit > 0 && size < 100) "%.1f %s" else "%.0f %s", size, units[unit])
}

// Match the web's stable colors even when the size order changes. Ignored folders are part of Workspaces.
internal enum class StorageKind(val label: String, val hint: String, val color: Long, val bytes: (StorageTotals) -> Long) {
    Workspaces("Workspaces", "Working copies for workers and background jobs.", 0xff6662ff, StorageTotals::workspaceBytes),
    Conversations("Conversations", "Chats and transcripts. Never removed automatically.", 0xff16b7c8, StorageTotals::conversationBytes),
    Temporary("Temporary files", "Editable artifact copies and worker browser files.", 0xffe9b000, StorageTotals::temporaryBytes),
    Artifacts("Artifacts", "Saved files and retained versions. Artifacts stay until deleted.", 0xffd94ae5, StorageTotals::artifactBytes),
    Backups("Upgrade backups", "Safety copies made before conversation store upgrades.", 0xffff8b38, StorageTotals::upgradeCopyBytes),
    Tools("Agent tools and profiles", "Browser tools, agent installations and private profiles.", 0xff9187b7, StorageTotals::agentToolBytes),
    Releases("Releases", "Installed versions of the backend.", 0xff4d91ed, StorageTotals::releaseBytes),
    Attachments("Attachments", "Files attached to conversations and drafts.", 0xff42b584, StorageTotals::attachmentBytes),
    Requests("Request logs", "Records of model requests and usage.", 0xffe56379, StorageTotals::requestLogBytes),
    Other("Other data", "Settings, memory and other Kemiri files.", 0xff9698a5, StorageTotals::otherBytes),
}

internal fun storageKinds(totals: StorageTotals) =
    StorageKind.entries.filter { it.bytes(totals) > 0 }.sortedByDescending { it.bytes(totals) }

internal data class ProjectShare(val projectId: String?, val name: String, val bytes: Long)

/** Shared files can also contribute to a mixed category, such as temporary files. */
internal fun projectShares(summary: StorageSummary, kind: StorageKind? = null): List<ProjectShare> {
    val bytes = kind?.bytes ?: StorageTotals::totalBytes
    val rows = summary.projects.map { ProjectShare(it.projectId, it.name, bytes(it.totals)) }
    val shared = bytes(summary.totals) - rows.sumOf { it.bytes }
    return (rows + ProjectShare(null, "Shared on this computer", shared)).filter { it.bytes > 0 }.sortedByDescending { it.bytes }
}

internal data class DiskGauge(val total: Long, val free: Long, val other: Long?)

internal fun diskGauge(summary: StorageSummary, used: Long): DiskGauge? {
    val total = summary.diskTotalBytes?.takeIf { it > 0 } ?: return null
    val free = summary.diskFreeBytes ?: return null
    // Measurements can span multiple disks. Omit the proportions if they wouldn't fit.
    return DiskGauge(total, free, (total - free - used).takeIf { it >= 0 })
}

internal fun WorkspaceUsage.cleanupNote() = when {
    state == "running" -> "Running"
    keepReason != null -> "Kept: $keepReason"
    id.startsWith("thread:") -> "Kept until archived"
    else -> "No recent cleanup decision"
}
