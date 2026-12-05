package io.github.mitzacoder.kemiri.features.settings

import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlin.coroutines.coroutineContext

/** One full-screen picker shared by Projects Home and the projects drawer/sidebar. */
@Composable
fun ProjectDirectoryBrowser(backend: BackendSession, navigate: (Destination) -> Unit, onDismiss: () -> Unit) {
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        DialogSystemBars()
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            FolderPicker(backend, navigate, onDismiss)
        }
    }
}

private fun DirectoryEntry.asSearchEntry() = FolderSearchEntry(name, path, isRepo, repoKind, modifiedAt, projectId, projectId != null, emptyList())

@Composable
private fun FolderPicker(backend: BackendSession, navigate: (Destination) -> Unit, onDismiss: () -> Unit) {
    val connection by backend.client.state.collectAsStateWithLifecycle()
    val supportsSearch = connection.supports("filesystem-search")
    val supportsCompletion = connection.supports("filesystem-complete")
    val ready = connection.status == ConnectionStatus.Ready
    var query by rememberSaveable { mutableStateOf("") }
    var browsePath by rememberSaveable { mutableStateOf<String?>(null) }
    var home by remember { mutableStateOf<String?>(null) }
    var hidden by rememberSaveable { mutableStateOf(false) }
    var retry by remember { mutableIntStateOf(0) }
    var listing by remember(browsePath, hidden, retry, ready) { mutableStateOf<FilesystemListResponse?>(null) }
    var browseError by remember(browsePath, hidden, retry, ready) { mutableStateOf<String?>(null) }
    val mode = folderPickerMode(query, supportsSearch, home)
    val searchQuery = if (mode == FolderPickerMode.Search) homeSearchQuery(query, home) ?: query else ""
    val rankingPath = listing?.path ?: browsePath?.takeIf { it.startsWith('/') }
    var searchStatus by remember(searchQuery, rankingPath, retry, ready, supportsSearch) { mutableStateOf(FolderSearchStatus()) }
    var warmed by remember { mutableStateOf(false) }
    var completion by remember(query, hidden, retry, ready) { mutableStateOf<FilesystemCompleteResponse?>(null) }
    var completionError by remember(query, hidden, retry, ready) { mutableStateOf<String?>(null) }
    var choosing by remember { mutableStateOf(false) }
    var choiceError by remember { mutableStateOf<String?>(null) }
    var failedChoice by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val keyboard = LocalSoftwareKeyboardController.current
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus(); keyboard?.show() }

    LaunchedEffect(browsePath, hidden, retry, ready) {
        if (!ready) return@LaunchedEffect
        try {
            val answer = backend.client.request(FilesystemListRequest(path = browsePath, showHidden = hidden))
            coroutineContext.ensureActive()
            home = answer.home
            listing = answer
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { browseError = e.message ?: "Could not list folders" }
    }
    // Every new query cancels the previous await. The backend cancels ranking on receipt
    // of the newer request. Poll partial results without ever applying a superseded answer.
    LaunchedEffect(searchQuery, rankingPath, retry, ready, supportsSearch) {
        if (!ready || !supportsSearch) return@LaunchedEffect
        if (searchQuery.length > 256) {
            searchStatus = FolderSearchStatus(error = "Search terms must be at most 256 characters.")
            return@LaunchedEffect
        }
        try {
            if (!warmed) {
                warmed = true
                val warm = backend.client.request(FilesystemSearchRequest(query = "", path = rankingPath, refresh = true))
                coroutineContext.ensureActive()
                if (searchQuery.isEmpty()) searchStatus = searchStatus.accept(warm)
                if (searchQuery.isEmpty() && !warm.building && !warm.cancelled) return@LaunchedEffect
            }
            while (true) {
                val answer = backend.client.request(FilesystemSearchRequest(query = searchQuery, path = rankingPath))
                coroutineContext.ensureActive()
                searchStatus = searchStatus.accept(answer)
                if (!answer.building && !answer.cancelled) break
                delay(250)
            }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { searchStatus = searchStatus.copy(error = e.message ?: "Could not search folders") }
    }
    LaunchedEffect(query, hidden, retry, ready, supportsCompletion) {
        if (!ready || mode != FolderPickerMode.Path || !supportsCompletion) return@LaunchedEffect
        try {
            val answer = backend.client.request(FilesystemCompleteRequest(input = query, showHidden = hidden))
            coroutineContext.ensureActive()
            completion = answer
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { completionError = e.message ?: "Could not complete path" }
    }

    fun browse(path: String?) {
        choiceError = null
        if (path == browsePath && query.isEmpty()) retry++
        browsePath = path
        query = ""
    }
    fun choose(path: String, projectId: String? = null) {
        if (choosing) return
        if (projectId != null) { keyboard?.hide(); navigate(Destination.Chat(backend.config.key, projectId)); return }
        choosing = true
        choiceError = null
        scope.launch {
            try {
                val added = backend.client.request(ProjectsAddRequest(path = path))
                backend.refreshProjects()
                keyboard?.hide()
                navigate(Destination.Chat(backend.config.key, added.project.id))
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { failedChoice = path; choiceError = e.message ?: "Could not add project" }
            finally { choosing = false }
        }
    }
    val entries = remember(mode, listing, searchStatus.answer, completion, query) {
        when (mode) {
            FolderPickerMode.Search -> searchStatus.answer?.entries.orEmpty()
            FolderPickerMode.Path -> completion?.entries.orEmpty().map { it.asSearchEntry() }
            FolderPickerMode.Browse -> listing?.entries.orEmpty().map { it.asSearchEntry() }
            FolderPickerMode.Filter -> listing?.entries.orEmpty().filter { it.name.contains(query.trim(), ignoreCase = true) }.map { it.asSearchEntry() }
        }
    }
    val typedPath = completion?.exact ?: absolutePickerPath(query, home)
    val listState = rememberLazyListState()
    LaunchedEffect(query, browsePath) { listState.scrollToItem(0) }
    val muted = Jarvis.colors.fgMuted
    val error = when (mode) {
        FolderPickerMode.Path -> completionError
        FolderPickerMode.Search -> searchStatus.error
        else -> browseError ?: searchStatus.error
    }
    val loading = when (mode) {
        FolderPickerMode.Path -> supportsCompletion && completion == null
        FolderPickerMode.Search -> searchStatus.answer == null
        else -> listing == null
    } && error == null
    val limited = when (mode) {
        FolderPickerMode.Search -> searchStatus.limited
        FolderPickerMode.Path -> completion?.truncated == true
        else -> listing?.truncated == true || searchStatus.answer?.truncated == true
    }
    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().padding(end = 12.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onDismiss, modifier = Modifier.size(48.dp)) { LucideGlyph(Lucide.ArrowLeft, size = 22.dp, contentDescription = "Close folder picker") }
            OutlinedTextField(
                query, { query = it; choiceError = null },
                modifier = Modifier.weight(1f).focusRequester(focus).semantics { contentDescription = "Search folders on ${backend.config.name}" },
                placeholder = { Text(if (supportsSearch) "Search folders or enter path" else "Filter folders or enter path") },
                leadingIcon = { LucideGlyph(Lucide.Search, size = 20.dp, tint = muted) },
                trailingIcon = if (query.isNotEmpty()) {{ IconButton(onClick = { query = ""; choiceError = null }, modifier = Modifier.size(48.dp)) { LucideGlyph(Lucide.X, size = 20.dp, contentDescription = "Clear search") } }} else null,
                enabled = !choosing, singleLine = true,
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = if (mode == FolderPickerMode.Path) ImeAction.Go else ImeAction.Search),
                keyboardActions = KeyboardActions(onGo = { typedPath?.let { browse(it) } }, onSearch = { keyboard?.hide() }),
            )
        }
        Text("Add a project · ${backend.config.name}", Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.labelMedium, color = muted)
        if (!ready) Text("Waiting for backend connection…", Modifier.padding(16.dp), color = muted)
        if (!supportsSearch && ready) Text("This backend only filters the current folder.", Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.bodySmall, color = muted)
        if (mode == FolderPickerMode.Browse || mode == FolderPickerMode.Filter) {
            listing?.let { files ->
                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { browse(files.parent) }, enabled = files.parent != null && !choosing, modifier = Modifier.size(48.dp)) { LucideGlyph(Lucide.ArrowUp, size = 20.dp, contentDescription = "Up one folder") }
                    Text(homeRelativePath(files.path, home), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    TextButton(onClick = { browse(files.home) }, enabled = !choosing, modifier = Modifier.heightIn(min = 48.dp)) { Text("Home") }
                }
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.weight(1f).heightIn(min = 48.dp).toggleable(value = hidden, enabled = !choosing, role = Role.Checkbox, onValueChange = { hidden = it }), verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(hidden, onCheckedChange = null); Spacer(Modifier.width(6.dp)); Text("Hidden", style = MaterialTheme.typography.bodySmall)
                    }
                    TextButton(onClick = { choose(files.path, files.projectId) }, enabled = !choosing, modifier = Modifier.heightIn(min = 48.dp)) { Text(if (files.projectId != null) "Open this folder" else "Use this folder") }
                }
            }
        } else if (mode == FolderPickerMode.Path) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Enter a folder path", Modifier.weight(1f), color = muted, style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = { typedPath?.let { browse(it) } }, enabled = ready && !choosing && typedPath != null, modifier = Modifier.heightIn(min = 48.dp)) { Text("Browse") }
                TextButton(onClick = { typedPath?.let { choose(it) } }, enabled = ready && !choosing && typedPath != null, modifier = Modifier.heightIn(min = 48.dp)) { Text("Use path") }
            }
        } else {
            if (homeSearchQuery(query, home) != null) {
                TextButton(onClick = { browse(query.trim()) }, enabled = ready && !choosing, modifier = Modifier.padding(horizontal = 12.dp).heightIn(min = 48.dp)) { Text("Browse typed path") }
            }
            searchStatus.answer?.let { answer ->
                Text("${answer.matchCount} matches · ${answer.indexedCount} folders indexed", Modifier.padding(horizontal = 16.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall, color = muted)
            }
        }
        if (searchStatus.building && searchStatus.error == null) Text("Building folder index… ${searchStatus.answer?.indexedCount ?: 0} folders", Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = muted)
        if (limited) Text(if (mode == FolderPickerMode.Search) {
            if (searchStatus.answer?.truncated == true) "Index limit reached. Some folders are missing. Enter a path to reach them."
            else "Showing limited results. Refine the search to find more."
        } else "Folder limit reached. Enter a path to reach other folders.", Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall, color = muted)
        if (ready && (loading || searchStatus.building && searchStatus.error == null || choosing)) LinearProgressIndicator(Modifier.fillMaxWidth())
        error?.let { PickerError(it) { retry++ } }
        if (browseError != null && (mode == FolderPickerMode.Browse || mode == FolderPickerMode.Filter)) {
            TextButton(onClick = { browse(home) }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Browse home") }
        }
        choiceError?.let { PickerError(it) { failedChoice?.let { path -> choose(path) } } }
        HorizontalDivider()
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = listState) {
            if (entries.isEmpty() && ready && !loading && error == null && !(mode == FolderPickerMode.Search && !searchStatus.noMatches)) item {
                Text(when (mode) {
                    FolderPickerMode.Path -> if (supportsCompletion) "No matching paths. Enter a path to browse or use it." else "Enter a path to browse or use it."
                    FolderPickerMode.Browse -> "No subfolders. You can use this folder."
                    else -> "No matching folders."
                }, Modifier.padding(16.dp), color = muted, style = MaterialTheme.typography.bodyMedium)
            }
            items(entries, key = { it.path }) { entry ->
                FolderPickerRow(entry, home, !choosing && ready, onChoose = { choose(entry.path, entry.projectId) }, onBrowse = { browse(entry.path) })
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
        Text("Tap a folder to use it. Tap the arrow to look inside.", Modifier.padding(horizontal = 16.dp, vertical = 8.dp), style = MaterialTheme.typography.bodySmall, color = muted)
    }
}

@Composable
private fun PickerError(message: String, retry: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(message, Modifier.weight(1f), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
        TextButton(onClick = retry, modifier = Modifier.heightIn(min = 48.dp)) { Text("Retry") }
    }
}

@Composable
private fun FolderPickerRow(entry: FolderSearchEntry, home: String?, enabled: Boolean, onChoose: () -> Unit, onBrowse: () -> Unit) {
    val parts = remember(entry.path, home, entry.ranges) { matchedFolderPath(entry.path, home, entry.ranges) }
    val mark = MaterialTheme.colorScheme.primary.copy(alpha = .24f)
    val markText = Jarvis.colors.fg
    fun styled(part: MatchedPathPart) = buildAnnotatedString {
        append(part.text)
        part.ranges.forEach { range -> addStyle(SpanStyle(background = mark, color = markText, fontWeight = FontWeight.Bold), range.first, range.last + 1) }
    }
    val action = if (entry.isProject) "Open" else "Use"
    Row(Modifier.fillMaxWidth().padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).heightIn(min = 56.dp).clickable(enabled = enabled, role = Role.Button, onClickLabel = "$action ${entry.name}", onClick = onChoose).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LucideGlyph(SettingsGlyphs.Folder, size = 20.dp, tint = Jarvis.colors.fgMuted)
            Column(Modifier.weight(1f)) {
                Text(styled(parts.name), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(styled(parts.parent), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (entry.isProject || entry.isRepo) Text(listOfNotNull(if (entry.isProject) "project" else null, if (entry.isRepo) entry.repoKind ?: "repo" else null).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
            }
            Text(action, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
        }
        IconButton(onClick = onBrowse, enabled = enabled, modifier = Modifier.size(48.dp)) { LucideGlyph(Lucide.ChevronRight, size = 20.dp, contentDescription = "Browse into ${entry.name}") }
    }
}
