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
    Scaffold(modifier, topBar = {
        Column {
            TopAppBar(title = { Text("Files", Modifier.semantics { heading() }) }, navigationIcon = {
                JarvisIconButton(Lucide.ArrowLeft, "Back", back)
            }, actions = { TextButton({ searching = true }, enabled = supported) { Text("Go to file") } })
            Box(Modifier.fillMaxWidth().height(2.dp).background(Jarvis.colors.grad()))
        }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding)) {
            if (!supported) {
                ChangesNotice(if (connection.hello == null) "Waiting for this backend…" else "Files are not available on this backend.")
            } else {
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f)) {
                        OutlinedButton({ rootMenu = true }, modifier = Modifier.heightIn(min = 48.dp).then(if (sourcesSupported) Modifier.fillMaxWidth() else Modifier)) {
                            Text(if (sourcesSupported) "Looking at · $checkout" else checkout, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        if (!sourcesSupported) DropdownMenu(rootMenu, { rootMenu = false }) {
                            choices.forEach { choice -> DropdownMenuItem(text = { Text(choice.label) }, onClick = {
                                rootMenu = false
                                if (choice.root != route.root) context.navigate(route.switchRoot(choice.root))
                            }) }
                        }
                    }
                    if (!sourcesSupported && route.root !is CodeRootRevision && connection.supports(WORKING_CHANGES) && connection.supports(PROJECT_CHANGES)) {
                        TextButton({ context.navigate(Destination.WorkingChanges(route.chat, route.root, checkout, route.taskId)) }) {
                            Text("Uncommitted changes")
                        }
                    }
                }
                if (sourcesSupported) {
                    source?.let { Text(sourceFacts(it, sources?.integration), Modifier.padding(horizontal = 16.dp), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall) }
                    val diskRoot = route.diskRoot ?: route.root.takeUnless { it is CodeRootRevision }
                    val commit = source?.commit
                    if (diskRoot != null && commit != null) Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(route.root !is CodeRootRevision, { context.navigate(route.copy(root = diskRoot, diskRoot = null)) }, { Text("On disk now") })
                        FilterChip(route.root is CodeRootRevision, { context.navigate(route.copy(root = CodeRootRevision(commit = commit), diskRoot = diskRoot)) }, { Text("Last commit") })
                    } else if (route.root is CodeRootRevision) Text("Read-only revision", Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.labelMedium)
                    if (route.root !is CodeRootRevision && connection.supports(WORKING_CHANGES) && connection.supports(PROJECT_CHANGES)) TextButton({ context.navigate(Destination.WorkingChanges(route.chat, route.root, checkout, route.taskId)) }, Modifier.padding(horizontal = 8.dp)) { Text("Uncommitted changes") }
                }
                FileBreadcrumb(route.folder, path) { folder -> if (path != null || folder != route.folder) context.navigate(route.browse(folder)) }
                HorizontalDivider()
                if (path == null) {
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Show hidden", Modifier.weight(1f))
                        Switch(showHidden, { showHidden = it }, Modifier.semantics { contentDescription = "Show hidden" })
                    }
                    FolderEntries(context, route, showHidden, changed, changedFolders)
                } else if (!validCheckoutPath(path)) ChangesNotice("This file path is not available in the checkout.")
                else CheckoutFileViewer(context, route, path)
            }
        }
    }
    if (rootMenu && sourcesSupported) CodeSourcePicker(context, catalog, route.diskRoot ?: route.root, { sourceAttempt++ }, { rootMenu = false }) {
        rootMenu = false
        if (it != route.root) context.navigate(route.switchRoot(it))
    }
    if (searching && supported) GoToFileSheet(context, route.root, { searching = false }) {
        searching = false
        context.navigate(route.open(it))
    }
}

@Composable private fun FileBreadcrumb(folder: String, path: String?, browse: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        for ((index, crumb) in checkoutBreadcrumb(folder).withIndex()) {
            if (index > 0) Text("/", color = Jarvis.colors.fgMuted)
            if (path == null && crumb.second == folder) Text(crumb.first, Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.titleSmall)
            else TextButton({ browse(crumb.second) }, modifier = Modifier.heightIn(min = 48.dp)) { Text(crumb.first) }
        }
        if (path != null) {
            Text("/", color = Jarvis.colors.fgMuted)
            Text(path.substringAfterLast('/'), Modifier.padding(horizontal = 12.dp), style = MaterialTheme.typography.titleSmall)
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
        .semantics { contentDescription = description }.padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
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
