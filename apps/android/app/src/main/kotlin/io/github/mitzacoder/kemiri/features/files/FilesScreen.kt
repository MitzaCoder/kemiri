package io.github.mitzacoder.kemiri.features.files

import io.github.mitzacoder.kemiri.data.projectWorkers
import io.github.mitzacoder.kemiri.data.projectThreads
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.features.changes.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.JarvisIconButton
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.delay

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun FilesScreen(context: ProjectScreenContext, route: Destination.Files, modifier: Modifier, back: () -> Unit) {
    val client = context.backend.client
    val project = context.route.projectId
    val connection by client.state.collectAsStateWithLifecycle()
    val supported = connection.supports(PROJECT_FILES)
    val workers = projectWorkers(context, supported && connection.supports("workers"))?.value?.workers.orEmpty()
    val threads = projectThreads(context, supported && connection.supports("threads"))?.value?.threads.orEmpty().filterNot { it.archived }
    val choices = remember(workers, threads) { checkoutChoices(workers, threads) }
    val sourcesSupported = connection.supports("code-sources")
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
    val checkout = source?.label ?: choices.firstOrNull { it.root == route.root }?.label ?: route.root.label()
    var rootMenu by rememberSaveable { mutableStateOf(false) }
    var searching by rememberSaveable { mutableStateOf(false) }
    var showHidden by rememberSaveable { mutableStateOf(false) }
    val changedFolders = remember(changed) { changed.flatMap { changedPath -> checkoutBreadcrumb(parentFolder(changedPath)).map { it.second } }.toSet() }
    val path = route.path
    val language = path?.let { changeLanguage(it).ifEmpty { "Plain text" } }
    val markdown = language in setOf("markdown", "md", "mdx")
    var sourceMode by rememberSaveable(route.root, path) { mutableStateOf(!markdown || route.line != null) }
    var tray by rememberSaveable(route.root, path) { mutableStateOf(false) }
    var more by remember { mutableStateOf(false) }
    var reveal by remember(route.root, path) { mutableStateOf(false) }
    var attempt by remember(route.root, path) { mutableIntStateOf(0) }
    val read by key(route.root, path, reveal, attempt, supported) {
        produceState<ChangesRead<FilesReadResponse>>(ChangesRead.Loading) {
            if (supported && path != null && validCheckoutPath(path)) value = fetchChanges {
                client.request(FilesReadRequest(projectId = project, root = route.root, path = path, reveal = true.takeIf { reveal }))
            }
        }
    }
    val document = (read as? ChangesRead.Ready)?.document
    val textAvailable = document?.let(::checkoutFile) is CheckoutFile.Text
    val wrap = LocalCodeViewWrap.current
    val revision = route.root is CodeRootRevision
    val state = when {
        revision -> if (route.diskRoot != null) "Last commit" else "Read-only revision"
        source?.uncommitted == 0L -> "Clean"
        source?.uncommitted != null -> "${source.uncommitted} uncommitted"
        else -> "Status unknown"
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
                        Text("${if (revision) "$state · " else ""}$checkout · ${if (!revision && (source?.uncommitted ?: 0L) > 0L) "Dirty · " else ""}${folder.ifEmpty { "Root" }}", color = Jarvis.colors.fgMuted,
                            style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (markdown) JarvisIconButton(if (sourceMode) Lucide.FileText else Lucide.Code,
                    if (sourceMode) "Show Markdown preview" else "Show Markdown source", { sourceMode = !sourceMode }, enabled = textAvailable)
                JarvisIconButton(Lucide.Search, "Go to file", { searching = true }, enabled = supported)
                Box {
                    JarvisIconButton(Lucide.MoreHorizontal, "More file actions", { more = true }, enabled = supported)
                    DropdownMenu(more, { more = false }) {
                        if (path != null) {
                            DropdownMenuItem(text = { Text("Wrap lines") }, enabled = textAvailable && sourceMode,
                                modifier = Modifier.semantics { stateDescription = if (wrap.wraps) "On" else "Off" }, leadingIcon = { Checkbox(wrap.wraps, null) }, onClick = { wrap.toggle(); more = false })
                            DropdownMenuItem(text = { Text("Review comments") }, enabled = textAvailable,
                                onClick = { tray = true; more = false })
                        } else DropdownMenuItem(text = { Text("Show hidden") }, modifier = Modifier.semantics { stateDescription = if (showHidden) "On" else "Off" }, leadingIcon = { Checkbox(showHidden, null) },
                            onClick = { showHidden = !showHidden; more = false })
                    }
                }
            }
            HorizontalDivider(color = Jarvis.colors.border)
        }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding)) {
            if (!supported) ChangesNotice(if (connection.hello == null) "Waiting for this backend…" else "Files are not available on this backend.")
            else if (path == null) FolderEntries(context, route, showHidden, changed, changedFolders)
            else if (!validCheckoutPath(path)) ChangesNotice("This file path is not available in the checkout.")
            else key(route.root, path) { CheckoutFileViewer(context, route, path, read, { reveal = true }, { attempt++ }, sourceMode, { sourceMode = it }, tray, { tray = it }) }
        }
    }
    if (rootMenu && supported) {
        val details: @Composable () -> Unit = {
            Text("Path", style = MaterialTheme.typography.labelLarge, color = Jarvis.colors.fgMuted)
            FileBreadcrumb(route.folder, path) { folder ->
                rootMenu = false
                if (path != null || folder != route.folder) context.navigate(route.browse(folder))
            }
            if (path != null) Text(listOfNotNull(language, document?.let { fileBytes(it.size) }, "Read-only").joinToString(" · "),
                color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
            HorizontalDivider()
        }
        val selectedActions: @Composable () -> Unit = {
            val diskRoot = route.diskRoot ?: route.root.takeUnless { it is CodeRootRevision }
            val commit = source?.commit
            if (diskRoot != null && (commit != null || revision)) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(!revision, { rootMenu = false; if (revision) context.navigate(route.copy(root = diskRoot, diskRoot = null)) }, { Text("On disk now") }, modifier = Modifier.heightIn(min = 48.dp))
                FilterChip(revision, { rootMenu = false; if (!revision && commit != null) context.navigate(route.copy(root = CodeRootRevision(commit = commit), diskRoot = diskRoot)) }, { Text("Last commit") }, enabled = revision || commit != null, modifier = Modifier.heightIn(min = 48.dp))
            }
            if (!revision && connection.supports(WORKING_CHANGES) && connection.supports(PROJECT_CHANGES)) TextButton({
                rootMenu = false
                context.navigate(Destination.WorkingChanges(route.chat, route.root, checkout, route.taskId))
            }) { Text("Uncommitted changes") }
        }
        val choose: (CodeRoot) -> Unit = {
            rootMenu = false
            if (it != (route.diskRoot ?: route.root)) context.navigate(route.switchRoot(it))
        }
        if (sourcesSupported) CodeSourcePicker(context, catalog, route.diskRoot ?: route.root, { sourceAttempt++ }, { rootMenu = false }, details, selectedActions, choose)
        else ModalBottomSheet({ rootMenu = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
            LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp)) {
                item { details(); Text("Looking at", style = MaterialTheme.typography.labelLarge, color = Jarvis.colors.fgMuted) }
                items(choices) { choice ->
                    CheckoutRow(choice.label, if (choice.root == route.root) "Selected" else "Checkout", choice.label) { choose(choice.root) }
                    if (choice.root == route.root) selectedActions()
                }
                if (choices.none { it.root == route.root }) item { Text(checkout); selectedActions() }
            }
        }
    }
    if (searching && supported) GoToFileSheet(context, route.root, { searching = false }) {
        searching = false
        context.navigate(route.open(it))
    }
}

