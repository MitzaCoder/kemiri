package io.github.mitzacoder.kemiri.navigation

import android.content.Context
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.coordinators.*
import io.github.mitzacoder.kemiri.features.settings.GeneralPage
import io.github.mitzacoder.kemiri.features.settings.GeneralSection
import io.github.mitzacoder.kemiri.features.settings.ProjectDirectoryBrowser
import io.github.mitzacoder.kemiri.features.settings.canBrowseDirectories
import io.github.mitzacoder.kemiri.features.settings.connectionLabel
import io.github.mitzacoder.kemiri.features.settings.connectionSidebarLabel
import io.github.mitzacoder.kemiri.features.settings.setArchived
import io.github.mitzacoder.kemiri.features.settings.unarchived
import io.github.mitzacoder.kemiri.features.status.SelfUpdateControls
import io.github.mitzacoder.kemiri.features.status.StatusGlyphs
import io.github.mitzacoder.kemiri.features.status.kemiriVersionLabel
import io.github.mitzacoder.kemiri.features.status.shortKemiriVersionLabel
import io.github.mitzacoder.kemiri.features.status.visibleReleaseUpdate
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.rememberAppTime
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.mix
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private val ProjectRowHeight = 48.dp
private val TouchRowHeight = 44.dp
private val RowShape = RoundedCornerShape(8.dp)

/**
 * The projects drawer, the twin of the web's `ProjectsSidebar` below its wide width (T655/T656): one-line project
 * and coordinator rows, a shared card for the open project, a warm one-line Needs you panel, single-line backend
 * headings, quiet archived rows and one footer toolbar. Later opens on a long press.
 */
@Composable
internal fun ColumnScope.ProjectsDrawer(repository: HarnessRepository, current: Destination, navigate: (Destination) -> Unit, unknownBackend: String? = null, dismissUnknownBackend: () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 6.dp, top = 4.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.heightIn(min = 28.dp).padding(horizontal = 6.dp).semantics { heading() }, contentAlignment = Alignment.CenterStart) {
            Text("PROJECTS", style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, lineHeight = 16.sp), fontWeight = FontWeight.SemiBold, color = Jarvis.colors.fgSubtle)
        }
    }
    unknownBackend?.let { UnknownBackendNotice(it, navigate, dismissUnknownBackend) }
    ProjectsNav(repository, current, navigate, rail = false)
}

/**
 * The same list kept open beside the chat on a wide screen: 264dp of rows or, [collapsed], a 56dp rail of project
 * initials with a status dot, action-count badge and unread ring.
 */
@Composable
fun ProjectsSidebar(
    repository: HarnessRepository,
    current: Destination,
    navigate: (Destination) -> Unit,
    collapsed: Boolean,
    toggleCollapsed: () -> Unit,
    modifier: Modifier = Modifier,
    unknownBackend: String? = null,
    dismissUnknownBackend: () -> Unit = {},
) {
    val colors = Jarvis.colors
    val width by androidx.compose.animation.core.animateDpAsState(if (collapsed) 56.dp else 264.dp, label = "projects sidebar width")
    // The drawer sheet's colours, which a bare Row would not give the rows' texts.
    Surface(modifier.fillMaxHeight().width(width), color = MaterialTheme.colorScheme.background, contentColor = MaterialTheme.colorScheme.onSurface) {
    Row(Modifier.fillMaxSize().background(colors.surface.copy(alpha = .4f))) {
        Column(Modifier.weight(1f).fillMaxHeight().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Vertical + WindowInsetsSides.Start))) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = if (collapsed) Arrangement.Center else Arrangement.Start,
            ) {
                if (!collapsed) Box(Modifier.weight(1f).heightIn(min = 28.dp).padding(horizontal = 6.dp), contentAlignment = Alignment.CenterStart) { Text(
                    "PROJECTS", style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp), fontWeight = FontWeight.SemiBold, color = colors.fgSubtle, maxLines = 1,
                ) }
                JarvisIconButton(
                    if (collapsed) NavGlyphs.ChevronsRight else NavGlyphs.ChevronsLeft,
                    if (collapsed) "Expand the projects sidebar" else "Collapse the projects sidebar",
                    onClick = toggleCollapsed,
                )
            }
            if (!collapsed) unknownBackend?.let { UnknownBackendNotice(it, navigate, dismissUnknownBackend) }
            ProjectsNav(repository, current, navigate, rail = collapsed)
        }
        VerticalDivider(color = colors.border)
    }
    }
}

