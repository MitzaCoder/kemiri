package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import io.github.mitzacoder.kemiri.ui.components.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.coordinators.*
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.features.settings.OFFICIAL_AGENT_LABEL
import io.github.mitzacoder.kemiri.features.settings.isWorkerOnly
import io.github.mitzacoder.kemiri.features.settings.validThinking
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/** A chip's model: its catalog name, else its ID, else [defaultLabel] ("Choose a model", "Worker default"). */
internal fun composerModelLabel(model: ModelRef?, name: String?, defaultLabel: String): String =
    model?.let { name ?: it.modelId } ?: defaultLabel

/** Every thinking level a model may offer, in order (protocol `THINKING_LEVELS`). */
internal val THINKING_LEVELS = listOf("off","minimal","low","medium","high","xhigh","max")

/** How many of the thinking chip's four bars a level lights (web `EffortPicker`). */
internal fun thinkingIntensity(level: String?): Int = when(level) {
    "minimal","low" -> 1; "medium" -> 2; "high" -> 3; "xhigh","max" -> 4; else -> 0
}

/** A thinking level as the chips name it: the level itself, or "Model default". */
internal fun thinkingLabel(level: String?): String = level ?: "Model default"

/** The models one provider offers, under the provider's name. */
internal data class ModelGroup(val id: String, val label: String, val models: List<ModelInfo>)

/**
 * The models matching [query] (name, ID, provider and its name), grouped by provider and ordered by the provider's name
 * (web `groupModels`). Models without a credential stay in the list; the row says so.
 */
internal fun groupModels(models: List<ModelInfo>, providers: List<ProviderInfo>, query: String): List<ModelGroup> {
    fun providerName(id: String) = providers.firstOrNull { it.id == id }?.name ?: id
    val needle = query.trim().lowercase()
    return models.filter { needle.isEmpty() || "${it.name} ${it.modelId} ${it.provider} ${providerName(it.provider)}".lowercase().contains(needle) }
        .groupBy { it.provider }
        .map { (id,list) -> ModelGroup(id,providerName(id),list) }
        .sortedBy { it.label.lowercase() }
}

private object ChipGlyphs {
    val Cpu = LucideIcon("cpu", "M12 20v2", "M12 2v2", "M17 20v2", "M17 2v2", "M2 12h2", "M2 17h2", "M2 7h2", "M20 12h2", "M20 17h2", "M20 7h2", "M7 20v2", "M7 2v2",
        "M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z", "M9 8h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z")
}

/** The thinking level as four rising bars, lit up to its intensity (web `EffortPicker`'s icon). */
@Composable internal fun ThinkingBars(level: String?, modifier: Modifier = Modifier) {
    val lit = thinkingIntensity(level)
    val colors = Jarvis.colors
    Row(modifier.height(12.dp),horizontalArrangement = Arrangement.spacedBy(2.dp),verticalAlignment = Alignment.Bottom) {
        for(bar in 1..4) {
            val shape = RoundedCornerShape(50)
            Box(Modifier.width(3.dp).fillMaxHeight((35 + bar * 16) / 100f).clip(shape).then(
                if(bar <= lit) Modifier.background(colors.grad(),shape) else Modifier.background(colors.borderStrong,shape)))
        }
    }
}

/** Shorten only a genuine, shared, nonempty first word. Full catalog names remain in the picker. */
internal fun shortModelName(name: String, provider: String, catalog: List<ModelInfo>): String {
    val names = catalog.filter { it.provider == provider }.map { it.name }.distinct()
    return shortenSharedModelName(name, names)
}

internal fun shortenSharedModelName(name: String, providerNames: List<String>): String {
    val names = providerNames.distinct()
    val prefix = name.substringBefore(' ')
    return if (prefix.isNotEmpty() && names.size > 1 && name in names && names.all { it.startsWith("$prefix ") && it.substringAfter(' ').isNotBlank() })
        name.substringAfter(' ') else name
}

private fun ComposerModelChoice.label(worker: Boolean, projectWorkerDefault: Boolean): String =
    composerModelLabel(model, models.find { it.provider == model?.provider && it.modelId == model.modelId }?.name,
        if (worker && projectWorkerDefault) "No worker model" else if (worker) "Worker default" else "Choose a model")

