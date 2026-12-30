package io.github.mitzacoder.kemiri.navigation

import io.github.mitzacoder.kemiri.ui.rememberAppTime
import io.github.mitzacoder.kemiri.features.apps.LocalProjectApps
import io.github.mitzacoder.kemiri.features.apps.RunningAppsSheet
import io.github.mitzacoder.kemiri.features.apps.activeAppCount
import io.github.mitzacoder.kemiri.features.apps.appCountLabel
import io.github.mitzacoder.kemiri.features.coordinators.*
import io.github.mitzacoder.kemiri.features.chat.ThisChatMenuGroup

import io.github.mitzacoder.kemiri.features.changes.supportsTaskReview
import androidx.compose.animation.*
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.settings.ConnectionBadge
import io.github.mitzacoder.kemiri.features.settings.ProjectSection
import io.github.mitzacoder.kemiri.features.status.ReleaseLine
import io.github.mitzacoder.kemiri.features.status.SERVER_STATUS_FEATURE
import io.github.mitzacoder.kemiri.features.status.StatusGlyphs
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * The chat's top bar, the twin of the web's `ProjectChat` header: the project's name over a meta line (backend ·
 * coordinator model · running tool · release), a title conversation switcher, Tasks with its count always in the row, and
 * Info, Memory, the mute bell and Settings beside them on a wide screen or in a "⋯" menu on a phone. The menu carries a
 * dot in the connection's tone when it is not connected, the connection badge and the release.
 */

/**
 * The header's mute bell, provided by the notifications feature (track F) around the app. Null, or a null [muted] flow
 * for a backend, hides the bell.
 */
interface ProjectMute {
    /** Whether this device has [projectId] muted; null when [backend] cannot push to this device. */
    fun muted(backend: BackendSession, projectId: String): StateFlow<Boolean>?
    suspend fun toggle(backend: BackendSession, projectId: String)
}

val LocalProjectMute = staticCompositionLocalOf<ProjectMute?> { null }

/** One control in the header: a panel tab or a utility (mute, settings). */
private data class HeaderAction(
    val id: String,
    /** What it is called, count included, for accessibility. */
    val name: String,
    val label: String,
    val icon: LucideIcon,
    val count: String? = null,
    val detail: String? = null,
    val overflowOnly: Boolean = false,
    val needsYouBadge: Boolean = false,
    /** Tasks stays in the row on a phone. */
    val primary: Boolean = false,
    val pressed: Boolean = false,
    val onClick: () -> Unit,
)

/** Where the header's row is wide enough for every control (a tablet, or a phone in landscape). */
private val INLINE_HEADER_WIDTH: Dp = 600.dp
/** Where Tasks also shows its label. */
private val PRIMARY_LABELS_HEADER_WIDTH: Dp = 720.dp
/** Where every panel button shows its label. */
private val LABELLED_HEADER_WIDTH: Dp = 960.dp

enum class ConnectionTone { Ok, Warn, Error, Muted }

fun connectionTone(status: ConnectionStatus): ConnectionTone = when (status) {
    ConnectionStatus.Ready -> ConnectionTone.Ok
    ConnectionStatus.Connecting, ConnectionStatus.Reconnecting -> ConnectionTone.Warn
    ConnectionStatus.Closed -> ConnectionTone.Error
    ConnectionStatus.Idle -> ConnectionTone.Muted
}

private fun threadOf(id: String?): String = id?.ifBlank { null } ?: MAIN_THREAD_ID

/** A model as it reads: its catalog name, else provider/id, "No model" when none is chosen (web `modelLabel`). */
fun modelLabel(model: ModelRef?, models: List<ModelInfo>): String {
    if (model == null) return "No model"
    return models.firstOrNull { it.provider == model.provider && it.modelId == model.modelId }?.name ?: "${model.provider}/${model.modelId}"
}

/**
 * Coordinator chats show the project under the name on phones. The name opens the roster, and its amber count is for other
 * coordinators only. Background jobs and worker transcripts still show their own title and have a Back button.
 */
