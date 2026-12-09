package io.github.mitzacoder.kemiri.features.files

import io.github.mitzacoder.kemiri.data.projectWorkers
import io.github.mitzacoder.kemiri.data.projectThreads
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import kotlinx.coroutines.flow.first
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import io.github.mitzacoder.kemiri.features.chat.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.ClientException
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.features.changes.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.JarvisIconButton
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable internal fun FilesScreen(context: ProjectScreenContext, route: Destination.Files, modifier: Modifier, back: () -> Unit) {
    if (route.tourId != null) {
        TourScreen(context, route, modifier, back)
        return
    }
    val commit = route.commit
    if (commit == null) {
        ResolvedFilesScreen(context, route, modifier, back)
        return
    }
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    var attempt by remember(route) { mutableIntStateOf(0) }
    val resolved by key(route, attempt, connection.hello, connection.supports("code-sources")) {
        produceState<ChangesRead<CodeRootRevision>>(ChangesRead.Loading) {
            if (connection.supports("code-sources")) value = fetchChanges {
                val root = context.backend.client.request(CodeSourcesResolveRequest(projectId = route.chat.projectId, revision = commit)).source.root
                require(root is CodeRootRevision && root.commit.startsWith(commit) && root.commit.length in setOf(40, 64)) { "No unique commit matches this ID." }
                root
            } else if (connection.hello != null) value = ChangesRead.Failed("Could not find this commit on this backend.")
        }
    }
    when (val read = resolved) {
        is ChangesRead.Ready -> {
            val pinned = route.copy(root = read.document, commit = null, diskRoot = null)
            val resume = LocalCodeResume.current
            LaunchedEffect(route, pinned) { resume?.replaceLocation(pinned); context.replaceFiles?.invoke(route, pinned) }
            ResolvedFilesScreen(context, pinned, modifier, back)
        }
        else -> Column(modifier.windowInsetsPadding(WindowInsets.statusBars)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                JarvisIconButton(Lucide.ArrowLeft, "Back", back)
                Text("Commit · $commit", style = MaterialTheme.typography.titleMedium)
            }
            if (read is ChangesRead.Failed) ChangesNotice(read.message) { attempt++ } else ChangesLoading()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun ResolvedFilesScreen(context: ProjectScreenContext, requestedRoute: Destination.Files, modifier: Modifier, back: () -> Unit) {
    // Keep the corrected route for every file action while retaining the original Back destination.
    var openedSuffixPath by rememberSaveable(requestedRoute.root, requestedRoute.path) { mutableStateOf<String?>(null) }
    val route = openedSuffixPath?.let { requestedRoute.open(it, requestedRoute.line, requestedRoute.endLine) } ?: requestedRoute
    val resume = LocalCodeResume.current
    LaunchedEffect(requestedRoute, route) {
        if (route != requestedRoute) { resume?.replaceLocation(route); context.replaceFiles?.invoke(requestedRoute, route) }
    }
    val client = context.backend.client
    val project = context.route.projectId
    val connection by client.state.collectAsStateWithLifecycle()
    val supported = connection.supports(PROJECT_FILES)
    val workers = projectWorkers(context, supported && connection.supports("workers"))?.value?.workers.orEmpty()
    val threads = projectThreads(context, supported && connection.supports("threads"))?.value?.threads.orEmpty().filterNot { it.archived }
    val choices = remember(workers, threads) { checkoutChoices(workers, threads) }
    val sourcesSupported = connection.supports("code-sources")
    val factsSupported = connection.supports("code-sources-facts")
    val board by context.board.view.collectAsStateWithLifecycle()
    val boardStates = remember(board.tasks) { board.tasks.associate { it.id to (it.state?.kind ?: it.status) } }
    val fallback = remember(choices, workers, threads, board.tasks) { choices.map { choice ->
        val worker = workers.firstOrNull { (choice.root as? CodeRootWorker)?.workerId == it.id }
        val thread = threads.firstOrNull { (choice.root as? CodeRootThread)?.threadId == it.id }
        val taskId = worker?.taskId ?: thread?.taskId
        val task = taskId?.let(board::task)
        CodeSource(choice.root, task?.title ?: worker?.title ?: thread?.title ?: choice.label,
            when { worker?.status == "running" -> "working"; worker != null -> "finished"; thread != null -> "background"; else -> "project" },
            taskId = taskId, workerId = worker?.id, threadId = thread?.id, step = task?.report?.now)
    } }
    val android = LocalContext.current
    var sourceAttempt by remember { mutableIntStateOf(0) }
    val catalog by produceState<ChangesRead<CodeSourcesListResponse>>(ChangesRead.Loading, project, sourcesSupported, sourceAttempt) {
        if (sourcesSupported) value = fetchChanges { client.request(CodeSourcesListRequest(projectId = project)) }
    }
    val sources = (catalog as? ChangesRead.Ready)?.document
    val source = selectedCodeSource(route.diskRoot ?: route.root, sources?.sources.orEmpty())
    val changed by produceState(emptySet<String>(), project, route.root, sourcesSupported, sourceAttempt) {
        value = emptySet()
        if (sourcesSupported) (fetchChanges { client.request(CodeSourcesChangedRequest(projectId = project, root = route.root)) } as? ChangesRead.Ready)?.document?.let { value = it.paths.toSet() }
    }
    val checkout = if (route.root is CodeRootRevision) route.root.label() else source?.label ?: choices.firstOrNull { it.root == route.root }?.label ?: route.root.label()
    var rootMenu by rememberSaveable { mutableStateOf(false) }
    var searching by rememberSaveable { mutableStateOf(false) }
    val store = rememberFilePreferences()
    val showHidden by fileShowHidden(context, store)
    val scope = rememberCoroutineScope()
    val changedFolders = remember(changed) { changed.flatMap { changedPath -> checkoutBreadcrumb(parentFolder(changedPath)).map { it.second } }.toSet() }
    val path = route.path
    val language = path?.let { changeLanguage(it).ifEmpty { "Plain text" } }
    val markdown = language in setOf("markdown", "md", "mdx")
    var sourceMode by rememberSaveable(route.root, path, route.line, route.endLine) { mutableStateOf(if(route.line != null) true else resume?.state?.sourceMode ?: !markdown) }
    LaunchedEffect(resume,sourceMode) { if (path != null) resume?.update { it.copy(sourceMode=sourceMode) } }
    var tray by rememberSaveable(route.root, path) { mutableStateOf(false) }
    var more by remember { mutableStateOf(false) }
    var reveal by remember(route.root, path) { mutableStateOf(false) }
    var attempt by remember(route.root, path) { mutableIntStateOf(0) }
    var suffixMatches by remember(route.root, path, attempt) { mutableStateOf<CodeLinkSuffixMatches?>(null) }
    var missingLocation by remember(route.root,path,attempt) { mutableStateOf(false) }
    val canResolveSuffix = connection.supports("files-quick-open") && route.line != null && openedSuffixPath == null
    val read by key(route.root, path, reveal, attempt, supported) {
        produceState<ChangesRead<FilesReadResponse>>(ChangesRead.Loading) {
            if (supported && path != null && validCheckoutPath(path)) value = fetchChanges {
                try {
                    client.request(FilesReadRequest(projectId = project, root = route.root, path = path, reveal = true.takeIf { reveal }))
                } catch (error: ClientException) {
                    missingLocation = error.code == "not_found"
                    if (canResolveSuffix && error.code == "not_found") {
                        try {
                            val matches = codeLinkSuffixMatches(path, client.request(FilesFindRequest(projectId = project, root = route.root, query = "", suffixPath = path)))
                            suffixMatches = matches
                            matches?.unique?.let { openedSuffixPath = it }
                        } catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { /* Keep the original missing-file notice. */ }
                    }
                    throw error
                }
            }
        }
    }
    val document = (read as? ChangesRead.Ready)?.document
    LaunchedEffect(route.root, path, document != null) {
        if (path != null && document != null) store.recordRecentFile(context.backend.config.key, project, route.root.rootKey(), path)
    }
    if (searching && supported) {
        QuickOpenScreen(context, route, if (route.root is CodeRootRevision) route.root.label() else checkout, modifier, close = { searching = false }, open = { destination ->
            if (destination.path == path && destination.line != null) sourceMode = true
            searching = false
            context.navigate(destination)
        })
        return
    }
    OpenCodeFileChip(path?.takeIf { document != null && document.sensitive != true && !reveal && !hiddenCodePath(it) }?.let { CodeContextAnchor(it, route.root.codeChipSource()) })
    val textAvailable = document?.let(::checkoutFile) is CheckoutFile.Text
    val wrap = LocalCodeViewWrap.current
    val revision = route.root is CodeRootRevision
    val state = when {
        revision -> if (route.diskRoot != null) "Without uncommitted edits" else "Commit"
        source?.uncommitted == 0L -> "No uncommitted edits"
        source?.uncommitted != null -> "${counted(source.uncommitted, "file")} not committed"
        else -> "Not checked yet"
    }
    val stateColor = when {
        revision -> Jarvis.colors.fgMuted
        source?.uncommitted == 0L -> Jarvis.colors.success
        source?.uncommitted != null -> Jarvis.colors.warning
        else -> Jarvis.colors.fgMuted
    }
    val title = path?.substringAfterLast('/') ?: route.folder.substringAfterLast('/').ifEmpty { "Root" }
    val folder = if (path != null) route.folder else parentFolder(route.folder)
    Scaffold(modifier, topBar = {
        Column(Modifier.windowInsetsPadding(WindowInsets.statusBars)) {
            Row(Modifier.fillMaxWidth().height(56.dp), verticalAlignment = Alignment.CenterVertically) {
                JarvisIconButton(Lucide.ArrowLeft, "Back", back)
                Column(Modifier.weight(1f).fillMaxHeight().clickable(enabled = supported, role = Role.Button) { rootMenu = true }
                    .semantics { contentDescription = "$title, $state, $checkout, ${folder.ifEmpty { "Root" }}. Open file details and sources"; heading() }
                    .padding(horizontal = 4.dp), verticalArrangement = Arrangement.Center) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(if (supported) title else "Files", Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleMedium,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (supported) LucideGlyph(Lucide.ChevronDown, size = 14.dp, tint = Jarvis.colors.fgMuted)
                    }
                    if (supported) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Box(Modifier.size(7.dp).background(stateColor, CircleShape))
                        Text("${if (revision) "$state · " else ""}$checkout · ${if (!revision && (source?.uncommitted ?: 0L) > 0L) "Edits · " else ""}${folder.ifEmpty { "Root" }}", color = Jarvis.colors.fgMuted,
                            style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (markdown) JarvisIconButton(if (sourceMode) Lucide.FileText else Lucide.Code,
                    if (sourceMode) "Show Markdown preview" else "Show Markdown source", { sourceMode = !sourceMode }, enabled = textAvailable)
                OpenCodeTabsButton(enabled = supported)
                JarvisIconButton(Lucide.Search, "Go to file", { searching = true }, enabled = supported)
                Box {
                    JarvisIconButton(Lucide.MoreHorizontal, "More file actions", { more = true }, enabled = supported)
                    DropdownMenu(more, { more = false }) {
                        if (path != null) {
                            DropdownMenuItem(text = { Text("Show in folder") }, onClick = { more = false; context.navigate(route.folderForFile()) })
                            if (route.line != null) DropdownMenuItem(text = { Text("Copy link") }, enabled = textAvailable && sourceMode,
                                onClick = { copyFileLink(android, route, path, route.line, route.endLine ?: route.line); more = false })
                            DropdownMenuItem(text = { Text("Wrap lines") }, enabled = textAvailable && sourceMode,
                                modifier = Modifier.semantics { stateDescription = if (wrap.wraps) "On" else "Off" }, leadingIcon = { Checkbox(wrap.wraps, null) }, onClick = { wrap.toggle(); more = false })
                            DropdownMenuItem(text = { Text("Review comments") }, enabled = textAvailable,
                                onClick = { tray = true; more = false })
                        }
                        DropdownMenuItem(text = { Text("Show hidden") }, modifier = Modifier.semantics { stateDescription = if (showHidden) "On" else "Off" }, leadingIcon = { Checkbox(showHidden, null) },
                            onClick = { if(resume != null) resume.update { it.copy(showHidden=!showHidden) } else scope.launch { store.setFileShowHidden(context.backend.config.key, project, !showHidden) }; more = false })
                    }
                }
            }
            if (supported && !revision && source?.distance != null) {
                Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 6.dp)) {
                    Text(comparisonSentence(source, factsSupported), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
                    olderCodeHint(source)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.warning) }
                }
            }
            HorizontalDivider(color = Jarvis.colors.border)
        }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding)) {
            if (!supported) ChangesNotice(if (connection.hello == null) "Waiting for this backend…" else "Files are not available on this backend.")
            else if (path == null) FolderEntries(context, route, showHidden, changed, changedFolders)
            else if (!validCheckoutPath(path)) ChangesNotice("This file path is not available in the checkout.")
            else if (read is ChangesRead.Failed && suffixMatches?.paths?.isNotEmpty() == true) {
                val matches = requireNotNull(suffixMatches)
                LazyColumn(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
                    item {
                        Text("Choose a matching file", Modifier.padding(top = 16.dp), style = MaterialTheme.typography.titleMedium)
                        Text("The linked path was not found at the root.", color = Jarvis.colors.fgMuted)
                        if (matches.truncated) Text("Results may be incomplete.", color = Jarvis.colors.fgMuted)
                    }
                    items(matches.paths, key = { it }) { match ->
                        OutlinedButton(onClick = { openedSuffixPath = match }, modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) { Text(match) }
                    }
                }
            } else if(missingLocation && read is ChangesRead.Failed) {
                Text("The opened file or source is no longer available.",Modifier.padding(16.dp),color=Jarvis.colors.fgMuted,style=MaterialTheme.typography.bodySmall)
                TextButton({ val folder=route.switchRoot(CodeRootProject()).browse(""); resume?.replaceLocation(folder); (context.replaceCode ?: context.navigate)(folder) }) { Text("Open project folder") }
            } else {
                if (openedSuffixPath == path && document != null) Text("Opened $path", Modifier.padding(horizontal = 16.dp, vertical = 8.dp), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
                if (suffixMatches?.truncated == true) Text("Results may be incomplete.", Modifier.padding(horizontal = 16.dp), color = Jarvis.colors.fgMuted)
                key(route.root, path) { CheckoutFileViewer(context, route, path, read, { reveal = true }, { attempt++ }, sourceMode, { sourceMode = it }, tray, { tray = it }, reveal) }
            }
        }
    }
    if (rootMenu && supported) {
        val details: @Composable () -> Unit = {
            FileBreadcrumb(route.folder, path) { folder ->
                rootMenu = false
                if (path != null || folder != route.folder) context.navigate(if (path != null && folder == route.folder) route.folderForFile() else route.browse(folder))
            }
            if (path != null) Text(listOfNotNull(language, document?.let { fileBytes(it.size) }, "Read-only").joinToString(" · "),
                color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
        }
        val diskRoot = route.diskRoot ?: route.root.takeUnless { it is CodeRootRevision }
        val commit = source?.commit
        val count = source?.uncommitted ?: 0L
        val editControl: @Composable () -> Unit = {
            if (count > 0 && diskRoot != null) {
                val toggle: (Boolean) -> Unit = { include ->
                    rootMenu = false
                    val switched = if (include && revision) route.copy(root = diskRoot, diskRoot = null)
                        else if (!include && !revision && commit != null) route.copy(root = CodeRootRevision(commit = commit), diskRoot = diskRoot) else null
                    switched?.let { resume?.replaceLocation(it); (context.replaceCode ?: context.navigate)(it) }
                }
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("Include uncommitted edits", style = MaterialTheme.typography.bodyMedium)
                        Text("${counted(count, "file")} not committed", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.warning)
                    }
                    Switch(checked = !revision, onCheckedChange = toggle, enabled = revision || commit != null,
                        modifier = Modifier.semantics { contentDescription = "Include uncommitted edits" })
                }
            }
        }
        val seeEdits: (() -> Unit)? = if (count > 0 && diskRoot != null && connection.supports(WORKING_CHANGES) && connection.supports(PROJECT_CHANGES)) {
            {
                rootMenu = false
                context.navigate(Destination.WorkingChanges(route.chat, diskRoot, source?.label ?: diskRoot.label(), source?.taskId ?: route.taskId))
            }
        } else null
        val choose: (CodeRoot) -> Unit = {
            rootMenu = false
            if (it != (route.diskRoot ?: route.root)) {
                val switched = route.switchRoot(it)
                if (path != null && resume != null) { resume.keep(); resume.openFile(switched, kept = false) } else context.navigate(switched)
            }
        }
        CodeSourcePicker(context, catalog, route.diskRoot ?: route.root, fallback, factsSupported, sourcesSupported,
            boardStates, { sourceAttempt++ }, { rootMenu = false }, details, editControl, seeEdits, cleanup = {
                scope.launch {
                    val recipient = route.chat.copy(threadId = null, workerId = null, highlight = null)
                    appendArtifactReviewDraft(android, context, recipient,
                        "Please check the old Files workspaces and clean up the ones that are no longer needed. Preserve any uncommitted edits or work that never landed on main.", null)
                    rootMenu = false
                    context.navigate(recipient)
                }
            }, choose = choose)

    }
}