/** A link named a backend this device does not have (web: the "Unknown backend" page): what happened and where to add it. */
@Composable
private fun UnknownBackendNotice(backendId: String, navigate: (Destination) -> Unit, dismiss: () -> Unit) {
    val colors = Jarvis.colors
    Surface(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
        shape = RoundedCornerShape(12.dp), color = colors.warning.copy(alpha = .12f), border = androidx.compose.foundation.BorderStroke(1.dp, colors.warning.copy(alpha = .45f)),
    ) {
        Column(Modifier.padding(start = 12.dp, top = 4.dp, bottom = 4.dp, end = 4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Unknown backend", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                IconButton(onClick = dismiss) { LucideGlyph(Lucide.X, size = 16.dp, contentDescription = "Dismiss") }
            }
            Text("The link names the backend \"$backendId\", which is not on this device. Add it under Backends, then open the link again.",
                style = MaterialTheme.typography.bodySmall, color = colors.fgMuted, modifier = Modifier.padding(end = 8.dp))
            TextButton(onClick = { navigate(Destination.Settings(GeneralPage(GeneralSection.Backends))) }) { Text("Open Backends") }
        }
    }
}

/** The backends, their projects and the footer, as rows (the drawer, the open sidebar) or as a rail of tiles. */
@Composable
private fun ColumnScope.ProjectsNav(repository: HarnessRepository, current: Destination, navigate: (Destination) -> Unit, rail: Boolean) {
    val sessions by repository.sessions.collectAsStateWithLifecycle()
    val seenReplies by repository.collectSettings { it.seenReplies }
    val android = LocalContext.current
    val currentChat = current.chatRoute()
    val now = rememberAppTime(15_000)
    var adding by remember { mutableStateOf<BackendSession?>(null) }
    var newCoordinator by remember { mutableStateOf<Pair<BackendSession, String>?>(null) }
    var drawerNotice by remember { mutableStateOf<String?>(null) }
    val laterState = rememberSidebarLaterState()
    val attentionProjects = sessions.map { backend ->
        val projects by backend.projects.collectAsStateWithLifecycle()
        val boards = projects.mapNotNull { project ->
            val view = backend.existingBoard(project.id)?.view?.collectAsStateWithLifecycle()?.value
            view?.board?.let { project.id to it }
        }.toMap()
        val pulls by backend.pullRequests.collectAsStateWithLifecycle()
        BackendAttentionProjects(backend.config.key, backend.config.name, projects, boards, pulls)
    }
    val commands = sessions.flatMap { backend ->
        val requests by backend.client.adminRequests.collectAsStateWithLifecycle()
        requests.filter { it.status == "waiting" }.map { request ->
            val project = attentionProjects.first { it.key == backend.config.key }.projects.find { it.id == request.projectId }
            ProjectAttentionLink(backend.config.key, backend.config.name, request.projectId, project?.name ?: request.projectId,
                AttentionAction(AttentionKind.Coordinator, 1, "Run as administrator?", taskId = request.taskId))
        }
    }
    val attentionLinks = commands + needsYouLinks(attentionProjects)
    val pullLater = pullLaterLinks(attentionProjects)
    val workDayStart by repository.collectSettings { it.workDayStart }
    val laterProjects = if (rail) emptyList() else attentionProjects.flatMap { backend ->
        backend.projects.filter { it.archived != true && (it.attention?.laterItems ?: 0) > 0 }.map { backend.key to it }
    }
    fun backendForLink(link: ProjectAttentionLink): BackendSession? = sessions.firstOrNull { it.config.key == link.backendKey }
    val canLaterLink: (ProjectAttentionLink) -> Boolean = { link ->
        backendForLink(link)?.client?.state?.value?.supports(HarnessFeature.ATTENTION_LATER) == true
    }
    fun openLaterForLink(link: ProjectAttentionLink) {
        val backend = backendForLink(link) ?: return
        if (!backend.client.state.value.supports(HarnessFeature.ATTENTION_LATER)) return
        if (link.pull != null) laterState.open(SidebarLaterRequest(backend, link.projectId, pull = link))
        else laterState.open(SidebarLaterRequest(backend, link.projectId, kind = link.action.kind))
    }
    val small = MaterialTheme.typography.labelSmall.copy(fontSize = 12.5.sp, lineHeight = 16.sp)
    LazyColumn(
        Modifier.weight(1f).fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = if (rail) 0.dp else 6.dp),
        horizontalAlignment = if (rail) Alignment.CenterHorizontally else Alignment.Start,
    ) {
        if (!rail && attentionLinks.isNotEmpty()) item(key = "needs-you") {
            NeedsYou(attentionLinks, navigate, onLater = ::openLaterForLink, canLater = canLaterLink)
        }
        if (!rail && pullLater.isNotEmpty()) item(key = "pull-later") {
            NeedsYou(pullLater, navigate, later = true, onLater = ::openLaterForLink, canLater = canLaterLink)
        }
        if (laterProjects.isNotEmpty()) item(key = "later") {
            Column(Modifier.fillMaxWidth().padding(top = 2.dp, bottom = 6.dp)) {
                for ((backendKey, project) in laterProjects) {
                    val count = project.attention?.laterItems ?: continue
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = TouchRowHeight).clip(RowShape)
                            .clickable(role = Role.Button, onClickLabel = "Open Later in ${project.name}") {
                                navigate(Destination.Panel(Destination.Chat(backendKey, project.id), PanelTab.Board))
                            }
                            .padding(horizontal = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        LucideGlyph(Lucide.Clock, size = 14.dp, tint = Jarvis.colors.fgSubtle)
                        Text("Later · $count · ${project.name}", Modifier.weight(1f), style = small, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        item(key = "artifacts") {
            if (rail) {
                RailFooterItem(Lucide.FileText, "Artifacts", "Artifacts, saved across projects", current == Destination.ArtifactLibrary || current is Destination.ArtifactStudio) { navigate(Destination.ArtifactLibrary) }
            } else {
                ArtifactsRow(current == Destination.ArtifactLibrary || current is Destination.ArtifactStudio) { navigate(Destination.ArtifactLibrary) }
            }
        }
        sessions.forEach { backend ->
            if (!rail) item(key = backend.config.key + ":divider") {
                HorizontalDivider(Modifier.padding(top = 6.dp, bottom = 2.dp), color = Jarvis.colors.border)
            }
            item(key = backend.config.key) {
                val connection by backend.client.state.collectAsStateWithLifecycle()
                if (rail) RailBackend(backend.config.name, connection.status, connection.attempt)
                else BackendHeading(backend.config.name, connection, canAdd = canBrowseDirectories(connection), onAdd = { adding = backend })
            }
            item(key = backend.config.key + ":projects") {
                val allProjects by backend.projects.collectAsStateWithLifecycle()
                val projects = allProjects.unarchived()
                val connection by backend.client.state.collectAsStateWithLifecycle()
                val archived = allProjects.filter { it.archived == true }
                val archivedSelection = archived.firstOrNull { currentChat?.backendKey == backend.config.key && currentChat.projectId == it.id }
                var showArchived by remember(backend.config.key, archivedSelection?.id) { mutableStateOf(archivedSelection != null) }
                Column(horizontalAlignment = if (rail) Alignment.CenterHorizontally else Alignment.Start) {
                    if (projects.isEmpty() && !rail && connection.status == ConnectionStatus.Ready) Text(
                        when {
                            archived.isNotEmpty() -> "No projects, only archived ones."
                            connection.supports("projects") -> "No projects yet."
                            else -> "This backend has no projects."
                        },
                        Modifier.padding(horizontal = 8.dp, vertical = 4.dp), style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgSubtle,
                    )
                    projects.forEach { project ->
                        val unread = (project.activity?.lastReplyEntryId ?: 0) > (seenReplies[backend.config.key]?.get(project.id) ?: 0)
                        key(project.id) {
                            ProjectEntry(
                                backend = backend, connection = connection, project = project, rail = rail,
                                selected = currentChat?.backendKey == backend.config.key && currentChat.projectId == project.id,
                                currentChat = currentChat, now = now, unread = unread, navigate = navigate, android = android,
                                laterState = laterState, onNewCoordinator = { backendSession, projectId -> newCoordinator = backendSession to projectId },
                            )
                        }
                    }
                    if (!rail && archived.isNotEmpty()) {
                        ArchivedSection(
                            archived = archived, open = showArchived, onToggle = { showArchived = !showArchived },
                            backend = backend, connection = connection, android = android, navigate = navigate,
                            onError = { drawerNotice = it },
                        )
                    }
                }
            }
        }
        if (sessions.isEmpty() && !rail) item { Text("Add a backend to see projects.", Modifier.padding(horizontal = 8.dp, vertical = 12.dp), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted) }
    }

    if (rail) {
        HorizontalDivider(color = Jarvis.colors.border)
        RailFooterItem(NavGlyphs.Gauge, "Usage", "Usage: subscription limits and recorded spend", (current == Destination.Usage || current is Destination.ComputerUsage)) { navigate(Destination.Usage) }
        RailFooterItem(NavGlyphs.Settings, "Settings", "Settings for this project, this computer and this device", current is Destination.Settings) { navigate(Destination.Settings()) }
    }
    val versionConnections = sessions.associate { backend ->
        backend.config.key to key(backend.config.key) { backend.client.state.collectAsStateWithLifecycle().value }
    }
    val versionBackend = sessions.firstOrNull { it.config.key == currentChat?.backendKey }
        ?: sessions.firstOrNull { versionConnections[it.config.key]?.status == ConnectionStatus.Ready }
        ?: sessions.firstOrNull()
    val versionConnection = versionBackend?.let { versionConnections[it.config.key] }
    val versionStatus = key(versionBackend?.config?.key) {
        versionBackend?.serverStatus?.status?.collectAsStateWithLifecycle()?.value
    }
    val versionText = kemiriVersionLabel(versionConnection?.hello?.server?.version, versionStatus)
    if (rail) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(onClickLabel = "About and updates") {
                navigate(Destination.Settings(GeneralPage(GeneralSection.About)))
            }.padding(horizontal = 4.dp, vertical = 6.dp)
                .semantics(mergeDescendants = true) { contentDescription = "$versionText — About and updates" },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
        ) {
            if (visibleReleaseUpdate(versionStatus?.updates)) Box(Modifier.size(6.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
            Text("v", style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgSubtle, maxLines = 1)
        }
        Spacer(Modifier.height(8.dp))
    } else {
        HorizontalDivider(color = Jarvis.colors.border)
        if (versionBackend != null) SelfUpdateControls(versionBackend, compact = true)
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            FooterChip(NavGlyphs.Gauge, "Usage", "Usage: subscription limits and recorded spend", current == Destination.Usage || current is Destination.ComputerUsage) { navigate(Destination.Usage) }
            FooterChip(NavGlyphs.Settings, "Settings", "Settings for this project, this computer and this device", current is Destination.Settings) { navigate(Destination.Settings()) }
            Spacer(Modifier.weight(1f))
            Row(
                Modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(6.dp))
                    .clickable(role = Role.Button, onClickLabel = "About and updates") { navigate(Destination.Settings(GeneralPage(GeneralSection.About))) }
                    .padding(horizontal = 6.dp)
                    .semantics(mergeDescendants = true) { contentDescription = "$versionText — About and updates" },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                if (visibleReleaseUpdate(versionStatus?.updates)) Box(Modifier.size(6.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
                Text(shortKemiriVersionLabel(versionText), style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, lineHeight = 16.sp), color = Jarvis.colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.height(4.dp))
    }
    SidebarLaterHost(laterState, workDayStart)
    adding?.let { backend ->
        ProjectDirectoryBrowser(backend, { adding = null; navigate(it) }, onDismiss = { adding = null })
    }
    newCoordinator?.let { (backend, projectId) ->
        val context = ProjectScreenContext(repository, backend, Destination.Chat(backend.config.key, projectId), navigate)
        CoordinatorEditor(context, null, dismiss = { newCoordinator = null })
    }
    drawerNotice?.let { message ->
        AlertDialog(onDismissRequest = { drawerNotice = null },
            confirmButton = { TextButton(onClick = { drawerNotice = null }) { Text("OK") } },
            text = { Text(message) })
    }
}

@Composable
private fun ProjectEntry(
    backend: BackendSession, connection: ConnectionState, project: ProjectSummary, selected: Boolean, rail: Boolean,
    currentChat: Destination.Chat?, now: Long, unread: Boolean, navigate: (Destination) -> Unit, android: Context,
    laterState: SidebarLaterState, onNewCoordinator: (BackendSession, String) -> Unit,
) {
    val boardStore = backend.existingBoard(project.id)
    val boardView = if (boardStore != null) boardStore.view.collectAsStateWithLifecycle().value else null
    val board = boardView?.board
    val chat = Destination.Chat(backend.config.key, project.id)
    val jobRoute = currentChat?.takeIf { selected && io.github.mitzacoder.kemiri.features.chat.isBackgroundJobPage(it) }
    val needsThreads = (!rail && connection.supports("coordinators")) || (jobRoute != null && connection.supports("threads"))
    val threadsState = if (selected && needsThreads) backend.threads(project.id).snapshot.collectAsStateWithLifecycle() else null
    val threads = threadsState?.value?.value?.threads.orEmpty()
    val openJob = if (threads.any { it.id == jobRoute?.threadId && it.kind == "coordinator" }) null else io.github.mitzacoder.kemiri.features.chat.openBackgroundJobLabel(jobRoute, threads)
    val openProject = { navigate(projectEntryRoute(android, backend, chat)) }
    if (rail) {
        RailProject(backend.config.name, project, unread, selected, now, board, openJob, openProject)
        return
    }
    val canProjectLater = connection.status == ConnectionStatus.Ready && connection.supports(HarnessFeature.ATTENTION_LATER) && attentionCount(project, board) > 0
    val projectLongPress: (() -> Unit)? = if (canProjectLater) ({ laterState.open(SidebarLaterRequest(backend, project.id)) }) else null
    if (selected) {
        Surface(
            Modifier.fillMaxWidth().padding(top = 1.dp, bottom = 3.dp),
            shape = RoundedCornerShape(10.dp),
            color = Jarvis.colors.surface2.mix(Jarvis.colors.bg, 70f),
        ) {
            Column(Modifier.padding(2.dp)) {
                ProjectRowView(project, board, now, selected = true, unread = unread, openJob = openJob, backendKey = backend.config.key,
                    onOpen = openProject, onLongPress = projectLongPress, inCard = true)
                if (connection.supports("coordinators") && threads.isNotEmpty()) {
                    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                        coordinatorRoster(threads).forEach { coordinator ->
                            val here = coordinator.id == (currentChat?.threadId ?: MAIN_THREAD_ID)
                            val seen = if (here) Long.MAX_VALUE else coordinatorSeen(chat, coordinator.id)
                            val badges = coordinatorBadges(coordinator, seen)
                            val canCoordinatorLater = connection.status == ConnectionStatus.Ready && connection.supports(HarnessFeature.ATTENTION_LATER) && badges.needsYou > 0
                            val longPress: (() -> Unit)? = if (canCoordinatorLater) ({ laterState.open(SidebarLaterRequest(backend, project.id, coordinatorId = coordinator.id, threads = threads)) }) else null
                            CoordinatorRowView(coordinator, badges, here, onOpen = { navigate(coordinatorRoute(chat, coordinator.id)) }, onLongPress = longPress)
                        }
                        NewCoordinatorRow { onNewCoordinator(backend, project.id) }
                    }
                }
            }
        }
    } else {
        ProjectRowView(project, board, now, selected = false, unread = unread, openJob = openJob, backendKey = backend.config.key,
            onOpen = openProject, onLongPress = projectLongPress, inCard = false)
    }
}

@Composable
private fun ProjectRowView(
    project: ProjectSummary, board: Board?, now: Long, selected: Boolean, unread: Boolean, openJob: String?,
    backendKey: String, onOpen: () -> Unit, onLongPress: (() -> Unit)?, inCard: Boolean,
) {
    val status = projectStatus(project, now)
    val colors = Jarvis.colors
    val summary = sidebarStatus(project, status, board)
    val actions = projectAttentionActions(project, board)
    val action = actions.firstOrNull()
    val count = actions.sumOf { it.count }
    val tone = if (count > 0) projectAttentionTone(project, board) else null
    val running = projectRunningWorkers(project)
    val working = project.activity?.coordinator == "working" || running > 0
    val mascotKind = projectMascotKind(project, board)
    val mascot = mascotKind.takeIf { LocalTaskMascots.current }
    val mascotIdentity = "project:$backendKey:${project.id}"
    val budget = LocalTaskMascotBudget.current
    if (mascotKind == null || mascotKind.loopsInList()) SideEffect { budget?.forget(mascotIdentity) }
    val age = compactAgo(project.activity?.lastReplyAt, now)
    val workersText = if (running > 0) "$running worker${if (running == 1L) "" else "s"}" else null
    val special = when {
        status.tone == ProjectStatusTone.Warn || status.tone == ProjectStatusTone.Error -> summary.label
        summary.label.startsWith("Returns ") || Regex("^\\d+ waiting").containsMatchIn(summary.label) -> summary.label
        else -> null
    }
    val jobsText = projectBackgroundJobsText(project.activity)
    val trailText = when {
        count > 0 -> null
        working -> workersText
        age.isNotEmpty() -> age
        special != null -> special
        else -> jobsText
    }
    val description = buildList {
        add(project.name)
        add(summary.label)
        if (count > 0 && !summary.label.startsWith(count.toString())) add("$count need attention")
        openJob?.let(::add)
        if (count == 0L) jobsText?.takeIf { it != trailText }?.let(::add)
        if (unread) add("New reply since you last looked")
    }.joinToString(", ")
    val interaction = if (onLongPress != null) Modifier.combinedClickable(
        role = Role.Button, onClickLabel = "Open ${project.name}", onLongClickLabel = "Later",
        onLongClick = onLongPress, onClick = onOpen,
    ) else Modifier.clickable(role = Role.Button, onClickLabel = "Open ${project.name}", onClick = onOpen)
    Row(
        Modifier.fillMaxWidth().heightIn(min = if (inCard) 46.dp else ProjectRowHeight).clip(RowShape)
            .then(interaction)
            .semantics(mergeDescendants = true) { contentDescription = description }
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
            if (mascot != null) TaskMascot(mascot, mascotIdentity, mascot.name, 20.dp)
            else {
                val fallback = projectFallbackIcon(action, mascotKind)
                if (fallback != null) {
                    val tint = when {
                        summary.urgent -> colors.warning
                        working -> colors.accent2
                        else -> colors.fgSubtle
                    }
                    LucideGlyph(fallback, size = 15.dp, tint = tint)
                } else {
                    Box(Modifier.size(4.dp).background(colors.fgSubtle.copy(alpha = .7f), CircleShape))
                }
            }
        }
        Text(
            project.name, Modifier.weight(1f),
            style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, lineHeight = 18.sp, fontWeight = if (selected) FontWeight(650) else FontWeight.Medium),
            color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (unread) UnreadDot()
            if (working) WorkingSpinner()
            if (count > 0 && tone != null) AttentionCountPill(count, tone)
            else if (!trailText.isNullOrEmpty()) Text(
                trailText, Modifier.widthIn(max = 120.dp),
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.5.sp, lineHeight = 16.sp, fontFeatureSettings = "tnum"),
                color = colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun CoordinatorRowView(
    coordinator: ThreadSummary, badges: CoordinatorBadges, here: Boolean, onOpen: () -> Unit, onLongPress: (() -> Unit)?,
) {
    val colors = Jarvis.colors
    val shape = RoundedCornerShape(7.dp)
    val description = "${coordinator.title}, ${badges.description()}"
    val interaction = if (onLongPress != null) Modifier.combinedClickable(
        role = Role.Button, onClickLabel = "Open ${coordinator.title}", onLongClickLabel = "Later",
        onLongClick = onLongPress, onClick = onOpen,
    ) else Modifier.clickable(role = Role.Button, onClickLabel = "Open ${coordinator.title}", onClick = onOpen)
    Box(
        Modifier.fillMaxWidth().heightIn(min = TouchRowHeight).clip(shape)
            .then(if (here) Modifier.background(colors.bg).border(1.dp, colors.border.mix(colors.bg, 70f), shape) else Modifier)
            .then(interaction)
            .semantics(mergeDescendants = true) { contentDescription = description }
            .padding(start = 9.dp, end = 8.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CoordinatorMark(coordinator, compact = true)
            Text(
                coordinator.title, Modifier.weight(1f),
                style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.5.sp, lineHeight = 18.sp, fontWeight = if (here) FontWeight(600) else FontWeight(450)),
                color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (badges.unread) UnreadDot()
                if (badges.paused) LucideGlyph(StatusGlyphs.Pause, size = 12.dp, tint = colors.fgMuted)
                if (badges.working) WorkingSpinner()
                if (badges.needsYou > 0) AttentionCountPill(badges.needsYou, coordinatorAttentionTone(coordinator))
            }
        }
    }
}

@Composable
private fun NewCoordinatorRow(onNew: () -> Unit) {
    val colors = Jarvis.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = TouchRowHeight).clip(RoundedCornerShape(7.dp))
            .clickable(role = Role.Button, onClickLabel = "New coordinator", onClick = onNew)
            .semantics(mergeDescendants = true) { contentDescription = "New coordinator" }
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.size(18.dp), contentAlignment = Alignment.Center) { LucideGlyph(Lucide.Plus, size = 14.dp, tint = colors.fgSubtle) }
        Text("New coordinator", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.5.sp, lineHeight = 18.sp, fontWeight = FontWeight(450)), color = colors.fgMuted)
    }
}

