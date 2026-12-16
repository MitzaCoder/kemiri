package io.github.mitzacoder.kemiri

import io.github.mitzacoder.kemiri.data.collectSettings
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.MotionEvent
import androidx.activity.ComponentActivity
import androidx.activity.viewModels
import androidx.lifecycle.ViewModel
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import io.github.mitzacoder.kemiri.features.changes.CodeViewWrapChoice
import io.github.mitzacoder.kemiri.features.changes.LocalCodeViewWrap
import io.github.mitzacoder.kemiri.features.chat.CodeWrapChoice
import io.github.mitzacoder.kemiri.features.chat.LocalCodeWrap
import io.github.mitzacoder.kemiri.features.chat.LocalSpeechRoute
import io.github.mitzacoder.kemiri.features.chat.SpeechRoute
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import io.github.mitzacoder.kemiri.data.ThemeMode
import io.github.mitzacoder.kemiri.features.notifications.*
import io.github.mitzacoder.kemiri.navigation.HarnessApp
import io.github.mitzacoder.kemiri.navigation.LocalProjectMute
import io.github.mitzacoder.kemiri.navigation.connectPayloadFromUri
import io.github.mitzacoder.kemiri.ui.theme.HarnessTheme
import io.github.mitzacoder.kemiri.ui.theme.CodeFont
import io.github.mitzacoder.kemiri.ui.theme.FontSizeKind
import io.github.mitzacoder.kemiri.ui.theme.LocalCodeSize
import io.github.mitzacoder.kemiri.ui.theme.LocalTerminalSize
import io.github.mitzacoder.kemiri.ui.theme.LocalSetTerminalSize
import io.github.mitzacoder.kemiri.ui.theme.LocalCodeFont

class PairingIntentState : ViewModel() {
    var link by mutableStateOf<String?>(null)
}

