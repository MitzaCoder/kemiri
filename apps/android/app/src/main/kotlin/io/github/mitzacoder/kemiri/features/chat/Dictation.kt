package io.github.mitzacoder.kemiri.features.chat

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.ClientException
import io.github.mitzacoder.kemiri.data.ConnectionStatus
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.ui.components.JarvisIconButton
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.*
import kotlinx.serialization.json.*

internal enum class SpeechPhase { Idle, Recording, Transcribing, Tidying, Failed, Changed, Notice }

internal fun speechInsertion(body: String, selection: TextRange, speech: String): String {
    val before = body.getOrNull(selection.min - 1)
    val after = body.getOrNull(selection.max)
    val punctuation = ",.;:!?"
    val prefix = if (before != null && !before.isWhitespace() && speech.first() !in punctuation) " " else ""
    val suffix = if (after != null && !after.isWhitespace() && after !in punctuation) " " else ""
    return prefix + speech + suffix
}

/** The name shown for a language code the backend reports. Unknown codes show as the capitalised code. */
internal fun speechLanguageLabel(code: String, locale: java.util.Locale = java.util.Locale.getDefault()): String {
    if (code == "auto") return "Auto"
    val name = java.util.Locale.forLanguageTag(code).getDisplayLanguage(locale)
    return if (name.isBlank() || name.equals(code, ignoreCase = true)) code.uppercase() else name.replaceFirstChar { it.titlecase(locale) }
}

/** Failures worth another try on a slow or briefly unreachable link. An answer from the server is final, except gateway timeouts. */
private fun retryableSpeechFailure(failure: Exception) =
    failure !is ClientException || failure.code in setOf("http_502", "http_503", "http_504")

/**
 * Runs a speech capability or settings request. A timeout or dropped connection is retried after each of
 * [retryDelaysMs]; null means every attempt failed, so the caller may try again later (for example on resume).
 */
internal suspend fun <T : Any> probeSpeech(retryDelaysMs: List<Long>, wait: suspend (Long) -> Unit = { delay(it) }, probe: suspend () -> T): T? {
    var attempt = 0
    while (true) {
        try { return probe() }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (failure: Exception) {
            if (!retryableSpeechFailure(failure) || attempt >= retryDelaysMs.size) return null
            wait(retryDelaysMs[attempt++])
        }
    }
}

/** Owned by one field and backend. No audio or pending take is saveable. */
internal class Dictation(private val client: HarnessClient?, private val field: TextFieldState, private val scope: CoroutineScope) {
    var phase by mutableStateOf(SpeechPhase.Idle)
    var languages by mutableStateOf(emptyList<String>())
    var language by mutableStateOf("auto")
    var notice by mutableStateOf("")
    var elapsed by mutableIntStateOf(0)
    var limit = 0
    var revision = 0
    private var original = ""
    private var selection = TextRange.Zero
    private var originalRevision = 0
    var rawSpeech by mutableStateOf("")
    private var pendingRaw = ""
    private var transcript = ""
    private var wav: ByteArray? = null
    private var job: Job? = null
    private var stop = CompletableDeferred<Unit>()
    val available get() = languages.isNotEmpty() && phase == SpeechPhase.Idle

    fun discard() {
        job?.cancel()
        job = null
        wav = null
        pendingRaw = ""
        transcript = ""
        original = ""
        phase = SpeechPhase.Idle
    }

    fun explain(message: String) {
        discard()
        notice = message
        phase = SpeechPhase.Notice
    }

    fun begin(context: Context) {
        if (!available) return
        language = "auto"
        original = field.text.toString()
        originalRevision = revision
        selection = field.selection
        stop = CompletableDeferred()
        phase = SpeechPhase.Recording
        elapsed = 0
        job = scope.launch {
            val started = SystemClock.elapsedRealtime()
            val timer = launch {
                while (isActive) {
                    delay(200)
                    elapsed = ((SystemClock.elapsedRealtime() - started) / 1000).toInt()
                }
            }
            try {
                wav = recordSpeech(context, limit, stop)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { explain("Recording interrupted. Check the microphone and try again."); return@launch }
            finally { timer.cancel() }
            upload()
        }
    }

    fun finish() { stop.complete(Unit) }

    fun upload() {
        val recording = wav ?: return
        phase = SpeechPhase.Transcribing
        job = scope.launch {
            try {
                val result = requireNotNull(client).transcription(recording, language) {
                    // OkHttp delivers headers off the UI thread. Stay in this upload's scope.
                    launch { if (phase == SpeechPhase.Transcribing) phase = SpeechPhase.Tidying }
                }
                ensureActive()
                transcript = result.getValue("text").jsonPrimitive.let { check(it.isString); it.content.trim() }
                check(transcript.isNotEmpty())
                pendingRaw = result["original"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                wav = null
                if (field.text.toString() != original || revision != originalRevision) phase = SpeechPhase.Changed
                else insert(selection)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { phase = SpeechPhase.Failed }
        }
    }

    fun insert(range: TextRange = field.selection) {
        val replacement = speechInsertion(field.text.toString(), range, transcript)
        field.edit {
            replace(range.min, range.max, replacement)
            selection = TextRange(range.min + replacement.length)
        }
        rawSpeech = pendingRaw
        discard()
    }
}

internal data class SpeechRoute(val url: String?, val clients: List<HarnessClient>) {
    fun resolve(project: HarnessClient): HarnessClient? =
        if (url == null) project else clients.singleOrNull { it.backend.url == url }
}
internal val LocalSpeechRoute = compositionLocalOf { SpeechRoute(null, emptyList()) }

@Composable
internal fun rememberDictation(project: HarnessClient, field: TextFieldState): Dictation {
    val selected = LocalSpeechRoute.current.resolve(project)
    return key(project, selected, field) { rememberSpeechField(selected, field) }
}

@Composable
private fun rememberSpeechField(client: HarnessClient?, field: TextFieldState): Dictation {
    val scope = rememberCoroutineScope()
    val state = remember { Dictation(client, field, scope) }
    if (client == null) return state
    val connection by client.state.collectAsStateWithLifecycle()
    val resumed = LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState().value == Lifecycle.State.RESUMED
    LaunchedEffect(connection.generation, connection.status) { state.languages = emptyList() }
    // A probe that timed out is retried, and tried again each time the screen comes back; the microphone returns once one succeeds.
    LaunchedEffect(connection.generation, connection.status, resumed) {
        if (connection.status != ConnectionStatus.Ready || !resumed || state.languages.isNotEmpty()) return@LaunchedEffect
        val capability = probeSpeech(listOf(2_000L, 8_000L)) { client.transcription() } ?: return@LaunchedEffect
        try {
            if (capability["available"] == JsonPrimitive(true)) {
                state.limit = capability.getValue("maxSeconds").jsonPrimitive.int.coerceIn(1, 120)
                val languages = capability.getValue("languages").jsonArray.map { it.jsonPrimitive.content }
                if ("auto" in languages) {
                    if (state.language !in languages) state.language = "auto"
                    state.languages = languages
                }
            }
        } catch (_: Exception) { /* A reply this app cannot read: older backend. */ }
    }
    LaunchedEffect(field) { snapshotFlow { field.text.toString() }.collect { state.revision++; if (it.isEmpty()) state.rawSpeech = "" } }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE && state.phase == SpeechPhase.Recording) state.discard()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); state.discard() }
    }
    return state
}