@Composable private fun FileBreadcrumb(folder: String, path: String?, browse: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for ((index, crumb) in checkoutBreadcrumb(folder).withIndex()) {
            if (index > 0) Text("/", color = Jarvis.colors.fgMuted)
            if (path == null && crumb.second == folder) Text(crumb.first, style = MaterialTheme.typography.titleSmall)
            else Box(Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)
                .clickable(role = Role.Button, onClickLabel = "Open folder") { browse(crumb.second) }, contentAlignment = Alignment.CenterStart) {
                Text(crumb.first, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
            }
        }
        if (path != null) {
            Text("/", color = Jarvis.colors.fgMuted)
            Text(path.substringAfterLast('/'), style = MaterialTheme.typography.titleSmall)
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
        is ChangesRead.Ready -> LazyColumn(Modifier.fillMaxSize()) {
            if (route.folder.isNotEmpty()) item {
                CheckoutRow("..", "Up one folder", "Up one folder") { context.navigate(route.browse(parentFolder(route.folder))) }
            }
            if (read.document.truncated) item { ChangesNotice("This folder reached the listing limit.") }
            if (read.document.entries.isEmpty()) item { ChangesNotice("This folder is empty.") }
            items(read.document.entries, key = { it.name }) { entry ->
                val next = listOf(route.folder, entry.name).filter(String::isNotEmpty).joinToString("/")
                val directory = entry.kind == "dir"
                val type = when (entry.kind) { "dir" -> "folder"; "link" -> "link"; else -> "file" }
                val marked = next in changed || (directory && next in changedFolders)
                CheckoutRow(entry.name, (if (directory) "Folder" else if (entry.kind == "link") "Link" else fileBytes(entry.size)) + if (marked) " · Changed here" else "", "${entry.name}, $type") {
                    if (validCheckoutPath(next)) context.navigate(if (directory) route.browse(next) else route.open(next))
                }
            }
        }
    }
}