@Composable
fun ProjectHeaderTitle(context: ProjectScreenContext, width: Dp, openProjects: (() -> Unit)? = null) {
    val backend = context.backend
    val route = context.route
    val client = backend.client
    val projects by backend.projects.collectAsStateWithLifecycle()
    val models by backend.models.collectAsStateWithLifecycle()
    val connection by client.state.collectAsStateWithLifecycle()
    val status by backend.serverStatus.status.collectAsStateWithLifecycle()
    val project = projects.firstOrNull { it.id == route.projectId }
    val now = rememberAppTime(15_000)
    val thread = threadOf(route.threadId) != MAIN_THREAD_ID
    val workers = projectWorkers(context, route.workerId != null && connection.supports("workers"))?.value?.workers.orEmpty()
    val threads = projectThreads(context, connection.supports("threads"))?.value?.threads.orEmpty()
    val worker = route.workerId?.let { id -> workers.firstOrNull { it.id == id && threadOf(it.threadId) == threadOf(route.threadId) } }
    val threadSummary = if (thread) threads.firstOrNull { it.id == route.threadId } else null
    val coordinator = if (connection.supports("coordinators")) coordinatorForChat(route, threads) else null
    val direct = connection.chatWork(coordinator)?.work == "direct"
    val otherAttention = coordinator?.let { otherCoordinatorsNeedingAttention(threads, it.id) } ?: 0
    val title = when {
        coordinator != null -> coordinator.title
        route.workerId != null -> worker?.title?.ifBlank { null } ?: route.workerId
        thread -> threadSummary?.title?.ifBlank { null } ?: route.threadId.orEmpty()
        else -> project?.name ?: "Project"
    }
    val meta = buildList {
        when {
            route.workerId != null -> { add(route.workerId); project?.let { add(it.name) } }
            thread -> {
                add("Background job of " + (project?.name ?: "project"))
                threadSummary?.model?.let { add(modelLabel(it, models)) }
                threadSummary?.let { add(io.github.mitzacoder.kemiri.features.panels.threadActivity(it)) }
            }
            else -> {
                add("Main chat"); add(backend.config.name)
                project?.let { add(modelLabel(it.coordinator.model, models)) }
                project?.activity?.runningTool?.let { tool ->
                    val elapsed = elapsedFor(tool.startedAt, now)
                    add("Running ${tool.name}${if (elapsed.isNotEmpty()) " · $elapsed" else ""}")
                }
            }
        }
    }
    val away = connectionAwayWord(connection.status)
    val parentTitle = io.github.mitzacoder.kemiri.features.chat.chatParentTitle(route, threads)
    val jobState = when {
        route.workerId != null -> worker?.let { io.github.mitzacoder.kemiri.features.chat.workerStateLine(it.status, parentTitle) }
        thread && coordinator == null -> threadSummary?.let { io.github.mitzacoder.kemiri.features.chat.jobStateLine(io.github.mitzacoder.kemiri.features.chat.threadState(it), parentTitle) }
        else -> null
    }
    val canSwitch = route.workerId == null && connection.supports("threads")
    var switcher by rememberSaveable(route) { mutableStateOf(false) }
    var coordinatorPage by rememberSaveable(route) { mutableStateOf<String?>(null) }
    if (connection.supports("coordinators")) when (coordinatorPage) {
        "new" -> CoordinatorEditor(context, null, dismiss = { coordinatorPage = null })
        "manage" -> CoordinatorManager(context, threads, dismiss = { coordinatorPage = null })
    }
    val background = project?.activity?.backgroundJobs ?: io.github.mitzacoder.kemiri.features.chat.backgroundJobCounts(threads)
    if (switcher && canSwitch) ConversationSwitcher(context, threads, now, onCoordinatorPage = { coordinatorPage = it }) { switcher = false }
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (route.workerId != null || (thread && coordinator == null)) {
            val back = if (context.goBack != null) "Back" else if (route.workerId != null && thread) "Back to the background job" else "Back to Main chat"
            IconButton(onClick = { context.goBack?.invoke() ?: context.navigate(if (route.workerId != null) route.copy(workerId = null) else route.copy(threadId = null, workerId = null)) },
                modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).semantics { contentDescription = back }) { LucideGlyph(Lucide.ArrowLeft, size = 18.dp) }
        }
        else if (openProjects != null) IconButton(onClick = openProjects) {
            LucideGlyph(Lucide.Menu, size = 20.dp, contentDescription = "Open projects")
        }
        if (openProjects != null && coordinator != null) {
            val showProject = LocalDensity.current.fontScale <= 1.5f
            Row(Modifier.weight(1f).heightIn(min = 48.dp).clickable(role = Role.Button, onClickLabel = "Switch conversation") { switcher = true }
                .semantics(mergeDescendants = true) {
                    if (otherAttention > 0) stateDescription = "$otherAttention other coordinators need attention"
                }.padding(vertical = 5.dp, horizontal = 2.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                CoordinatorMark(coordinator, working = coordinatorBadges(coordinator).let { it.working && !it.paused && !coordinator.archived })
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        val rise = with(LocalDensity.current) { 5.dp.roundToPx() }
                        AnimatedContent(title, Modifier.weight(1f, fill = false), transitionSpec = {
                            (slideInVertically(tween(220)) { rise } + fadeIn(tween(220))) togetherWith fadeOut(tween(150))
                        }) { name -> Text(name, style = MaterialTheme.typography.titleMedium, fontSize = 15.sp,
                            lineHeight = 20.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                        val turn by animateFloatAsState(if (switcher) 180f else 0f, tween(220), label = "Switcher chevron")
                        LucideGlyph(Lucide.ChevronDown, Modifier.rotate(turn), size = 14.dp)
                        if (!showProject) questionBadgeText(otherAttention)?.let { HeaderBadge(it, attention = true) }
                    }
                    if (direct) Text(BUILDS_ITSELF, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.accent2)
                    else if (showProject) Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(project?.name ?: "Project", Modifier.weight(1f, fill = false), style = MaterialTheme.typography.labelSmall,
                            lineHeight = 14.sp, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        questionBadgeText(otherAttention)?.let { HeaderBadge(it, attention = true) }
                    }
                }
            }
        } else Column(Modifier.weight(1f, fill = false).then(if (canSwitch) Modifier.heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClickLabel = "Switch conversation") { switcher = true }
            .semantics(mergeDescendants = true) {
                if (coordinator == null && threadSummary == null) stateDescription = "${background.needsYou} needs you, ${background.working} working"
                else if (otherAttention > 0) stateDescription = if (otherAttention == 1L) "1 other coordinator needs attention"
                    else "$otherAttention other coordinators need attention"
            } else Modifier)) {
            if (coordinator != null) Text(project?.name ?: "Project", style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (coordinator != null) CoordinatorMark(coordinator)
                Text(title, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (canSwitch) LucideGlyph(Lucide.ChevronDown, size = 16.dp)
                questionBadgeText(otherAttention)?.let { HeaderBadge(it, attention = true) }
            }
            if (direct) Text(BUILDS_ITSELF, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.accent2)
            // A job's one state line replaces the project-wide counts, which the conversation list shows.
            if (canSwitch && coordinator == null && jobState != null) io.github.mitzacoder.kemiri.features.chat.JobStateText(jobState)
            else if (canSwitch && coordinator == null) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(if (thread) "Background job" else "Main chat", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgSubtle)
                HeaderBadge(background.needsYou.toString(), attention = true)
                Surface(shape = CircleShape, color = Jarvis.colors.surface2, contentColor = Jarvis.colors.fgMuted) {
                    Text(background.working.toString(), Modifier.padding(horizontal = 6.dp, vertical = 2.dp), style = MaterialTheme.typography.labelSmall)
                }
            }
            if (!canSwitch && jobState != null) io.github.mitzacoder.kemiri.features.chat.JobStateText(jobState)
            else if (!canSwitch) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(meta.joinToString(" · "), Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgSubtle,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                // The release is in the menu on a phone, so the line stays one line; a tablet has room for it here.
                if (route.workerId == null && width >= INLINE_HEADER_WIDTH && connection.supports(SERVER_STATUS_FEATURE) && status != null) {
                    Text("·", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgSubtle)
                    ReleaseLine(status, compact = true)
                }
                if (away != null) {
                    Text("·", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgSubtle)
                    Text(away, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.warning, maxLines = 1)
                }
            }
        }
    }
}

