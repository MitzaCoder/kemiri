package io.github.mitzacoder.kemiri.features.status

import io.github.mitzacoder.kemiri.data.collectSettings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.BackendSession
import io.github.mitzacoder.kemiri.data.HarnessFeature
import io.github.mitzacoder.kemiri.data.HarnessRepository
import io.github.mitzacoder.kemiri.features.settings.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.ServerStatus
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** A shared foreground clock for coarse relative-time labels. */
@Composable
fun rememberNow(periodMs: Long = 30_000): Long = io.github.mitzacoder.kemiri.ui.rememberAppTime(periodMs)

/** A tinted notice: the web's `Banner` in its error, warning and plain tones. */
@Composable
fun ToneBanner(tone: BannerTone?, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val color = when (tone) { BannerTone.Error -> Jarvis.colors.danger; BannerTone.Warning -> Jarvis.colors.warning; null -> Jarvis.colors.fgMuted }
    Surface(modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp), color = color.copy(alpha = .10f), border = BorderStroke(1.dp, color.copy(alpha = .35f))) {
        CompositionLocalProvider(LocalContentColor provides Jarvis.colors.fg) {
            Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp), content = content)
        }
    }
}

/**
 * The release a backend runs. `compact` (the chat header and its menu) shows the short commit and "deployed 5 min ago";
 * the full line (Backends) adds the commit's description. A tap shows the whole release: name, commit, description,
 * deploy time. A backend that runs from a checkout shows "Checkout"; nothing is drawn before the status is known.
 */
@Composable
fun ReleaseLine(status: ServerStatus?, compact: Boolean, modifier: Modifier = Modifier) {
    if (status == null) return
    val release = status.release
    var details by remember { mutableStateOf(false) }
    val muted = Jarvis.colors.fgMuted
    if (release == null) {
        ReleaseChip("Checkout", null, modifier.semantics { contentDescription = "Checkout: this server runs from a checkout, not from a deployed release." }) { details = true }
        if (details) AlertDialog(onDismissRequest = { details = false }, confirmButton = { TextButton(onClick = { details = false }) { Text("Close") } },
            title = { Text("Checkout") }, text = { Text("This server runs from a checkout, not from a deployed release.") })
        return
    }
    val view = releaseView(release, rememberNow(), status.deploy)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            ReleaseChip(view.commit, StatusGlyphs.GitCommit, Modifier.semantics { contentDescription = "Release ${view.commit}, deployed ${view.`when`}. Show details" }) { details = true }
            if (!compact) Text(view.description, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("deployed ${view.`when`}", style = MaterialTheme.typography.labelSmall, color = muted, maxLines = 1, softWrap = false)
        }
        if (!compact) view.unchanged?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
    }
    if (details) AlertDialog(onDismissRequest = { details = false }, confirmButton = { TextButton(onClick = { details = false }) { Text("Close") } },
        title = { Text("Release ${view.commit}") },
        text = { Text(view.title + (view.unchanged?.let { "\n$it" } ?: ""), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall) })
}

@Composable
private fun ReleaseChip(label: String, icon: LucideIcon?, modifier: Modifier, onClick: () -> Unit) {
    Surface(onClick = onClick, modifier = modifier.heightIn(min = 24.dp), shape = RoundedCornerShape(6.dp), color = Color.Transparent,
        border = BorderStroke(1.dp, Jarvis.colors.border), contentColor = Jarvis.colors.fgMuted) {
        Row(Modifier.padding(horizontal = 6.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            icon?.let { LucideGlyph(it, size = 12.dp) }
            Text(label, style = MaterialTheme.typography.labelSmall, fontFamily = if (icon != null) FontFamily.Monospace else null)
        }
    }
}

/** A backend's machine in one line: free and total space per filesystem, amber when tight, red when low with a warning. */
@Composable
fun MachineLine(status: ServerStatus?, modifier: Modifier = Modifier) {
    val disks = serverDisks(status).map(::diskView)
    if (disks.isEmpty()) return
    val colors = Jarvis.colors
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(2.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                LucideGlyph(StatusGlyphs.HardDrive, size = 14.dp, tint = colors.fg)
                Text("Machine", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Medium)
            }
            disks.forEachIndexed { index, disk ->
                if (index > 0) Text("·", style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
                val color = when (disk.level) { DiskLevel.Low -> colors.danger; DiskLevel.Tight -> colors.warning; DiskLevel.Ok -> colors.fgMuted }
                Text("${disk.label} ${disk.text}", Modifier.semantics { contentDescription = "${disk.label} ${disk.text}, ${disk.title}" },
                    style = MaterialTheme.typography.labelSmall, color = color)
            }
        }
        diskWarning(status)?.let { Text("$it Clean up finished workspaces in each project's settings.", style = MaterialTheme.typography.labelSmall, color = colors.danger) }
    }
}

