package io.github.mitzacoder.kemiri.features.browser

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.*
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import kotlinx.coroutines.*
import java.util.UUID

@Composable
internal fun rememberBrowser(client: HarnessClient, supported: Boolean, generation: Int): BrowserStatus? =
    rememberBrowserState(client, supported, generation).value

/** Settings also apply the response before the next tap, without waiting for a browser.changed push. */
@Composable
internal fun rememberBrowserState(client: HarnessClient, supported: Boolean, generation: Int): MutableState<BrowserStatus?> {
    val status = remember(client, generation) { mutableStateOf<BrowserStatus?>(null) }
    LaunchedEffect(client, supported, generation) {
        if (!supported) return@LaunchedEffect
        try {
            launch(start = CoroutineStart.UNDISPATCHED) {
                client.events.collect { if (it is BrowserChangedEvent) status.value = it.status }
            }
            runCatching { client.request(BrowserStatusRequest(subscribe = true)).status }.onSuccess { status.value = it }
            awaitCancellation()
        } finally {
            if (client.state.value.generation == generation) withContext(NonCancellable) {
                runCatching { client.request(BrowserStatusRequest(subscribe = false)) }
            }
        }
    }
    return status
}

/** Dialog chrome belongs to this window only, not the underlying activity. */
@Composable
internal fun BrowserSystemBars() {
    val view = LocalView.current
    val dark = Jarvis.colors.dark
    DisposableEffect(view, dark) {
        val window = (view.parent as? DialogWindowProvider)?.window
        val bars = window?.let { WindowCompat.getInsetsController(it, view) }
        val status = bars?.isAppearanceLightStatusBars
        val navigation = bars?.isAppearanceLightNavigationBars
        bars?.isAppearanceLightStatusBars = !dark
        bars?.isAppearanceLightNavigationBars = !dark
        onDispose {
            if (bars != null) {
                bars.isAppearanceLightStatusBars = status == true
                bars.isAppearanceLightNavigationBars = navigation == true
            }
        }
    }
}