@Composable
private fun BackendHeading(name: String, connection: ConnectionState, canAdd: Boolean, onAdd: () -> Unit) {
    val colors = Jarvis.colors
    val small = MaterialTheme.typography.labelSmall.copy(fontSize = 12.5.sp, lineHeight = 16.sp)
    Row(Modifier.fillMaxWidth().heightIn(min = TouchRowHeight).padding(start = 8.dp, end = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            name.uppercase(), Modifier.weight(1f).semantics { contentDescription = name },
            style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold),
            color = colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        connectionSidebarLabel(connection.status)?.let { label ->
            val pulse = connection.status == ConnectionStatus.Reconnecting || connection.status == ConnectionStatus.Connecting
            val tint = when (connection.status) {
                ConnectionStatus.Closed -> colors.danger
                ConnectionStatus.Idle -> colors.fgSubtle
                else -> colors.warning.mix(colors.fg, 62f)
            }
            Row(
                Modifier.semantics(mergeDescendants = true) { contentDescription = "$name — ${connectionLabel(connection.status, connection.attempt)}" },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (pulse) PulseDot(tint) else Box(Modifier.size(7.dp).background(tint, CircleShape))
                Text(label, style = small.copy(fontWeight = FontWeight(500)), color = tint, maxLines = 1, softWrap = false)
            }
        }
        if (canAdd) Box(
            Modifier.size(TouchRowHeight).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClickLabel = "Add a project to $name", onClick = onAdd)
                .semantics { contentDescription = "Add a project to $name" },
            contentAlignment = Alignment.Center,
        ) { LucideGlyph(StatusGlyphs.FolderPlus, size = 18.dp, tint = colors.fgMuted) }
    }
}

