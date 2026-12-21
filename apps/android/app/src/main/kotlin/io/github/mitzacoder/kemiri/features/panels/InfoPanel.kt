package io.github.mitzacoder.kemiri.features.panels

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.chat.HarnessMarkdown
import io.github.mitzacoder.kemiri.features.coordinators.coordinatorColor
import io.github.mitzacoder.kemiri.features.coordinators.coordinatorForChat
import io.github.mitzacoder.kemiri.features.coordinators.rememberCoordinatorThreads
import io.github.mitzacoder.kemiri.features.status.StatusGlyphs
import io.github.mitzacoder.kemiri.navigation.*
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import io.github.mitzacoder.kemiri.ui.rememberAppTime
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * The Info tab, "Glance" (web `ContextPanel.svelte`): who this conversation is, how full its context is and whether that is
 * healthy, its story in a few numbers, and what the model is given besides the transcript. Rows open in place; the long
 * lists are inside them. A worker's page has no area and no "Summarise now".
 */
@Composable internal fun InfoPanel(context: ProjectScreenContext) {
    // Context pushes are sent only while a conversation watch exists; the same watch carries the spend ledger (`pi.usage`).
    val watch = remember(context.backend.client, context.target) { ConversationWatch(context.backend.client, context.target) }
    DisposableEffect(watch) { onDispose { watch.close() } }
    val watchState by watch.state.collectAsStateWithLifecycle()
    val route = context.route
    val data = panelData(context, Unit, { it is ConversationContextEvent && matchesContext(route, it.context) }) {
        context.backend.client.request(ConversationContextRequest(projectId = route.projectId, threadId = route.threadId, workerId = route.workerId)).context
    }
    val draftKey = boardDraftKey(context.backend.config.key, route.projectId, "info", "${route.threadId}/${route.workerId}")
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val projects by context.backend.projects.collectAsStateWithLifecycle()
    val models by context.backend.models.collectAsStateWithLifecycle()
    val threads = rememberCoordinatorThreads(context, route.workerId == null && connection.supports("coordinators"))
    val coordinator = coordinatorForChat(route, threads)
    val workers = projectWorkers(context, route.workerId != null && connection.supports("workers"))?.value?.workers.orEmpty()
    val worker = route.workerId?.let { id -> workers.firstOrNull { it.id == id && (it.threadId ?: MAIN_THREAD_ID) == (route.threadId ?: MAIN_THREAD_ID) } }
    val project = projects.firstOrNull { it.id == route.projectId }
    val job = if (route.workerId == null && coordinator == null && route.threadId != null) threads.firstOrNull { it.id == route.threadId } else null
    val now = rememberAppTime(60_000)
    val panelTabs = io.github.mitzacoder.kemiri.navigation.rememberPanelTabs(context.backend.client)
    val identity = glanceIdentity(route, coordinator, job, worker, project, models)
    val androidContext = LocalContext.current
    fun copy(label: String, text: String) {
        val clipboard = androidContext.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        clipboard.setPrimaryClip(android.content.ClipData.newPlainText(label, text))
    }
    val scope = rememberCoroutineScope()
    var formOpen by rememberSaveable(draftKey) { mutableStateOf(false) }
    var instructions by rememberSaveable(draftKey) { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var compactError by remember { mutableStateOf<String?>(null) }
    val canSummarise = route.workerId == null && connection.status == ConnectionStatus.Ready
    fun summarise() {
        val text = instructions.trim()
        formOpen = false
        instructions = ""
        sending = true
        compactError = null
        scope.launch {
            try {
                context.backend.client.request(ConversationCompactRequest(projectId = route.projectId, threadId = route.threadId, instructions = text.ifEmpty { null }))
                data.refresh.trySend(Unit)
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { compactError = panelError(e) }
            finally { sending = false }
        }
    }
    PanelBody(data) { info ->
        val spend = spendTotals(watchState.view?.docs?.get("pi.usage"))
        val usage = info.usage
        val stats = info.stats
        val facts = funFacts(spend, usage, activityFacts(stats?.activity))
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(26.dp)) {
            GlanceHeader(
                identity.name, identity.color, identity.kind, identity.area, identity.model, identity.thinking,
                listOf("Project" to info.projectPath, "Working directory" to info.cwd).distinctBy { it.second }.map { (label, path) -> Triple(label, humanPath(path, info.homeDir), path) },
            ) { label, path -> copy(label, path) }
            if (context.backend.inspectorEnabled.collectAsStateWithLifecycle().value == true) {
                TextButton(onClick = { context.navigate(Destination.Inspector(route)) }) { Text("Inspect conversation") }
            }
            if (usage != null) GlanceContext(
                usage, stats, now, canSummarise, formOpen, instructions, sending, compactError,
                onOpenForm = { formOpen = true }, onCancel = { formOpen = false }, onInstructions = { instructions = it }, onSubmit = ::summarise,
                onOpenUsage = { context.navigate(Destination.ComputerUsage(context.backend.config.key)) },
                isCoordinator = route.workerId == null,
            ) else if (route.workerId == null) Column {
                GlanceHeading("Context") {
                    Text("Summarise now", Modifier.clip(RoundedCornerShape(6.dp)).clickable(enabled = canSummarise && !sending && !formOpen, onClickLabel = "Summarise now") { formOpen = true }.heightIn(min = 40.dp).padding(horizontal = 4.dp).wrapContentHeight(Alignment.CenterVertically),
                        style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
                }
                GlanceSummariseForm(formOpen, instructions, { instructions = it }, sending, { formOpen = false }, ::summarise)
                compactError?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            }
            val numbers = glanceNumbers(spend, stats, now)
            val activity = activityView(stats?.activity)
            val toolList = toolBars(stats)
            if (numbers.isNotEmpty() || facts.isNotEmpty() || activity != null || toolList.isNotEmpty()) {
                GlanceNumbers(numbers, worker?.let { startedLabel(it.createdAt, now) } ?: sinceLabel(stats?.startedAt, now), facts, activity, toolList)
            }
            stats?.activity?.modelSpeeds?.let { ModelSpeeds(it) }
            GlanceGiven(
                info, usage?.contextWindow, ::copy,
                openSkills = if (route.workerId == null && PanelTab.Skills in panelTabs) ({ context.navigate(Destination.Panel(route, PanelTab.Skills)) }) else null,
            )
        }
    }
}

private val workerColor = Color(0xFFA78BFA)

private class GlanceIdentityView(val name: String, val color: Color, val kind: String, val area: String?, val model: String?, val thinking: String?)

/** Who the page is about: the coordinator or job chat, its colour, area and model, or the worker and its task. */
private fun glanceIdentity(
    route: Destination.Chat, coordinator: ThreadSummary?, job: ThreadSummary?, worker: WorkerSummary?, project: ProjectSummary?, models: List<ModelInfo>,
): GlanceIdentityView {
    if (route.workerId != null) return GlanceIdentityView(
        worker?.title?.ifBlank { null } ?: route.workerId, workerColor, worker?.taskId?.let { "worker · $it" } ?: "worker", null,
        worker?.let { modelLabel(it.model, models) }, worker?.thinkingLevel?.let { "$it thinking" },
    )
    val model = when {
        coordinator != null && !coordinator.main -> coordinator.model
        job != null -> job.model
        else -> project?.coordinator?.model
    }
    val level = when {
        coordinator != null && !coordinator.main -> coordinator.thinkingLevel
        job != null -> job.thinkingLevel
        else -> project?.coordinator?.thinkingLevel
    }
    return GlanceIdentityView(
        coordinator?.title ?: job?.title ?: project?.name ?: "Main chat", coordinatorColor(coordinator),
        if (job != null) "job" else "coordinator", coordinator?.let { it.area ?: "" },
        model?.let { modelLabel(it, models) }, level?.let { "$it thinking" },
    )
}

/** The Context block: a large percent, the bar with its marks named, what is left, "Summarise now", and the status rows. */
@Composable private fun GlanceContext(
    usage: ContextUsage, stats: ContextStats?, now: Long, canSummarise: Boolean, formOpen: Boolean, instructions: String, sending: Boolean, compactError: String?,
    onOpenForm: () -> Unit, onCancel: () -> Unit, onInstructions: (String) -> Unit, onSubmit: () -> Unit, onOpenUsage: () -> Unit,
    isCoordinator: Boolean = true,
) {
    val view = contextBlockView(usage)
    val busy = usage.compacting || sending
    val colors = Jarvis.colors
    Column {
        GlanceHeading("Context") {
            if (isCoordinator) Text(
                "Summarise now",
                Modifier.clip(RoundedCornerShape(6.dp)).clickable(enabled = canSummarise && !busy && !formOpen, onClickLabel = "Summarise now") { onOpenForm() }
                    .heightIn(min = 40.dp).padding(horizontal = 4.dp).wrapContentHeight(Alignment.CenterVertically),
                style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.primary.copy(alpha = if (canSummarise && !busy && !formOpen) 1f else .45f),
            )
        }
        Spacer(Modifier.height(4.dp))
        if (view.measured) {
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(view.percentLabel, style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
                Text(buildAnnotatedString { withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = colors.fg)) { append(view.tokens) }; append(" of ${view.window} tokens") },
                    Modifier.padding(bottom = 6.dp), style = MaterialTheme.typography.bodyMedium, color = colors.fgMuted)
            }
            sawView(stats?.activity?.contextOverTime, usage)?.let { GlanceSaw(it) }
            Spacer(Modifier.height(10.dp))
            GlanceMeter(view)
            GlanceMarkLabels(view.marks)
        } else Text("No model is set, so there is no context window to measure.", style = MaterialTheme.typography.bodySmall, color = colors.fgSubtle)
        Box(Modifier.padding(top = 8.dp).heightIn(min = 24.dp)) {
            if (busy) GlanceBusyNote("Summarising earlier messages…")
            else if (view.note.isNotEmpty()) Text(view.note, style = MaterialTheme.typography.bodyMedium, color = colors.fgMuted)
        }
        GlanceSummariseForm(formOpen, instructions, onInstructions, busy, onCancel, onSubmit)
        compactError?.let { Text(it, Modifier.padding(top = 6.dp), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
        Column(Modifier.padding(top = 14.dp)) {
            val summaries = summariesRow(usage, now, stats)
            GlanceRow(Lucide.Layers, summaries.label, summaries.value, "summaries", summaries.tone, labelWidth = 92.dp) {
                Text(summaries.more, style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
            }
            worthALookRow(usage.cacheMisses)?.let { worth ->
                GlanceRow(StatusGlyphs.Coins, worth.label, worth.value, "worth-a-look", worth.tone, labelWidth = 92.dp) {
                    Text(worth.more, style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                    if (worth.usageLink) Row(Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClickLabel = "Open in Usage") { onOpenUsage() }.heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        Text("Open in Usage", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
                        LucideGlyph(Lucide.ExternalLink, size = 14.dp, tint = MaterialTheme.colorScheme.primary)
                    }
                }
            }
        }
    }
}

/** "What the model is given": a thin bar of the prompt's make-up and four rows that open in place. */
@Composable private fun GlanceGiven(info: ConversationContext, window: Long?, copy: (String, String) -> Unit, openSkills: (() -> Unit)? = null) {
    val colors = Jarvis.colors
    val makeup = promptMakeup(info, window)
    var skillFilter by rememberSaveable { mutableStateOf("") }
    var toolFilter by rememberSaveable { mutableStateOf("") }
    var toolGroup by rememberSaveable { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        GlanceHeading("What the model is given", makeup.tokensLabel)
        GlancePromptBar(makeup)
        val instructionBytes = info.contextFiles.sumOf { it.content.toByteArray(Charsets.UTF_8).size.toLong() }
        Column {
            GlanceRow(Lucide.FileText, "Instructions", instructionsMeta(info.contextFiles.size, contextBytes(instructionBytes)), "instructions", plain = true) {
                if (info.contextFiles.isEmpty()) Text("No instruction files are in the system prompt.", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                info.contextFiles.forEach { file ->
                    val kind = contextFileKind(file)
                    val shown = when (kind) { "agents" -> projectPath(file.path, info); "model" -> contextFileName(file); else -> "" }
                    GlanceItem("file:${file.path}", head = {
                        Surface(shape = CircleShape, color = colors.surface2) {
                            Text(contextFileBadge(file, info.projectPath), Modifier.padding(horizontal = 8.dp, vertical = 1.dp), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Medium, color = colors.fgMuted)
                        }
                        Text(shown, Modifier.weight(1f), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.labelSmall, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(textSize(file.content), style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
                    }) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(file.path, Modifier.weight(1f), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.labelSmall, color = colors.fgSubtle)
                            GlanceCopy("Copy the file's path") { copy("Path", file.path) }
                        }
                        Surface(shape = RoundedCornerShape(12.dp), color = colors.surface) { Box(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) { HarnessMarkdown(file.content, Modifier.fillMaxWidth()) } }
                    }
                }
            }
            val groups = skillGroups(info.skills)
            GlanceRow(StatusGlyphs.BookOpen, "Skills", skillsMeta(info.skills.size, groups.read.size, info.skillsHeldBack ?: 0), "skills", plain = true) {
                openSkills?.let { open ->
                    Row(Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClickLabel = "Open Skills") { open() }.heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        Text("Open Skills", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
                        LucideGlyph(Lucide.ExternalLink, size = 14.dp, tint = MaterialTheme.colorScheme.primary)
                    }
                }
                io.github.mitzacoder.kemiri.features.settings.skillsHeldBackLabel(info.skillsHeldBack)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = colors.fgMuted) }
                if (info.skills.isEmpty()) Text("No skills are offered to this conversation.", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                else {
                    if (info.skills.size > 8) GlanceFilter(skillFilter, "Filter skills") { skillFilter = it }
                    @Composable fun Sources(sources: List<SkillSourceGroup>, showRead: Boolean) = sources.forEach { group ->
                        Text("${group.label} (${group.skills.size})", Modifier.padding(top = 4.dp), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = colors.fgMuted)
                        group.scopes.forEach { scope ->
                            scope.skills.forEach { skill ->
                                GlanceItem("skill:${skill.path}", head = {
                                    Text(skill.name, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(scope.label.lowercase(), style = MaterialTheme.typography.labelSmall, color = colors.fgSubtle)
                                    if (skill.read && showRead) Surface(shape = CircleShape, color = colors.success.copy(alpha = .15f), contentColor = colors.success,
                                        modifier = Modifier.semantics { contentDescription = "This conversation read this SKILL.md" }) {
                                        Text("read", Modifier.padding(horizontal = 6.dp, vertical = 1.dp), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold)
                                    }
                                }) {
                                    if (skill.description.isNotEmpty()) Text(skill.description, style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(projectPath(skill.path, info), Modifier.weight(1f), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.labelSmall, color = colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        GlanceCopy("Copy the skill's path") { copy("Path", skill.path) }
                                    }
                                }
                            }
                        }
                    }
                    if (skillFilter.isNotBlank()) {
                        val matched = skillGroups(filterSkills(info.skills, skillFilter))
                        val matches = matched.read + matched.available
                        Text("Matches (${matches.size})", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = colors.fgMuted)
                        Sources(skillSourceGroups(matches), showRead = true)
                        if (matches.isEmpty()) Text("No skills match \"${skillFilter.trim()}\".", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                    } else {
                        if (groups.read.isNotEmpty()) {
                            Text("Read in this conversation (${groups.read.size})", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = colors.fgMuted)
                            Sources(skillSourceGroups(groups.read), showRead = false)
                        }
                        if (groups.available.isNotEmpty()) GlanceItem("skills-available", head = {
                            Text("Available (${groups.available.size})", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = colors.fgMuted)
                        }) { Sources(skillSourceGroups(groups.available), showRead = true) }
                    }
                }
            }
            val toolGroups = groupTools(info.tools)
            GlanceRow(Lucide.Wrench, "Tools", toolsMeta(info.tools.size, toolGroups.size), "tools", plain = true) {
                if (info.tools.isEmpty()) Text("This conversation has no tools.", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                else {
                    if (info.tools.size > 8) GlanceFilter(toolFilter, "Filter tools") { toolFilter = it }
                    if (toolGroups.size > 1) GlanceChips(
                        listOf("" to "All ${info.tools.size}") + toolGroups.map { (it.extension ?: BUILT_IN_TOOLS_LABEL) to "${it.label} ${it.tools.size}" },
                        toolGroup,
                    ) { toolGroup = it }
                    val visible = groupTools(filterTools(info.tools, toolFilter)).filter { toolGroup.isEmpty() || (it.extension ?: BUILT_IN_TOOLS_LABEL) == toolGroup }
                    visible.forEach { group ->
                        group.tools.forEach { tool ->
                            Column(Modifier.padding(vertical = 4.dp)) {
                                Text(tool.name, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Medium)
                                if (tool.description.isNotEmpty()) Text(tool.description, style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                            }
                        }
                    }
                    if (visible.sumOf { it.tools.size } == 0) Text("No tools match \"${toolFilter.trim()}\".", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                }
            }
            GlanceRow(Lucide.WrapText, "Full system prompt", textSize(info.systemPrompt), "prompt", plain = true) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { GlanceCopy("Copy the system prompt") { copy("System prompt", info.systemPrompt) } }
                Surface(shape = RoundedCornerShape(12.dp), color = colors.surface) {
                    SelectionContainer {
                        Text(info.systemPrompt, Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 10.dp),
                            fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
                    }
                }
            }
        }
    }
}

/** A search box over one row's list (web: "Filter skills", "Filter tools"). */
@Composable private fun GlanceFilter(value: String, placeholder: String, onChange: (String) -> Unit) {
    OutlinedTextField(value, onChange, placeholder = { Text(placeholder) }, leadingIcon = { LucideGlyph(Lucide.Search, size = 16.dp) }, singleLine = true,
        shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth().semantics { contentDescription = placeholder })
}

/** The tool groups as chips; the pressed one filters the list. */
@OptIn(ExperimentalLayoutApi::class)
@Composable private fun GlanceChips(chips: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        chips.forEach { (key, label) ->
            FilterChip(key == selected, { onSelect(key) }, { Text(label, style = MaterialTheme.typography.labelMedium) }, shape = CircleShape)
        }
    }
}

/** A path inside the project relative to it, else with `~` for the home directory (web `humanPath`). */
private fun projectPath(path: String, info: ConversationContext): String {
    val project = info.projectPath.trimEnd('/')
    val full = path.trimEnd('/')
    return if (full != project && full.startsWith("$project/")) full.removePrefix("$project/") else humanPath(path, info.homeDir)
}

internal fun humanPath(path: String, home: String) = when {
    home.isEmpty() -> path
    path == home -> "~"
    path.startsWith("$home/") -> "~" + path.removePrefix(home)
    else -> path
}
