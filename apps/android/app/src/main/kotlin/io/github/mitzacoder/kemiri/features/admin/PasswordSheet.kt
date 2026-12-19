package io.github.mitzacoder.kemiri.features.admin

import android.text.InputType
import android.text.method.PasswordTransformationMethod
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.*
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.mitzacoder.kemiri.data.sealPassword
import io.github.mitzacoder.kemiri.protocol.AdminBeginResponse
import io.github.mitzacoder.kemiri.protocol.AdminRequest
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import java.nio.CharBuffer

// No Compose String state, saved hierarchy, drafts or autofill. Android and the IME own their internal copies.
private fun EditText.wipe() {
    text.clear()
}

private fun EditText.takeBytes(): ByteArray = try {
    val encoded = Charsets.UTF_8.encode(CharBuffer.wrap(text))
    try { ByteArray(encoded.remaining()).also { encoded.get(it) } }
    finally { encoded.clear(); while (encoded.hasRemaining()) encoded.put(0) }
} finally { wipe() }

@Composable
internal fun PasswordSheet(r: AdminRequest, project: String, challenge: AdminBeginResponse,
    privateOutput: Boolean, change: (Boolean) -> Unit, close: () -> Unit, submit: (String) -> Unit) {
    Dialog(onDismissRequest = close, properties = DialogProperties(
        securePolicy = SecureFlagPolicy.SecureOn, usePlatformDefaultWidth = false, decorFitsSystemWindows = false,
    )) {
        val colors = Jarvis.colors
        val context = LocalContext.current
        val field = remember(challenge) {
            EditText(context).apply {
                isSingleLine = true
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or EditorInfo.IME_ACTION_DONE
                importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
                importantForContentCapture = View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
                isSaveEnabled = false
                isSaveFromParentEnabled = false
                filterTouchesWhenObscured = true
                setTextColor(colors.fg.toArgb())
                contentDescription = "Administrator password"
            }
        }
        DisposableEffect(field) { onDispose { field.wipe() } }
        LifecycleResumeEffect(field) { onPauseOrDispose { field.wipe(); close() } }
        var visible by remember { mutableStateOf(false) }
        var error by remember { mutableStateOf("") }
        Box(Modifier.fillMaxSize().safeDrawingPadding().imePadding(), contentAlignment = Alignment.BottomCenter) {
            Surface(Modifier.widthIn(max = 480.dp).fillMaxWidth(), color = colors.surface,
                shape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp)) {
                Column(Modifier.verticalScroll(rememberScrollState()).padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Run as administrator", style = MaterialTheme.typography.titleMedium, color = colors.fg)
                    AdminNote("On ${challenge.computer} as root. Asked by ${r.agent} · $project.")
                    CommandDetails(r)
                    AdminNote("Root can change anything on this computer.", true)
                    SharingChoice(privateOutput, change)
                    Text("Password for ${challenge.user} on ${challenge.computer}", style = MaterialTheme.typography.labelLarge, color = colors.fg)
                    Surface(shape = RoundedCornerShape(10.dp), color = colors.bg) {
                        AndroidView(factory = { field }, modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp))
                    }
                    if (error.isNotEmpty()) AdminNote(error, true)
                    TextButton(onClick = {
                        visible = !visible
                        field.transformationMethod = if (visible) null else PasswordTransformationMethod.getInstance()
                        field.setSelection(field.length())
                    }) { Text(if (visible) "Hide password" else "Show password") }
                    AdminNote("Sealed for sudo on ${challenge.computer}. Not saved or sent to the agent.")
                    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                        OutlinedButton(onClick = close) { Text("Cancel") }
                        Button(onClick = {
                            val envelope = try { challenge.sealPassword(field.takeBytes()) }
                            catch (_: IllegalArgumentException) { error = "Enter 1–254 bytes without line breaks or NUL."; return@Button }
                            catch (_: Exception) { error = "Cannot seal password. Cancel and review again."; return@Button }
                            submit(envelope)
                        }) { Text("Run command") }
                    }
                }
            }
        }
    }
}