@Composable
private fun PulseDot(color: Color) {
    val reduced = rememberAgentReducedMotion()
    if (reduced) {
        Box(Modifier.size(7.dp).background(color, CircleShape))
        return
    }
    val transition = rememberInfiniteTransition(label = "reconnecting pulse")
    val alpha by transition.animateFloat(1f, .35f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "pulse alpha")
    Box(Modifier.size(7.dp).graphicsLayer { this.alpha = alpha }.background(color, CircleShape))
}

@Composable
private fun ArtifactsRow(selected: Boolean, onClick: () -> Unit) {
    val colors = Jarvis.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = TouchRowHeight).clip(RowShape)
            .background(if (selected) colors.surface2 else Color.Transparent)
            .clickable(role = Role.Button, onClickLabel = "Artifacts", onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = "Artifacts, saved across projects" }
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        LucideGlyph(Lucide.FileText, size = 16.dp, tint = if (selected) colors.accent2 else colors.fgSubtle)
        Text("Artifacts", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium), color = if (selected) colors.accent2 else colors.fg, maxLines = 1)
    }
}

@Composable
private fun ArchivedSection(
    archived: List<ProjectSummary>, open: Boolean, onToggle: () -> Unit, backend: BackendSession,
    connection: ConnectionState, android: Context, navigate: (Destination) -> Unit, onError: (String) -> Unit,
) {
    val colors = Jarvis.colors
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf<String?>(null) }
    val small = MaterialTheme.typography.labelSmall.copy(fontSize = 12.5.sp, lineHeight = 16.sp)
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = TouchRowHeight).clip(RowShape)
                .clickable(role = Role.Button, onClickLabel = if (open) "Hide archived" else "Show archived", onClick = onToggle)
                .semantics(mergeDescendants = true) { contentDescription = "Archived (${archived.size})" }
                .padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(Modifier.size(14.dp).graphicsLayer { rotationZ = if (open) 90f else 0f }, contentAlignment = Alignment.Center) {
                LucideGlyph(Lucide.ChevronRight, size = 14.dp, tint = colors.fgSubtle)
            }
            Text("Archived", style = small, color = colors.fgMuted)
            Text(archived.size.toString(), style = small.copy(fontFeatureSettings = "tnum"), color = colors.fgSubtle)
        }
        if (open) archived.forEach { project ->
            Row(Modifier.fillMaxWidth().heightIn(min = TouchRowHeight).padding(start = 28.dp, end = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.weight(1f).heightIn(min = TouchRowHeight).clip(RoundedCornerShape(6.dp))
                        .clickable(role = Role.Button, onClickLabel = "Open ${project.name}") {
                            navigate(projectEntryRoute(android, backend, Destination.Chat(backend.config.key, project.id)))
                        }
                        .semantics(mergeDescendants = true) { contentDescription = "${project.name}, archived" }
                        .padding(vertical = 2.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    Text(project.name, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.5.sp, lineHeight = 18.sp, fontWeight = FontWeight.Normal), color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (connection.supports("project-archive")) Box(
                    Modifier.size(40.dp).clip(RoundedCornerShape(6.dp))
                        .clickable(enabled = busy == null, role = Role.Button, onClickLabel = "Unarchive ${project.name}") {
                            busy = project.id
                            scope.launch {
                                try { backend.setArchived(project.id, false) }
                                catch (cancelled: CancellationException) { throw cancelled }
                                catch (e: Exception) { onError(e.message ?: "Could not unarchive ${project.name}.") }
                                finally { busy = null }
                            }
                        }
                        .semantics { contentDescription = "Unarchive ${project.name}" },
                    contentAlignment = Alignment.Center,
                ) {
                    if (busy == project.id) CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 1.6.dp)
                    else LucideGlyph(StatusGlyphs.ArchiveRestore, size = 14.dp, tint = colors.fgSubtle)
                }
            }
        }
    }
}

