package io.github.mitzacoder.kemiri.features.settings

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.background
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.features.coordinators.*
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.status.BannerTone
import io.github.mitzacoder.kemiri.features.status.ToneBanner
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.navigation.modelLabel
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** A thinking level being saved; null inside is "Model default". */
private class ThinkingPick(val level: String?)

internal suspend fun BackendSession.configure(request: ProjectsConfigureRequest, nulls: Set<String> = emptySet()) {
    client.request(request, explicitNulls = nulls)
    refreshProjects()
}

/**
 * Project → Coordinator: which model the project's main agent runs on, and how hard it thinks. Each field saves the
 * moment it changes and says so beside itself; there is no form to submit.
 */
@Composable
internal fun CoordinatorSection(context: ProjectScreenContext, project: ProjectSummary, navigate: (Destination) -> Unit) {
    val backend = context.backend
    val models by backend.models.collectAsStateWithLifecycle()
    val catalog by backend.modelCatalog.collectAsStateWithLifecycle()
    val providers = catalog?.providers.orEmpty()
    val connection by backend.client.state.collectAsStateWithLifecycle()
    val main = projectThreads(context, connection.supports(HarnessFeature.CHAT_WORK))?.value?.threads?.find { it.main }
    val storedModel = project.coordinator.model?.let(::modelKey).orEmpty()
    val storedThinking = project.coordinator.thinkingLevel
    // The value on screen is the one being saved until the backend answers, so the control never jumps back.
    var pendingModel by remember(project.id) { mutableStateOf<String?>(null) }
    var pendingThinking by remember(project.id) { mutableStateOf<ThinkingPick?>(null) }
    val modelSave = rememberSaveState(project.id)
    val thinkingSave = rememberSaveState(project.id)
    val modelValue = pendingModel ?: storedModel
    val thinkingValue = pendingThinking?.let { it.level } ?: if (pendingThinking != null) null else storedThinking
    // The coordinator never runs on an official agent: those models are for workers only.
    val options = remember(models, providers) { modelOptions(nonWorkerModels(models), providers) }
    val info = models.firstOrNull { modelKey(it) == modelValue }
    val provider = info?.let { found -> providers.firstOrNull { it.id == found.provider } }

    fun pickModel(next: String) {
        val chosen = models.firstOrNull { modelKey(it) == next } ?: return
        // A level the new model lacks goes back to its default; one it has stays.
        val keep = validThinking(storedThinking, chosen)
        pendingModel = next
        if (keep != storedThinking) pendingThinking = ThinkingPick(null)
        modelSave.launch {
            try {
                val patch = coordinatorPatch(project.id, ModelRef(chosen.provider, chosen.modelId), keep)
                backend.configure(patch.request, patch.explicitNulls)
            } finally { pendingModel = null; pendingThinking = null }
        }
    }
    fun pickThinking(next: String?) {
        pendingThinking = ThinkingPick(next)
        thinkingSave.launch {
            try { backend.configure(ProjectsConfigureRequest(projectId = project.id, coordinatorThinkingLevel = next), setOfNotNull("coordinatorThinkingLevel".takeIf { next == null })) }
            finally { pendingThinking = null }
        }
    }

    SettingsSectionPage(ProjectSection.Coordinator) {
        if (project.coordinator.model == null && pendingModel == null) ToneBanner(BannerTone.Warning) {
            Text("This project has no Main chat model, so it cannot start a conversation. Choose one below.", style = MaterialTheme.typography.bodySmall)
        } else if (modelValue.isNotEmpty() && catalog != null && info == null) ToneBanner(BannerTone.Warning) {
            Text("Model no longer available: $modelValue. Choose another model below before sending.", style = MaterialTheme.typography.bodySmall)
        }
        SettingsGroup(title = "Model") {
            SettingsRow(
                "Main chat model", hint = "Type to search every model this computer offers.", status = modelSave,
                onRetry = { pickModel(pendingModel ?: modelValue) },
                learn = { Text("There are no model defaults: every project names its own Main chat model. Workers and background jobs pick their own models; see Workers.") },
                below = {
                    if (info != null) {
                        @OptIn(ExperimentalLayoutApi::class)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            StatusChip(providerName(providers, info.provider) + if (provider?.configured == false) ": no credential" else "", if (provider?.configured == false) ChipTone.Warn else ChipTone.Ok)
                            StatusChip("${contextSize(info.contextWindow)} context", ChipTone.Muted, dot = false)
                            if (info.reasoning) StatusChip("Reasons", ChipTone.Muted, dot = false, icon = Lucide.Brain)
                            if ("image" in info.input) StatusChip("Sees images", ChipTone.Muted, dot = false, icon = Lucide.Image)
                        }
                        if (provider != null && !provider.configured) Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text("${provider.name} has no credential on ${backend.config.name}, so requests will fail.", Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.warning)
                            TextButton(onClick = { navigate(Destination.Settings(computerPage(backend.config.key, ComputerSection.Accounts))) }) { Text("Add one") }
                        }
                    }
                },
            ) {
                Combobox(
                    options, modelValue, ::pickModel, "Main chat model",
                    placeholder = if (models.isEmpty()) "Loading models…" else "Choose a model…", searchPlaceholder = "Search models or providers…",
                    emptyText = "No model matches.", enabled = models.isNotEmpty(), invalid = modelSave.status == SaveStatus.Failed,
                )
            }
            SettingsRow(
                "Thinking level", hint = if (info == null) "Choose a model to see its levels." else "How much the model reasons before it answers.",
                status = thinkingSave, onRetry = { pickThinking(thinkingValue) },
                learn = { Text("“Model default” leaves the level to the model. A higher level reasons longer: better on hard work, slower and dearer. The composer's picker changes this same setting for the whole project.") },
            ) {
                ThinkingSelect(info?.thinkingLevels.orEmpty(), thinkingValue, ::pickThinking, enabled = info != null)
            }
            connection.chatWork(main)?.let { thread ->
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    StoredChatWork(context, thread)
                }
            }
        }
    }
}

