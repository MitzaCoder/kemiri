package io.github.mitzacoder.kemiri.features.browser

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.protocol.*
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

private val rules = mapOf("ask" to "Ask me, then sign in", "manual" to "I sign in", "auto" to "Sign in on its own")

@Composable
internal fun SignInPrompt(client: HarnessClient, prompt: BrowserTabSignIn, act: (suspend () -> Unit) -> Unit, take: () -> Unit) {
    // Keyed by the server's one-use prompt token. Do not retain a code across requests or activity recreation.
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val phase = prompt.phase
    fun respond(action: String) {
        if (busy) return
        val reply = BrowserSignedInRequestChange(action, prompt.origin, token = prompt.token, code = code.takeIf { action == "code" })
        code = ""
        busy = true
        act { try { client.request(BrowserSignedInRequest(change = reply)) } finally { busy = false } }
    }
    ElevatedCard(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        Column(Modifier.padding(14.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(when (phase) {
                "approve" -> "Sign in?"
                "manual" -> "Sign in by hand"
                "remember" -> "Remember this sign-in?"
                "code" -> "Enter the six-digit code"
                else -> "Signing in privately…"
            }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            Text(prompt.origin, color = MaterialTheme.colorScheme.primary)
            Text(when (phase) {
                "remember" -> "Save it encrypted on this computer. Ask before signing in again."
                "approve" -> "Use the saved sign-in for this address. The agent waits."
                else -> "The agent is waiting and cannot see this step."
            }, style = MaterialTheme.typography.bodyMedium)
            if (phase == "code") OutlinedTextField(code, { if (it.length <= 6 && it.all { c -> c in '0'..'9' }) code = it },
                Modifier.fillMaxWidth(), singleLine = true, label = { Text("Six-digit code") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), visualTransformation = PasswordVisualTransformation())
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                TextButton({ respond("cancel") }, enabled = !busy) { Text(when (phase) {
                    "remember" -> "Not now"; "private", "code" -> "Cancel and close tab"; else -> "Cancel"
                }) }
                if (phase == "approve" || phase == "manual") TextButton(take, enabled = !busy) { Text("Take over") }
                if (phase in listOf("approve", "code", "remember")) Button({ respond(phase) }, enabled = !busy && (phase != "code" || code.length == 6)) {
                    Text(when (phase) { "remember" -> "Save"; "code" -> "Send"; else -> "Sign in" })
                }
            }
        }
    }
}

@Composable
internal fun BrowserSites(client: HarnessClient, status: BrowserStatus?, act: (suspend () -> Unit) -> Unit) {
    var accounts by remember(client) { mutableStateOf<BrowserSignedInResponse?>(null) }
    var adding by remember { mutableStateOf(false) }
    var managing by remember { mutableStateOf<String?>(null) }
    var forget by remember { mutableStateOf<String?>(null) }
    var clear by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    fun update(change: BrowserSignedInRequestChange? = null) {
        if (busy) return
        busy = true
        act {
            try {
                accounts = client.request(BrowserSignedInRequest(change = change))
                adding = false
            } finally { busy = false }
        }
    }
    LaunchedEffect(client) { update() }
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Saved sign-ins", style = MaterialTheme.typography.titleLarge)
        Text("Encrypted on this computer. Only the exact address can use a sign-in. Saving doesn’t allow agents onto a site.",
            style = MaterialTheme.typography.bodyMedium)
        if (accounts == null && busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        accounts?.saved.orEmpty().forEach { entry -> key(entry.origin) {
            val expanded = managing == entry.origin
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(entry.origin, fontWeight = FontWeight.SemiBold)
                    if (entry.authenticator) Text("Authenticator saved")
                    if (!expanded) Text(rules[entry.rule].orEmpty())
                    else {
                        SignOutRule(entry.rule, !busy) { update(BrowserSignedInRequestChange("rule", entry.origin, rule = it)) }
                        HorizontalDivider()
                        Text("Sign-in activity", fontWeight = FontWeight.SemiBold)
                        if (entry.history.isEmpty()) Text("No sign-ins yet.")
                        entry.history.forEach { event ->
                            val local = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT).withZone(ZoneId.systemDefault()).format(Instant.parse(event.at))
                            Text(listOfNotNull(if (event.completed) "Submitted" else "Interrupted", event.taskId, local).joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        TextButton({ managing = if (expanded) null else entry.origin }) { Text(if (expanded) "Done" else "Manage") }
                        if (expanded) TextButton({ forget = entry.origin }, enabled = !busy) { Text("Forget sign-in", color = MaterialTheme.colorScheme.error) }
                    }
                }
            }
        } }
        if (adding) SaveSignIn(busy, { adding = false }, ::update)
        else OutlinedButton({ adding = true }, enabled = !busy) { Text("+ Save a sign-in") }
        HorizontalDivider()
        Text("Browser data", style = MaterialTheme.typography.titleMedium)
        Text("Sign out and clear removes cookies and site data, not saved passwords.", style = MaterialTheme.typography.bodyMedium)
        if (accounts?.running == false) Text("The browser is not running.")
        accounts?.sites.orEmpty().forEach { site ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${site.host} · ${site.cookies}", Modifier.weight(1f))
                TextButton({ clear = site.host }) { Text("Sign out and clear") }
            }
        }
        HorizontalDivider()
        Text("Site access", style = MaterialTheme.typography.titleMedium)
        status?.sites?.forEach { site ->
            Text(site.host, fontWeight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                mapOf("never" to "Never", "ask" to "Ask first", "always" to "Always").forEach { (rule, label) ->
                    FilterChip(site.rule == rule, { act { client.request(BrowserSiteSetRequest(host = site.host, rule = rule)) } }, { Text(label) })
                }
            }
        }
        Text("Other sites ask first. Change a site’s layout in Live while in control.", style = MaterialTheme.typography.bodyMedium)
        Text("Agents on this computer may be able to read the browser profile. Allow only trusted sites.", style = MaterialTheme.typography.bodySmall)
    }
    forget?.let { origin -> ConfirmSiteAction("Forget sign-in", origin, { forget = null }) {
        forget = null
        update(BrowserSignedInRequestChange("forget", origin))
    } }
    clear?.let { host -> ConfirmSiteAction("Sign out and clear", host, { clear = null }) {
        clear = null
        act { client.request(BrowserSiteClearRequest(host = host)); update() }
    } }
}