@Composable
private fun FooterChip(icon: LucideIcon, label: String, description: String, selected: Boolean, onClick: () -> Unit) {
    val colors = Jarvis.colors
    Row(
        Modifier.heightIn(min = 44.dp).clip(RoundedCornerShape(7.dp))
            .background(if (selected) colors.surface2 else Color.Transparent)
            .clickable(role = Role.Button, onClickLabel = label, onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = description }
            .padding(horizontal = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LucideGlyph(icon, size = 15.dp, tint = if (selected) colors.fg else colors.fgMuted)
        Text(label, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 12.5.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium), color = if (selected) colors.fg else colors.fgMuted, maxLines = 1)
    }
}

/** A footer link for the rail: icon alone; the rail keeps its stacked buttons. */
@Composable
private fun ColumnScope.RailFooterItem(icon: LucideIcon, label: String, description: String, selected: Boolean, onClick: () -> Unit) {
    val colors = Jarvis.colors
    Box(
        Modifier.align(Alignment.CenterHorizontally).padding(vertical = 2.dp).size(40.dp).clip(RoundedCornerShape(8.dp))
            .background(if (selected) colors.surface2 else Color.Transparent)
            .clickable(onClickLabel = label, onClick = onClick)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) { LucideGlyph(icon, size = 18.dp, tint = if (selected) colors.fg else colors.fgMuted) }
}

