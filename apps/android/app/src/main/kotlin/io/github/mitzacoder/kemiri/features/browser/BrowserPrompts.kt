package io.github.mitzacoder.kemiri.features.browser

import io.github.mitzacoder.kemiri.features.chat.readAtMost
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun BrowserPrompts(tab: BrowserTab, holder: String, client: HarnessClient, act: (suspend () -> Unit) -> Unit) {
    val resolver = LocalContext.current.contentResolver
    val id = tab.tabId
    tab.downloads.orEmpty().forEach { download -> key(download.id) {
        fun request(discard: Boolean) = BrowserDownloadRequest(tabId = id, holder = holder, downloadId = download.id, discard = discard)
        val save = rememberLauncherForActivityResult(CreateDocument("application/octet-stream")) { uri ->
            if (uri != null) act {
                val result = client.request(request(false))
                withContext(Dispatchers.IO) {
                    checkNotNull(resolver.openOutputStream(uri)).use { it.write(Base64.decode(result.data, Base64.DEFAULT)) }
                }
            }
        }
        Row {
            Text("${download.name} · ${download.state}", Modifier.weight(1f), maxLines = 2)
            if (download.state == "ready") TextButton({ save.launch(download.name) }) { Text("Save") }
            TextButton({ act { client.request(request(true)) } }) { Text("Discard") }
        }
    } }
    val prompt = tab.standIn ?: return
    key(prompt) {
        var value by remember { mutableStateOf(when (prompt) {
            is BrowserStandInDialog -> prompt.defaultPrompt.orEmpty()
            is BrowserStandInPicker -> prompt.value
            else -> ""
        }) }
        var password by remember { mutableStateOf("") }
        fun respond(accept: Boolean, choice: String = value) = act {
            when (prompt) {
                is BrowserStandInAuth -> client.request(BrowserAuthAnswerRequest(tabId = id, holder = holder, standIn = prompt.id,
                    username = choice.takeIf { accept }, password = password.takeIf { accept }, cancel = !accept))
                is BrowserStandInDialog -> client.request(BrowserDialogAnswerRequest(tabId = id, holder = holder, standIn = prompt.id,
                    accept = accept, text = choice.takeIf { accept }))
                is BrowserStandInFile -> client.request(BrowserUploadRequest(tabId = id, holder = holder, standIn = prompt.id, cancel = true))
                else -> {
                    val number = when (prompt) {
                        is BrowserStandInDatalist -> prompt.id
                        is BrowserStandInPicker -> prompt.id
                        is BrowserStandInSelect -> prompt.id
                        else -> return@act
                    }
                    client.request(BrowserStandInAnswerRequest(tabId = id, holder = holder, standIn = number, value = choice.takeIf { accept }, cancel = !accept))
                }
            }
        }
        val choose = rememberLauncherForActivityResult(OpenMultipleDocuments()) { uris ->
            if (uris.isEmpty()) respond(false) else if (prompt is BrowserStandInFile) act {
                val files = withContext(Dispatchers.IO) {
                    require(uris.size <= if (prompt.multiple) 20 else 1)
                    var left = 16 * 1024 * 1024
                    uris.map { uri ->
                        val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                            if (it.moveToFirst()) it.getString(0) else null
                        } ?: "file"
                        val data = checkNotNull(resolver.openInputStream(uri)).use { it.readAtMost(left + 1) }
                        left -= data.size
                        require(left >= 0)
                        BrowserUploadRequestFilesItem(name, Base64.encodeToString(data, Base64.NO_WRAP))
                    }
                }
                client.request(BrowserUploadRequest(tabId = id, holder = holder, standIn = prompt.id, files = files))
            }
        }
        AlertDialog(onDismissRequest = { respond(false) }, title = { Text(tab.popup?.host ?: tab.host) }, text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                when (prompt) {
                    is BrowserStandInDialog -> {
                        Text(prompt.message)
                        if (prompt.dialogType == "prompt") OutlinedTextField(value, { value = it })
                    }
                    is BrowserStandInAuth -> {
                        Text((if (prompt.proxy) "Proxy sign-in: " else "Sign in to ") + prompt.origin)
                        OutlinedTextField(value, { value = it }, label = { Text("Username") })
                        OutlinedTextField(password, { password = it }, label = { Text("Password") }, visualTransformation = PasswordVisualTransformation())
                    }
                    is BrowserStandInFile -> Text(if (prompt.multiple) "Choose up to 20 files, 16 MB total." else "Choose one file up to 16 MB.")
                    is BrowserStandInPicker -> OutlinedTextField(value, { value = it }, label = { Text(prompt.label ?: prompt.input) },
                        supportingText = { Text(when (prompt.input) {
                            "date" -> "YYYY-MM-DD"; "datetime-local" -> "YYYY-MM-DDTHH:MM"; "month" -> "YYYY-MM"
                            "week" -> "YYYY-Www"; "color" -> "#RRGGBB"; else -> "HH:MM"
                        }) })
                    is BrowserStandInSelect -> prompt.options.forEach { option ->
                        TextButton({ respond(true, option.value) }, enabled = option.disabled != true) {
                            Text((if (option.value == prompt.selected) "✓ " else "") + option.label)
                        }
                    }
                    is BrowserStandInDatalist -> prompt.options.forEach { option ->
                        TextButton({ respond(true, option.value) }) { Text(option.label ?: option.value) }
                    }
                    else -> Text("This prompt needs a newer app.")
                }
            }
        }, confirmButton = {
            when (prompt) {
                is BrowserStandInFile -> Button({ choose.launch(arrayOf("*/*")) }) { Text("Choose") }
                is BrowserStandInSelect, is BrowserStandInDatalist -> Unit
                else -> Button({ respond(true) }) { Text("OK") }
            }
        }, dismissButton = { TextButton({ respond(false) }) { Text("Cancel") } })
    }
}
