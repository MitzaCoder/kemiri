package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.features.status.ServerStatusStore
import io.github.mitzacoder.kemiri.features.status.addDismissedDeploy
import io.github.mitzacoder.kemiri.features.notifications.NotificationSettings
import io.github.mitzacoder.kemiri.protocol.*
import java.io.Closeable
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.OkHttpClient

/** A backend owns the socket and catalog; screens must reuse it, never create another client. */
class BackendSession internal constructor(val config: BackendConfig, val client: HarnessClient,
    private val onProjectsGone: suspend (GoneProjects) -> Unit = {},
    onDeleted: suspend (String, ThreadsDeletionEvent) -> Unit = { _, _ -> },
) : Closeable {
    private val mutableDeletions = MutableStateFlow(CoordinatorDeletions())
    internal val deletions = mutableDeletions.asStateFlow()
    internal fun dismissDeletionNotice() { mutableDeletions.update { it.copy(notice = null) } }
    internal fun undoDeletion(event: ThreadsDeletionEvent) {
        scope.launch {
            try { client.request(ThreadsUndoDeleteRequest(projectId = event.projectId, threadId = event.threadId, operationId = event.operationId)) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { mutableDeletions.update { it.copy(notice = e.message ?: "Could not undo deletion.") } }
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val projectsLock = Any()
    /** Counts list reads, so an answer can be compared with what was pushed or deleted while it was on its way. */
    private var projectsClock = 0L
    private var latestList = 0L
    private val pushedAt = HashMap<String, Long>()
    private val removedAt = HashMap<String, Long>()
    /** The list the device's stored data was last compared with. */
    private var storedDataChecked: Set<String>? = null
    internal val projectDeletion = ProjectDeletionStore(client, scope, ::refreshProjects)
    internal fun projectRemoved(projectId: String) = projectId in projectDeletion.deletions.value.removed
    private val projectScopes = java.util.concurrent.ConcurrentHashMap<String, CoroutineScope>()
    /** What one project's stores run in. It ends with the project, and stays ended for a screen that is still closing. */
    private fun projectScope(projectId: String): CoroutineScope = projectScopes.computeIfAbsent(projectId) {
        CoroutineScope(scope.coroutineContext + SupervisorJob(scope.coroutineContext[Job]))
    }
    private val inspectorSetting = MutableStateFlow<Boolean?>(null)
    val inspectorEnabled = inspectorSetting.asStateFlow()
    private val inspectorLock = Mutex()
    suspend fun loadInspector(enable: Boolean? = null) = inspectorLock.withLock {
        inspectorSetting.value = client.request(InspectorRequest(enable = enable)).enabled
    }
    private val mutableUserName = MutableStateFlow<String?>(null)
    val userName = mutableUserName.asStateFlow()
    private val mutableCoordinatorCompaction = MutableStateFlow<CoordinatorCompaction?>(null)
    val coordinatorCompaction = mutableCoordinatorCompaction.asStateFlow()
    private val mutableUsageDrainMode = MutableStateFlow<String?>(null)
    val usageDrainMode = mutableUsageDrainMode.asStateFlow()
    private val mutableLowerCommandPriority = MutableStateFlow<Boolean?>(null)
    val lowerCommandPriority = mutableLowerCommandPriority.asStateFlow()
    private val mutableCommandMemoryAlerts = MutableStateFlow<Boolean?>(null)
    val commandMemoryAlerts = mutableCommandMemoryAlerts.asStateFlow()
    private fun applyUserSettings(settings: UserSettings) {
        mutableUserName.value = settings.userName
        mutableCoordinatorCompaction.value = settings.coordinatorCompaction
        mutableUsageDrainMode.value = settings.usageDrainMode
        mutableLowerCommandPriority.value = settings.lowerCommandPriority
        mutableCommandMemoryAlerts.value = settings.commandMemoryAlerts
    }
    suspend fun setUserName(name: String) { applyUserSettings(client.request(UserSettingsSetRequest(userName = name)).settings) }
    suspend fun setUsageDrainMode(mode: String) {
        applyUserSettings(client.request(UserSettingsSetRequest(usageDrainMode = mode)).settings)
    }
    suspend fun setLowerCommandPriority(on: Boolean) {
        applyUserSettings(client.request(UserSettingsSetRequest(lowerCommandPriority = on)).settings)
    }
    suspend fun setCommandMemoryAlerts(on: Boolean) {
        applyUserSettings(client.request(UserSettingsSetRequest(commandMemoryAlerts = on)).settings)
    }
    suspend fun setCoordinatorCompaction(thresholds: CoordinatorCompaction) {
        applyUserSettings(client.request(UserSettingsSetRequest(coordinatorCompaction = thresholds)).settings)
    }
    private val mutableProjects = MutableStateFlow<List<ProjectSummary>>(emptyList())
    val projects = mutableProjects.asStateFlow()
    // Only the storage views subscribe. Keep their saved snapshot between visits, including pushes.
    private val mutableStorage = MutableStateFlow<StorageSummary?>(null)
    internal val storageSummary = mutableStorage.asStateFlow()
    internal suspend fun readStorageSummary() {
        val prior = mutableStorage.value
        val saved = client.request(StorageSummaryRequest()).summary
        // A push while waiting already replaced the snapshot.
        mutableStorage.compareAndSet(prior, saved)
    }
    private val mutablePullRequests = MutableStateFlow<PullRequestCatalogue?>(null)
    val pullRequests = mutablePullRequests.asStateFlow()
    suspend fun setPullRequestLater(request: PullRequestsLaterRequest): PullRequestsLaterResponse {
        return client.request(request).also { mutablePullRequests.value = it.catalogue }
    }
    suspend fun refreshPullRequests() {
        if (client.supports("pull-requests")) mutablePullRequests.value = client.request(PullRequestsListRequest()).catalogue
    }
    private val mutableProjectsLoaded = MutableStateFlow(false)
    internal val projectsLoaded = mutableProjectsLoaded.asStateFlow()
    private val mutableModels = MutableStateFlow<List<ModelInfo>>(emptyList())
    val models = mutableModels.asStateFlow()
    private val mutableModelCatalog = MutableStateFlow<ModelsListResponse?>(null)
    val modelCatalog = mutableModelCatalog.asStateFlow()
    private val modelsLock = Any()
    private var modelsRevision = 0L
    private val mutableError = MutableStateFlow<String?>(null)
    val error = mutableError.asStateFlow()
    private val boards = java.util.concurrent.ConcurrentHashMap<String, ProjectBoard>()
    /** One live board per project for the session's lifetime, shared by every screen that shows tasks or questions. */
    fun existingBoard(projectId: String): ProjectBoard? = boards[projectId]
    fun board(projectId: String): ProjectBoard = boards.computeIfAbsent(projectId) { ProjectBoard(client, it, projectScope(it)) }
    private val projectOverviews = java.util.concurrent.ConcurrentHashMap<String, ProjectOverview>()
    internal fun overview(projectId: String) = projectOverviews.computeIfAbsent(projectId) { ProjectOverview(client, it, projectScope(it)) }
    private val projectThreads = java.util.concurrent.ConcurrentHashMap<String, ProjectListStore<ProjectThreadList>>()
    internal fun threads(projectId: String) = projectThreads.computeIfAbsent(projectId) { ProjectThreads(client, it, projectScope(it)) }
    /** The pages each chat shows as cards, for every chat that asked. */
    internal val chatPages = ChatPagesStore(client, scope)
    private val projectWorkers = java.util.concurrent.ConcurrentHashMap<String, ProjectListStore<ProjectWorkerList>>()
    internal fun workers(projectId: String) = projectWorkers.computeIfAbsent(projectId) { ProjectWorkers(client, it, projectScope(it)) }
    private val answerCatalogues = java.util.concurrent.ConcurrentHashMap<String, ProjectAnswers>()
    fun answers(projectId: String): ProjectAnswers = answerCatalogues.computeIfAbsent(projectId) { ProjectAnswers(client, it, projectScope(it)) }
    /** Chats of projects that are not on screen, so returning to one does not download its transcript again. */
    internal val parkedChats = io.github.mitzacoder.kemiri.features.chat.ParkedChats()
    private var terminalDeck: io.github.mitzacoder.kemiri.features.terminal.TerminalDeck? = null
    private var terminalScope: CoroutineScope? = null
    /** This backend's terminals: tabs and their live sessions, shared by every visit to the terminal screen. */
    @Synchronized fun terminals(context: android.content.Context): io.github.mitzacoder.kemiri.features.terminal.TerminalDeck =
        terminalDeck ?: CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate).let { terminalScope = it
            io.github.mitzacoder.kemiri.features.terminal.TerminalDeck(context.applicationContext, config.key, client, it).also { deck -> terminalDeck = deck } }
    /** The release, last deploy and disks the backend reports (`server-status`), shared by the header, banners and Backends. */
    val serverStatus = ServerStatusStore(client, scope)
    val usagePause = io.github.mitzacoder.kemiri.features.usage.UsagePauseStore(client, scope)
    init {
        scope.launch {
            client.state.collectLatest { connection ->
                if (connection.adminAvailable) client.refreshAdminRequests()
            }
        }
    }
    val mcp = io.github.mitzacoder.kemiri.features.settings.McpSession(client, scope)
    /** Skills picked for the next message of each chat. */
    val skillPicks = io.github.mitzacoder.kemiri.features.skills.SkillPicks()
    private val skills = java.util.concurrent.ConcurrentHashMap<String, io.github.mitzacoder.kemiri.features.skills.ProjectSkillsChoices>()
    fun projectSkills(projectId: String) = skills.computeIfAbsent(projectId) {
        io.github.mitzacoder.kemiri.features.skills.ProjectSkillsChoices(projectScope(projectId),
            read = { client.request(SkillsProjectGetRequest(projectId = projectId)).skills },
            save = { changes -> client.request(SkillsProjectSetRequest(projectId = projectId, changes = changes)).skills },
            modes = { client.state.value.supports("skill-modes") })
    }
    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            client.events.collect { event ->
                if (event is SkillsProjectChangedEvent && client.state.value.supports("project-skills")) {
                    skills[event.projectId]?.refresh()
                }
                if (event is ThreadsDeletionEvent) {
                    mutableDeletions.update { it.apply(event) }
                    if (event.status == "deleted") {
                        parkedChats.forget(event.projectId, event.threadIds)
                        projectThreads[event.projectId]?.refresh() // Archived rows aren't in thread pushes.
                        for (id in event.threadIds) skillPicks.set(io.github.mitzacoder.kemiri.features.skills.skillPickKey(event.projectId, id), emptyList())
                        launch(Dispatchers.IO) {
                            try { onDeleted(config.key, event) }
                            catch (e: CancellationException) { throw e }
                            catch (_: Exception) { mutableDeletions.update { it.copy(notice = "Deleted. Some local data could not be cleared.") } }
                        }
                    }
                }
                if (event is ProjectsDeletionEvent) {
                    projectDeletion.accept(event)
                    if (event.status == "deleted") projectDeleted(event.projectId)
                }
                if (event is StorageSummaryEvent) mutableStorage.value = event.summary
                if (event is PullRequestsChangedEvent) mutablePullRequests.value = event.catalogue
                if (event is UserSettingsChangedEvent) applyUserSettings(event.settings)
                if (event is ProjectStateEvent) synchronized(projectsLock) {
                    if (!projectRemoved(event.project.id)) {
                        pushedAt[event.project.id] = projectsClock
                        mutableProjects.update { list -> (list.filterNot { it.id == event.project.id } + event.project).sortedBy { it.name } }
                    }
                }
                if (event is CredentialsLoginEvent && event.login.status == "succeeded") {
                    launch {
                        try { refreshModels() }
                        catch (e: CancellationException) { throw e }
                        catch (e: Exception) { mutableError.value = e.message }
                    }
                }
            }
        }
        scope.launch {
            client.state.map { (it.status == ConnectionStatus.Ready) to it.generation }.distinctUntilChanged().collectLatest { (ready, _) ->
                if (!ready) {
                    mutableDeletions.update { it.copy(active = emptyMap()) }
                    projectDeletion.disconnected()
                    mutableProjectsLoaded.value = false
                    inspectorSetting.value = null
                } else {
                    val connection = client.state.value
                    if (connection.supports("inspector")) launch {
                        try { loadInspector() } catch (e: CancellationException) { throw e } catch (_: Exception) { inspectorSetting.value = null }
                    }
                    if (connection.supports("user-settings")) try { applyUserSettings(client.request(UserSettingsGetRequest()).settings) } catch (e: CancellationException) { throw e } catch (_: Exception) {}
                    try { refreshProjects() } catch (e: CancellationException) { throw e } catch (e: Exception) { mutableError.value = e.message }
                    if (connection.supports("models")) try { refreshModels() } catch (e: CancellationException) { throw e } catch (_: Exception) {}
                    if (connection.supports("pull-requests")) try { refreshPullRequests() } catch (e: CancellationException) { throw e } catch (_: Exception) {}
                }
            }
        }
        client.connect()
    }
    /** Only the newest requested catalog may publish; an older in-flight read cannot undo credential changes. */
    suspend fun refreshModels(change: ModelsListRequestLocalServer? = null) {
        val revision = synchronized(modelsLock) { ++modelsRevision }
        val catalog = client.request(ModelsListRequest(localServer = change))
        synchronized(modelsLock) {
            if (revision == modelsRevision) {
                mutableModels.value = catalog.models
                mutableModelCatalog.value = catalog
            }
        }
    }
    suspend fun refreshProjects() {
        val started = synchronized(projectsLock) { ++projectsClock }
        val answer = client.request(ProjectsListRequest()).projects
        synchronized(projectsLock) {
            if (started < latestList) return@synchronized // A newer read answered first.
            latestList = started
            val back = answer.map { it.id }.filter { id -> removedAt[id]?.let { it < started } == true }.toSet()
            if (back.isNotEmpty()) {
                back.forEach { removedAt.remove(it); projectScopes.remove(it) }
                projectDeletion.markListed(back)
            }
            val answered = answer.filterNot { it.id in removedAt }
            val ids = answered.mapTo(HashSet()) { it.id }
            val added = mutableProjects.value.filter { it.id !in ids && (pushedAt[it.id] ?: 0) >= started }
            val listed = if (added.isEmpty()) answered else (answered + added).sortedBy { it.name }
            val missing = mutableProjects.value.map { it.id }.toSet() - listed.map { it.id }.toSet()
            mutableProjects.value = listed
            if (client.supports(PROJECT_DELETE_FEATURE)) {
                if (missing.isNotEmpty()) forgetProjects(missing)
                clearStoredDataOfMissing(missing)
            }
        }
        mutableProjectsLoaded.value = true
        mutableError.value = null
    }

    /** Asks the computer again before a project that is not in the list counts as deleted: it may have just been added. */
    internal suspend fun confirmProjectGone(projectId: String): Boolean {
        if (projectRemoved(projectId)) return true
        if (!client.supports(PROJECT_DELETE_FEATURE)) return false
        refreshProjects()
        synchronized(projectsLock) {
            if (mutableProjects.value.any { it.id == projectId }) return false
            if (!projectRemoved(projectId)) forgetProjects(setOf(projectId))
        }
        clearStoredData(GoneProjects(config.key, setOf(projectId)) { it == projectId })
        return true
    }

    private fun projectDeleted(projectId: String) {
        synchronized(projectsLock) {
            mutableProjects.update { list -> list.filterNot { it.id == projectId } }
            forgetProjects(setOf(projectId))
        }
        val gone = GoneProjects(config.key, setOf(projectId)) { it == projectId }
        clearStoredData(gone)
        // Once more for what a closing screen still wrote and for terminals that have ended by then.
        scope.launch { delay(2_000); clearStoredData(gone) }
    }

    /** What this connection holds in memory. */
    private fun forgetProjects(projectIds: Set<String>) {
        projectDeletion.markRemoved(projectIds)
        for (id in projectIds) {
            removedAt[id] = projectsClock
            projectScope(id).cancel()
            boards.remove(id); projectOverviews.remove(id); projectThreads.remove(id); projectWorkers.remove(id)
            answerCatalogues.remove(id); skills.remove(id)
            skillPicks.forgetProject(id)
            chatPages.forgetProject(id)
            parkedChats.forgetProject(id)
        }
    }

    /** For deletions this device was not there for: whatever is stored for a project the computer no longer lists. */
    private fun clearStoredDataOfMissing(missing: Set<String>) {
        val listed = mutableProjects.value.map { it.id }.toSet()
        if (listed == storedDataChecked) return
        storedDataChecked = listed
        clearStoredData(GoneProjects(config.key, missing) { id -> id !in listed && mutableProjects.value.none { it.id == id } })
    }

    private fun clearStoredData(gone: GoneProjects) {
        scope.launch(Dispatchers.IO) {
            try { onProjectsGone(gone) }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { synchronized(projectsLock) { storedDataChecked = null } } // The next list tries again.
        }
    }
    @Synchronized override fun close() { parkedChats.close(); terminalDeck?.close(); terminalScope?.cancel(); scope.cancel(); client.close() }
}