@Composable private fun FileBreadcrumb(folder: String, path: String?, browse: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        Text("Folder:", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
        for ((index, crumb) in checkoutBreadcrumb(folder).withIndex()) {
            val label = if (index == 0) "Top" else crumb.first
            if (index > 0) LucideGlyph(Lucide.ChevronRight, size = 12.dp, tint = Jarvis.colors.fgMuted)
            if (path == null && crumb.second == folder) Text(label, style = MaterialTheme.typography.bodySmall)
            else Box(Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                .clickable(role = Role.Button, onClickLabel = "Open folder $label") { browse(crumb.second) }, contentAlignment = Alignment.Center) {
                Text(label, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable private fun FolderEntries(context: ProjectScreenContext, route: Destination.Files, showHidden: Boolean, changed: Set<String>, changedFolders: Set<String>) {
    var attempt by remember { mutableIntStateOf(0) }
    val listing by key(route.root, route.folder, showHidden, attempt) {
        produceState<ChangesRead<FilesListResponse>>(ChangesRead.Loading) {
            value = fetchChanges { context.backend.client.request(FilesListRequest(projectId = route.chat.projectId,
                root = route.root, path = route.folder, showHidden = showHidden)) }
        }
    }
    when (val read = listing) {
        ChangesRead.Loading -> ChangesLoading()
        is ChangesRead.Failed -> ChangesNotice(read.message) { attempt++ }
        is ChangesRead.Ready -> {
            val selectedName = route.selectedPath?.substringAfterLast('/')
            val selectedIndex = read.document.entries.indexOfFirst { it.name == selectedName && it.kind != "dir" }
            val resume = LocalCodeResume.current
            val initial = remember(resume,route.folder) { resume?.state }
            val listState = rememberLazyListState((initial?.folderIndex ?: 0).coerceIn(0,(read.document.entries.size-1).coerceAtLeast(0)),initial?.folderOffset?.coerceAtLeast(0) ?: 0)
            LaunchedEffect(resume,route.folder,listState) { snapshotFlow { listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset }.collect { (index,offset) -> resume?.update { it.copy(folderIndex=index,folderOffset=offset) } } }
            val rowOffset = (if (route.folder.isNotEmpty()) 1 else 0) + (if (read.document.truncated) 1 else 0)
            LaunchedEffect(route.root, route.folder, route.selectedPath, selectedIndex) {
                if (selectedIndex >= 0) {
                    val target = selectedIndex + rowOffset
                    val layout = snapshotFlow { listState.layoutInfo }.first { it.visibleItemsInfo.isNotEmpty() }
                    if (layout.visibleItemsInfo.none { it.index == target && it.offset >= layout.viewportStartOffset && it.offset + it.size <= layout.viewportEndOffset }) listState.scrollToItem(target)
                }
            }
            LazyColumn(Modifier.fillMaxSize(), state = listState) {
                if (route.folder.isNotEmpty()) item {
                    CheckoutRow("..", "Up one folder", "Up one folder") { context.navigate(route.browse(parentFolder(route.folder))) }
                }
                if (read.document.truncated) item { ChangesNotice("This folder reached the listing limit.") }
                if (read.document.entries.isEmpty()) item { ChangesNotice("This folder is empty.") }
                if (route.selectedPath != null && selectedIndex < 0 && !read.document.truncated) item {
                    Text(if (showHidden) "Opened file is not in this folder listing." else "Hidden file, shown because it was opened",
                        Modifier.padding(16.dp), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
                }
                items(read.document.entries, key = { it.name }) { entry ->
                    val next = listOf(route.folder, entry.name).filter(String::isNotEmpty).joinToString("/")
                    val directory = entry.kind == "dir"
                    val type = when (entry.kind) { "dir" -> "folder"; "link" -> "link"; else -> "file" }
                    val marked = next in changed || (directory && next in changedFolders)
                    CheckoutRow(entry.name, (if (directory) "Folder" else if (entry.kind == "link") "Link" else fileBytes(entry.size)) + if (marked) " · Changed here" else "", "${entry.name}, $type", selected = !directory && next == route.selectedPath,
                        openKept = if (!directory && resume != null) ({ resume.openFile(route.open(next), kept = true, replace = false) }) else null) {
                        if (validCheckoutPath(next)) context.navigate(if (directory) route.browse(next) else route.open(next))
                    }
                }
            }
        }
    }
}

@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable private fun CheckoutRow(title: String, detail: String, description: String, selected: Boolean = false, openKept: (() -> Unit)? = null, open: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Box {
    Row(Modifier.fillMaxWidth().background(if (selected) MaterialTheme.colorScheme.secondaryContainer else androidx.compose.ui.graphics.Color.Transparent)
        .combinedClickable(role = Role.Button, onClick = open, onLongClick = openKept?.let { { menu = true } }, onLongClickLabel = "Open in a new tab").heightIn(min = 48.dp)
        .semantics { contentDescription = description; if (selected) this.selected = true }.padding(horizontal = 16.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).clearAndSetSemantics {}) {
            Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(detail, color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (selected) LucideGlyph(Lucide.Check, size = 16.dp, tint = MaterialTheme.colorScheme.primary)
    }
    DropdownMenu(menu, { menu = false }) {
        DropdownMenuItem(text = { Text("Open in a new tab") }, onClick = { menu = false; openKept?.invoke() })
    }
    }
    HorizontalDivider(Modifier.padding(start = 16.dp), color = Jarvis.colors.border)
}