/** The word the header's line ends with while the backend is not connected (web: the transcript's state, in amber). */
fun connectionAwayWord(status: ConnectionStatus): String? = when (status) {
    ConnectionStatus.Ready -> null
    ConnectionStatus.Idle, ConnectionStatus.Connecting -> "connecting"
    ConnectionStatus.Reconnecting -> "reconnecting"
    ConnectionStatus.Closed -> "stopped"
}

/** The rows under Needs you in the list the Tasks button opens: this coordinator's, or everyone's. */
@Composable
internal fun rememberTaskAttentionCount(context: ProjectScreenContext): Long {
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val threads = rememberCoordinatorThreads(context, connection.supports("task-coordinator") && connection.supports("coordinators"))
    val requests by context.backend.client.adminRequests.collectAsStateWithLifecycle()
    // Their cards stand at the top of the Tasks list, whichever coordinator is open.
    val admin = requests.count { it.projectId == context.route.projectId && it.status == "waiting" }
    val all = rememberAllCoordinators(LocalContext.current, context.route)
    val coordinators = coordinatorRoster(threads).filter { all || it.id == coordinatorOfThread(context.route.threadId, threads) }
    if (coordinators.isNotEmpty()) return admin + rowsThatNeedYou(coordinators)
    val board = context.board
    val taskState = connection.supports("task-state")
    val count by remember(board, taskState) {
        board.select { view ->
            if (taskState && view.tasks.any { it.state != null })
                io.github.mitzacoder.kemiri.features.tasks.board.needsYouCount(view.tasks, view.questions).toLong()
            else view.openQuestionCount.toLong()
        }
    }.collectAsStateWithLifecycle(remember(board) { board.view.value.openQuestionCount.toLong() })
    return admin + count
}