@Composable internal fun ComposerModelControls(coordinator: ComposerModelChoice, worker: ComposerModelChoice?, catalog: List<ModelInfo>, projectWorkerDefault: Boolean, work: ThreadSummary?, onPicker: (Boolean) -> Unit) {
    val coordinatorLabel = coordinator.label(false, projectWorkerDefault)
    val workerLabel = when {
        work?.work == "direct" -> BUILDS_ITSELF
        work?.main == false && worker?.model == null -> "Project default"
        else -> worker?.label(true, projectWorkerDefault)
    }
    val coordinatorName = coordinator.model?.let { shortModelName(coordinatorLabel, it.provider, catalog) } ?: coordinatorLabel
    val workerName = worker?.model?.let { shortModelName(workerLabel.orEmpty(), it.provider, catalog) } ?: workerLabel.orEmpty()
    val effort = coordinator.model?.let { thinkingLabel(coordinator.thinking).replaceFirstChar(Char::uppercase) }
    val style = MaterialTheme.typography.labelMedium
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    fun textWidth(text: String): Float = with(density) { measurer.measure(text, style, maxLines = 1).size.width.toDp().value }
    val coordinatorWidth = textWidth(coordinatorName + (effort?.let { " · $it" } ?: "")) + COMPOSER_CHIP_CHROME_DP
    val workerWidth = worker?.let { textWidth(workerName) + COMPOSER_CHIP_CHROME_DP }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val layout = composerControlLayout(maxWidth.value, coordinatorWidth, workerWidth)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            val visibleEffort = effort.takeIf { layout.coordinator >= coordinatorWidth - 16f }
            QuietModelChip(coordinator, coordinatorLabel, coordinatorName, visibleEffort, false, layout.coordinator < 72f, Modifier.width(layout.coordinator.dp), added = work?.main == false) { onPicker(false) }
            if (worker != null) QuietModelChip(worker, workerLabel.orEmpty(), workerName, null, true, !layout.workerShowsLabel, Modifier.width(layout.worker.dp), work) { onPicker(true) }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun QuietModelChip(choice: ComposerModelChoice, fullName: String, shortName: String, effort: String?, worker: Boolean, iconOnly: Boolean, modifier: Modifier, work: ThreadSummary? = null, added: Boolean = false, onClick: () -> Unit) {
    val enabled = choice.enabled || work != null
    val direct = work?.work == "direct"
    val modelDescription = composerControlDescription(fullName, choice.model?.provider, choice.model?.modelId, worker, choice.thinking)
    val description = when {
        direct -> "$WORK_QUESTION: $BUILDS_ITSELF"
        work != null -> "$WORK_QUESTION: $modelDescription"
        added -> modelDescription.replaceFirst("Main chat model", "Coordinator model")
        else -> modelDescription
    }
    val tooltip = if (added || work != null) description else "${if (worker) "Worker model" else "Main chat model"}: $fullName · ${thinkingLabel(choice.thinking).replaceFirstChar(Char::uppercase)}"
    TooltipBox(positionProvider = TooltipDefaults.rememberPlainTooltipPositionProvider(), tooltip = { PlainTooltip { Text(tooltip) } }, state = rememberTooltipState(), modifier = modifier) {
        Box(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(50))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .clearAndSetSemantics { contentDescription = description; role = Role.Button; if (!enabled) disabled() else this.onClick { onClick(); true } }, contentAlignment = Alignment.Center) {
            Row(Modifier.heightIn(min = 32.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                LucideGlyph(if (direct) ChatIcons.Hammer else if (worker) ChatIcons.Bot else ChipGlyphs.Cpu, size = 14.dp,
                    tint = if (!worker && choice.model == null) Jarvis.colors.warning else Jarvis.colors.accent2)
                if (!iconOnly) {
                    val effortColor = Jarvis.colors.fgSubtle
                    Text(buildAnnotatedString { append(shortName); effort?.let { withStyle(SpanStyle(color = effortColor)) { append(" · $it") } } },
                        Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium, color = Jarvis.colors.fgMuted)
                    if (worker) LucideGlyph(Lucide.ChevronDown, size = 12.dp, tint = Jarvis.colors.fgSubtle)
                }
            }
        }
    }
}

/**
 * One sheet picks the model and its supported thinking level. Every pick saves at once and shows at once; a failed save
 * puts the stored choice back and says why. The sheet stays open after a model pick so the level can follow, and closes by
 * swipe, a tap outside or Back. A pick equal to the current choice sends nothing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun ComposerModelPicker(context: ProjectScreenContext, settings: ComposerSettingsState, worker: Boolean, onDismiss: () -> Unit) {
    val choice = (if (worker) settings.worker else settings.coordinator) ?: return
    val work = settings.work?.takeIf { worker }
    var choosingModel by rememberSaveable { mutableStateOf(false) }
    if (work != null && !choosingModel) {
        ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = Jarvis.colors.bg) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                StoredChatWork(context, work, onDismiss)
                HorizontalDivider()
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button) { choosingModel = true }.padding(10.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Worker models", style = MaterialTheme.typography.titleSmall)
                        val rows = projectWorkerModelRows(settings.projectWorkerModels, choice.models, null)
                        val summary = when {
                            !work.main && choice.model != null -> "${choice.label(true, false)} · This chat"
                            rows.isEmpty() -> "None set"
                            else -> rows.joinToString("\n") { "${it.order}. ${it.name} · ${it.role}" }
                        }
                        Text(summary, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
                    }
                    LucideGlyph(Lucide.ChevronRight, size = 18.dp)
                }
                Text("Applies from the next message.", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgSubtle)
            }
        }
        return
    }
    val added = settings.work?.main == false
    var query by rememberSaveable { mutableStateOf("") }
    var model by remember { mutableStateOf(choice.model) }
    var thinking by remember { mutableStateOf(choice.thinking) }
    var saveError by remember { mutableStateOf<String?>(null) }
    var saves by remember { mutableIntStateOf(0) }
    val stored by rememberUpdatedState(choice)
    // The stored choice moved (our save arrived, or another device saved): show it unless a save of ours is in flight.
    LaunchedEffect(choice.model, choice.thinking) { if (saves == 0) { model = choice.model; thinking = choice.thinking } }
    val canPick = choice.enabled && (model != null || worker && !added && !settings.projectWorkerDefault)
    fun save(nextModel: ModelRef?, nextThinking: String?) {
        if (!choice.enabled || nextModel == model && nextThinking == thinking) return
        if (nextModel == null && !(worker && !settings.projectWorkerDefault)) return
        model = nextModel; thinking = nextThinking; saveError = null; saves++
        choice.onChange(nextModel, nextThinking) { failure ->
            saves--
            if (failure != null) { saveError = failure; model = stored.model; thinking = stored.thinking }
        }
    }
    val current = choice.models.find { it.provider == model?.provider && it.modelId == model?.modelId }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = Jarvis.colors.bg) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 12.dp)) {
            if (work != null) TextButton(onClick = { choosingModel = false }, modifier = Modifier.heightIn(min = 48.dp)) { Text("‹ $WORK_QUESTION") }
            Text(if (worker) "Worker model" else if (added) "Coordinator model" else "Main chat model", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(bottom = 12.dp))
            if (worker && settings.projectWorkerDefault) Text("Changes this project's default worker model.", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(bottom = 8.dp))
            if (worker && added) Text("A model picked here applies only to this chat’s new workers.", style = MaterialTheme.typography.bodySmall)
            OutlinedTextField(query, { query = it }, placeholder = { Text("Search models…") }, singleLine = true,
                leadingIcon = { LucideGlyph(Lucide.Search, size = 16.dp) }, modifier = Modifier.fillMaxWidth())
            Column(Modifier.weight(1f,fill = false).verticalScroll(rememberScrollState()).padding(top = 6.dp)) {
                if (worker) ProjectWorkerModels(settings.projectWorkerModels, choice.models,
                    legacyThinkingOverride = choice.thinking.takeUnless { settings.projectWorkerDefault || added },
                    legacyModelOverride = choice.model.takeUnless { settings.projectWorkerDefault }) { onDismiss(); settings.onWorkerSettings() }
                if (worker && !settings.projectWorkerDefault) PickerRow(chosen = model == null, enabled = choice.enabled, onClick = { save(null, null) }) {
                    Column(Modifier.weight(1f)) {
                        Text(if (added) "Project default" else "Worker default", style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fg)
                        Text(if (added) "Use the project worker models in order" else "Whatever the coordinator names, else the project's worker models", style = MaterialTheme.typography.labelSmall, color = Jarvis.colors.fgSubtle)
                    }
                }
                val groups = groupModels(choice.models, settings.providers, query)
                groups.forEach { group ->
                    Text(group.label.uppercase(),style = MaterialTheme.typography.labelSmall,fontWeight = FontWeight.SemiBold,color = Jarvis.colors.fgSubtle,modifier = Modifier.padding(start = 10.dp,top = 10.dp,bottom = 4.dp))
                    group.models.forEach { item ->
                        val chosen = item.provider == model?.provider && item.modelId == model?.modelId
                        PickerRow(chosen = chosen, enabled = choice.enabled, onClick = { save(ModelRef(item.provider,item.modelId), validThinking(thinking,item)) }) {
                            Column(Modifier.weight(1f)) {
                                Text(item.name + if(item.configured) "" else " (no credential)", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = Jarvis.colors.fg)
                                Text(item.modelId, style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, color = Jarvis.colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if(worker && isWorkerOnly(item)) Text(OFFICIAL_AGENT_LABEL,style = MaterialTheme.typography.labelSmall,color = Jarvis.colors.accent2)
                            }
                            if("image" in item.input) LucideGlyph(Lucide.Image,size = 14.dp,tint = Jarvis.colors.fgSubtle,contentDescription = "Accepts images")
                            if(item.reasoning) LucideGlyph(Lucide.Brain,size = 14.dp,tint = Jarvis.colors.fgSubtle,contentDescription = "Reasons")
                            if(!worker) Text(compactNumber(item.contextWindow.toDouble()),style = MaterialTheme.typography.labelSmall,fontFamily = FontFamily.Monospace,color = Jarvis.colors.fgSubtle)
                        }
                    }
                }
                if(groups.isEmpty()) Text("No models offered.",style = MaterialTheme.typography.bodySmall,color = Jarvis.colors.fgSubtle,modifier = Modifier.fillMaxWidth().padding(16.dp))
            }
            HorizontalDivider(Modifier.padding(vertical = 8.dp))
            Text("THINKING LEVEL", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = Jarvis.colors.fgSubtle)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                val levels = current?.thinkingLevels ?: if (worker && !settings.projectWorkerDefault) THINKING_LEVELS else emptyList()
                (listOf<String?>(null) + levels.sortedBy { THINKING_LEVELS.indexOf(it) }).distinct().forEach { level ->
                    FilterChip(selected = thinking == level, onClick = { save(model, level) }, enabled = canPick,
                        label = { Text(thinkingLabel(level).replaceFirstChar(Char::uppercase)) }, leadingIcon = { ThinkingBars(level) }, modifier = Modifier.heightIn(min = 48.dp))
                }
            }
            saveError?.let { Text("Could not save: $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 6.dp).semantics { liveRegion = LiveRegionMode.Polite }) }
        }
    }
}

/** One choice in a model picker: a check on the right when it is the current one. */
@Composable private fun PickerRow(chosen: Boolean, enabled: Boolean, onClick: () -> Unit, content: @Composable RowScope.() -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).background(if(chosen) Jarvis.colors.surface2 else androidx.compose.ui.graphics.Color.Transparent)
        .clickable(enabled = enabled,role = Role.Button,onClick = onClick).padding(horizontal = 10.dp,vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        content()
        LucideGlyph(Lucide.Check,size = 16.dp,tint = if(chosen) Jarvis.colors.accent2 else androidx.compose.ui.graphics.Color.Transparent)
    }
}
