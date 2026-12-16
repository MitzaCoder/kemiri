package io.github.mitzacoder.kemiri.features.notifications

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.protocol.NotificationAlert

/** These notices have no task or settings section containing the original report. */
internal val InAppAlert.opensDetails get() = alert.kind == "model_catalog_drift" ||
    (alert.kind == "deploy_problem" && alert.projectId != null && alert.taskId == null)

@Composable
internal fun AlertDetailsDialog(alert: NotificationAlert, computer: String?, openProject: () -> Unit, dismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(alert.title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                computer?.let { Text(it, style = MaterialTheme.typography.labelLarge) }
                if (alert.kind == "model_catalog_drift") {
                    Text("Kemiri hasn’t changed any chat settings.")
                    for (group in alert.modelChanges.orEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(group.heading, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
                            group.models.forEach { Text(it, style = MaterialTheme.typography.bodyMedium) }
                            Text(group.impact, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    if (alert.modelChanges.isNullOrEmpty()) {
                        Text(alert.body)
                        Text("This older alert saved only a preview. Check the latest model alert for details.")
                    }
                } else Text(alert.body)
            }
        },
        confirmButton = { TextButton(onClick = dismiss) { Text("Close") } },
        dismissButton = { if (alert.kind == "deploy_problem") TextButton(onClick = openProject) { Text("Open project") } },
    )
}
