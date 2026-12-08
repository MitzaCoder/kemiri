package io.github.mitzacoder.kemiri.features.files

import androidx.compose.runtime.*
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.style.TextDecoration
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.projectWorkers
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.navigation.DiffLocation
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

internal class CodeTextLinker(private val styles: TextLinkStyles, private val open: (CodeReference) -> Unit) : TextLinker {
    private fun link(reference: CodeReference) = LinkAnnotation.Clickable(reference.format(), styles) { open(reference) }
    override fun find(text: String) = fileReferences(text).map { TextLinkSpan(it.offset, it.offset + it.label.length, link(it.reference)) }
    fun inlineCode(text: String): LinkAnnotation? = parseCodeReference(text)?.let(::link)
    fun href(text: String): LinkAnnotation? = parseCodeHref(text)?.let(::link)
}

/** The surrounding project owns the checkout and navigation; parsed text cannot name another project. */
@Composable internal fun ProvideCodeLinks(context: ProjectScreenContext?, destination: Destination, content: @Composable () -> Unit) {
    if (context == null) { content(); return }
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val supported = connection.supports(PROJECT_FILES)
    val workers = projectWorkers(context, supported && context.route.workerId != null && connection.supports("workers"))?.value?.workers.orEmpty()
    val worker = workers.firstOrNull { it.id == context.route.workerId }
    val root: CodeRoot = when (destination) {
        is Destination.Files -> destination.root
        is Destination.WorkingChanges -> destination.root
        else -> preferredCheckout(worker, worker?.threadId ?: context.route.threadId)
    }
    val latest by rememberUpdatedState(context)
    val latestDestination by rememberUpdatedState(destination)
    val latestRoot by rememberUpdatedState(root)
    val styles = TextLinkStyles(SpanStyle(color = Jarvis.colors.link, textDecoration = TextDecoration.Underline))
    val linker = remember(styles) { CodeTextLinker(styles) { reference ->
        val taskId = when (val route = latestDestination) {
            is Destination.Files -> route.taskId
            is Destination.Changes -> route.taskId
            is Destination.WorkingChanges -> route.taskId
            else -> latest.taskOrigin
        }
        latest.navigate(Destination.Files(latest.route, root = latestRoot, taskId = taskId, commit = reference.commit)
            .open(reference.path, reference.line, reference.endLine))
    } }
    val parent = LocalTextLinkers.current
    CompositionLocalProvider(LocalTextLinkers provides remember(parent, linker, supported) { if (supported) listOf(linker) + parent else parent }, content = content)
}

internal fun copyFileLink(context: android.content.Context, route: Destination.Files, path: String, start: Int, end: Int) {
    val reference = CodeReference(path, start, end.takeUnless { it == start }, (route.root as? io.github.mitzacoder.kemiri.protocol.CodeRootRevision)?.commit)
    context.getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText("Code link", reference.format()))
}


/** Prefer the source attached to the nearest user question, not the currently visible checkout. */
@Composable internal fun ProvideReplyCodeLinks(context: ProjectScreenContext, anchors: List<CodeContextAnchor>, content: @Composable () -> Unit) {
    if (anchors.isEmpty()) { content(); return }
    val styles = TextLinkStyles(SpanStyle(color = Jarvis.colors.link, textDecoration = TextDecoration.Underline))
    val parent = LocalTextLinkers.current
    val latest by rememberUpdatedState(context)
    val linker = remember(anchors, styles) { CodeTextLinker(styles) { reference ->
        val destination = citationDestination(latest.route, reference, anchors)
        (latest.replaceCode ?: latest.navigate)(destination)
    } }
    CompositionLocalProvider(LocalTextLinkers provides remember(parent, linker) { listOf(linker) + parent }, content = content)
}
internal fun citationDestination(chat: Destination.Chat, reference: CodeReference, anchors: List<CodeContextAnchor>): Destination {
    if (reference.commit != null) return Destination.Files(chat, commit = reference.commit).open(reference.path,reference.line,reference.endLine)
    val matches = anchors.filter { it.path == reference.path }
    val covering = matches.filter { it.startLine != null && reference.line.toLong() >= it.startLine && (reference.endLine ?: reference.line).toLong() <= (it.endLine ?: it.startLine) }
    val anchor = covering.firstOrNull { it.side == "after" } ?: covering.firstOrNull() ?: matches.firstOrNull { it.side == "after" } ?: matches.firstOrNull { it.startLine != null } ?: matches.firstOrNull() ?: anchors.first()
    val diff = DiffLocation(reference.path,reference.line,reference.endLine,if(anchor.side == "before") "before" else "after")
    val root = when(val source = anchor.source) {
        is CodeContextSourceWorking -> return Destination.WorkingChanges(chat,source.root,"Uncommitted changes",diff = diff)
        is CodeContextSourceCommit -> return Destination.Changes(chat,source.commit,"Commit",commitHash=source.commit,diff=diff)
        is CodeContextSourcePart -> return Destination.Changes(chat,source.partId,"Task ${source.partId}",requestId=source.taskId,diff=diff.copy(versions=source.versions,commitHash=source.commitHash))
        is CodeContextSourcePull -> return Destination.PullReview(chat,source.ref)
        is CodeContextSourceWorker -> CodeRootWorker(workerId=source.workerId)
        is CodeContextSourceThread -> CodeRootThread(threadId=source.threadId)
        is CodeContextSourceWorkspace -> CodeRootWorkspace(workspaceId=source.workspaceId)
        is CodeContextSourceRevision -> CodeRootRevision(commit=source.commit)
        else -> CodeRootProject()
    }
    return Destination.Files(chat,root).open(reference.path,reference.line,reference.endLine)
}