@Composable private fun CheckoutRow(title: String, detail: String, description: String, open: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = open).heightIn(min = 48.dp)
        .semantics { contentDescription = description }.padding(horizontal = 16.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).clearAndSetSemantics {}) {
            Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(detail, color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
    HorizontalDivider(Modifier.padding(start = 16.dp), color = Jarvis.colors.border)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun GoToFileSheet(context: ProjectScreenContext, root: CodeRoot, close: () -> Unit, open: (String) -> Unit) {
    var input by rememberSaveable { mutableStateOf("") }
    val search = fileSearchKey(root, input)
    var attempt by remember { mutableIntStateOf(0) }
    val matches by key(search, attempt) {
        produceState<ChangesRead<FilesSearchResponse>>(ChangesRead.Loading) {
            if (search != null) {
                delay(150)
                value = fetchChanges { context.backend.client.request(FilesSearchRequest(projectId = context.route.projectId, root = search.root, query = search.query)) }
            }
        }
    }
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().imePadding().padding(horizontal = 12.dp, vertical = 8.dp)) {
            Text("Go to file", Modifier.padding(8.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            OutlinedTextField(input, { input = it.take(256) }, Modifier.fillMaxWidth().padding(bottom = 6.dp), label = { Text("Search this checkout") }, singleLine = true)
            if (search == null) ChangesNotice("Type a file name or path.") else when (val read = matches) {
                ChangesRead.Loading -> ChangesLoading()
                is ChangesRead.Failed -> ChangesNotice(read.message) { attempt++ }
                is ChangesRead.Ready -> LazyColumn(Modifier.heightIn(max = 440.dp)) {
                    val paths = read.document.paths.filter(::validCheckoutPath)
                    if (paths.isEmpty()) item { ChangesNotice("No matching files.") }
                    items(paths, key = { it }) { path -> CheckoutRow(path.substringAfterLast('/'), parentFolder(path).ifEmpty { "Root" }, "$path, file") { open(path) } }
                }
            }
        }
    }
}