/**
 * The header's controls for a project route. [panel] is the open panel (a toggle closes it on a tablet); [width] is the
 * chat column's width, which decides between the inline row and the phone's menu.
 */
@Composable
fun RowScope.ProjectHeaderActions(context: ProjectScreenContext, panel: Destination.Panel?, width: Dp, close: () -> Unit, tasksInTabs: Boolean, questions: Long) {
    val backend = context.backend
    val route = context.route
    val client = backend.client
    val connection by client.state.collectAsStateWithLifecycle()
    val tabs = rememberPanelTabs(client)
    val board = context.board
    val workers = projectWorkers(context, route.workerId != null && connection.supports("workers"))?.value?.workers.orEmpty()
    val mute = LocalProjectMute.current
    // Asked again on every connection: whether the bell shows depends on what the backend supports.
    val mutedFlow = remember(mute, backend, route.projectId, connection.hello) { mute?.muted(backend, route.projectId) }
    val muted = mutedFlow?.collectAsStateWithLifecycle()?.value
    val scope = rememberCoroutineScope()
    val status by backend.serverStatus.status.collectAsStateWithLifecycle()
    val apps = LocalProjectApps.current
    val appRows = apps?.list?.apps
    val activeApps = activeAppCount(appRows.orEmpty())
    val appsAvailable = connection.supports(HarnessFeature.APPS)
    val appsDetail = when {
        !appsAvailable -> null
        connection.status != ConnectionStatus.Ready -> "Offline"
        apps?.error != null -> "Unavailable"
        appRows == null -> "Loading…"
        activeApps == 0 -> "None"
        else -> appCountLabel(appRows)
    }
    var showApps by rememberSaveable(backend.config.key, route.projectId) { mutableStateOf(false) }
    if (showApps && appsAvailable) RunningAppsSheet(board, apps, dismiss = { showApps = false })

    fun toggle(tab: PanelTab) { if (panel?.tab == tab) close() else context.navigate(Destination.Panel(route, tab)) }
    val hasTaskStates by remember(board) { board.select { it.tasks.any { task -> task.state != null } } }
        .collectAsStateWithLifecycle(false)
    val derivedCounts = connection.supports("task-state") && hasTaskStates
    val tasksName = if (connection.supports(HarnessFeature.TASK_REPORTS)) "Tasks" else "Board"
    // A worker's page offers what reads its transcript: its context and memory (web `WorkerTranscript`).
    val worker = route.workerId != null
    val browser = io.github.mitzacoder.kemiri.features.browser.LocalBrowser.current
    val actions = buildList {
        if (browser != null) add(HeaderAction("browser", browser.description, "Browser", Lucide.Globe,
            browser.count.takeIf { it > 0 }?.toString(), primary = true, needsYouBadge = browser.attention, onClick = browser.open))
        if (PanelTab.Board in tabs && !worker && !tasksInTabs) add(HeaderAction("board", tasksName + if (questions > 0) " (${if (derivedCounts) "$questions need you" else questionsWaitingLabel(questions)})" else "", tasksName,
            StatusGlyphs.ClipboardList, questionBadgeText(questions), primary = true, pressed = panel?.tab == PanelTab.Board) { toggle(PanelTab.Board) })
        if (PanelTab.Info in tabs) add(HeaderAction("info", if (worker) "This worker's context" else "Conversation info", "Info", Lucide.Info, pressed = panel?.tab == PanelTab.Info) { toggle(PanelTab.Info) })
        if (PanelTab.Skills in tabs && !worker) add(HeaderAction("skills", "Skills", "Skills", Lucide.Sparkles, pressed = panel?.tab == PanelTab.Skills) { toggle(PanelTab.Skills) })
        if (PanelTab.PullRequests in tabs && !worker) add(HeaderAction("pull-requests", "Pull requests", "Pull requests", Lucide.Code, overflowOnly = true, pressed = panel?.tab == PanelTab.PullRequests) { toggle(PanelTab.PullRequests) })
        if (PanelTab.Artifacts in tabs) add(HeaderAction("artifacts", "Artifacts", "Artifacts", Lucide.Paperclip, pressed = panel?.tab == PanelTab.Artifacts) { toggle(PanelTab.Artifacts) })
        if (PanelTab.Memory in tabs) add(HeaderAction("memory", "Memory", "Memory", StatusGlyphs.BookOpen, pressed = panel?.tab == PanelTab.Memory) { toggle(PanelTab.Memory) })
        // The old panel tabs were the only route to Artifacts. Keep it reachable from the header too.
        val checkoutWorker = workers.firstOrNull { it.id == route.workerId }
        val checkout = io.github.mitzacoder.kemiri.features.files.preferredCheckout(checkoutWorker, checkoutWorker?.threadId ?: route.threadId)
        if (connection.supports("project-files")) {
            add(HeaderAction("files", "Browse files in this checkout", "Files", Lucide.FileText) {
                context.navigate(context.repository.resumeCode(route).takeIf { route.workerId == null } ?: Destination.Files(route, root = checkout, taskId = context.taskOrigin))
            })
            if (connection.supports("project-changes-working") && connection.supports("project-changes")) {
                val title = when (checkout) {
                    is CodeRootWorker -> "Workspace · ${checkoutWorker?.title?.ifBlank { checkoutWorker.id } ?: checkout.workerId}"
                    is CodeRootThread -> "Conversation checkout"
                    else -> "Project folder"
                }
                add(HeaderAction("working-changes", "Changes", "Changes", Lucide.Code, overflowOnly = true) {
                    val remembered = context.repository.resumeCode(route, changesOnly = true).takeIf { route.workerId == null }
                    if (remembered != null) context.navigate(remembered)
                    else if (checkout is CodeRootProject && connection.supportsTaskReview()) context.navigate(Destination.TaskChangesIndex(route))
                    else context.navigate(Destination.WorkingChanges(route, checkout, title, taskId = checkoutWorker?.taskId))
                })
            }
        }
        // A shell on this backend in the project's folder (a worker's page: in its workspace), on a screen of its own.
        if (connection.supports(HarnessFeature.TERMINAL)) {
            val workspace = route.workerId?.let { id -> workers.firstOrNull { it.id == id }?.workspacePath }
            add(HeaderAction("terminal", if (worker && workspace != null) "Open a terminal in this worker's workspace" else if (worker) "Open a terminal in the project folder" else "A terminal on this backend, in the project folder",
                "Terminal", Lucide.Terminal) { context.navigate(Destination.Terminal(backend.config.key, route.projectId, route.workerId)) })
        }
        if (appsDetail != null) add(HeaderAction("apps", "Running apps · $appsDetail", "Running apps", Lucide.Layers,
            detail = appsDetail, overflowOnly = true) { showApps = true })
        if (!worker && connection.supports("schedules")) add(HeaderAction(
            "schedules", "Scheduled tasks", "Scheduled tasks", StatusGlyphs.CalendarClock, overflowOnly = true,
        ) { context.navigate(Destination.ProjectSettings(route, ProjectSection.Schedules)) })
        if (mute != null && muted != null && !worker) add(HeaderAction("mute", if (muted) "Unmute notifications for this project" else "Mute notifications for this project",
            if (muted) "Unmute notifications" else "Mute notifications", if (muted) StatusGlyphs.BellOff else StatusGlyphs.Bell, pressed = muted) {
            scope.launch { mute.toggle(backend, route.projectId) }
        })
        if (!worker) add(HeaderAction("settings", "Project settings", "Project settings", Lucide.Settings2) { context.navigate(Destination.ProjectSettings(route)) })
    }
    val inline = width >= INLINE_HEADER_WIDTH
    val labelled = width >= LABELLED_HEADER_WIDTH
    val primaryLabelled = width >= PRIMARY_LABELS_HEADER_WIDTH
    val tone = connectionTone(connection.status)
    if (inline) {
        // The mute bell and the gear stay icons at every width, as on the web.
        actions.filterNot { it.overflowOnly }.forEach {
            HeaderButton(it, showLabel = it.id !in setOf("mute", "settings") && (labelled || (primaryLabelled && it.primary)))
        }
        Box(Modifier.padding(horizontal = 4.dp)) { ConnectionBadge(connection.status, connection.attempt) }
    } else actions.filter { it.primary }.forEach { HeaderButton(it, showLabel = false) }
    val foldedApps = activeApps > 0 && width < 400.dp && tone == ConnectionTone.Ok
    if (activeApps > 0 && width >= 400.dp) {
        val colors = Jarvis.colors
        IconButton(onClick = { showApps = true }, modifier = Modifier.semantics { contentDescription = "Open running apps · $appsDetail" }) {
            BadgedBox(badge = {
                Badge(containerColor = colors.success, contentColor = colors.surface) {
                    Text(questionBadgeText(activeApps.toLong()).orEmpty())
                }
            }) { LucideGlyph(Lucide.Layers, size = 18.dp, tint = colors.success) }
        }
    }
    var menu by remember { mutableStateOf(false) }
    val threads = projectThreads(context, connection.supports("threads"))?.value?.threads.orEmpty()
    val models by backend.models.collectAsStateWithLifecycle()
    val thisThread = if (route.workerId == null) threads.find { it.id == route.threadId && !it.main && it.kind != "coordinator" } else null
    var promoting by rememberSaveable(route) { mutableStateOf(false) }
    var stopping by rememberSaveable(route) { mutableStateOf(false) }
    if (thisThread != null && promoting) CoordinatorEditor(context, thisThread, dismiss = { promoting = false }, promote = true)
    if (thisThread != null && stopping) io.github.mitzacoder.kemiri.features.chat.ThreadStopConfirmation(context, thisThread, onDismiss = { stopping = false }, onStopped = { stopping = false })
    val diskLow = connection.supports(SERVER_STATUS_FEATURE) && io.github.mitzacoder.kemiri.features.status.lowDiskRows(status).isNotEmpty()
    Box {
        IconButton(onClick = { menu = true }, modifier = Modifier.semantics { contentDescription = "More actions" + if (tone != ConnectionTone.Ok) ", ${connection.status.name.lowercase()}" else if (foldedApps) ", $appsDetail" else if (diskLow) ", a disk is low on space" else "" }) {
            Box {
                LucideGlyph(Lucide.MoreHorizontal, size = 20.dp)
                if (tone != ConnectionTone.Ok) Box(Modifier.align(Alignment.TopEnd).offset(x = 3.dp, y = (-3).dp).size(7.dp).background(toneColor(tone), CircleShape))
                else if (diskLow) Box(Modifier.align(Alignment.TopEnd).offset(x = 1.dp, y = 0.dp).size(7.dp).background(Jarvis.colors.warning, CircleShape))
            }
        }
        if (foldedApps) Badge(Modifier.align(Alignment.TopEnd).padding(top = 4.dp, end = 3.dp),
            containerColor = Jarvis.colors.success, contentColor = Jarvis.colors.surface) {
            Text(questionBadgeText(activeApps.toLong()).orEmpty(), fontSize = with(LocalDensity.current) { 10.dp.toSp() },
                lineHeight = with(LocalDensity.current) { 12.dp.toSp() })
        }
        DropdownMenu(menu, { menu = false }) {
            if (context.backend.inspectorEnabled.collectAsStateWithLifecycle().value == true) {
                DropdownMenuItem(text = { Text("Inspect conversation") }, onClick = { menu = false; context.navigate(Destination.Inspector(route)) })
            }
            ThisChatMenuGroup(context, threads, workers.firstOrNull { it.id == route.workerId }, models,
                close = { menu = false }, askPromote = { promoting = true }, askStop = { stopping = true })
            Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                Text("Chat view", style = MaterialTheme.typography.labelMedium, color = Jarvis.colors.fgMuted)
                io.github.mitzacoder.kemiri.features.chat.ChatViewSwitch(context.repository) { menu = false }
            }
            if (!worker && connection.supports("chat-chapters") && context.chapterSheet != null) {
                DropdownMenuItem(text = { Text("Your messages") }, onClick = { menu = false; context.chapterSheet.value = true })
            }
            if (diskLow) HorizontalDivider(Modifier.padding(vertical = 4.dp))
            if (connection.supports(SERVER_STATUS_FEATURE)) io.github.mitzacoder.kemiri.features.status.DiskMenuRows(context, status, close = { menu = false })
            val palette = headerPanelPalette(Jarvis.colors.dark, Jarvis.colors.neutral)
            actions.filter { if (inline) it.overflowOnly else !it.primary }.forEach { action ->
                val panelSelected = action.pressed && action.id != "mute"
                DropdownMenuItem(
                    text = { Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(action.label)
                        action.count?.let { Spacer(Modifier.width(6.dp)); HeaderBadge(it, action.needsYouBadge) }
                        action.detail?.let {
                            Spacer(Modifier.width(8.dp))
                            Text(it, style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgMuted)
                        }
                    } },
                    leadingIcon = { LucideGlyph(action.icon, size = 18.dp) },
                    trailingIcon = if (action.pressed && action.id != "mute") ({ LucideGlyph(Lucide.Check, size = 16.dp) }) else null,
                    onClick = { menu = false; action.onClick() },
                    modifier = Modifier.padding(horizontal = 8.dp)
                        .background(if (panelSelected) palette.background else Color.Transparent, CircleShape)
                        .semantics { contentDescription = action.name; selected = action.pressed },
                    colors = MenuDefaults.itemColors(
                        textColor = if (panelSelected) palette.foreground else Jarvis.colors.fgMuted,
                        leadingIconColor = if (panelSelected) palette.foreground else Jarvis.colors.fgMuted,
                        trailingIconColor = palette.foreground,
                    ),
                )
            }
            HorizontalDivider(Modifier.padding(vertical = 4.dp))
            Column(Modifier.padding(horizontal = 12.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                ConnectionBadge(connection.status, connection.attempt)
                if (connection.supports(SERVER_STATUS_FEATURE)) ReleaseLine(status, compact = true)
            }
        }
    }
}