@Composable
internal fun BrowserSheet(context: ProjectScreenContext, status: BrowserStatus?, close: () -> Unit) {
    val client = context.backend.client
    val connection by client.state.collectAsState()
    val tabs = status?.tabs.orEmpty().filter { it.projectId == context.route.projectId }
    val holder = rememberSaveable { UUID.randomUUID().toString() }
    var selected by rememberSaveable { mutableStateOf<Long?>(null) }
    val tab = tabs.find { it.tabId == selected } ?: tabs.firstOrNull { it.ask != null || it.signIn != null } ?: tabs.firstOrNull()
    val mine = tab?.control?.holder == holder
    var sites by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val act: (suspend () -> Unit) -> Unit = { block ->
        scope.launch {
            error = null
            try { block() } catch (_: Exception) { currentCoroutineContext().ensureActive(); error = "Could not complete the request. Try again." }
        }
    }
    fun release(dismiss: Boolean) {
        if (busy) return
        if (!mine) { if (dismiss) close(); return }
        busy = true
        act {
            try {
                client.request(BrowserHandbackRequest(tabId = tab.tabId, holder = holder))
                if (dismiss) close()
            } finally { busy = false }
        }
    }
    Dialog(onDismissRequest = { release(true) }, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BrowserSystemBars()
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.safeDrawingPadding().imePadding().padding(horizontal = 10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { release(true) }) { LucideGlyph(Lucide.ArrowLeft, contentDescription = "Close Browser") }
                    Text("Browser", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                    SingleChoice(sites, "Live", "Sites") { sites = it }
                }
                error?.let { TextButton({ error = null }) { Text(it, color = MaterialTheme.colorScheme.error) } }
                if (sites) {
                    BrowserSites(client, status, act)
                } else if (tab == null) Text(if (status == null) "Connecting…" else "No tabs open", Modifier.padding(16.dp))
                else key(tab.tabId, connection.generation) {
                    val id = tab.tabId
                    val input = remember { BrowserInput(id, client::sendBinary) }
                    var steal by remember { mutableStateOf(false) }
                    var typing by remember { mutableStateOf(false) }
                    var layout by remember(tab.host, mine) { mutableStateOf<BrowserLayoutResponse?>(null) }
                    val desktop = layout?.layout == "desktop"
                    var zoom by remember { mutableFloatStateOf(1f) }
                    var sharp by remember { mutableStateOf(false) }
                    val canResize = mine && tab.popup == null && status?.capabilities?.phone == true
                    fun take(confirm: Boolean) {
                        busy = true
                        act {
                            try {
                                val result = client.request(BrowserTakeoverRequest(tabId = id, holder = holder, label = "this phone", steal = confirm))
                                steal = !result.granted
                                if (result.granted) selected = id
                            } finally { busy = false }
                        }
                    }
                    LaunchedEffect(Unit) { if (mine) take(false) }
                    if (steal) AlertDialog(onDismissRequest = { steal = false }, title = { Text("Take over from ${tab.control?.label}?") },
                        confirmButton = { TextButton({ take(true) }) { Text("Take over") } },
                        dismissButton = { TextButton({ steal = false }) { Text("Cancel") } })
                    if (tabs.size > 1) Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        tabs.forEach { other -> FilterChip(other.tabId == id, { selected = other.tabId }, { Text(other.label) }, enabled = !mine && !busy) }
                    }
                    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                        val width = maxWidth.value.toLong().coerceIn(160, 2048)
                        val height = (maxHeight.value.toLong() - 56).coerceIn(160, 2048)
                        fun resize(choice: String? = null) = act {
                            layout = client.request(BrowserLayoutRequest(tabId = id, holder = holder, host = tab.host, width = width, height = height, layout = choice))
                        }
                        LaunchedEffect(canResize, tab.host, width, height) { if (canResize && !typing) resize() }
                        Column {
                            Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
                                Row(Modifier.fillMaxWidth().padding(start = 12.dp).height(48.dp), verticalAlignment = Alignment.CenterVertically) {
                                    if (tab.popup == null && tab.url.startsWith("https://")) LucideGlyph(Lucide.Lock, size = 16.dp)
                                    Text(tab.popup?.host ?: tab.url.removePrefix("https://"), Modifier.weight(1f).padding(horizontal = 6.dp), maxLines = 1,
                                        overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                                    if (tab.popup != null && mine) TextButton({ act { client.request(BrowserPopupCloseRequest(tabId = id, holder = holder)) } }) { Text("Close popup") }
                                    if (canResize) TextButton({ resize(if (desktop) "phone" else "desktop") }) { Text(if (desktop) "Desktop ▾" else "Phone ▾") }
                                }
                            }
                            Box(Modifier.weight(1f).padding(top = 8.dp).clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.surfaceContainerLow)) {
                                if (tab.loaded) key(tab.popup != null) {
                                    BrowserPicture(client, input, holder.takeIf { mine }, canResize && desktop,
                                        Modifier.fillMaxSize(), { z, ready -> zoom = z; sharp = ready }, { error = it })
                                }
                                else Text("Waiting for the tab to reopen…", Modifier.padding(16.dp))
                                if (desktop && zoom > 1.01f) Surface(Modifier.align(Alignment.TopEnd).padding(8.dp), shape = RoundedCornerShape(20.dp)) {
                                    Text("%.1f×".format(zoom) + if (sharp) " · Sharp" else "", Modifier.padding(horizontal = 10.dp, vertical = 4.dp), style = MaterialTheme.typography.labelMedium)
                                }
                                if (canResize && layout?.suggestDesktop == true) ElevatedCard(Modifier.align(Alignment.BottomCenter).padding(10.dp)) {
                                    Column(Modifier.padding(14.dp)) {
                                        Text("Built for desktop", fontWeight = FontWeight.SemiBold)
                                        Text("Show this site at desktop width? Pan and pinch to zoom.")
                                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                            TextButton({ resize("phone") }) { Text("Keep it") }
                                            Button({ resize("desktop") }) { Text("Desktop layout") }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if (mine) {
                        BrowserPrompts(tab, holder, client, act)
                        if (typing) TypingBar(input) { typing = false }
                    }
                    val ask = tab.ask
                    if (tab.signIn != null && !mine) {
                        key(tab.signIn.token) { SignInPrompt(client, tab.signIn, act) { take(false) } }
                    } else if (ask != null && !mine) {
                        Text("Needs you · May agents open ${ask.host}?")
                        ask.options.forEach { option -> TextButton({ act {
                            val question = context.board.view.value.question(ask.questionId) ?: return@act
                            context.board.answer(question.id, question.revision, option)
                        } }) { Text(option) } }
                    } else Surface(Modifier.padding(vertical = 6.dp), shape = RoundedCornerShape(28.dp), tonalElevation = 4.dp) {
                        Row(Modifier.padding(start = 16.dp, end = 5.dp).heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(when {
                                mine -> "You’re in control"
                                status?.capabilities?.input == false -> "This computer needs a newer Kemiri."
                                tab.control != null -> "Held by ${tab.control.label}"
                                else -> tab.steps.lastOrNull()?.text ?: tab.label
                            }, Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelLarge)
                            if (mine) TextButton({ typing = !typing }) { Text("Type") }
                            Button({ if (mine) release(false) else take(false) }, enabled = !busy && tab.loaded && status?.capabilities?.input == true) {
                                Text(if (mine) "Hand back" else "Take over")
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SingleChoice(second: Boolean, firstLabel: String, secondLabel: String, choose: (Boolean) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        FilterChip(!second, { choose(false) }, { Text(firstLabel) })
        FilterChip(second, { choose(true) }, { Text(secondLabel) })
    }
}

@Composable
private fun TypingBar(input: BrowserInput, close: () -> Unit) {
    val focus = remember { FocusRequester() }
    var draft by remember { mutableStateOf("") }
    fun send() { if (draft.isNotEmpty()) input.text(draft) else input.key("Enter", 13); draft = "" }
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(draft, { draft = it }, Modifier.weight(1f).focusRequester(focus), singleLine = true,
            placeholder = { Text("Type into page") }, visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Send),
            keyboardActions = KeyboardActions(onSend = { send() }))
        TextButton({ send() }) { Text(if (draft.isEmpty()) "Enter" else "Send") }
        TextButton({ input.key("Backspace", 8) }) { Text("⌫") }
        IconButton(close) { LucideGlyph(Lucide.X, contentDescription = "Close keyboard") }
    }
    LaunchedEffect(Unit) { focus.requestFocus() }
}
