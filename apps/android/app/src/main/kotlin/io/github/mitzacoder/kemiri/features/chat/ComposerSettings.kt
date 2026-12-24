package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.features.coordinators.*
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.features.settings.nonWorkerModels
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Worker defaults can be edited once their snapshot is loaded and the connection is ready; saves queue one behind another. */
internal fun workerDefaultsEditable(loaded: Boolean, ready: Boolean) = loaded && ready
internal fun coordinatorResetFields(model: ModelRef?, effort: String?) = buildSet {
    if(model == null) add("coordinatorModel")
    if(effort == null) add("coordinatorThinkingLevel")
}

internal data class ComposerModelChoice(
    val models: List<ModelInfo>,
    val model: ModelRef?,
    val thinking: String?,
    val enabled: Boolean,
    /** Saves one choice and reports back with an error message, or null once it is saved. Saves run one at a time. */
    val onChange: (ModelRef?, String?, (String?) -> Unit) -> Unit,
)

internal data class ComposerSettingsState(
    val work: ThreadSummary?,
    val coordinator: ComposerModelChoice?,
    val worker: ComposerModelChoice?,
    val catalog: List<ModelInfo>,
    val providers: List<ProviderInfo>,
    val projectWorkerModels: List<WorkerModel>,
    val projectWorkerDefault: Boolean,
    val onWorkerSettings: () -> Unit,
    val threadModelNote: String?,
    val error: String?,
    val retry: (() -> Unit)?,
)