class MainActivity : ComponentActivity() {
    private var connectPayload by mutableStateOf<String?>(null)
    private var mcpCallbackError by mutableStateOf(false)
    private val pairingIntent by viewModels<PairingIntentState>()
    private val sharedFiles by viewModels<io.github.mitzacoder.kemiri.features.chat.SharedFilesState>()
    private var pairingLink: String?
        get() = pairingIntent.link
        set(value) { pairingIntent.link = value }
    /** A project link or a notification tap, opened once the backends have loaded. */
    private var pendingLink by mutableStateOf<PendingAppLink?>(null)
    private val notifications get() = (application as HarnessApplication).notifications
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState != null) {
            connectPayload = savedInstanceState.getString("pending-connect")
            pendingLink = savedInstanceState.getString("pending-link")?.let(::decodePendingAppLink)
            if (sharedFiles.uris.isEmpty()) {
                sharedFiles.uris = savedInstanceState.getStringArrayList("shared-files").orEmpty().map(android.net.Uri::parse)
                sharedFiles.target = savedInstanceState.getString("shared-target")?.let { runCatching { io.github.mitzacoder.kemiri.data.wireJson.decodeFromString(io.github.mitzacoder.kemiri.navigation.Destination.Chat.serializer(), it) }.getOrNull() }
            }
        }
        // Callback intents are never restored from saved state, including after process death.
        if (savedInstanceState == null || intent?.data?.path == io.github.mitzacoder.kemiri.features.settings.MCP_CALLBACK_PATH) readIntent(intent)
        val repository = (application as HarnessApplication).repository
        val notifications = notifications
        val projectMute = CenterProjectMute(notifications)
        setContent {
            val speechComputer by repository.collectSettings { it.speechComputerUrl }
            val sessions by repository.sessions.collectAsStateWithLifecycle()
            val theme by repository.collectSettings { it.palette to it.mode }
            val (palette, mode) = theme
            val wrapPreference by repository.collectSettings { it.codeWrap }
            val codeFont by repository.collectSettings { CodeFont.parse(it.codeFont) }
            val codeSize by repository.collectSettings { FontSizeKind.Code.parse(it.codeSize) }
            val terminalSize by repository.collectSettings { FontSizeKind.Terminal.parse(it.terminalSize) }
            val codeViewWrapPreference by repository.collectSettings { it.codeViewWrap }
            val dark = when (mode) {
                ThemeMode.System -> isSystemInDarkTheme()
                ThemeMode.Light -> false
                ThemeMode.Dark -> true
            }
            SideEffect {
                val bars = if (dark) SystemBarStyle.dark(Color.TRANSPARENT)
                    else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
            }
            HarnessTheme(palette, mode) {
                val scope = rememberCoroutineScope()
                val codeWrap = remember(wrapPreference) { CodeWrapChoice(wrapPreference) { stored -> scope.launch { repository.setCodeWrap(stored) } } }
                val codeViewWrap = remember(codeViewWrapPreference) { CodeViewWrapChoice(codeViewWrapPreference) { wrap -> scope.launch { repository.setCodeViewWrap(wrap) } } }
                CompositionLocalProvider(LocalSpeechRoute provides SpeechRoute(speechComputer, sessions.map { it.client }),
                    LocalCodeFont provides codeFont, LocalCodeSize provides codeSize, LocalTerminalSize provides terminalSize,
                    LocalSetTerminalSize provides { size -> scope.launch { repository.setFontSize(FontSizeKind.Terminal, size) }; Unit }, LocalCodeViewWrap provides codeViewWrap, io.github.mitzacoder.kemiri.features.chat.LocalSharedFiles provides sharedFiles, LocalNotificationCenter provides notifications, LocalProjectMute provides projectMute, LocalCodeWrap provides codeWrap) {
                    if (mcpCallbackError) androidx.compose.material3.AlertDialog(
                        onDismissRequest = { mcpCallbackError = false },
                        title = { androidx.compose.material3.Text("Sign-in could not return") },
                        text = { androidx.compose.material3.Text("No matching MCP sign-in remains on this device. Start sign-in again on the original backend.") },
                        confirmButton = { androidx.compose.material3.TextButton(onClick = { mcpCallbackError = false }) { androidx.compose.material3.Text("OK") } },
                    )
                    io.github.mitzacoder.kemiri.features.settings.DeviceApprovalDialogs(repository)
                    pairingLink?.let { link -> io.github.mitzacoder.kemiri.features.settings.PairDeviceDialog(repository, link) { pairingLink = null; intent?.data = null } }
                    androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.fillMaxSize()) {
                    HarnessApp(repository, connectPayload, onConnectHandled = {
                        connectPayload = null
                        intent?.data = null // Rotation/process recreation must not reopen a consumed import.
                    }, pendingLink = pendingLink, onLinkHandled = {
                        pendingLink = null
                        intent?.data = null
                        intent?.removeExtra(EXTRA_NOTIFICATION_PAYLOAD)
                    })
                    io.github.mitzacoder.kemiri.update.AppUpdateSeam.Notice()
                    }
                }
            }
        }
    }
    /**
     * Using the app, on any screen: a touch (every move of a drag or fling too), a key, the mouse wheel. The notification
     * center throttles what it tells the backends. A mouse move alone does not count. (Typing on the soft keyboard is
     * reported by the composer.) `onUserInteraction` covers keys, trackballs and the start of a touch; it is the hook for
     * keys because `dispatchKeyEvent` is restricted API on a `ComponentActivity`.
     */
    override fun onUserInteraction() { super.onUserInteraction(); notifications.interacted() }
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean { notifications.interacted(); return super.dispatchTouchEvent(ev) }
    override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_SCROLL) notifications.interacted()
        return super.dispatchGenericMotionEvent(ev)
    }
    override fun onStart() {
        super.onStart()
        notifications.setVisible(true)
        io.github.mitzacoder.kemiri.update.AppUpdateSeam.visible(true)
    }
    override fun onStop() {
        notifications.setVisible(false)
        io.github.mitzacoder.kemiri.update.AppUpdateSeam.visible(false)
        super.onStop()
    }
    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("pending-connect", connectPayload)
        outState.putString("pending-link", pendingLink?.encode())
        outState.putStringArrayList("shared-files", ArrayList(sharedFiles.uris.map { it.toString() }))
        sharedFiles.target?.let { outState.putString("shared-target", io.github.mitzacoder.kemiri.data.wireJson.encodeToString(io.github.mitzacoder.kemiri.navigation.Destination.Chat.serializer(), it)) }
        super.onSaveInstanceState(outState)
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        readIntent(intent)
    }
    private fun readIntent(intent: Intent?) {
        if (intent == null) return
        if (sharedFiles.receive(intent)) { intent.action = Intent.ACTION_MAIN; intent.removeExtra(Intent.EXTRA_STREAM); intent.clipData = null; return }
        val data = intent.dataString
        if (data != null && runCatching { java.net.URI(data).path == io.github.mitzacoder.kemiri.features.settings.MCP_CALLBACK_PATH }.getOrDefault(false)) {
            intent.data = null // Never persist the one-time callback in Intent/saved state.
            val repository = (application as HarnessApplication).repository
            val originating = repository.sessions.value.singleOrNull { it.mcp.accepts(data) }
            if (originating == null) mcpCallbackError = true else originating.mcp.receiveCallback(data)
            return
        }
        if (data != null && io.github.mitzacoder.kemiri.features.notifications.relay.validRelayEmailLink(
            data, BuildConfig.RELAY_EMAIL_LINK_DOMAIN)) {
            (application as HarnessApplication).relayEmailLink = data
            intent.data = null
            pendingLink = PendingAppLink.Web("${BuildConfig.APP_ORIGIN}/settings/notifications")
            return
        }
        pairingLink = data?.takeIf { runCatching { java.net.URI(it).path == "/pair" }.getOrDefault(false) }
        if (pairingLink != null) intent.data = null // Never retain a secret-bearing deep link in the activity Intent.
        connectPayload = data?.let(::connectPayloadFromUri)
        pendingLink = when {
            intent.action == ACTION_OPEN_NOTIFICATION -> intent.getStringExtra(EXTRA_NOTIFICATION_PAYLOAD)?.let { PendingAppLink.Notification(it) }
            data != null && isProjectLink(data) -> PendingAppLink.Web(data)
            else -> null
        }
    }
}
