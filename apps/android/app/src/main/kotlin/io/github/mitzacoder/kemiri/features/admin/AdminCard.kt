package io.github.mitzacoder.kemiri.features.admin

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.features.status.formatBytes
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.mix
import java.time.Instant
import java.time.ZoneId
import io.github.mitzacoder.kemiri.data.localizedTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.*
import kotlinx.serialization.json.JsonPrimitive

internal val LocalAdminNavigation = staticCompositionLocalOf<(Destination) -> Unit> { {} }

private val safeArgument = Regex("[a-zA-Z0-9_./:=,+@%-]+")
internal fun literal(argument: String): String = if (safeArgument.matches(argument)) argument else buildString {
    for (c in JsonPrimitive(argument).toString()) {
        if (c in ' '..'~') append(c) else append("\\u" + c.code.toString(16).padStart(4, '0'))
    }
}

private fun String.localDate() = localizedTimeFormatter(FormatStyle.SHORT)
    .withZone(ZoneId.systemDefault()).format(Instant.parse(this))

internal val AdminRequest.agent get() = workerId ?: if (threadId == "main") "Main chat" else threadId
internal val AdminRequest.inProgress get() = status in setOf("waiting", "authenticating", "running")

@Composable
internal fun AdminNote(text: String, warn: Boolean = false) {
    val colors = Jarvis.colors
    Text(text, style = MaterialTheme.typography.bodySmall,
        color = if (warn) colors.warning.mix(colors.fg, 62f) else colors.fgMuted)
}

@Composable
private fun CommandText(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.fillMaxWidth().background(Jarvis.colors.bg, RoundedCornerShape(10.dp)).padding(12.dp),
        style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace, textDirection = TextDirection.Ltr),
        color = Jarvis.colors.fg)
}

/** What the sheet says about a file whose contents are not pinned (web `uncheckedReason`). */
internal fun uncheckedReason(pin: AdminPin): String {
    if (pin.unchecked == "hidden") return "Inside a folder only root can open. Nothing about it is checked."
    val why = if (pin.unchecked == "unreadable") "Only root can read it."
    else "Too large to check" + (pin.size?.takeIf { it > 0 }?.let { " (${formatBytes(it)})" }.orEmpty()) + "."
    return "$why Before running, Kemiri only checks it is the same file, with the same size and times."
}