/**
 * Project → Workers: the ordered list of default worker models (each with the thinking level workers get on it) and the
 * coordinator's check-ins while workers run. Every edit saves at once; the project summary the backend answers with is what
 * shows, so another device's change appears here too.
 */
@Composable
internal fun WorkersSection(context: ProjectScreenContext, project: ProjectSummary) {
    val backend = context.backend
    val models by backend.models.collectAsStateWithLifecycle()
    val catalog by backend.modelCatalog.collectAsStateWithLifecycle()
    val providers = catalog?.providers.orEmpty()
    val scope = rememberCoroutineScope()
    val connection by backend.client.state.collectAsStateWithLifecycle()
    val projectDefault = connection.supports(HarnessFeature.WORKER_PICKER_PROJECT_DEFAULT)
    val stored = project.workerModels
    var draft by remember(project.id, workerModelsSignature(stored)) { mutableStateOf(stored) }
    val modelsSave = rememberSaveState(project.id)
    // Saves run one at a time and always send the latest list, so a burst of taps cannot land out of order.
    val queue = remember(project.id) { Mutex() }
    var latest by remember(project.id) { mutableStateOf(stored) }
    fun persist(next: List<WorkerModel>) {
        draft = next; latest = next
        scope.launch {
            queue.withLock {
                val target = latest
                val ok = modelsSave.run { backend.configure(ProjectsConfigureRequest(projectId = project.id, workerModels = target)) }
                if (!ok) { draft = project.workerModels; latest = project.workerModels }
            }
        }
    }
    val addable = remember(models, providers, draft) { modelOptions(models.filter { model -> draft.none { sameModel(it, ModelRef(model.provider, model.modelId)) } }, providers) }
    fun levelsFor(model: WorkerModel) = models.firstOrNull { it.provider == model.provider && it.modelId == model.modelId }?.thinkingLevels ?: THINKING_ORDER

    val checkInsSave = rememberSaveState(project.id)
    val minutesSave = rememberSaveState(project.id)
    val resetSave = rememberSaveState(project.id)
    val checkIns = project.checkIns
    SettingsSectionPage(ProjectSection.Workers) {
        SettingsGroup(
            title = if (projectDefault) "Worker models" else "Default worker models",
            description = if (connection.supports("worker-model-fallback")) "Workers try these models in order. The composer's worker picker changes the first one."
                else if (projectDefault) "The first one is used unless the main chat names another. The composer's worker picker changes the first one."
            else "Tried in this order when nothing else names a model.",
        ) {
            if (draft.isEmpty()) GroupNote("None yet. The coordinator then has to name a model when it delegates, or you pick one in the composer.")
            draft.forEachIndexed { index, model -> key(modelKey(model.provider, model.modelId)) {
                val name = modelLabel(ModelRef(model.provider, model.modelId), models)
                val unavailable = catalog?.models?.none { it.provider == model.provider && it.modelId == model.modelId } == true
                GroupRow {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Box(Modifier.size(28.dp).background(Jarvis.colors.surface2, CircleShape), contentAlignment = Alignment.Center) {
                            Text("${index + 1}", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = Jarvis.colors.fgMuted)
                        }
                        Column(Modifier.weight(1f)) {
                            Text(name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(modelKey(model.provider, model.modelId), style = MaterialTheme.typography.labelMedium, fontFamily = FontFamily.Monospace, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (unavailable) Text("Model no longer available", style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.warning)
                        }
                    }
                    Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                        ThinkingSelect(levelsFor(model), model.thinkingLevel, { level ->
                            val next = setWorkerModelThinkingLevel(draft, ModelRef(model.provider, model.modelId), level)
                            if (next != draft) persist(next)
                        }, Modifier.weight(1f), label = "Thinking level for $name")
                        SettingsAction("Move $name up", Lucide.ArrowUp, enabled = index > 0) { persist(moveWorkerModel(draft, index, -1)) }
                        SettingsAction("Move $name down", Lucide.ArrowDown, enabled = index < draft.lastIndex) { persist(moveWorkerModel(draft, index, 1)) }
                        SettingsAction("Remove $name", Lucide.X) { persist(removeWorkerModel(draft, ModelRef(model.provider, model.modelId))) }
                    }
                }
            } }
            SettingsRow(
                "Add a model", hint = "Pick one to put it at the end of the list.", status = modelsSave, onRetry = { persist(draft) },
                learn = { Text(if (connection.supports("worker-model-fallback")) "Workers only move to the next model on a usage limit, outage or overload. Each model uses its own thinking level."
                    else if (projectDefault) "The main chat can name a different model or thinking level when it delegates. Otherwise new workers use the first model and its thinking level. “Model default” leaves the level to the model."
                    else "New workers run on the model the main chat names when it delegates, else the one picked in the composer, else the first of these that this computer offers. A model's thinking level applies unless the main chat or the composer names one; “Model default” leaves it to the model.") },
            ) {
                Combobox(
                    addable, "", { key ->
                        val model = models.firstOrNull { modelKey(it) == key } ?: return@Combobox
                        persist(draft + WorkerModel(model.provider, model.modelId, null))
                    }, "Add a worker model",
                    placeholder = if (addable.isEmpty()) "Every model is in the list" else "Add a model…", searchPlaceholder = "Search models or providers…", enabled = addable.isNotEmpty(),
                )
            }
            if (connection.supports(HarnessFeature.OUTSIDE_MODEL_LIMIT)) OutsideModelRunLimitRow(context, project)
        }
        SettingsGroup(title = "Check-ins") {
            SettingsRow(
                "Wake the coordinator while workers run", hint = "A short digest of each worker, so it can steer one that is stuck.", control = RowControl.Inline, status = checkInsSave,
                learn = { Text("While at least one worker runs, the coordinator is woken every few minutes with each worker's status, how long since its last activity and its recent tool calls. The check-in waits for the coordinator's next turn instead of interrupting one, and nothing is sent while no worker runs.") },
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    StatusChip(if (checkIns.enabled) "On" else "Off", if (checkIns.enabled) ChipTone.Ok else ChipTone.Muted)
                    SettingsSwitch(checkIns.enabled, { on ->
                        checkInsSave.launch { backend.configure(ProjectsConfigureRequest(projectId = project.id, checkIns = checkIns.copy(enabled = on))) }
                    }, "Wake the coordinator while workers run")
                }
            }
            SettingsRow("Every", hint = "Ten minutes by default; shorter costs more model turns.", control = RowControl.Auto, status = minutesSave) {
                AutoInput(checkIns.intervalMinutes.toString(), minutesSave, Modifier.widthIn(max = 160.dp), suffix = "minutes", enabled = checkIns.enabled, numeric = true, label = "Check-in interval in minutes") { text ->
                    val minutes = parseCheckInMinutes(text) ?: throw IllegalArgumentException("Enter a whole number of minutes between 1 and 1440.")
                    backend.configure(ProjectsConfigureRequest(projectId = project.id, checkIns = checkIns.copy(intervalMinutes = minutes)))
                }
            }
            SettingsRow("Defaults", hint = "Back to this computer's default check-ins.", control = RowControl.Auto, status = resetSave) {
                OutlinedButton(modifier = Modifier.heightIn(min = 44.dp), onClick = {
                    resetSave.launch { backend.configure(ProjectsConfigureRequest(projectId = project.id), setOf("checkIns")) }
                }) { Text("Reset check-ins") }
            }
        }
    }
}
