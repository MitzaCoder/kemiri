package io.github.mitzacoder.kemiri.update

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.BuildConfig
import io.github.mitzacoder.kemiri.features.settings.ChipTone
import io.github.mitzacoder.kemiri.features.settings.GroupNote
import io.github.mitzacoder.kemiri.features.settings.SettingsGroup
import io.github.mitzacoder.kemiri.features.settings.SettingsRow
import io.github.mitzacoder.kemiri.features.settings.SettingsSwitch
import io.github.mitzacoder.kemiri.features.settings.StatusChip
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

internal fun describe(state: UpdateState): Pair<String, ChipTone> = when (state) {
    UpdateState.Idle -> "Not checked yet" to ChipTone.Muted
    UpdateState.Checking -> "Checking…" to ChipTone.Muted
    UpdateState.UpToDate -> "Up to date" to ChipTone.Ok
    is UpdateState.Found -> "Update available · ${state.offer.versionName} · ${state.offer.commit.take(7)}" to ChipTone.Info
    is UpdateState.Downloading -> "Downloading… ${if (state.offer.size > 0) (state.done * 100 / state.offer.size) else 0}%" to ChipTone.Info
    is UpdateState.Ready -> "Update ready · ${state.offer.commit.take(7)}" to ChipTone.Info
    is UpdateState.NeedsPermission -> "Update ready · needs your permission" to ChipTone.Warn
    is UpdateState.Installing -> "Installing…" to ChipTone.Info
    is UpdateState.NeedsConfirmation -> "Waiting for you to confirm the install" to ChipTone.Warn
    is UpdateState.Failed -> state.message to ChipTone.Err
}

@Composable
internal fun AppUpdateSettings(updater: AppUpdater) {
    val state by updater.state.collectAsStateWithLifecycle()
    val automatic by updater.automatic.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val (label, tone) = describe(state)
    var explain by remember { mutableStateOf(false) }
    SettingsGroup(title = "App updates") {
        SettingsRow(
            "Install updates automatically",
            hint = "Kemiri downloads a newer build from the computer it is paired with, checks it is signed by the same key, and installs it after you leave the app.",
            controlContent = { SettingsSwitch(automatic, updater::setAutomatic, "Install updates automatically") },
        )
        SettingsRow("Update status", hint = "Version ${BuildConfig.VERSION_NAME} · build ${BuildConfig.BUILD_COMMIT.take(7).ifEmpty { "unstamped" }}", controlContent = {
            StatusChip(label, tone)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                val busy = state is UpdateState.Checking || state is UpdateState.Downloading || state is UpdateState.Installing
                OutlinedButton(onClick = { scope.launch { updater.checkNow(manual = true) } }, enabled = !busy) { Text("Check now") }
                when (state) {
                    is UpdateState.Found, is UpdateState.Ready -> Button(onClick = updater::installNow) { Text("Install now") }
                    is UpdateState.NeedsPermission -> Button(onClick = { explain = true }) { Text("Allow installs") }
                    is UpdateState.NeedsConfirmation -> Button(onClick = updater::confirmNow) { Text("Confirm install") }
                    else -> Unit
                }
            }
        })
    }
    if (explain) AllowInstallsDialog(onDismiss = { explain = false })
}

/** Why Android asks, said once and calmly, before it shows its own page. */
@Composable
internal fun AllowInstallsDialog(onDismiss: () -> Unit) {
    val context = LocalContext.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Let Kemiri update itself") },
        text = {
            Text("Android asks you once to allow this app to install updates. Kemiri only installs a newer build of itself that its own computer offers and that is signed with this app's own key. Nothing else can be installed this way, and you can switch it off again in Android's settings.")
        },
        confirmButton = {
            TextButton(onClick = {
                onDismiss()
                context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }) { Text("Open Android settings") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Not now") } },
    )
}

/** A small banner that takes no focus, so typing and recording carry on undisturbed. */
@Composable
internal fun AppUpdateNotice(updater: AppUpdater) {
    val state by updater.state.collectAsStateWithLifecycle()
    val notice by updater.notice.collectAsStateWithLifecycle()
    val automatic by updater.automatic.collectAsStateWithLifecycle()
    var explain by remember { mutableStateOf(false) }
    var hiddenOffer by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(notice) { if (notice != null) { delay(8_000); updater.dismissNotice() } }
    val current = state
    val ready = (current as? UpdateState.Ready)?.offer ?: (current as? UpdateState.NeedsPermission)?.offer ?: (current as? UpdateState.NeedsConfirmation)?.offer
    LaunchedEffect(ready?.sha256, current is UpdateState.NeedsPermission) {
        if (ready != null && current is UpdateState.Ready) { delay(8_000); hiddenOffer = ready.sha256 }
    }
    val text: String? = notice ?: when {
        ready == null || hiddenOffer == ready.sha256 -> null
        current is UpdateState.NeedsPermission -> "Update ready. Allow installs to finish it."
        current is UpdateState.NeedsConfirmation -> "Update ready. One tap to finish installing."
        automatic -> "Update ready. It installs when you leave the app."
        else -> "Update ready."
    }
    if (text != null) {
        Box(Modifier.fillMaxSize().safeDrawingPadding().padding(start = 12.dp, end = 12.dp, top = 60.dp), contentAlignment = Alignment.TopCenter) {
            Surface(
                Modifier.widthIn(max = 480.dp).semantics { liveRegion = LiveRegionMode.Polite },
                shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh,
                border = BorderStroke(1.dp, Jarvis.colors.border), shadowElevation = 4.dp,
            ) {
                Row(Modifier.padding(start = 16.dp, end = 6.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(text, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyMedium)
                    when {
                        notice != null -> TextButton(onClick = updater::dismissNotice) { Text("OK") }
                        current is UpdateState.NeedsPermission -> TextButton(onClick = { explain = true }) { Text("Allow") }
                        current is UpdateState.NeedsConfirmation -> TextButton(onClick = updater::confirmNow) { Text("Confirm") }
                        !automatic && current is UpdateState.Ready -> TextButton(onClick = updater::installNow) { Text("Install") }
                        else -> TextButton(onClick = { hiddenOffer = ready?.sha256 }) { Text("OK") }
                    }
                }
            }
        }
    }
    if (explain) AllowInstallsDialog(onDismiss = { explain = false })
}