@Composable
private fun UncheckedFiles(pins: List<AdminPin>) {
    val colors = Jarvis.colors
    Column(
        Modifier.fillMaxWidth().background(colors.warning.copy(alpha = 0.11f), RoundedCornerShape(10.dp)).padding(11.dp, 9.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("Contents not checked", style = MaterialTheme.typography.labelMedium, color = colors.warning.mix(colors.fg, 62f))
        pins.forEach {
            Column {
                Text(literal(it.path), style = MaterialTheme.typography.bodySmall.copy(
                    fontFamily = FontFamily.Monospace, textDirection = TextDirection.Ltr), color = colors.fg)
                AdminNote(uncheckedReason(it), true)
            }
        }
    }
}

@Composable
internal fun CommandDetails(r: AdminRequest) {
    CommandText(r.argv.joinToString(" ", transform = ::literal))
    val uid = r.pins.firstOrNull()?.uid
    val owner = if (uid == 0L) "Root-owned program" else "Program owner: UID $uid"
    AdminNote("In ${literal(r.cwd)} · $owner · No input · ${r.timeoutSeconds} s limit")
    val writable = r.pins.any { it.uid != 0L || it.mode and 18L != 0L }
    if (writable) AdminNote("A file may be writable outside root.", true)
    if (r.pins.size > 1 || Regex("/(\\w*sh|python[0-9.]*|perl|ruby|node|bun|env)$").containsMatchIn(r.argv.first())) {
        AdminNote("Check scripts and file contents before approving.", true)
    }
    val unchecked = r.pins.filter { it.unchecked != null }
    if (unchecked.isNotEmpty()) UncheckedFiles(unchecked)
    // Files behind a folder only root can open have nothing to list among the checked ones.
    val checked = r.pins.filter { it.unchecked != "hidden" }
    if (writable || checked.size > 1) {
        var expanded by remember { mutableStateOf(false) }
        TextButton(onClick = { expanded = !expanded }) { Text("Files checked before launch · ${checked.size}") }
        if (expanded) checked.forEach {
            val contents = if (it.unchecked != null) " · contents not checked" else ""
            AdminNote("${literal(it.path)} → ${literal(it.realPath)} · UID ${it.uid} · ${(it.mode and 4095L).toString(8)}$contents")
        }
    }
}

private val AdminRequest.label get() = when (status) {
    "waiting" -> "Needs you"
    "authenticating" -> "Checking password…"
    "running" -> "Approved · Running"
    "terminal" -> "Terminal chosen"
    "stopped" -> "Stopped"
    "ran" -> "Finished · exit $exitCode"
    "not_run" -> "Not run"
    "expired" -> "Expired"
    "file_changed" -> "File changed"
    "interrupted" -> "Interrupted"
    "timed_out" -> "Timed out · exit ${exitCode ?: 124}"
    "could_not_sign_in" -> "Sign-in failed"
    else -> "Unavailable"
}

@Composable
internal fun AdminCard(backend: BackendSession, r: AdminRequest, modifier: Modifier = Modifier) = key(backend, r.requestId) {
    val client = backend.client
    val state by client.state.collectAsStateWithLifecycle()
    val projects by backend.projects.collectAsStateWithLifecycle()
    val project = projects.find { it.id == r.projectId }?.name ?: r.projectId
    val colors = Jarvis.colors
    val waiting = r.status == "waiting"
    Surface(modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = colors.surface,
        border = BorderStroke(1.dp, if (waiting) colors.warning else colors.border)) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Run as administrator", style = MaterialTheme.typography.titleSmall, color = colors.fg)
                AdminNote(r.label, waiting)
            }
            AdminNote("$project · ${r.agent}${r.taskId?.let { " · $it" }.orEmpty()} · on ${backend.config.name} as root")
            CommandDetails(r)
            Text("The agent says: ${r.reason}", style = MaterialTheme.typography.bodyMedium, color = colors.fg)
            when (r.status) {
                "waiting" -> {
                    if (r.tries > 0) AdminNote("Wrong password or sign-in refused. Nothing ran. ${3 - r.tries} ${if (r.tries == 2L) "try" else "tries"} left.", true)
                    AdminNote("Expires ${r.expiresAt.localDate()}.")
                    if (state.adminAvailable) key(r, state.generation) { ApprovalActions(client, state, r, project, backend.config.key) }
                    else AdminNote("Unavailable. Check device sign-in and sudo support.", true)
                }
                "interrupted" -> AdminNote("Connection to the runner lost. Check the computer before running again.", true)
                "file_changed" -> AdminNote("Nothing ran. Check the files and ask for a new command.", true)
                "unavailable" -> AdminNote("Approval unavailable. Check device sign-in, permissions and sudo support.", true)
                "could_not_sign_in" -> AdminNote("Nothing ran. Check the password and sudo policy.", true)
                "expired" -> AdminNote("Nothing ran. A new request is needed.")
                "not_run" -> AdminNote("Refused or withdrawn. ${r.note.orEmpty()}")
                "terminal" -> AdminNote("Manual run selected. No result goes to the agent.")
                "running", "stopped", "ran", "timed_out" -> {
                    val empty = when {
                        r.status == "running" -> "Waiting for output…"
                        r.privateOutput == true && r.output == null -> "Private output not saved"
                        else -> "No output"
                    }
                    val scroll = rememberScrollState()
                    var lastEnd by remember { mutableIntStateOf(0) }
                    LaunchedEffect(scroll.maxValue) {
                        if (scroll.value >= lastEnd) scroll.scrollTo(scroll.maxValue)
                        lastEnd = scroll.maxValue
                    }
                    CommandText(r.output?.ifEmpty { null } ?: empty, Modifier.heightIn(max = 240.dp).verticalScroll(scroll))
                    AdminNote(if (r.privateOutput == true) "Private output · exit code only for the agent." else "Output shared with the agent.")
                    if (r.used == false) AdminNote("sudo did not ask for a password.")
                    if (r.status == "running") {
                        val scope = rememberCoroutineScope()
                        var error by remember { mutableStateOf(false) }
                        if (error) AdminNote("Stop not confirmed. Check the latest status.", true)
                        OutlinedButton(enabled = r.stopping != true, onClick = {
                            scope.launch {
                                try { client.request(AdminStopRequest(requestId = r.requestId)) }
                                catch (e: CancellationException) { throw e }
                                catch (_: Exception) { error = true; client.refreshAdminRequests() }
                            }
                        }) { Text(if (r.stopping == true) "Stopping…" else "Stop") }
                    } else if (r.status != "ran") AdminNote("Changes aren’t undone. Detached processes may still run on macOS.", true)
                }
            }
            r.finishedAt?.let { AdminNote(it.localDate()) }
        }
    }
}