@Composable
private fun ConfirmSiteAction(action: String, site: String, cancel: () -> Unit, accept: () -> Unit) {
    AlertDialog(onDismissRequest = cancel, title = { Text("$action?") }, text = { Text(site) },
        confirmButton = { TextButton(accept) { Text(action) } }, dismissButton = { TextButton(cancel) { Text("Cancel") } })
}

@Composable
private fun SignOutRule(rule: String, enabled: Boolean, change: (String) -> Unit) {
    Text("When signed out", style = MaterialTheme.typography.labelLarge)
    rules.forEach { (key, label) ->
        Row(Modifier.fillMaxWidth().clickable(enabled) { change(key) }, verticalAlignment = Alignment.CenterVertically) {
            RadioButton(rule == key, { change(key) }, enabled = enabled)
            Text(label)
        }
    }
}

@Composable
private fun SaveSignIn(busy: Boolean, cancel: () -> Unit, save: (BrowserSignedInRequestChange) -> Unit) {
    var address by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var withKey by remember { mutableStateOf(false) }
    var secret by remember { mutableStateOf("") }
    var rule by remember { mutableStateOf("ask") }
    Text("Save a sign-in", style = MaterialTheme.typography.titleMedium)
    SignInField("Website (https://…)", address, KeyboardType.Uri) { address = it }
    SignInField("Username or email", username, KeyboardType.Email) { username = it }
    SignInField("Password", password, KeyboardType.Password) { password = it }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Checkbox(withKey, { withKey = it; secret = "" })
        Text("Save an authenticator key")
    }
    if (withKey) SignInField("Authenticator key (Base32)", secret, KeyboardType.Password) { secret = it }
    else Text("Kemiri will ask for a code if the site needs one.", style = MaterialTheme.typography.bodySmall)
    SignOutRule(rule, !busy) { rule = it }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(cancel) { Text("Cancel") }
        Button({ save(BrowserSignedInRequestChange("save", address.trim(), rule, username = username, password = password,
            authenticator = secret.takeIf { withKey })) }, enabled = !busy && address.isNotBlank() && username.isNotBlank() && password.isNotEmpty() && (!withKey || secret.isNotBlank())) { Text("Save") }
    }
}

@Composable
private fun SignInField(label: String, value: String, type: KeyboardType, edit: (String) -> Unit) {
    OutlinedTextField(value, edit, Modifier.fillMaxWidth(), singleLine = true, label = { Text(label) },
        keyboardOptions = KeyboardOptions(keyboardType = type, autoCorrectEnabled = false),
        visualTransformation = if (type == KeyboardType.Password) PasswordVisualTransformation() else VisualTransformation.None)
}
