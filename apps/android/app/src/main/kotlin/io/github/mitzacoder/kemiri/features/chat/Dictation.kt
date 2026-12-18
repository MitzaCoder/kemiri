package io.github.mitzacoder.kemiri.features.chat

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.selection.SelectionContainer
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

internal enum class SpeechPhase { Idle, Recording, Transcribing, Tidying, Failed, Changed, Notice, Kept, Discarded }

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

// A take can outlive its field. Never cache the client, activity or editor with it.
internal data class SpeechKey(val projectUrl: String, val speechUrl: String?, val draft: String)
private val savedTakes = mutableMapOf<SpeechKey, SpeechTake>()
private class SpeechTake {
    var phase by mutableStateOf(SpeechPhase.Idle)
    var language by mutableStateOf("auto")
    var elapsed by mutableIntStateOf(0)
    var silent by mutableStateOf(false)
    val levels = mutableStateListOf<Float>()
    var wav by mutableStateOf<ByteArray?>(null)
    var pendingRaw = ""
    var transcript = ""
    var undoUntil = 0L
    var expiry: Job? = null
}

internal class Dictation(private val client: HarnessClient?, private val field: TextFieldState, private val scope: CoroutineScope,
                         private val key: SpeechKey) {
    private var take by mutableStateOf(savedTakes[key] ?: SpeechTake())
    val phase get() = take.phase
    var languages by mutableStateOf(emptyList<String>())
    var language: String
        get() = take.language
        set(value) { take.language = value }
    var notice by mutableStateOf("")
    val elapsed get() = take.elapsed
    val silent get() = take.silent
    val levels: List<Float> get() = take.levels
    val undoUntil get() = take.undoUntil
    val hasTranscript get() = take.transcript.isNotEmpty()
    val readyToUpload get() = take.wav != null
    var limit = 0
    var revision = 0
    private var original: String? = null
    private var selection = TextRange.Zero
    private var originalRevision = 0
    var rawSpeech by mutableStateOf("")
    private var job: Job? = null
    private var stop = CompletableDeferred<Unit>()
    val available get() = languages.isNotEmpty() && phase == SpeechPhase.Idle

    fun attach() { savedTakes.remove(key) }

    fun detach() {
        interrupt()
        job?.cancel()
        if (phase == SpeechPhase.Transcribing || phase == SpeechPhase.Tidying) take.phase = SpeechPhase.Kept
        if (phase != SpeechPhase.Idle && phase != SpeechPhase.Notice) savedTakes[key] = take
    }

    private fun reset() {
        job?.cancel()
        take.expiry?.cancel()
        take = SpeechTake()
        original = null
    }

    fun discard() {
        if (phase == SpeechPhase.Notice) return reset()
        stop.complete(Unit)
        job?.cancel()
        take.phase = SpeechPhase.Discarded
        scheduleExpiry(key, take)
    }

    fun undo() {
        if (SystemClock.elapsedRealtime() >= undoUntil) return reset()
        take.expiry?.cancel()
        take.phase = if (hasTranscript) SpeechPhase.Changed else SpeechPhase.Kept
    }

    fun explain(message: String) {
        reset()
        notice = message
        take.phase = SpeechPhase.Notice
    }

    fun begin(context: Context) {
        if (!available) return
        reset()
        original = field.text.toString()
        originalRevision = revision
        selection = field.selection
        stop = CompletableDeferred()
        val current = take
        current.phase = SpeechPhase.Recording
        val app = context.applicationContext
        // Finishing the WAV must survive disposal. detach() always signals stop first.
        CoroutineScope(Dispatchers.Main.immediate).launch {
            val started = SystemClock.elapsedRealtime()
            var lastSound = started
            val capture = try {
                recordSpeech(app, limit, stop) { rms ->
                    val now = SystemClock.elapsedRealtime()
                    current.elapsed = ((now - started) / 1000).toInt()
                    if (rms > .004f) lastSound = now
                    current.silent = now - lastSound >= 3000
                    current.levels.add(kotlin.math.sqrt(6 * rms).coerceAtMost(1f))
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) {
                if (take === current) explain("Recording interrupted. Check the microphone and try again.")
                savedTakes.remove(key, current)
                return@launch
            }
            current.wav = capture.wav
            if (current !== take || phase == SpeechPhase.Discarded || phase == SpeechPhase.Kept) return@launch
            if (capture.interrupted) current.phase = SpeechPhase.Kept else upload()
        }
    }

    fun interrupt() {
        if (phase != SpeechPhase.Recording) return
        take.phase = SpeechPhase.Kept
        stop.complete(Unit)
    }

    fun finish() {
        take.phase = SpeechPhase.Transcribing
        stop.complete(Unit)
    }

    fun upload() {
        if (job?.isActive == true) return
        val recording = take.wav ?: return
        take.phase = SpeechPhase.Transcribing
        job = scope.launch {
            try {
                val result = requireNotNull(client).transcription(recording, language) {
                    // OkHttp delivers headers off the UI thread. Stay in this upload's scope.
                    launch { if (take.phase == SpeechPhase.Transcribing) take.phase = SpeechPhase.Tidying }
                }
                ensureActive()
                take.transcript = result.getValue("text").jsonPrimitive.let { check(it.isString); it.content.trim() }
                check(take.transcript.isNotEmpty())
                take.pendingRaw = result["original"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
                take.wav = null
                if (field.text.toString() != original || revision != originalRevision) take.phase = SpeechPhase.Changed
                else insert(selection)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { ensureActive(); take.phase = SpeechPhase.Failed }
        }
    }

    fun insert(range: TextRange = field.selection) {
        val replacement = speechInsertion(field.text.toString(), range, take.transcript)
        field.edit {
            replace(range.min, range.max, replacement)
            selection = TextRange(range.min + replacement.length)
        }
        rawSpeech = take.pendingRaw
        reset()
    }
}

private fun scheduleExpiry(key: SpeechKey, take: SpeechTake) {
    take.undoUntil = SystemClock.elapsedRealtime() + 10_000
    take.expiry = CoroutineScope(Dispatchers.Main.immediate).launch {
        delay(10_000)
        savedTakes.remove(key, take)
        take.wav = null
        take.transcript = ""
        take.pendingRaw = ""
        take.levels.clear()
        take.phase = SpeechPhase.Idle
    }
}

internal data class SpeechRoute(val url: String?, val clients: List<HarnessClient>) {
    fun resolve(project: HarnessClient): HarnessClient? =
        if (url == null) project else clients.singleOrNull { it.backend.url == url }
}
internal val LocalSpeechRoute = compositionLocalOf { SpeechRoute(null, emptyList()) }

@Composable
internal fun rememberDictation(project: HarnessClient, field: TextFieldState, draft: String): Dictation {
    val selected = LocalSpeechRoute.current.resolve(project)
    val id = SpeechKey(project.backend.url, selected?.backend?.url, draft)
    return key(project, selected, field, id) { rememberSpeechField(selected, field, id) }
}

@Composable
private fun rememberSpeechField(client: HarnessClient?, field: TextFieldState, id: SpeechKey): Dictation {
    val scope = rememberCoroutineScope()
    val state = remember { Dictation(client, field, scope, id) }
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
                    if (state.phase == SpeechPhase.Idle && state.language !in languages) state.language = "auto"
                    state.languages = languages
                }
            }
        } catch (_: Exception) { /* A reply this app cannot read: older backend. */ }
    }
    LaunchedEffect(field) { snapshotFlow { field.text.toString() }.collect { state.revision++; if (it.isEmpty()) state.rawSpeech = "" } }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        state.attach()
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE && state.phase == SpeechPhase.Recording) state.interrupt()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); state.detach() }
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
    SpeechBar(state)
}