@Composable
private fun ApprovalActions(client: HarnessClient, state: ConnectionState, r: AdminRequest, project: String, backendKey: String) {
    val session = requireNotNull(state.hello?.auth?.sessionId)
    val scope = rememberCoroutineScope()
    var sheet by remember { mutableStateOf<AdminBeginResponse?>(null) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    fun checkCurrent() {
        check(client.state.value == state && client.adminRequests.value.contains(r))
    }
    fun send(failure: String, block: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = ""
        scope.launch {
            try { checkCurrent(); block() }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { error = failure; client.refreshAdminRequests() }
            finally { busy = false }
        }
    }
    var privateOutput by remember { mutableStateOf(false) }
    SharingChoice(privateOutput) { privateOutput = it }
    if (error.isNotEmpty()) AdminNote(error, true)
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(enabled = !busy, onClick = {
            send("Could not confirm refusal.") { client.request(AdminDenyRequest(requestId = r.requestId)) }
        }) { Text("Don’t run") }
        Button(enabled = !busy, onClick = {
            send("Cannot open approval. Check sign-in or try again later.") {
                val challenge = client.request(AdminBeginRequest(requestId = r.requestId))
                challengeCheck(r, challenge, session)
                checkCurrent()
                sheet = challenge
            }
        }) { Text("Review and run…") }
    }
    if (state.supports("terminal")) {
        val navigate = LocalAdminNavigation.current
        TextButton(enabled = !busy, onClick = {
            navigate(Destination.Terminal(backendKey, session = "admin-${r.requestId}"))
        }) { Text("Open in a terminal instead") }
    }
    sheet?.let { challenge ->
        LaunchedEffect(challenge) {
            delay(Instant.parse(challenge.expiresAt).toEpochMilli() - System.currentTimeMillis())
            sheet = null
            error = "Approval expired. Review again to continue."
        }
        PasswordSheet(r, project, challenge, privateOutput, { privateOutput = it }, close = { sheet = null }) { envelope ->
            if (sheet !== challenge) return@PasswordSheet
            sheet = null
            send("Could not confirm submission. Check the latest status before trying again.") {
                challengeCheck(r, challenge, session)
                val identity = SignedInSocket(requireNotNull(state.hello.backendId), session)
                val submit = AdminSubmitRequest(requestId = r.requestId, attempt = challenge.attempt, sealed = envelope, privateOutput = privateOutput)
                client.exchangeAsSession(identity, submit.id, submit, AdminSubmitRequest.serializer(),
                    AdminSubmitResponse.serializer(), state.generation)
            }
        }
    }
}

private fun challengeCheck(r: AdminRequest, challenge: AdminBeginResponse, session: String) {
    check(Instant.now().isBefore(Instant.parse(challenge.expiresAt)))
    r.verifyApproval(challenge, session)
}

@Composable
internal fun SharingChoice(privateOutput: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.clickable { change(!privateOutput) }.heightIn(min = 44.dp),
        verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
        Checkbox(privateOutput, onCheckedChange = change)
        Text("Only show me the output", style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fg)
    }
    AdminNote(if (privateOutput) "Only paired devices see output. The agent gets the exit code." else "Output goes to the agent.")
}
