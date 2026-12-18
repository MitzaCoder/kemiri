package io.github.mitzacoder.kemiri.features.settings

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.chat.speechLanguageLabel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.*

@Composable
internal fun DictationSettings(repository: HarnessRepository, sessions: List<BackendSession>) {
    val selected by repository.collectSettings { it.speechComputerUrl }
    val scope = rememberCoroutineScope()
    SettingsGroup(title = "Dictation", description = "Choose where this device sends audio for all projects.") {
        SettingsRow("Speech server") {
            Combobox(listOf(ComboOption("", "Each project’s computer")) + sessions.map {
                ComboOption(it.config.url, it.config.name, it.config.url)
            }, selected.orEmpty(), { scope.launch { repository.setSpeechComputer(it.ifEmpty { null }) } },
                "Speech server", placeholder = "Computer removed · choose another")
        }
        sessions.filter { selected == null || it.config.url == selected }.forEach { session ->
            key(session.client) { EngineSettings(session) }
        }
    }
}

@Composable
private fun EngineSettings(session: BackendSession) {
    val client = session.client
    val name = session.config.name
    val models by session.models.collectAsStateWithLifecycle()
    val catalog by session.modelCatalog.collectAsStateWithLifecycle()
    val providers = catalog?.providers.orEmpty()
    val options = remember(models, providers) {
        listOf(ComboOption("", "Local model on speech server")) + modelOptions(nonWorkerModels(models), providers)
    }
    val connection by client.state.collectAsStateWithLifecycle()
    var refresh by remember { mutableIntStateOf(0) }
    var status by remember { mutableStateOf("Checking…") }
    var url by remember { mutableStateOf("http://127.0.0.1:8080/inference") }
    var model by remember { mutableStateOf("whisper") }
    var json by remember { mutableStateOf(false) }
    var auto by remember { mutableStateOf(true) }
    var languages by remember { mutableStateOf(emptyList<String>()) }
    var languageOptions by remember { mutableStateOf(emptyList<String>()) }
    var tidy by remember { mutableStateOf(false) }
    var tidyProvider by remember { mutableStateOf("") }
    var tidyModel by remember { mutableStateOf("") }
    var tidySeconds by remember { mutableStateOf("4") }
    val validSeconds = tidySeconds.toIntOrNull() in 1..10
    var editing by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    suspend fun checkEngine(save: Boolean) {
        busy = true
        try {
            val result = client.transcription(settings = if (!save) null else buildJsonObject {
                put("url", url.trim()); put("model", model.trim())
                if (languages.size >= 2) putJsonArray("autoLanguages") { languages.forEach { add(it) } }
                put("tidy", tidy); put("tidyProvider", tidyProvider); if (tidyModel.isNotBlank()) put("tidyModel", tidyModel.trim())
                put("tidySecondsPer100Words", tidySeconds.toIntOrNull()?.takeIf { validSeconds } ?: 4)
                put("responseFormat", if (json) "json" else "verbose_json"); put("autoOnly", auto)
            })
            languages = result["engine"]?.jsonObject?.get("autoLanguages")?.jsonArray.orEmpty().map { it.jsonPrimitive.content }
            languageOptions = (result["languageOptions"]?.jsonArray.orEmpty().map { it.jsonPrimitive.content } + languages).distinct()
            result["engine"]?.jsonObject?.let {
                url = it.getValue("url").jsonPrimitive.content
                model = it.getValue("model").jsonPrimitive.content
                tidy = it["tidy"] == JsonPrimitive(true)
                tidyProvider = it["tidyProvider"]?.jsonPrimitive?.content.orEmpty()
                tidyModel = it["tidyModel"]?.jsonPrimitive?.content.orEmpty()
                tidySeconds = it["tidySecondsPer100Words"]?.jsonPrimitive?.content ?: "4"
                json = it["responseFormat"] == JsonPrimitive("json")
                auto = it["autoOnly"] == JsonPrimitive(true)
            }
            editing = false
            status = (if (save) "Saved. " else "") + when ((result["reason"] ?: result["lastError"])?.jsonPrimitive?.content) {
                "not_configured" -> "No speech engine configured."
                "invalid_configuration" -> "Invalid engine configuration. Check URL and model."
                "engine_offline" -> "Engine unreachable. Check the port and start the server."
                "engine_not_found" -> "Last request: endpoint or model not found."
                "engine_timeout" -> "Last request timed out."
                "engine_failed" -> "Last request failed. Check the model and endpoint."
                else -> "Engine reachable · $model"
            }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            status = when ((e as? ClientException)?.code) {
                "http_400" -> "Invalid settings. Use http://127.0.0.1 and a model name."
                "http_404" -> "Speech service not found. Update Kemiri."
                "auth_required", "http_401", "http_403" -> "Pair this device with $name."
                else -> "Cannot reach speech service. Check connection and sign-in."
            }
        } finally { busy = false }
    }
    LaunchedEffect(connection.status, refresh) {
        if (connection.status == ConnectionStatus.Ready) checkEngine(false)
        else status = "Computer offline or not paired."
    }
    SettingsRow(name, hint = status, control = RowControl.Full) {
        if (editing) {
            Text("Changes affect all devices using this computer.", style = MaterialTheme.typography.bodySmall)
            OutlinedTextField(url, { url = it }, label = { Text("Local engine URL") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(model, { model = it }, label = { Text("Model") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Checkbox(json, { json = it }); Text("JSON instead of verbose JSON")
            }
            Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Checkbox(auto, { auto = it }); Text("Automatic language only")
            }
            if (auto) {
                Text("Auto-only engines cannot limit detection to selected languages.", style = MaterialTheme.typography.bodySmall)
            } else {
                Text("Dictation languages", style = MaterialTheme.typography.titleSmall)
                Text(if (json) "JSON cannot limit Auto. Choose at least two languages for the recording menu only."
                    else "Choose at least two languages. Auto will use only these. More languages can slow down retries.",
                    style = MaterialTheme.typography.bodySmall)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    languages.forEach { code ->
                        InputChip(selected = true, onClick = { languages = languages - code },
                            label = { Text("${speechLanguageLabel(code)} ×") })
                    }
                }
                val available = remember(languageOptions, languages) {
                    (languageOptions - languages.toSet()).map { ComboOption(it, speechLanguageLabel(it)) }.sortedBy { it.label }
                }
                Combobox(available, "", { languages = languages + it }, "Add language",
                    placeholder = "Add language…", searchPlaceholder = "Search languages…")
            }
            Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Checkbox(tidy, { tidy = it }); Text("Tidy dictation")
            }
            if (tidy) {
                Combobox(options, if (tidyProvider.isEmpty()) "" else modelKey(tidyProvider, tidyModel), { key ->
                    val entry = models.firstOrNull { modelKey(it) == key }
                    if (key.isEmpty() || entry != null) {
                        tidyProvider = entry?.provider.orEmpty()
                        tidyModel = entry?.modelId.orEmpty()
                    }
                }, "Cleanup model", placeholder = "Choose a cleanup model…", searchPlaceholder = "Search models or providers…")
                if (tidyProvider.isEmpty()) OutlinedTextField(tidyModel, { tidyModel = it }, label = { Text("Local cleanup model") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(tidySeconds, { tidySeconds = it },
                    label = { Text("Cleanup seconds per 100 words") },
                    supportingText = { Text("1–10 seconds, plus 2 seconds to start. Maximum 30 seconds total.") },
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Number),
                    isError = !validSeconds, singleLine = true, modifier = Modifier.fillMaxWidth())
            }
        }
        if (editing || tidyProvider.isNotEmpty()) Text(when {
            !tidy -> "Dictation cleanup is off."
            tidyProvider.isEmpty() -> "Text and audio stay on $name."
            else -> "Text goes to ${providerName(providers, tidyProvider)} · $tidyModel. Audio stays on $name."
        }, style = MaterialTheme.typography.bodySmall)
        Row {
            TextButton(onClick = { if (editing) scope.launch { checkEngine(true) } else editing = true }, enabled = !busy && (!editing || auto || languages.size >= 2) && (!editing || !tidy || validSeconds && (tidyProvider.isNotEmpty() || tidyModel.isNotBlank())) && connection.status == ConnectionStatus.Ready) {
                Text(if (editing) "Save engine" else "Configure engine")
            }
            TextButton(onClick = { editing = false; refresh++ }, enabled = !busy) { Text(if (editing) "Cancel" else "Check again") }
        }
    }
}
