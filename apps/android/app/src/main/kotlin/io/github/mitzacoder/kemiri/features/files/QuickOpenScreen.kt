package io.github.mitzacoder.kemiri.features.files

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.DeviceStore
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.features.changes.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.delay

internal const val FILES_QUICK_OPEN = "files-quick-open"

@Composable internal fun rememberFilePreferences(): DeviceStore {
    val android = LocalContext.current
    return remember(android) { DeviceStore(android) }
}

@Composable internal fun fileShowHidden(context: ProjectScreenContext, store: DeviceStore): State<Boolean> {
    val resume = io.github.mitzacoder.kemiri.features.changes.LocalCodeResume.current
    if(resume != null) return rememberUpdatedState(resume.state.showHidden)
    return remember(store, context.backend.config.key, context.route.projectId) {
        store.fileShowHidden(context.backend.config.key, context.route.projectId)
    }.collectAsStateWithLifecycle(false)
}

private data class QuickOpenMatches(val entries: List<FileFindEntry>, val truncated: Boolean = false, val matchCount: Long? = null, val cancelled: Boolean = false)

/** Replaces the code surface until dismissed; no modal sheet or nested scrolling region. */
@Composable internal fun QuickOpenScreen(context: ProjectScreenContext, route: Destination.Files, label: String, modifier: Modifier, close: () -> Unit, open: (Destination.Files) -> Unit = context.navigate) {
    val resume = io.github.mitzacoder.kemiri.features.changes.LocalCodeResume.current
    val client = context.backend.client
    val connection by client.state.collectAsStateWithLifecycle()
    val findSupported = connection.supports(FILES_QUICK_OPEN)
    val store = rememberFilePreferences()
    val showHidden by fileShowHidden(context, store)
    val recentPaths by remember(store, context.backend.config.key, route.chat.projectId, route.root) {
        store.recentFiles(context.backend.config.key, route.chat.projectId, route.root.rootKey())
    }.collectAsStateWithLifecycle(emptyList())
    var input by rememberSaveable { mutableStateOf("") }
    val parsed = parseQuickOpenQuery(input)
    var attempt by remember { mutableIntStateOf(0) }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) { focus.requestFocus(); keyboard?.show() }
    fun dismiss() {
        // The navigation state holder can save this screen before it recomposes.
        // Clear the query explicitly so a later invocation starts with recents.
        input = ""
        keyboard?.hide()
        close()
    }
    BackHandler { dismiss() }
    // Keying the state also discards late answers from the previous request, even if
    // a reply races with cancellation. The transport removes cancelled request IDs.
    val matches by key(route.root, parsed.query, showHidden, recentPaths, findSupported, connection.generation, attempt) {
        produceState<ChangesRead<QuickOpenMatches>>(ChangesRead.Loading) {
            value = fetchChanges {
                if (findSupported) {
                    val response = client.request(FilesFindRequest(projectId = route.chat.projectId, root = route.root,
                        query = parsed.query, showHidden = showHidden, recentPaths = recentPaths))
                    QuickOpenMatches(response.entries, response.truncated, response.matchCount, response.cancelled)
                } else if (parsed.query.isEmpty()) {
                    QuickOpenMatches(recentPaths.map { FileFindEntry(it, "file", emptyList()) })
                } else {
                    delay(150)
                    val response = client.request(FilesSearchRequest(projectId = route.chat.projectId, root = route.root, query = parsed.query))
                    QuickOpenMatches(response.paths.map { FileFindEntry(it, "file", emptyList()) })
                }
            }
        }
    }
    Surface(modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()) {
            Row(Modifier.fillMaxWidth().padding(end = 8.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                JarvisIconButton(Lucide.ArrowLeft, "Back from file search", ::dismiss)
                OutlinedTextField(input, { input = it.take(256) }, Modifier.weight(1f).focusRequester(focus)
                    .semantics { contentDescription = "Go to file, add colon and line number to jump" },
                    singleLine = true, placeholder = { Text("Go to file… add :line", maxLines = 1) },
                    leadingIcon = { LucideGlyph(Lucide.Search, size = 18.dp, tint = Jarvis.colors.fgMuted) },
                    trailingIcon = { if (input.isNotEmpty()) JarvisIconButton(Lucide.X, "Clear search", { input = ""; focus.requestFocus(); keyboard?.show() }) },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false))
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(label, Modifier.weight(1f), style = MaterialTheme.typography.labelMedium, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                parsed.line?.let { Text("Opens at line $it", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary) }
            }
            HorizontalDivider(color = Jarvis.colors.border)
            when (val read = matches) {
                ChangesRead.Loading -> ChangesLoading()
                is ChangesRead.Failed -> ChangesNotice(read.message) { attempt++ }
                is ChangesRead.Ready -> {
                    val entries = read.document.entries.filter { validCheckoutPath(it.path) && it.kind in setOf("file", "dir") &&
                        (showHidden || it.path.split('/').none { segment -> segment.startsWith('.') }) }.distinctBy { it.path }
                    LazyColumn(Modifier.fillMaxSize()) {
                        if (read.document.cancelled) item { ChangesNotice("Search was cancelled.") { attempt++ } }
                        if (read.document.truncated) item { ChangesNotice("Results may be incomplete. Type more letters to narrow the search.") }
                        if (parsed.query.isEmpty()) item { Text("Recently opened", Modifier.padding(horizontal = 16.dp, vertical = 10.dp).semantics { heading() }, style = MaterialTheme.typography.labelLarge, color = Jarvis.colors.fgMuted) }
                        if (entries.isEmpty() && !read.document.cancelled) item { ChangesNotice(if (parsed.query.isEmpty()) "No recent files. Type a file name or path." else "No matching ${if (findSupported) "files or folders" else "files"}.") }
                        items(entries, key = { it.path }) { entry ->
                            QuickOpenRow(entry, entry.path in recentPaths, parsed.line) {
                                val destination = if (entry.kind == "dir") route.browse(entry.path) else route.open(entry.path, parsed.line)
                                dismiss()
                                if (entry.kind == "file" && resume != null) resume.openFile(destination, kept = true, replace = route.path != null || resume.destination !is Destination.Files) else open(destination)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable private fun QuickOpenRow(entry: FileFindEntry, recent: Boolean, line: Int?, open: () -> Unit) {
    val directory = entry.kind == "dir"
    val name = entry.path.substringAfterLast('/')
    val folder = parentFolder(entry.path)
    val accent = MaterialTheme.colorScheme.primary
    fun marked(text: String, offset: Int) = buildAnnotatedString {
        append(text)
        for (range in localHighlightRanges(entry.ranges, offset, text.length)) {
            addStyle(SpanStyle(color = accent, fontWeight = FontWeight.Bold), range.first, range.last + 1)
        }
    }
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = Role.Button, onClick = open)
        .semantics { contentDescription = "${entry.path}, ${if (directory) "folder" else "file"}${if (recent && !directory) ", recent" else ""}${if (!directory && line != null) ", open at line $line" else ""}" }
        .padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        LucideGlyph(if (directory) Lucide.Folder else Lucide.FileText, size = 20.dp, tint = Jarvis.colors.fgMuted)
        Column(Modifier.weight(1f).clearAndSetSemantics {}) {
            Text(marked(name, entry.path.length - name.length), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (folder.isNotEmpty()) Text(marked(folder, 0), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (directory || recent) Text(if (directory) "folder" else "recent", Modifier.clearAndSetSemantics {}, color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelSmall)
    }
    HorizontalDivider(Modifier.padding(start = 48.dp), color = Jarvis.colors.border)
}
