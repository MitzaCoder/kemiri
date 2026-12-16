package io.github.mitzacoder.kemiri.features.settings

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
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
            key(session.client) { EngineSettings(session.client, session.config.name) }
        }
    }
}

@Composable
private fun EngineSettings(client: HarnessClient, name: String) {
    val connection by client.state.collectAsStateWithLifecycle()
    var refresh by remember { mutableIntStateOf(0) }
    var status by remember { mutableStateOf("Checking…") }
    var url by remember { mutableStateOf("http://127.0.0.1:8080/inference") }
    var model by remember { mutableStateOf("whisper") }
    var json by remember { mutableStateOf(true) }
    var auto by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    suspend fun checkEngine(save: Boolean) {
        busy = true
        try {
            val result = client.transcription(settings = if (!save) null else buildJsonObject {
                put("url", url.trim()); put("model", model.trim())
                put("responseFormat", if (json) "json" else "verbose_json"); put("autoOnly", auto)
            })
            result["engine"]?.jsonObject?.let {
                url = it.getValue("url").jsonPrimitive.content
                model = it.getValue("model").jsonPrimitive.content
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
        }
        Row {
            TextButton(onClick = { if (editing) scope.launch { checkEngine(true) } else editing = true }, enabled = !busy && connection.status == ConnectionStatus.Ready) {
                Text(if (editing) "Save engine" else "Configure engine")
            }
            TextButton(onClick = { editing = false; refresh++ }, enabled = !busy) { Text(if (editing) "Cancel" else "Check again") }
        }
    }
}
