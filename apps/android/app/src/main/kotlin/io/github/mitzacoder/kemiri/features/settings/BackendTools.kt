package io.github.mitzacoder.kemiri.features.settings

import android.Manifest
import android.app.Activity
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext

/** ZXing's CaptureActivity is optional until the integration build adds zxing-android-embedded. */
@Composable
fun ConnectScanner(onResult: (String) -> Unit) {
    val context = LocalContext.current
    var message by remember { mutableStateOf<String?>(null) }
    val scan = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK) result.data?.getStringExtra("SCAN_RESULT")?.let(onResult)
        else message = "Scan cancelled. You can paste a link below."
    }
    fun launchScanner() {
        runCatching {
            val activity = Class.forName("com.journeyapps.barcodescanner.CaptureActivity")
            scan.launch(Intent(context, activity).putExtra("SCAN_FORMATS", "QR_CODE").putExtra("BEEP_ENABLED", false).putExtra("PROMPT_MESSAGE", "Scan a Kemiri QR code"))
        }.onFailure { message = "QR scanner unavailable in this build. Paste a link below." }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) launchScanner() else message = "Camera permission denied. Paste a link instead; no camera is required."
    }
    TextButton(onClick = { permission.launch(Manifest.permission.CAMERA) }) { Text("Scan QR code") }
    message?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
}
