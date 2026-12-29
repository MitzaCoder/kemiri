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

import androidx.compose.ui.platform.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.*
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.ui.geometry.Offset
import androidx.core.net.toUri

internal class BrowserEntry(val count: Int, val attention: Boolean, val open: () -> Unit) {
    val description = "Browser, $count tabs" + if (attention) ", action needed" else ""
}
internal val LocalBrowser = staticCompositionLocalOf<BrowserEntry?> { null }

@Composable
internal fun projectBrowser(context: ProjectScreenContext): BrowserEntry? {
    val client = context.backend.client
    val connection by client.state.collectAsState()
    val project = context.route.projectId
    val fresh = rememberBrowser(client, connection.supports("shared-browser"), connection.generation)
    var cached by remember(client, project) { mutableStateOf<BrowserStatus?>(null) }
    SideEffect { if (fresh != null) cached = fresh }
    val status = fresh ?: cached ?: return null
    if (!status.enabled) return null
    val tabs = status.tabs.filter { it.projectId == project }
    val waiting = tabs.firstOrNull { it.ask != null || it.signIn != null || it.obstacle?.kind == "verification" }
    var open by rememberSaveable(context.backend.config.key, project) { mutableStateOf(false) }
    var selection by rememberSaveable(context.backend.config.key, project) { mutableStateOf<Long?>(null) }
    if (open) {
        if (connection.supports("browser-navigation") && status.capabilities.navigation == true) {
            NavigationSheet(context, status, tabs, selection, { selection = it },
                connection.status == ConnectionStatus.Ready && fresh != null, connection.generation) { open = false }
        } else BrowserSheet(context, status) { open = false }
    }
    return BrowserEntry(tabs.size, waiting != null) {
        selection = waiting?.tabId ?: selection
        open = true
    }
}

private data class PageMenu(val point: Offset, val options: BrowserContextResponse)