@Composable
internal fun DictationButton(state: Dictation) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var granted by remember(state) { mutableStateOf(false) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (allowed) granted = true
        else state.explain("Microphone blocked. Allow microphone access in Android app settings.")
    }
    val lifecycleState by lifecycle.currentStateFlow.collectAsState()
    LaunchedEffect(granted, lifecycleState) {
        if (granted && lifecycleState == Lifecycle.State.RESUMED) {
            granted = false
            state.begin(context)
        }
    }
    if (state.available) JarvisIconButton(
        Lucide.Mic, "Dictate message", onClick = {
            if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) state.begin(context)
            else permission.launch(Manifest.permission.RECORD_AUDIO)
        })
}

@Composable
internal fun DictationBar(state: Dictation) {
    if (state.phase == SpeechPhase.Idle) {
        if (state.rawSpeech.isNotEmpty()) {
            var expanded by remember(state) { mutableStateOf(false) }
            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Tidied", Modifier.weight(1f), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium)
                    TextButton(onClick = { expanded = !expanded }) { Text(if (expanded) "Hide original" else "Show original") }
                }
                if (expanded) SelectionContainer {
                    Text(state.rawSpeech, Modifier.heightIn(max = 120.dp).verticalScroll(rememberScrollState()),
                        color = Jarvis.colors.fg, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        return
    }
    val colors = Jarvis.colors
    val style = MaterialTheme.typography.labelMedium
    Row(Modifier.fillMaxWidth().padding(4.dp).background(colors.surface, RoundedCornerShape(18.dp)).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        val message = when (state.phase) {
            SpeechPhase.Recording -> "Recording ${state.elapsed / 60}:${(state.elapsed % 60).toString().padStart(2, '0')}"
            SpeechPhase.Tidying -> "Tidying…"
            SpeechPhase.Transcribing -> "Transcribing…"
            SpeechPhase.Failed -> "Could not transcribe."
            SpeechPhase.Changed -> "Draft changed. Insert at cursor?"
            SpeechPhase.Notice -> state.notice
            else -> ""
        }
        if (state.phase == SpeechPhase.Recording) Text("●  ", color = colors.danger, style = style)
        Text(message, Modifier.weight(1f), color = colors.fg, style = style)
        if (state.phase == SpeechPhase.Recording && state.languages.size > 1) {
            var open by remember { mutableStateOf(false) }
            Box {
                TextButton(onClick = { open = true }, contentPadding = PaddingValues(4.dp)) {
                    Text("${speechLanguageLabel(state.language)} ▾", style = style, color = colors.fg)
                }
                DropdownMenu(open, onDismissRequest = { open = false }) {
                    state.languages.forEach { code ->
                        DropdownMenuItem(text = { Text(speechLanguageLabel(code)) }, onClick = { state.language = code; open = false })
                    }
                }
            }
        }
        TextButton(onClick = state::discard, contentPadding = PaddingValues(6.dp)) {
            Text(if (state.phase == SpeechPhase.Notice) "Dismiss" else "Discard", color = colors.fgMuted, style = style)
        }
        val action = when (state.phase) {
            SpeechPhase.Recording -> "Stop"
            SpeechPhase.Changed -> "Insert"
            SpeechPhase.Failed -> "Retry"
            else -> null
        }
        if (action != null) Button(onClick = {
            when (state.phase) {
                SpeechPhase.Recording -> state.finish()
                SpeechPhase.Changed -> state.insert()
                SpeechPhase.Failed -> state.upload()
                else -> Unit
            }
        }, colors = ButtonDefaults.buttonColors(containerColor = colors.fg, contentColor = colors.surface), contentPadding = PaddingValues(horizontal = 12.dp)) {
            Text(action, style = style)
        }
    }
}