/** Application-scoped. Settings mutations are durable before the UI/list of sockets changes. */
class HarnessRepository internal constructor(private val store: DeviceStore, private val authStore: DeviceAuthStorage? = null,
    private val sharedDeviceAuth: ((String) -> DeviceAuth)? = null,
    private val onDeleted: suspend (String, ThreadsDeletionEvent) -> Unit = { _, _ -> },
    private val onProjectsGone: suspend (GoneProjects) -> Unit = {},
) : Closeable {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Mutex()
    private val http = OkHttpClient.Builder().pingInterval(30, java.util.concurrent.TimeUnit.SECONDS).build()
    /** Notification cleanup is durable locally; the callback must never wait for remote deletion. */
    var notificationCleanup: suspend (String) -> Unit = {}
    private val authControllers = java.util.concurrent.ConcurrentHashMap<String, DeviceAuth>()
    fun deviceAuth(origin: String): DeviceAuth {
        val normalized = normalizeBackendOrigin(origin)
        sharedDeviceAuth?.let { return it(normalized) }
        return authControllers.computeIfAbsent(normalized) {
            DeviceAuth(it, requireNotNull(authStore) { "Secure authentication storage unavailable" }, DeviceAuthHttp(http),
                beforeSignOut = { notificationCleanup(it) })
        }
    }
    private fun client(config: BackendConfig) = HarnessClient(config, http, deviceAuth = authStore?.let { deviceAuth(config.url) })
    suspend fun pairBackend(link: DevicePairingLink, name: String, code: String, waiting: (String) -> Unit) {
        deviceAuth(link.origin).redeem(link, code, waiting, onStaged = {
            addBackends(listOf(BackendConfig(name.ifBlank { java.net.URI(link.origin).host }.take(48), link.origin)))
        })
        session(link.origin)?.client?.reconnectAuthenticated()
    }
    private val mutableSessions = MutableStateFlow<List<BackendSession>>(emptyList())
    val sessions = mutableSessions.asStateFlow()
    private val mutableSettings = MutableStateFlow(DeviceSettings())
    val settings = mutableSettings.asStateFlow()
    private val mutableLoaded = MutableStateFlow(false)
    val loaded = mutableLoaded.asStateFlow()
    private val codeResumeWrites = Channel<Unit>(Channel.CONFLATED)
    private val codeResumes = MutableStateFlow<List<RememberedCodeScope>>(emptyList())
    internal fun codeResume(chat: io.github.mitzacoder.kemiri.navigation.Destination.Chat): CodeResumeState =
        codeResumes.value.find { it.key == codeResumeScope(chat) }?.state ?: CodeResumeState(wrap = settings.value.codeViewWrap)
    internal fun resumeCode(chat: io.github.mitzacoder.kemiri.navigation.Destination.Chat, changesOnly: Boolean = false) =
        codeResumeDestination(codeResumes.value,chat,changesOnly)
    internal fun updateCodeResume(chat: io.github.mitzacoder.kemiri.navigation.Destination.Chat, transform: (CodeResumeState) -> CodeResumeState) {
        if (session(chat.backendKey)?.projectRemoved(chat.projectId) == true) return
        if (chat.threadId in session(chat.backendKey)?.deletions?.value?.removed?.get(chat.projectId).orEmpty()) return
        val key = codeResumeScope(chat)
        codeResumes.update { old ->
            val previous = old.find { it.key == key }?.state ?: CodeResumeState(wrap=settings.value.codeViewWrap)
            val next = transform(previous)
            if (next == previous) old else rememberCodeScope(old,key,next)
        }
        // Application scope: a screen leaving composition cannot cancel the durable write.
        codeResumeWrites.trySend(Unit)
    }

    init { scope.launch {
        for (ignored in codeResumeWrites) {
            delay(100)
            runCatching { store.saveCodeResume(codeResumes.value) }
        }
    } }
    init { scope.launch { lock.withLock {
        val saved = store.load()
        DeviceTimeFormat.current = saved.timeFormat
        mutableSettings.value = saved
        codeResumes.value = store.loadCodeResume()
        reconcile(saved.backends)
        mutableLoaded.value = true
    } } }
    fun session(key: String) = sessions.value.firstOrNull { it.config.key == key }
    suspend fun addBackends(backends: List<BackendConfig>) = update { current ->
        val normalized = backends.map { BackendConfig(it.name.trim().also { n -> require(n.isNotEmpty() && n.length <= 48) }, normalizeBackendOrigin(it.url)) }
        current.copy(backends = (current.backends + normalized).distinctBy { it.key })
    }
    suspend fun removeBackend(key: String) {
        notificationCleanup(key)
        update { it.copy(backends = it.backends.filterNot { backend -> backend.key == key }) }
    }
    suspend fun renameBackend(key: String, name: String) = update {
        require(name.trim().length in 1..48)
        it.copy(backends = it.backends.map { backend -> if (backend.key == key) backend.copy(name = name.trim()) else backend })
    }
    suspend fun rememberOpenedProject(location: ProjectLocation) = update {
        it.copy(lastOpenedProject = location, lastUsedComputerKey = location.backendKey)
    }
    suspend fun rememberUsedComputer(backendKey: String) = update { it.copy(lastUsedComputerKey = backendKey) }
    suspend fun setUsageComputer(backendKey: String?) = update { it.copy(usageComputerKey = backendKey) }
    suspend fun setSpeechComputer(url: String?) = update { it.copy(speechComputerUrl = url) }
    suspend fun setNotifications(transform: (NotificationSettings) -> NotificationSettings) = update { it.copy(notifications = transform(it.notifications)) }
    suspend fun setInAppAlerts(transform: (io.github.mitzacoder.kemiri.features.notifications.InAppAlertSettings) -> io.github.mitzacoder.kemiri.features.notifications.InAppAlertSettings) = update { it.copy(inAppAlerts = transform(it.inAppAlerts)) }
    suspend fun setWorkDayStart(start: String) = update { it.copy(workDayStart = normalizeWorkDayStart(start)) }
    suspend fun setTimeFormat(format: TimeFormat) = update { it.copy(timeFormat = format) }
    suspend fun setTaskMascots(on: Boolean) = update { it.copy(taskMascots = on) }
    internal suspend fun setTaskViewDesign(id: String) = update { it.copy(taskViewDesignId = id) }
    suspend fun setCleanChat(clean: Boolean) = update { it.copy(cleanChat = clean) }
    suspend fun setTheme(palette: ThemePalette, mode: ThemeMode) = update { it.copy(palette = palette, mode = mode) }
    suspend fun resetReadingChoices() = update {
        it.copy(codeWrap = null, codeViewWrap = true, timelineNewestFirst = true, mediaSeparate = false, taskRecordFolds = emptyMap())
    }
    internal suspend fun setCodeFont(font: io.github.mitzacoder.kemiri.ui.theme.CodeFont) = update { it.copy(codeFont = font.id) }
    internal suspend fun setFontSize(kind: io.github.mitzacoder.kemiri.ui.theme.FontSizeKind, size: Int?) = update {
        val stored = kind.parse(size?.toString())?.toString() ?: "auto"
        when (kind) {
            io.github.mitzacoder.kemiri.ui.theme.FontSizeKind.Code -> it.copy(codeSize = stored)
            io.github.mitzacoder.kemiri.ui.theme.FontSizeKind.Terminal -> it.copy(terminalSize = stored)
        }
    }
    suspend fun setCodeWrap(stored: String) = update { it.copy(codeWrap = stored) }
    suspend fun setCodeViewWrap(wrap: Boolean) = update { it.copy(codeViewWrap = wrap) }
    suspend fun setTimelineNewestFirst(newestFirst: Boolean) = update { it.copy(timelineNewestFirst = newestFirst) }
    internal suspend fun setTaskRecordFold(row: io.github.mitzacoder.kemiri.features.tasks.TaskRecordRow, expanded: Boolean) = update {
        it.copy(taskRecordFolds = io.github.mitzacoder.kemiri.features.tasks.saveTaskRecordFold(row, expanded, it.taskRecordFolds))
    }
    suspend fun setTasksView(stored: String) = update { it.copy(tasksView = stored) }
    suspend fun setProjectTasksView(backend: String, project: String, stored: String) = update {
        it.copy(projectTasksView = it.projectTasksView + (backend to (it.projectTasksView[backend].orEmpty() + (project to stored))))
    }
    suspend fun setProjectGraphMode(backend: String, project: String, mode: io.github.mitzacoder.kemiri.features.tasks.graph.GraphMode) = update {
        it.copy(projectGraphMode = it.projectGraphMode + (backend to (it.projectGraphMode[backend].orEmpty() + (project to mode.stored))))
    }
    suspend fun setProjectBubbleCamera(backend: String, project: String, camera: io.github.mitzacoder.kemiri.features.tasks.graph.bubble.GraphCamera) = update {
        io.github.mitzacoder.kemiri.features.tasks.graph.bubble.saveGraphCamera(it, backend, project, camera)
    }
    suspend fun setTaskFamilyExpanded(backendKey: String, projectId: String, parentId: String, expanded: Boolean) = update {
        it.withFamilyExpansion(backendKey, projectId, parentId, expanded)
    }
    suspend fun setMediaSeparate(on: Boolean) = update { it.copy(mediaSeparate = on) }
    /** Hides one deploy attempt's banner on this device until the next attempt. */
    suspend fun dismissDeploy(deploy: DeployStatus) = update { it.copy(dismissedDeploys = addDismissedDeploy(it.dismissedDeploys, deploy)) }
    suspend fun markSeen(key: String, projectId: String, entry: Long) = update {
        val seen = it.seenReplies[key].orEmpty()
        if (entry <= (seen[projectId] ?: 0)) it else it.copy(seenReplies = it.seenReplies + (key to (seen + (projectId to entry))))
    }
    private suspend fun update(transform: (DeviceSettings) -> DeviceSettings) = lock.withLock {
        val next = transform(settings.value)
        store.save(next)
        DeviceTimeFormat.current = next.timeFormat
        mutableSettings.value = next
        reconcile(next.backends)
    }
    private suspend fun forgetChats(backend: String, event: ThreadsDeletionEvent) {
        val keys = event.threadIds.map { codeResumeScope(io.github.mitzacoder.kemiri.navigation.Destination.Chat(backend, event.projectId, it)) }
        codeResumes.update { scopes -> scopes.filterNot { it.key in keys } }
        codeResumeWrites.trySend(Unit)
        onDeleted(backend, event)
    }
    private val projectCleanup = Mutex()
    private suspend fun forgetProjects(gone: GoneProjects) = projectCleanup.withLock {
        codeResumes.update { scopes -> scopes.filterNot { gone.matchesJsonKey(it.key) } }
        codeResumeWrites.trySend(Unit)
        store.forgetProjects(gone)
        val before = settings.value
        // Two computers can hold the same project ID. Data without a computer in its key goes only when no other has it.
        val elsewhere = before.backends.filter { it.key != gone.backendKey }.flatMapTo(HashSet()) { other ->
            before.projectsOf(other.key) + session(other.key)?.projects?.value.orEmpty().map { it.id }
        }
        val ids = gone.ids + before.projectsOf(gone.backendKey).filter(gone.matches)
        if (before.without(gone) != before) update { it.without(gone) }
        onProjectsGone(GoneProjects(gone.backendKey, ids - elsewhere, gone.matches))
    }
    private fun reconcile(configs: List<BackendConfig>) {
        val old = sessions.value.associateBy { it.config.key }.toMutableMap()
        mutableSessions.value = configs.map { config ->
            old.remove(config.key)?.let { previous ->
                if (previous.config == config) previous else { previous.close(); BackendSession(config, client(config), ::forgetProjects, ::forgetChats) }
            } ?: BackendSession(config, client(config), ::forgetProjects, ::forgetChats)
        }
        old.values.forEach { it.close() }
    }
    override fun close() { scope.cancel(); sessions.value.forEach { it.close() }; http.dispatcher.executorService.shutdown(); http.connectionPool.evictAll() }
}