@Composable
private fun NavigationSheet(
    context: ProjectScreenContext, status: BrowserStatus, tabs: List<BrowserTab>, selection: Long?,
    select: (Long) -> Unit, online: Boolean, generation: Int, close: () -> Unit,
) {
    val client = context.backend.client
    val tab = tabs.find { it.tabId == selection } ?: tabs.firstOrNull()
    val holder = rememberSaveable { UUID.randomUUID().toString() }
    var section by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }
    val act: (suspend () -> Unit) -> Unit = { block ->
        if (online) scope.launch {
            error = null
            try { block() } catch (_: Exception) {
                currentCoroutineContext().ensureActive()
                error = "Could not complete the request. Try again."
            }
        }
    }
    var dismiss by remember { mutableStateOf<() -> Unit>(close) }
    Dialog({ dismiss() }, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BrowserSystemBars()
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.safeDrawingPadding()) {
                if (tab == null || tab.page == null) {
                    SideEffect { dismiss = close }
                    Row {
                        IconButton(close) { LucideGlyph(Lucide.X, contentDescription = "Close Browser") }
                        TextButton({ section = "Sites" }) { Text("Sites") }
                    }
                    if (section == "Sites") BrowserSites(client,status,act)
                    else Text("No tabs open · A task appears here when its agent opens a page.", Modifier.padding(16.dp))
                } else key(tab.tabId) {
                    val id = tab.tabId
                    val page = tab.page
                    val child = page.pageId != tab.rootPageId
                    val mine = tab.control?.holder == holder
                    val screenWidth = LocalWindowInfo.current.containerSize.width.toLong()
                    val stream = remember(generation) { BrowserStream(client,id,generation) }
                    var confirmed by remember(generation) { mutableStateOf(false) }
                    val driving = online && confirmed && mine
                    val live = online && stream.live(page)
                    var refresh by remember { mutableIntStateOf(0) }
                    var reset by remember { mutableIntStateOf(0) }
                    var desktop by remember { mutableStateOf(false) }
                    var pending by remember { mutableStateOf("") }
                    var stopping by remember { mutableStateOf(false) }
                    var steal by remember { mutableStateOf(false) }
                    var discard by remember { mutableStateOf<(() -> Unit)?>(null) }
                    var destroy by remember { mutableStateOf<BrowserTab?>(null) }
                    var edit by remember(page.pageId,driving) { mutableStateOf(false) }
                    var menu by remember(page.revision,driving) { mutableStateOf<PageMenu?>(null) }
                    var editor by remember { mutableStateOf<PageEditor?>(null) }
                    val device = LocalContext.current
                    val clipboard = device.getSystemService(android.content.ClipboardManager::class.java)
                    val privatePage = stream.focus?.takeIf { driving && it.pageId == page.pageId && it.revision == page.revision }
                    val suggestions = tab.standIn as? BrowserStandInDatalist
                    val blocked = tab.standIn != null && suggestions == null
                    val window = LocalView.current
                    LaunchedEffect(online, driving, stream.focus?.focus, blocked) {
                        if (!online || (!driving || stream.focus?.focus == "none") && !blocked && !edit && section.isEmpty()) {
                            window.windowInsetsController?.hide(android.view.WindowInsets.Type.ime())
                        }
                    }
                    val inputAllowed by rememberUpdatedState(driving && !blocked && section.isEmpty() && !edit)
                    val currentPage by rememberUpdatedState(page)
                    val input = remember(stream) { BrowserInput(id) {
                        inputAllowed && stream.live(currentPage) && client.sendBinary(it)
                    } }
                    fun take(force: Boolean) {
                        pending = "Taking over…"
                        act {
                            try {
                                val answer = client.request(BrowserTakeoverRequest(tabId = id, holder = holder, label = "this phone", steal = force))
                                confirmed = answer.granted
                                steal = !answer.granted
                                if (confirmed) select(id)
                            } finally { pending = "" }
                        }
                    }
                    LaunchedEffect(stream,online,refresh) {
                        if (online) {
                            launch(start = CoroutineStart.UNDISPATCHED) { stream.watch(screenWidth.coerceIn(160,3840)) }
                            if (mine && !confirmed) take(false)
                        } else { confirmed = false; stream.focus = null }
                    }
                    LaunchedEffect(mine) {
                        if (!mine) { confirmed = false; stream.focus = null; desktop = false }
                    }
                    fun release(next: () -> Unit) {
                        if (!mine) { next(); return }
                        if (!online) {
                            client.leaveBrowser(id,holder)
                            android.widget.Toast.makeText(device,"Offline · Returning control on reconnect",android.widget.Toast.LENGTH_LONG).show()
                            next()
                            return
                        }
                        pending = "Returning…"
                        act {
                            try {
                                client.request(BrowserHandbackRequest(tabId = id, holder = holder))
                                confirmed = false
                                stream.focus = null
                                next()
                            } finally { pending = "" }
                        }
                    }
                    fun leave(next: () -> Unit) {
                        if (pending.isNotEmpty()) return
                        if (mine && !tab.downloads.isNullOrEmpty()) discard = { release(next) }
                        else release(next)
                    }
                    fun navigate(action: String, url: String? = null, target: Long? = null) {
                        if (!driving) return
                        edit = false
                        section = ""
                        menu = null
                        act { client.request(BrowserNavigateRequest(tabId = id, holder = holder, pageId = page.pageId,
                            revision = page.revision, action = action, url = url, targetPageId = target)) }
                    }
                    fun contextAction(action: String, point: Offset?) {
                        menu = null
                        act {
                            val result = client.request(BrowserContextRequest(tabId = id, holder = holder, pageId = page.pageId,
                                revision = page.revision, action = action, x = point?.x?.toDouble(), y = point?.y?.toDouble()))
                            if (!stream.live(page) || !confirmed) return@act
                            if (action == "menu" && !result.handled && point != null) {
                                // Never activate a link as part of a long press.
                                if (!result.link && !result.selection) input.tap(point,2)
                                menu = PageMenu(point,result.copy(selection = result.selection || !result.link))
                            }
                            result.text?.let { clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Selection",it)) }
                        }
                    }
                    fun paste() {
                        val text = clipboard.primaryClip?.getItemAt(0)?.text?.toString()
                        menu = null
                        section = ""
                        if (text.isNullOrEmpty()) section = "Paste text"
                        else scope.launch { withFrameNanos { }; input.text(text) }
                    }
                    fun back() {
                        when {
                            edit -> edit = false
                            menu != null -> menu = null
                            section.isNotEmpty() -> section = ""
                            driving && page.canBack -> navigate("back")
                            driving && child -> navigate("close",target = page.pageId)
                            else -> leave(close)
                        }
                    }
                    SideEffect { dismiss = { back() } }
                    if (steal) AlertDialog({ steal = false }, title = { Text("Take over from ${tab.control?.label ?: "another device"}?") },
                        confirmButton = { TextButton({ steal = false; take(true) }) { Text("Take over") } },
                        dismissButton = { TextButton({ steal = false }) { Text("Cancel") } })
                    discard?.let { proceed -> AlertDialog({ discard = null }, title = { Text("Discard unsaved downloads?") },
                        confirmButton = { TextButton({ discard = null; proceed() }) { Text("Discard and hand back") } },
                        dismissButton = { TextButton({ discard = null }) { Text("Stay") } }) }
                    destroy?.let { other -> AlertDialog({ destroy = null }, title = { Text("Close ${other.label}?") },
                        text = { Text("The agent will lose this page.") },
                        confirmButton = { TextButton({ destroy = null; act { client.request(BrowserCloseRequest(tabId = other.tabId)) } }) { Text("Close tab") } },
                        dismissButton = { TextButton({ destroy = null }) { Text("Cancel") } }) }

                    val short = LocalWindowInfo.current.containerSize.let { it.width > it.height } ||
                        WindowInsets.ime.getBottom(LocalDensity.current) > 0
                    val address = privatePage?.url ?: if (tab.control == null && !child && tab.url.startsWith(page.origin)) tab.url else page.origin
                    val driver = when {
                        !online -> "Control unknown"
                        driving -> "This device driving"
                        mine -> "Restoring control…"
                        tab.control != null -> "${tab.control.label} driving"
                        tab.driver == "agent" -> "Agent driving"
                        else -> "Nobody driving"
                    }
                    BrowserToolbar(tab, page, address, tabs.size, driving, short, edit, { edit = it },
                        { section = it }, { leave(close) }, { action,url -> navigate(action,url) })
                    error?.let { TextButton({ error = null }) { Text(it,color = MaterialTheme.colorScheme.error) } }
                    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerLow)) {
                        val width = maxWidth.value.toLong().coerceIn(160,4096)
                        val height = maxHeight.value.toLong().coerceIn(160,4096)
                        LaunchedEffect(driving, page.pageId, page.origin, width, height, desktop, blocked, menu, edit) {
                            if (driving && !blocked && menu == null && !edit && pending.isEmpty() && status.capabilities.phone == true) {
                                delay(120)
                                try { client.request(BrowserLayoutRequest(tabId = id, holder = holder,
                                    host = page.origin.toUri().host.orEmpty(), width = width, height = height,
                                    fit = !desktop, layout = "desktop".takeIf { desktop })) }
                                catch (_: Exception) { currentCoroutineContext().ensureActive(); if (stream.live(page)) error = "Could not resize the page." }
                            }
                        }
                        val active = driving && live && inputAllowed && menu == null && pending.isEmpty()
                        var magnified by remember { mutableStateOf(false) }
                        BrowserCanvas(stream,page,holder.takeIf { active },driving,input,"Shared page, ${page.origin}, $driver",reset,
                            Modifier.fillMaxSize(), { magnified = it }, { point,count ->
                                editor?.finish()
                                input.tap(point,count)
                                editor?.let { it.requestFocus(); it.context.getSystemService(android.view.inputmethod.InputMethodManager::class.java).showSoftInput(it,0) }
                            }, { point ->
                                editor?.finish()
                                contextAction("menu",point)
                            })
                        // A desktop watch often leaves room below the frame. Never cover the
                        // page and keep pinch available by hiding the list while zoomed.
                        val watched = stream.frame?.size
                        if (!mine && tab.control == null && live && watched != null && tab.steps.isNotEmpty()) {
                            val heightUsed = maxWidth * (watched.height.toFloat() / watched.width)
                            if (maxHeight - heightUsed >= 96.dp && !magnified) {
                                Column(Modifier.fillMaxWidth().padding(top = heightUsed).verticalScroll(rememberScrollState()).padding(12.dp)) {
                                    Text("Recent steps",style = MaterialTheme.typography.titleSmall)
                                    tab.steps.asReversed().forEach { Text(it.text,Modifier.padding(vertical = 6.dp),
                                        style = MaterialTheme.typography.bodyMedium,color = MaterialTheme.colorScheme.onSurfaceVariant) }
                                }
                            }
                        }
                        val keyboard = stream.focus
                        if (driving && keyboard != null && keyboard.pageId == page.pageId && keyboard.focus != "none" &&
                            !edit && section.isEmpty() && menu == null && !blocked && !stream.ended && stream.boundary?.state != "stale") {
                            BrowserKeyboard(input,keyboard.focus,keyboard.sensitive) { editor = it }
                        }
                        val obstacle = tab.obstacle
                        val ask = tab.ask
                        val stale = stream.ended || stream.boundary?.state == "stale"
                        if (section.isNotEmpty()) Surface(Modifier.fillMaxSize()) {
                            Column {
                                TextButton({ section = "" }) { Text("‹  Back to page") }
                                if (section == "Sites") BrowserSites(client,status,act)
                                else Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp)) {
                                    Text(section,style = MaterialTheme.typography.titleMedium)
                                    when (section) {
                                        "All tabs" -> tabs.forEach { other ->
                                            BrowserTabRow(listOfNotNull(other.taskId,other.label).joinToString(" "), "${other.host} · ${other.control?.label ?: other.driver}",
                                                other == tab && !child, {
                                                    if (other != tab) leave { select(other.tabId); section = "" }
                                                    else if (child) navigate("select",target = tab.rootPageId)
                                                    else section = ""
                                                }, { destroy = other })
                                            other.children.orEmpty().forEach { window ->
                                                BrowserTabRow(window.origin.ifEmpty { "New tab" }, "Temporary · Closes on hand-back",
                                                    other == tab && window.pageId == page.pageId,
                                                    { navigate("select",target = window.pageId) }, { navigate("close",target = window.pageId) },
                                                    nested = true, enabled = driving && other == tab)
                                            }
                                        }
                                        "More" -> {
                                            Text(if (driving) "Input isn’t recorded. The agent can see the page after hand-back." else "Take over to browse")
                                            MenuRow("Forward",driving && page.canForward) { navigate("forward") }
                                            MenuRow(if (page.load == "loading") "Cancel loading" else "Reload",driving) { navigate(if (page.load == "loading") "cancel" else "reload") }
                                            MenuRow("New tab",driving) { navigate("new") }
                                            listOf("Recent steps","Downloads","Sites").forEach { name -> MenuRow(name) { section = name } }
                                            MenuRow("Fit page") { desktop = false; reset++; section = "" }
                                            MenuRow("Desktop layout",driving) { desktop = true; section = "" }
                                            MenuRow("Copy selection",driving) { section = ""; contextAction("copy",null) }
                                            MenuRow("Paste text",driving) { paste() }
                                            if (child) MenuRow("Close window",driving) { navigate("close",target = page.pageId) }
                                            MenuRow("Close tab",online) { destroy = tab }
                                            MenuRow("Close Browser") { leave(close) }
                                        }
                                        "Recent steps" -> tab.steps.asReversed().forEach { Text(it.text,Modifier.padding(vertical = 8.dp)) }
                                        "Downloads" -> if (driving && !tab.downloads.isNullOrEmpty()) BrowserDownloads(tab,holder,client,act) else Text("No downloads")
                                        "Connection" -> SelectionContainer { Text(page.origin + "\n" + when (page.security) {
                                            "secure" -> "Secure connection. This does not verify the site’s content."
                                            "insecure" -> "Not secure"
                                            else -> "Connection not verified"
                                        }) }
                                        "Paste text" -> {
                                            var draft by remember { mutableStateOf("") }
                                            OutlinedTextField(draft,{ draft = it })
                                            Button({ section = ""; scope.launch { withFrameNanos { }; input.text(draft) } }) { Text("Paste") }
                                        }
                                    }
                                }
                            }
                        } else if (!online || stale) {
                            var age by remember { mutableLongStateOf(0) }
                            LaunchedEffect(stream.frame) {
                                while (true) { age = (android.os.SystemClock.elapsedRealtime() - (stream.frame?.received ?: 0)) / 1000; delay(1000) }
                            }
                            Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface.copy(alpha=.78f)),contentAlignment = Alignment.Center) {
                                if (online) Button({ refresh++ }) { Text("Old picture · Refresh") }
                                else Text("Reconnecting" + if (stream.frame == null) "" else " · Last picture ${age}s ago")
                            }
                        } else if (tab.signIn != null && !mine) {
                            Surface(Modifier.fillMaxSize()) { SignInPrompt(client,tab.signIn,act) { take(false) } }
                        } else if (ask != null || obstacle?.kind == "never" || page.load == "failed" || stream.boundary?.state == "private" || !tab.loaded) {
                            Surface(Modifier.fillMaxSize()) {
                                Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp)) {
                                    when {
                                        ask != null -> {
                                            Text("May agents open ${ask.host}?")
                                            var answered by remember(ask) { mutableStateOf(false) }
                                            ask.options.forEach { option ->
                                                MenuRow(option,!answered) {
                                                    act {
                                                        val question = context.board.view.value.question(ask.questionId) ?: return@act
                                                        context.board.answer(question.id,question.revision,option)
                                                        answered = true
                                                    }
                                                }
                                            }
                                        }
                                        obstacle?.kind == "never" -> {
                                            Text("Blocked by Never · ${obstacle.host}")
                                            MenuRow("Sites") { section = "Sites" }
                                            MenuRow("Back") { back() }
                                        }
                                        stream.boundary?.state == "private" -> Text("Private page · $driver")
                                        !tab.loaded -> Text("Waiting for the tab to reopen…")
                                        else -> {
                                            Text("Couldn’t load ${page.pendingHost ?: page.origin}",style = MaterialTheme.typography.titleLarge)
                                            Text(page.error ?: "The page did not respond.")
                                            MenuRow("Retry",driving) { navigate("reload") }
                                            MenuRow("Back") { back() }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if (driving && blocked && section.isEmpty()) {
                        HorizontalDivider()
                        Surface(Modifier.fillMaxWidth().heightIn(max = if (short) 212.dp else 308.dp)) {
                            BrowserPrompts(tab,holder,client,act,inline = true)
                        }
                    }
                    if (driving && suggestions != null && section.isEmpty()) {
                        fun respond(value: String?) = act {
                            client.request(BrowserStandInAnswerRequest(tabId = id,holder = holder,standIn = suggestions.id,value = value,cancel = value == null))
                        }
                        Row(Modifier.horizontalScroll(rememberScrollState())) {
                            suggestions.options.forEach { option ->
                                TextButton({ respond(option.value) }) { Text(option.label ?: option.value) }
                            }
                            TextButton({ respond(null) }) { Text("Cancel") }
                        }
                    }
                    menu?.let { choice ->
                        Row(Modifier.horizontalScroll(rememberScrollState())) {
                            if (choice.options.selection) TextButton({ contextAction("copy",choice.point) }) { Text("Copy selection") }
                            if (choice.options.link) {
                                TextButton({ contextAction("copyLink",choice.point) }) { Text("Copy link") }
                                TextButton({ contextAction("openLink",choice.point) }) { Text("Open in new tab") }
                            }
                            if (choice.options.editable) TextButton({ paste() }) { Text("Paste text") }
                            TextButton({ menu = null }) { Text("Cancel") }
                        }
                    }
                    if (driving && !tab.downloads.isNullOrEmpty() && section.isEmpty()) {
                        Column(Modifier.heightIn(max = 90.dp).verticalScroll(rememberScrollState())) { BrowserDownloads(tab,holder,client,act) }
                    }
                    if (section.isEmpty()) tab.obstacle?.let {
                        val notice = when (it.kind) {
                            "verification" -> "Site check · ${it.host} needs a person. The agent can’t continue."
                            "rateLimit" -> "Rate limit · ${it.host}"
                            "refused" -> "Access refused · ${it.host}"
                            else -> null
                        }
                        if (notice != null) Text(notice,Modifier.padding(horizontal = 12.dp))
                    }
                    DriverDock(tab,driver,online,driving,live,short,pending,stopping,status.capabilities.input == true,
                        stop = {
                            stopping = true
                            act { try { client.request(BrowserStopRequest(tabId = id,resume = tab.stopped == true)) } finally { stopping = false } }
                        }, control = {
                            when {
                                mine -> leave { section = "" }
                                tab.control != null -> steal = true
                                else -> take(false)
                            }
                        })
                }
            }
        }
    }
}