/**
 * The banner for a deploy that needs attention (failed, rolled back, or a release other than the one deployed),
 * dismissible per attempt on this device so the next deploy shows again.
 */
@Composable
fun DeployBanner(repository: HarnessRepository, backend: BackendSession, modifier: Modifier = Modifier) {
    val status by backend.serverStatus.status.collectAsStateWithLifecycle()
    val dismissedDeploys by repository.collectSettings { it.dismissedDeploys }
    val problem = deployProblem(status) ?: return
    if (isDeployDismissed(dismissedDeploys, problem.deploy)) return
    val view = deployBanner(problem, rememberNow())
    val scope = rememberCoroutineScope()
    ToneBanner(view.tone, modifier) {
        Row(verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("${view.title}: ${view.commit} ${view.description}", style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                Text(view.detail, style = MaterialTheme.typography.bodySmall)
                Text(view.note, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
                Text(view.`when`, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgSubtle)
            }
            IconButton(onClick = { scope.launch { repository.dismissDeploy(problem.deploy) } }) {
                LucideGlyph(Lucide.X, size = 16.dp, contentDescription = "Dismiss this deploy message until the next deploy")
            }
        }
    }
}

/** The entire strip opens Storage when available. Only a healthy status can clear it. */
@Composable
private fun DiskWarningStrip(backend: BackendSession, openStorage: (() -> Unit)?) {
    val status by backend.serverStatus.status.collectAsStateWithLifecycle()
    val label = diskStripLabel(status) ?: return
    val colors = Jarvis.colors
    val storageAction = if (openStorage != null) Modifier.clickable(role = Role.Button, onClickLabel = "Open storage", onClick = openStorage) else Modifier
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp), color = colors.warning.copy(alpha = .10f),
        border = BorderStroke(1.dp, colors.warning.copy(alpha = .35f))) {
        Row(Modifier.fillMaxWidth().heightIn(min = 38.dp).then(storageAction)
            .semantics { diskWarning(status)?.let { contentDescription = it } }.padding(horizontal = 12.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            LucideGlyph(Lucide.CircleAlert, size = 16.dp, tint = colors.warning)
            Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = colors.fg,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (openStorage != null) Text("View storage", style = MaterialTheme.typography.labelMedium, color = colors.link,
                fontWeight = FontWeight.SemiBold, maxLines = 1)
        }
    }
}

/**
 * The chat's server banners above the composer: the deploy banner and the low-disk warning, and the five-minute re-read
 * of `server.status` while the chat is open (a disk fills without a push).
 */
@Composable
fun ChatServerBanners(context: ProjectScreenContext, modifier: Modifier = Modifier) {
    val backend = context.backend
    val connection by backend.client.state.collectAsStateWithLifecycle()
    val hasStatus = connection.supports(SERVER_STATUS_FEATURE)
    if (hasStatus) LaunchedEffect(backend) { while (true) { delay(SERVER_STATUS_REFRESH_MS); backend.serverStatus.refresh() } }
    val storage = when {
        connection.supports(HarnessFeature.STORAGE_SUMMARY) -> Destination.Settings(computerPage(backend.config.key, ComputerSection.Storage))
        connection.supports(HarnessFeature.STORAGE) -> Destination.ProjectSettings(context.route, ProjectSection.Advanced, advancedGroup = AdvancedGroup.Storage)
        else -> null
    }
    Column(modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        io.github.mitzacoder.kemiri.features.usage.UsagePauseBanners(context)
        if (hasStatus) {
            DeployBanner(context.repository, backend)
            DiskWarningStrip(backend, storage?.let { { context.navigate(it) } })
        }
    }
}
