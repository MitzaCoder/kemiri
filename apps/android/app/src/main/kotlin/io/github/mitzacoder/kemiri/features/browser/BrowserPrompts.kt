package io.github.mitzacoder.kemiri.features.browser

import io.github.mitzacoder.kemiri.features.chat.readAtMost
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.ui.text.input.*
import androidx.compose.ui.focus.*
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
internal fun BrowserDownloads(tab: BrowserTab, holder: String, client: HarnessClient, act: (suspend () -> Unit) -> Unit) {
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
        Row(Modifier.padding(horizontal = 12.dp),verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            val state = when {
                download.reason == "tooLarge" -> "Too large · 16 MB limit"
                download.state == "failed" -> "Failed"
                download.state == "ready" -> "Ready"
                else -> "${download.received} / ${download.total ?: "?"} bytes"
            }
            Text("${download.name} · $state", Modifier.weight(1f), maxLines = 2)
            if (download.state == "ready") TextButton({ save.launch(download.name) }) { Text("Save") }
            TextButton({ act { client.request(request(true)) } }) { Text(when (download.state) { "failed" -> "Dismiss"; "ready" -> "Discard"; else -> "Cancel" }) }
        }
    } }
}
@Composable
internal fun BrowserPrompts(tab: BrowserTab, holder: String, client: HarnessClient, act: (suspend () -> Unit) -> Unit, inline: Boolean = false) {
    val resolver = LocalContext.current.contentResolver
    val id = tab.tabId
    if (!inline) BrowserDownloads(tab,holder,client,act)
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
        var selected by remember { mutableStateOf<List<Triple<Uri,String,Long>>>(emptyList()) }
        var problem by remember { mutableStateOf<String?>(null) }
        val choose = rememberLauncherForActivityResult(OpenMultipleDocuments()) { uris ->
            if (prompt is BrowserStandInFile) act {
                selected = emptyList()
                if (uris.size > if (prompt.multiple) 20 else 1) { problem = "Too many files"; return@act }
                val metadata = withContext(Dispatchers.IO) {
                    uris.map { uri ->
                        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE),null,null,null)?.use {
                            check(it.moveToFirst())
                            Triple(uri,it.getString(0) ?: "file",it.getLong(1))
                        } ?: Triple(uri,"file",0L)
                    }
                }
                if (metadata.sumOf { it.third } > 16 * 1024 * 1024) problem = "Too large · 16 MB limit"
                else { problem = null; selected = metadata }
            }
        }
        fun upload() {
            if (prompt is BrowserStandInFile) act {
                val uris = selected.map { it.first }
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
        val dialog = prompt as? BrowserStandInDialog
        val alert = dialog?.dialogType == "alert"
        val unload = dialog?.dialogType == "beforeunload"
        val origin = when (prompt) {
            is BrowserStandInAuth -> prompt.origin
            is BrowserStandInFile -> prompt.origin
            is BrowserStandInDialog -> prompt.origin
            is BrowserStandInSelect -> prompt.origin
            is BrowserStandInDatalist -> prompt.origin
            is BrowserStandInPicker -> prompt.origin
            else -> null
        }
        val body: @Composable () -> Unit = {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(12.dp)) {
                Text(origin ?: tab.page?.origin ?: tab.host,style = MaterialTheme.typography.titleMedium)
                problem?.let { Text(it,color = MaterialTheme.colorScheme.error) }
                when (prompt) {
                    is BrowserStandInDialog -> {
                        Text(prompt.message)
                        if (prompt.dialogType == "prompt") {
                            val focus = remember { FocusRequester() }
                            var draft by remember { mutableStateOf(TextFieldValue(value,androidx.compose.ui.text.TextRange(0,value.length))) }
                            OutlinedTextField(draft, { draft = it; value = it.text },Modifier.focusRequester(focus),singleLine = true,
                                keyboardActions = KeyboardActions(onDone = { respond(true) }))
                            LaunchedEffect(Unit) { focus.requestFocus() }
                        }
                    }
                    is BrowserStandInAuth -> {
                        Text((if (prompt.proxy) "Proxy sign-in: " else "Sign in to ") + prompt.origin)
                        OutlinedTextField(value, { value = it }, label = { Text("Username") })
                        OutlinedTextField(password, { password = it }, label = { Text("Password") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),visualTransformation = PasswordVisualTransformation())
                    }
                    is BrowserStandInFile -> {
                        Text(if (prompt.multiple) "Choose up to 20 files, 16 MB total." else "Choose one file up to 16 MB.")
                        selected.forEach { Text("${it.second} · ${it.third} bytes") }
                    }
                    is BrowserStandInPicker -> OutlinedTextField(value, { value = it }, label = { Text(prompt.label ?: prompt.input) },
                        supportingText = { Text(when (prompt.input) {
                            "date" -> "YYYY-MM-DD"; "datetime-local" -> "YYYY-MM-DDTHH:MM"; "month" -> "YYYY-MM"
                            "week" -> "YYYY-Www"; "color" -> "#RRGGBB"; else -> "HH:MM"
                        }) })
                    is BrowserStandInSelect -> {
                        prompt.label?.let { Text(it) }
                        prompt.options.forEachIndexed { index,option ->
                        if (prompt.options.getOrNull(index-1)?.group != option.group) option.group?.let { Text(it) }
                        TextButton({ respond(true, option.value) }, enabled = option.disabled != true) {
                            Text((if (option.value == prompt.selected) "✓ " else "") + option.label)
                        }
                    }
                    }
                    is BrowserStandInDatalist -> prompt.options.forEach { option ->
                        TextButton({ respond(true, option.value) }) { Text(option.label ?: option.value) }
                    }
                    else -> Text("This prompt needs a newer app.")
                }
                Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!alert) TextButton({ respond(false) }) { Text(if (unload) "Stay" else "Cancel") }
                    when (prompt) {
                        is BrowserStandInFile -> {
                            Button({ choose.launch(arrayOf("*/*")) }) { Text("Choose files") }
                            if (selected.isNotEmpty()) Button({ upload() }) { Text("Upload") }
                        }
                        is BrowserStandInSelect, is BrowserStandInDatalist -> Unit
                        is BrowserStandInPicker -> {
                            TextButton({ respond(true,"") }) { Text("Clear") }
                            Button({
                                val valid = runCatching {
                                    if (prompt.input == "date") java.time.LocalDate.parse(value)
                                    require(prompt.min.isNullOrEmpty() || value >= prompt.min)
                                    require(prompt.max.isNullOrEmpty() || value <= prompt.max)
                                }.isSuccess
                                if (valid) respond(true) else problem = "Enter a valid ${prompt.input}."
                            }) { Text("Set") }
                        }
                        else -> Button({ respond(true) }) { Text(if (unload) "Leave" else if (prompt is BrowserStandInAuth) "Sign in" else "OK") }
                    }
                }
            }
        }
        if (inline) {
            BackHandler { respond(alert) }
            body()
        } else AlertDialog(onDismissRequest = { respond(alert) },text = body,confirmButton = {})
    }
}