/** A backend's divider in the rail: a short rule and its connection dot. */
@Composable
private fun RailBackend(name: String, status: ConnectionStatus, attempt: Int) {
    val colors = Jarvis.colors
    val dot = when (connectionTone(status)) {
        ConnectionTone.Ok -> colors.success
        ConnectionTone.Warn -> colors.warning
        ConnectionTone.Error -> colors.danger
        ConnectionTone.Muted -> colors.fgSubtle.copy(alpha = .5f)
    }
    Row(
        Modifier.padding(vertical = 6.dp).width(36.dp).semantics { contentDescription = "$name — ${connectionLabel(status, attempt)}" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Box(Modifier.weight(1f).height(1.dp).background(colors.border))
        Box(Modifier.size(6.dp).background(dot, CircleShape))
    }
}

/** A project in the rail: its initial, a ring for an unseen reply, action count and status dot. */
@Composable
private fun RailProject(backendName: String, project: ProjectSummary, unread: Boolean, selected: Boolean, now: Long, board: Board? = null, openJob: String? = null, onClick: () -> Unit) {
    val status = projectStatus(project, now)
    val colors = Jarvis.colors
    val count = attentionCount(project, board)
    val actionBadge = questionBadgeText(count)
    val summary = sidebarStatus(project, status, board)
    val description = buildString {
        append("$backendName: ${project.name} — ${summary.label}")
        status.detail?.let { append(" · $it") }
        openJob?.let { append(" · $it") }
        if (unread) append(", new reply")
        if (actionBadge != null) append(", $count outstanding actions")
    }
    Box(Modifier.size(40.dp)) {
        Box(
            Modifier.align(Alignment.Center).size(36.dp).clip(RoundedCornerShape(8.dp))
                .background(if (selected) colors.surface2 else Color.Transparent)
                .then(if (unread) Modifier.border(2.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(8.dp)) else Modifier)
                .clickable(onClick = onClick)
                .semantics { contentDescription = description },
            contentAlignment = Alignment.Center,
        ) {
            Text(projectInitial(project.name), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = if (selected) colors.fg else colors.fgMuted)
            Box(Modifier.align(Alignment.BottomEnd).padding(2.dp).size(8.dp).background(toneDot(status.tone), CircleShape))
        }
        actionBadge?.let { Badge(Modifier.align(Alignment.TopEnd), containerColor = if (summary.urgent) colors.warning else colors.surface2, contentColor = if (summary.urgent) colors.surface else colors.fgMuted) { Text(it) } }
    }
}

/** The letter a project's rail tile shows (web `projectInitial`). */
internal fun projectInitial(name: String): String = name.trim().firstOrNull()?.uppercase() ?: "?"

@Composable
private fun toneDot(tone: ProjectStatusTone): Color = when (tone) {
    ProjectStatusTone.Ok -> Jarvis.colors.success
    ProjectStatusTone.Busy -> Jarvis.colors.accent2
    ProjectStatusTone.Warn -> Jarvis.colors.warning
    ProjectStatusTone.Error -> Jarvis.colors.danger
    ProjectStatusTone.Muted -> Jarvis.colors.fgSubtle.copy(alpha = .5f)
}
