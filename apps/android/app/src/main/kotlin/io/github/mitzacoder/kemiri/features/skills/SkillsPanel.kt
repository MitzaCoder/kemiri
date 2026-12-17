package io.github.mitzacoder.kemiri.features.skills

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ExperimentalAnimationApi
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle

private val glide = CubicBezierEasing(0.3f, 0.75f, 0.25f, 1f)
private const val WIDE_PANE_DP = 620

/**
 * The Skills tab: every skill the project's agents could use, grouped by where it comes from, with its own page beside the
 * list on a wide panel and pushed in over it on a phone. Sources holds the folders and the GitHub marketplaces. The web's
 * `SkillsPanel`.
 */
@Composable
fun SkillsPanel(context: ProjectScreenContext) {
    val backend = context.backend
    val projectId = context.route.projectId
    val connection by backend.client.state.collectAsStateWithLifecycle()
    if (!connection.supports(PROJECT_SKILLS_FEATURE)) { Text("This backend does not offer project Skills.", color = Jarvis.colors.fgMuted); return }
    val choices = remember(backend, projectId) { backend.projectSkills(projectId) }
    val state by choices.state.collectAsStateWithLifecycle()
    val modes = if (connection.supports(SKILL_MODES_FEATURE)) SKILL_MODES else LEGACY_SKILL_MODES
    val canRead = connection.supports(SKILL_MODES_FEATURE)
    var view by rememberSaveable(backend.config.key, projectId) { mutableStateOf("skills") }
    var query by rememberSaveable(backend.config.key, projectId) { mutableStateOf("") }
    var filterKey by rememberSaveable(backend.config.key, projectId) { mutableStateOf("all") }
    var sourceKey by rememberSaveable(backend.config.key, projectId) { mutableStateOf<String?>(null) }
    var selected by rememberSaveable(backend.config.key, projectId) { mutableStateOf<String?>(null) }
    var reading by rememberSaveable(backend.config.key, projectId) { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(choices, connection.status, connection.generation) {
        if (connection.status == ConnectionStatus.Ready) choices.refresh()
    }
    LaunchedEffect(state.error) { state.error?.let { snackbar.showSnackbar("Skills: $it") } }
    val filter = filterKey.toSkillFilter()
    val visible = remember(state.skills, query, filterKey, sourceKey) { filterSkills(state.skills, query, filter, sourceKey) }
    val current = state.skills.firstOrNull { it.name == selected && it.marketplace?.removed != true }
    val scope = rememberCoroutineScope()
    fun say(message: String) { scope.launch { snackbar.currentSnackbarData?.dismiss(); snackbar.showSnackbar(message) } }
    val useInChat: ((ProjectSkill) -> Unit)? = if (canRead) { skill ->
        backend.skillPicks.add(skillPickKey(projectId, context.route.threadId), skill.name)
        context.navigate(context.route)
    } else null

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            SkillsBar(view, { view = it }, query, { query = it; if (view != "skills") view = "skills" })
            when {
                !state.loaded -> if (state.error == null) LinearProgressIndicator(Modifier.fillMaxWidth().padding(16.dp))
                    else TextButton(onClick = choices::refresh) { Text("Retry loading skills") }
                view == "sources" -> SkillSourcesView(context, state.skills, connection.status == ConnectionStatus.Ready, connection.supports("skills-marketplace"),
                    onShow = { key -> sourceKey = key; filterKey = "all"; query = ""; view = "skills"; reading = false })
                else -> BoxWithConstraints(Modifier.fillMaxSize()) {
                    val wide = maxWidth >= WIDE_PANE_DP.dp
                    // A wide panel always has a page open beside the list.
                    val page = current ?: if (wide) visible.firstOrNull() else null
                    val list = @Composable { modifier: Modifier ->
                        SkillList(visible, state.skills, filterKey, { filterKey = if (filterKey == it) "all" else it }, sourceKey, { sourceKey = null }, modes,
                            selected = page?.name.takeIf { wide || reading }, modifier = modifier) { skill -> selected = skill.name; reading = true }
                    }
                    val readerOf = @Composable { skill: ProjectSkill, modifier: Modifier ->
                        SkillReader(skill, modes, choices, canRead, wide, context, useInChat, onBack = { reading = false }, say = ::say, modifier = modifier)
                    }
                    if (wide) Row(Modifier.fillMaxSize()) {
                        list(Modifier.width(270.dp).fillMaxHeight().background(Jarvis.colors.fg.copy(alpha = .025f)))
                        if (page != null) androidx.compose.runtime.key(page.name) { readerOf(page, Modifier.weight(1f).fillMaxHeight()) }
                        else Text("Choose a skill to read it.", Modifier.padding(28.dp), color = Jarvis.colors.fgMuted)
                    } else AnimatedContent(reading && current != null, Modifier.fillMaxSize(), label = "skill-page",
                        transitionSpec = {
                            val dx = if (targetState) 1 else -1
                            (slideInHorizontally(tween(380, easing = glide)) { it * dx } + fadeIn(tween(200))) togetherWith
                                (slideOutHorizontally(tween(380, easing = glide)) { -it * dx / 3 } + fadeOut(tween(160)))
                        }) { showPage ->
                        if (showPage && current != null) readerOf(current, Modifier.fillMaxSize()) else list(Modifier.fillMaxSize())
                    }
                }
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter))
    }
}