@Composable
private fun toneColor(tone: ConnectionTone): Color = when (tone) {
    ConnectionTone.Ok -> Jarvis.colors.success
    ConnectionTone.Warn -> Jarvis.colors.warning
    ConnectionTone.Error -> Jarvis.colors.danger
    ConnectionTone.Muted -> Jarvis.colors.fgSubtle
}

@Composable
private fun HeaderButton(action: HeaderAction, showLabel: Boolean) {
    val colors = Jarvis.colors
    val palette = headerPanelPalette(colors.dark, colors.neutral)
    val panelSelected = action.pressed && action.id != "mute"
    val tint = if (panelSelected) palette.foreground else if (action.pressed) colors.fg else colors.fgMuted
    val background = if (panelSelected) palette.background else if (action.pressed) colors.surface2 else Color.Transparent
    val badge: @Composable BoxScope.() -> Unit = {
        Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            action.count?.let { HeaderBadge(it, action.needsYouBadge) }
        }
    }
    if (showLabel) {
        TextButton(onClick = action.onClick, modifier = Modifier.semantics { contentDescription = action.name; selected = action.pressed },
            colors = ButtonDefaults.textButtonColors(contentColor = tint, containerColor = background)) {
            LucideGlyph(action.icon, size = 18.dp)
            Spacer(Modifier.width(6.dp))
            Text(action.label)
            action.count?.let { Spacer(Modifier.width(6.dp)); HeaderBadge(it, action.needsYouBadge) }
        }
    } else {
        IconButton(onClick = action.onClick, modifier = Modifier.semantics { contentDescription = action.name; selected = action.pressed },
            colors = IconButtonDefaults.iconButtonColors(containerColor = background)) {
            BadgedBox(badge = badge) { LucideGlyph(action.icon, size = 20.dp, tint = tint) }
        }
    }
}

/** Same AA accent pairs as the web header, independent of Material's filled-button primary. */
internal data class HeaderPanelPalette(val foreground: Color, val background: Color)
internal fun headerPanelPalette(dark: Boolean, neutral: Boolean = false) = if (neutral) {
    if (dark) HeaderPanelPalette(Color(0xFFFAFAFA), Color(0xFF404040))
    else HeaderPanelPalette(Color(0xFF171717), Color(0xFFD4D4D4))
} else if (dark)
    HeaderPanelPalette(Color(0xFFC7D2FE), Color(0xFF312E81))
else HeaderPanelPalette(Color(0xFF4338CA), Color(0xFFE0E7FF))

@Composable
private fun HeaderBadge(count: String, attention: Boolean = false) {
    val dark = Jarvis.colors.dark
    Badge(containerColor = if (attention) Jarvis.colors.warning else if (Jarvis.colors.neutral) MaterialTheme.colorScheme.primary else if (dark) Color(0xFF818CF8) else Color(0xFF4F46E5),
        contentColor = if (attention) Jarvis.colors.surface else if (Jarvis.colors.neutral) MaterialTheme.colorScheme.onPrimary else if (dark) Color(0xFF0B0B14) else Color.White) { Text(count) }
}