@Composable internal fun rememberComposerSettings(context: ProjectScreenContext, coordinator: ThreadSummary?, threadModelNote: String?, onWorkerDefaults: (WorkerDefaults) -> Unit): ComposerSettingsState {
    val models by context.backend.models.collectAsStateWithLifecycle()
    val projects by context.backend.projects.collectAsStateWithLifecycle()
    val connection by context.backend.client.state.collectAsStateWithLifecycle()
    val project = projects.find { it.id == context.route.projectId }
    var workers by remember(context.route) { mutableStateOf(WorkerDefaults(null,null)) }
    var workersLoaded by remember(context.route) { mutableStateOf(false) }
    val saveQueue = remember(context.route) { Mutex() }
    var error by remember(context.route) { mutableStateOf<String?>(null) }
    var revision by remember(context.route) { mutableIntStateOf(0) }
    var refresh by remember(context.route) { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    val ready = connection.status == ConnectionStatus.Ready
    val projectWorkerDefault = connection.supports(io.github.mitzacoder.kemiri.data.HarnessFeature.WORKER_PICKER_PROJECT_DEFAULT)
    val firstModel = project?.workerModels?.firstOrNull()
    val shownWorkers = if (projectWorkerDefault) WorkerDefaults(firstModel?.let { ModelRef(it.provider, it.modelId) }, firstModel?.thinkingLevel) else workers
    val workerEnabled = workerDefaultsEditable(if (projectWorkerDefault) project != null else workersLoaded, ready)
    val onDefaults by rememberUpdatedState(onWorkerDefaults)
    // Project-wide settings must not silently change from a background job, and its messages carry no worker defaults.
    val onMain = context.route.threadId == null || context.route.threadId == "main"
    LaunchedEffect(context.backend.client,context.route) {
        context.backend.client.events.collect { event ->
            if(event is WorkersStateEvent && event.projectId == context.route.projectId) {
                revision++; workers = event.defaults; workersLoaded = true
            }
        }
    }
    LaunchedEffect(connection,context.route,refresh) {
        // A disconnected/stale default cannot be used as the base of a whole-defaults write.
        workersLoaded = false
        if(onMain && ready && !projectWorkerDefault && connection.supports("workers")) {
            val before = revision
            try {
                val defaults = context.backend.client.request(WorkersListRequest(projectId = context.route.projectId)).defaults
                if(before == revision) { workers = defaults; workersLoaded = true }
                error = null
            } catch(e: CancellationException) { throw e }
            catch(e: Exception) { if(before == revision) error = "Worker defaults unavailable: ${e.message}" }
        }
    }
    // New servers resolve the project default at delegation time. Legacy messages still carry the synced override.
    LaunchedEffect(workers, workersLoaded, projectWorkerDefault) {
        if (onMain && projectWorkerDefault) onDefaults(WorkerDefaults(null, null))
        else if (onMain && workersLoaded) onDefaults(workers)
    }
    fun saveWorker(value: WorkerDefaults, onResult: (String?) -> Unit) {
        if(!workerEnabled) { onResult(null); return }
        scope.launch {
            saveQueue.withLock {
                val before = revision
                var failure: String? = null
                try {
                    // WorkerDefaults fields are required nullable fields, encoded as explicit nulls.
                    val saved = context.backend.client.request(WorkersDefaultsSetRequest(projectId = context.route.projectId,defaults = value)).defaults
                    if (projectWorkerDefault) context.backend.refreshProjects()
                    else if(before == revision) { workers = saved; revision++ }
                    error = null
                } catch(e: ClientException) {
                    if(!projectWorkerDefault && e.code == "unknown_request") {
                        if(before == revision) { workers = value; revision++ }
                        error = null // Legacy server: next submit carries this explicit override.
                    } else { error = e.message; failure = e.message ?: "Could not save." }
                } catch(e: CancellationException) { throw e }
                catch(e: Exception) { error = e.message; failure = e.message ?: "Could not save." }
                onResult(failure)
            }
        }
    }
    fun changeCoordinator(model: ModelRef?, effort: String?, onResult: (String?) -> Unit) {
        if(!ready || project == null) { onResult(null); return }
        scope.launch {
            saveQueue.withLock {
                var failure: String? = null
                try {
                    context.backend.client.request(ProjectsConfigureRequest(projectId = context.route.projectId,coordinatorModel = model,coordinatorThinkingLevel = effort),explicitNulls = coordinatorResetFields(model,effort))
                    context.backend.refreshProjects(); error = null
                } catch(e: CancellationException) { throw e }
                catch(e: Exception) { error = e.message; failure = e.message ?: "Could not save." }
                onResult(failure)
            }
        }
    }
    val providers = context.backend.modelCatalog.collectAsStateWithLifecycle().value?.providers.orEmpty()
    val work = connection.chatWork(coordinator)
    // Added coordinators keep both model choices on their thread, never on the project.
    fun threadChoice(thread: ThreadSummary, worker: Boolean): ComposerModelChoice {
        val workerOverride = thread.workerModel
        val model = if (worker) workerOverride?.let { ModelRef(it.provider, it.modelId) } else thread.model
        val thinking = if (worker) workerOverride?.thinkingLevel else thread.thinkingLevel
        return ComposerModelChoice(if (worker) models else nonWorkerModels(models), model, thinking, ready) { next, level, result ->
            val request = ThreadsUpdateRequest(projectId = context.route.projectId, threadId = thread.id)
            scope.launch {
                saveQueue.withLock {
                    result(saveWork(context.backend.client.state.value.status) {
                        if (worker) context.backend.client.request(request.copy(workerModel = next?.let { WorkerModel(it.provider, it.modelId, level) }),
                            explicitNulls = setOfNotNull("workerModel".takeIf { next == null }))
                        else context.backend.client.request(request.copy(model = next, thinkingLevel = level),
                            explicitNulls = setOfNotNull("thinkingLevel".takeIf { level == null }))
                    })
                }
            }
        }
    }
    val added = work?.takeUnless { it.main }
    return ComposerSettingsState(
        work = work,
        coordinator = if (added != null) threadChoice(added, false) else if (onMain) ComposerModelChoice(nonWorkerModels(models), project?.coordinator?.model, project?.coordinator?.thinkingLevel,
            ready && project != null, ::changeCoordinator) else null,
        worker = if (added != null) threadChoice(added, true) else if (onMain && (work != null || ready && connection.supports("workers"))) ComposerModelChoice(models, shownWorkers.model, shownWorkers.thinkingLevel,
            workerEnabled, { model, effort, onResult -> saveWorker(WorkerDefaults(model, effort), onResult) }) else null,
        catalog = models, providers = providers, projectWorkerModels = project?.workerModels.orEmpty(), projectWorkerDefault = projectWorkerDefault && onMain,
        onWorkerSettings = { context.navigate(io.github.mitzacoder.kemiri.navigation.Destination.ProjectSettings(context.route,io.github.mitzacoder.kemiri.features.settings.ProjectSection.Workers)) },
        threadModelNote = threadModelNote, error = error,
        retry = if (onMain && !projectWorkerDefault && !workersLoaded && ready && error != null) ({ refresh++ }) else null,
    )
}

/** Draws only; default loading, writes and the modal picker live outside the animated row. */
@Composable internal fun ComposerSettingsRow(settings: ComposerSettingsState, onPicker: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    Column(modifier) {
        val coordinator = settings.coordinator
        if (coordinator == null) {
            settings.threadModelNote?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = io.github.mitzacoder.kemiri.ui.theme.Jarvis.colors.fgSubtle,
                maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) }
        } else {
            ComposerModelControls(coordinator, settings.worker, settings.catalog, settings.projectWorkerDefault, settings.work, onPicker)
        }
    }
}

@Composable internal fun ComposerSettingsProblems(settings: ComposerSettingsState) {
    Column {
        settings.error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(horizontal = 16.dp)) }
        settings.retry?.let { TextButton(onClick = it) { Text("Retry worker defaults") } }
    }
}