private fun String.toSkillFilter(): SkillFilter = when (this) {
    "all" -> SkillFilter.All
    "new" -> SkillFilter.New
    else -> SkillMode.entries.firstOrNull { it.wire == this }?.let { SkillFilter.Mode(it) } ?: SkillFilter.All
}

@Composable
private fun SkillsBar(view: String, onView: (String) -> Unit, query: String, onQuery: (String) -> Unit) {
    val colors = Jarvis.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.semantics { role = Role.Tab }) {
            listOf("skills" to "Skills", "sources" to "Sources").forEach { (id, label) ->
                val on = view == id
                val tint by animateColor(if (on) colors.fg else colors.fgMuted)
                Box(Modifier.heightIn(min = 40.dp).clip(CircleShape).background(if (on) colors.surface else Color.Transparent)
                    .clickable(role = Role.Tab) { onView(id) }.semantics { selected = on }.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                    Text(label, color = tint, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge)
                }
            }
        }
        if (view == "skills") Row(Modifier.weight(1f).heightIn(min = 40.dp).clip(CircleShape).background(colors.surface).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LucideGlyph(SkillIcons.Search, size = 14.dp, tint = colors.fgMuted)
            BasicTextField(query, onQuery, Modifier.weight(1f).semantics { contentDescription = "Search skills" }, singleLine = true,
                textStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.fg), cursorBrush = SolidColor(colors.accent2),
                decorationBox = { inner -> Box { if (query.isEmpty()) Text("Search skills", color = colors.fgMuted, style = MaterialTheme.typography.bodyMedium); inner() } })
        } else Spacer(Modifier.weight(1f))
    }
}

@Composable
private fun animateColor(target: Color) = androidx.compose.animation.animateColorAsState(target, tween(200), label = "tint")

@Composable
private fun SkillList(
    visible: List<ProjectSkill>, all: List<ProjectSkill>, filterKey: String, onFilter: (String) -> Unit, sourceKey: String?, clearSource: () -> Unit,
    modes: List<SkillMode>, selected: String?, modifier: Modifier, open: (ProjectSkill) -> Unit,
) {
    val colors = Jarvis.colors
    val counts = remember(all) { skillCounts(all) }
    val groups = remember(visible) { groupSkillsBySource(visible) }
    val sourceLabel = sourceKey?.let { key -> all.map(::skillSource).firstOrNull { it.key == key }?.label }
    LazyColumn(modifier, contentPadding = PaddingValues(start = 8.dp, end = 8.dp, bottom = 20.dp)) {
        item(key = "legend") {
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                LegendChip("all", "All", null, counts.all, filterKey == "all", onFilter, showWords = true)
                modes.forEach { LegendChip(it.wire, it.label, it.icon(), counts.byMode[it] ?: 0, filterKey == it.wire, onFilter) }
                if (counts.new > 0 || filterKey == "new") LegendChip("new", "New", null, counts.new, filterKey == "new", onFilter, showWords = true)
                if (sourceKey != null) Row(Modifier.heightIn(min = 40.dp).clip(CircleShape).background(colors.accent2.copy(alpha = .16f)).clickable(onClickLabel = "Show every source", onClick = clearSource).padding(horizontal = 10.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("From ${sourceLabel ?: "source"}", color = colors.accent2, style = MaterialTheme.typography.labelMedium)
                    LucideGlyph(SkillIcons.X, size = 12.dp, tint = colors.accent2)
                }
            }
        }
        groups.forEach { group ->
            item(key = "head-${group.source.key}") {
                Row(Modifier.padding(start = 10.dp, end = 10.dp, top = 16.dp, bottom = 2.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(group.source.label.uppercase(), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = colors.fgMuted, letterSpacing = 0.8.sp)
                    Text(group.source.place.lowercase(), style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
                }
            }
            items(group.skills, key = { "row-${it.name}" }) { skill -> SkillRow(skill, selected == skill.name) { open(skill) } }
        }
        if (groups.isEmpty()) item(key = "empty") {
            Text(if (all.isEmpty()) "No skills found on this backend or in this project." else "No skills match.", Modifier.fillMaxWidth().padding(28.dp), color = colors.fgMuted)
        }
        if (all.any { it.tokens != null }) item(key = "foot") {
            Text("The skills agents can see add about ${tokensText(promptTokens(all))} tokens to every request. A change applies from each chat’s next message.",
                Modifier.padding(start = 10.dp, end = 10.dp, top = 16.dp), style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
        }
    }
}

@Composable
private fun LegendChip(key: String, label: String, icon: LucideIcon?, count: Int, on: Boolean, onClick: (String) -> Unit, showWords: Boolean = false) {
    val colors = Jarvis.colors
    val shape = CircleShape
    val tint by animateColor(if (on) colors.accent2 else colors.fgMuted)
    val background by animateColor(if (on) colors.accent2.copy(alpha = .16f) else Color.Transparent)
    Row(Modifier.heightIn(min = 40.dp).clip(shape).background(background).clickable(role = Role.Button, onClickLabel = "Show $label") { onClick(key) }
        .semantics { stateDescription = if (on) "Showing" else "Not showing"; contentDescription = "$label, $count" }.padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        if (icon != null) LucideGlyph(icon, size = 13.dp, tint = tint)
        if (showWords || on) Text(label, color = tint, style = MaterialTheme.typography.labelMedium)
        Text(count.toString(), color = tint, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun SkillRow(skill: ProjectSkill, selected: Boolean, onClick: () -> Unit) {
    val colors = Jarvis.colors
    val mode = skillMode(skill)
    val rowBackground by animateColor(if (selected) colors.surface else Color.Transparent)
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(rowBackground).clickable(onClickLabel = "Open ${skillTitle(skill.name)}", onClick = onClick)
        .heightIn(min = 48.dp).padding(horizontal = 10.dp).semantics { contentDescription = "${skillTitle(skill.name)}, ${mode.label}" },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val circle by animateColor(when (mode) { SkillMode.Never -> colors.fg.copy(alpha = .08f); SkillMode.Always -> colors.accent2; else -> colors.accent2.copy(alpha = .16f) })
        val glyph by animateColor(when (mode) { SkillMode.Never -> colors.fgMuted; SkillMode.Always -> colors.bg; else -> colors.link })
        Box(Modifier.size(24.dp).clip(CircleShape).background(circle), contentAlignment = Alignment.Center) { LucideGlyph(mode.icon(), size = 13.dp, tint = glyph) }
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
            Text(skillTitle(skill.name), Modifier.weight(1f, fill = false).alpha(if (mode == SkillMode.Never) .55f else 1f), fontWeight = FontWeight.SemiBold, maxLines = 1,
                overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
            if (skill.isNew == true) NewTag()
        }
        LucideGlyph(SkillIcons.Chevron, size = 13.dp, tint = colors.fgMuted.copy(alpha = .6f))
    }
}

@Composable
private fun NewTag() {
    val colors = Jarvis.colors
    Text("New", Modifier.clip(CircleShape).background(colors.accent2.copy(alpha = .16f)).padding(horizontal = 7.dp, vertical = 1.dp), color = colors.link,
        fontWeight = FontWeight.SemiBold, fontSize = 10.5.sp)
}

/** One skill's page: when it is used, who uses it, where it comes from and what it says. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SkillReader(
    skill: ProjectSkill, modes: List<SkillMode>, choices: ProjectSkillsChoices, canRead: Boolean, wide: Boolean, context: ProjectScreenContext,
    useInChat: ((ProjectSkill) -> Unit)?, onBack: () -> Unit, say: (String) -> Unit, modifier: Modifier,
) {
    val colors = Jarvis.colors
    val mode = skillMode(skill)
    val source = skillSource(skill)
    val appContext = LocalContext.current
    var text by remember(skill.name) { mutableStateOf<SkillsProjectTextResponse?>(null) }
    var failed by remember(skill.name) { mutableStateOf(false) }
    LaunchedEffect(skill.name, canRead) {
        if (!canRead) return@LaunchedEffect
        try { text = context.backend.client.request(SkillsProjectTextRequest(projectId = context.route.projectId, name = skill.name)) }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { failed = true }
    }
    val enter = remember { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(skill.name) { enter.snapTo(0f); enter.animateTo(1f, tween(260)) }
    Column(modifier.verticalScroll(rememberScrollState()).padding(horizontal = if (wide) 18.dp else 14.dp, vertical = 8.dp).alpha(enter.value)) {
        if (!wide) TextButton(onClick = onBack, contentPadding = PaddingValues(start = 0.dp, end = 8.dp), modifier = Modifier.heightIn(min = 48.dp)) {
            LucideGlyph(SkillIcons.Back, size = 15.dp, tint = colors.fgMuted); Spacer(Modifier.width(4.dp)); Text("Skills", color = colors.fgMuted, fontWeight = FontWeight.SemiBold)
        }
        Row(Modifier.padding(top = 6.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(skillTitle(skill.name), Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
            if (skill.isNew == true) NewTag()
        }
        Text(skill.description, Modifier.padding(bottom = 14.dp), style = MaterialTheme.typography.bodyMedium, color = colors.fgMuted)
        ModeDial(modes, mode, "When ${skillTitle(skill.name)} is used") { choices.change(skill.name, SkillPatch(mode = it)) }
        Text(buildString { append(skillModeSentence(skill, mode)); skillCostSentence(skill)?.let { append(' ').append(it) } }, Modifier.padding(start = 2.dp, top = 8.dp).heightIn(min = 40.dp),
            style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
        if ((mode == SkillMode.Automatic || mode == SkillMode.Always) && modes.size > 2) {
            SectionLabel("Who uses it")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                PROJECT_SKILL_ROLES.forEach { role ->
                    val on = role in skill.roles
                    Box(Modifier.heightIn(min = 40.dp).clip(CircleShape).background(if (on) colors.accent2.copy(alpha = .16f) else colors.fg.copy(alpha = .05f))
                        .clickable(role = Role.Switch) {
                            if (on && skill.roles.size == 1) say("At least one agent keeps it. Choose Never to switch it off.")
                            else choices.change(skill.name, SkillPatch(roles = PROJECT_SKILL_ROLES.filter { (it == role) != (it in skill.roles) }))
                        }.semantics { selected = on }.padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                        Text(PROJECT_SKILL_ROLE_LABELS[role] ?: role, color = if (on) colors.link else colors.fgMuted, style = MaterialTheme.typography.labelLarge)
                    }
                }
            }
        }
        SectionLabel("Where it comes from")
        Row(Modifier.padding(horizontal = 2.dp), horizontalArrangement = Arrangement.spacedBy(9.dp)) {
            Box(Modifier.size(28.dp).clip(RoundedCornerShape(9.dp)).background(colors.fg.copy(alpha = .06f)), contentAlignment = Alignment.Center) { LucideGlyph(source.icon.icon(), size = 15.dp, tint = colors.fgMuted) }
            Column(Modifier.weight(1f)) {
                Text(buildAnnotatedString { withStyle(androidx.compose.ui.text.SpanStyle(fontWeight = FontWeight.SemiBold)) { append(source.label) }; append(" · ${source.place}") })
                skill.marketplace?.let { Text("${it.plugin} ${it.version} · ${it.commit.take(7)}", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted) }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(skill.path, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace, fontSize = 11.5.sp), color = colors.fgMuted)
                    IconButton(onClick = {
                        appContext.getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText("Skill path", skill.path)); say("Path copied")
                    }, Modifier.size(48.dp)) { LucideGlyph(SkillIcons.Copy, size = 14.dp, tint = colors.fgMuted, contentDescription = "Copy the path") }
                }
                skill.hides.forEach { Text("Also in ${it.removeSuffix("/SKILL.md")}. This copy wins.", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted) }
            }
        }
        if (canRead) {
            SectionLabel("What it says")
            val loaded = text
            when {
                loaded != null -> {
                    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp), color = colors.fg.copy(alpha = .04f)) {
                        Column(Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                            io.github.mitzacoder.kemiri.features.chat.RichMarkdown(skillBody(loaded.text), compact = true)
                            if (loaded.truncated) Text("Shortened to the first 256 KiB.", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                        }
                    }
                    if (loaded.files.isNotEmpty()) FlowRow(Modifier.padding(top = 6.dp).semantics { contentDescription = "Other files in the skill" }, horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        loaded.files.forEach { Text(it, Modifier.clip(CircleShape).background(colors.fg.copy(alpha = .05f)).padding(horizontal = 8.dp, vertical = 2.dp), fontFamily = FontFamily.Monospace, fontSize = 11.5.sp, color = colors.fgMuted) }
                    }
                }
                failed -> Text("The file could not be read.", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                else -> Text("Reading…", style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
            }
        }
        if (useInChat != null && (mode == SkillMode.Command || mode == SkillMode.Automatic)) TextButton(onClick = { useInChat(skill) }, Modifier.padding(top = 8.dp).heightIn(min = 48.dp)) { Text("Use in this chat", fontWeight = FontWeight.SemiBold) }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(text.uppercase(), Modifier.padding(start = 2.dp, top = 12.dp, bottom = 6.dp), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = Jarvis.colors.fgMuted, letterSpacing = 0.8.sp)
}

/** The mode of one skill as a row of labelled choices with a thumb that glides to the picked one. */
@Composable
private fun ModeDial(modes: List<SkillMode>, value: SkillMode, label: String, onChange: (SkillMode) -> Unit) {
    val colors = Jarvis.colors
    val index = modes.indexOf(value).coerceAtLeast(0)
    BoxWithConstraints(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(colors.fg.copy(alpha = .05f)).padding(3.dp).semantics { contentDescription = label }) {
        val cell = maxWidth / modes.size
        val x by animateDpAsState(cell * index, tween(320, easing = glide), label = "dial-x")
        val thumb by animateColor(when (value) { SkillMode.Never -> colors.fg.copy(alpha = .11f); SkillMode.Always -> colors.accent2.copy(alpha = .32f); else -> colors.accent2.copy(alpha = .20f) })
        Box(Modifier.offset(x = x).width(cell).height(54.dp).clip(RoundedCornerShape(11.dp)).background(thumb))
        Row {
            modes.forEach { mode ->
                val on = mode == value
                val tint by animateColor(if (on) (if (mode == SkillMode.Never) colors.fg else colors.link) else colors.fgMuted)
                Column(Modifier.width(cell).height(54.dp).clip(RoundedCornerShape(11.dp)).clickable(role = Role.RadioButton, onClickLabel = mode.label) { onChange(mode) }
                    .semantics { selected = on; stateDescription = if (on) "Selected" else "Not selected" }.alpha(if (on) 1f else .75f),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    LucideGlyph(mode.icon(), size = 16.dp, tint = tint)
                    Spacer(Modifier.height(4.dp))
                    Text(mode.label, color = tint, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, softWrap = false)
                }
            }
        }
    }
}

/** Where skills come from: the folders the backend reads, then the GitHub marketplaces attached to this project. */
@Composable
private fun SkillSourcesView(context: ProjectScreenContext, skills: List<ProjectSkill>, ready: Boolean, marketplaces: Boolean, onShow: (String) -> Unit) {
    val colors = Jarvis.colors
    val rows = listOf(
        "This project" to listOf("harness", "pi", "claude", "agents").map { skillSource("project", it) },
        "Built in" to listOf(skillSource("builtin", "harness")),
        "Every project" to listOf("harness", "pi", "claude", "agents").map { skillSource("global", it) },
    )
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp)) {
        rows.forEach { (title, sources) ->
            Row(Modifier.padding(start = 10.dp, end = 10.dp, top = 16.dp, bottom = 2.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(title.uppercase(), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = colors.fgMuted, letterSpacing = 0.8.sp)
                if (title == "Every project") Text("the first folder wins a shared name", style = MaterialTheme.typography.labelSmall, color = colors.fgMuted)
            }
            sources.forEach { source ->
                val count = skills.count { it.marketplace?.removed != true && skillSource(it).key == source.key }
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable(enabled = count > 0, onClickLabel = "Show the skills from ${source.label}") { onShow(source.key) }
                    .heightIn(min = 56.dp).padding(horizontal = 10.dp, vertical = 8.dp).alpha(if (count > 0) 1f else .7f),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.size(28.dp).clip(RoundedCornerShape(9.dp)).background(colors.fg.copy(alpha = .06f)), contentAlignment = Alignment.Center) { LucideGlyph(source.icon.icon(), size = 15.dp, tint = colors.fgMuted) }
                    Column(Modifier.weight(1f)) {
                        Text(source.label, fontWeight = FontWeight.SemiBold)
                        Text(source.folder, style = MaterialTheme.typography.bodySmall, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Text(count.toString(), style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                    if (count > 0) LucideGlyph(SkillIcons.Chevron, size = 13.dp, tint = colors.fgMuted)
                }
            }
        }
        if (marketplaces) {
            Row(Modifier.padding(start = 10.dp, top = 16.dp, bottom = 8.dp)) { Text("FROM GITHUB", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = colors.fgMuted, letterSpacing = 0.8.sp) }
            MarketplaceSources(context.backend, context.route.projectId, ready)
        }
        Text("A skill is a folder with a SKILL.md file. Put one in any folder above and it appears here.", Modifier.padding(start = 10.dp, end = 10.dp, top = 16.dp, bottom = 24.dp),
            style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
    }
}
