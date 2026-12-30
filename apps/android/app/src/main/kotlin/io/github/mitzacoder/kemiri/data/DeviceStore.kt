package io.github.mitzacoder.kemiri.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import io.github.mitzacoder.kemiri.features.notifications.NotificationSettings
import io.github.mitzacoder.kemiri.features.notifications.InAppAlertSettings
import java.util.UUID
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerialName

enum class ThemePalette { Jarvis, Neutral }
enum class ThemeMode { System, Light, Dark }

internal const val DEFAULT_TASK_VIEW_DESIGN_ID = "classic"

@Serializable
data class ProjectLocation(val backendKey: String, val projectId: String)

@Serializable
data class DeviceSettings(
    val backends: List<BackendConfig> = emptyList(),
    val deviceId: String = UUID.randomUUID().toString(),
    val palette: ThemePalette = ThemePalette.Jarvis,
    val cleanChat: Boolean = true,
    val mode: ThemeMode = ThemeMode.System,
    val timeFormat: TimeFormat = TimeFormat.Automatic,
    /** Backend URL -> project ID -> last viewed reply entry. */
    val seenReplies: Map<String, Map<String, Long>> = emptyMap(),
    /** Legacy device-wide List/Board choice, used until a project has its own view preference. */
    val tasksView: String = "list",
    /** One timeline reading direction for every task on this device. */
    val timelineNewestFirst: Boolean = true,
    /** Backend origin -> project ID -> List, Board or Graph. Legacy global choice is the fallback. */
    val projectTasksView: Map<String, Map<String, String>> = emptyMap(),
    /** Backend origin -> project ID -> Live/All graph mode. Chip expansion is session-only. */
    val projectGraphMode: Map<String, Map<String, String>> = emptyMap(),
    /** Backend origin -> project ID -> bubble world centre/zoom; separate from the old card camera. */
    val projectBubbleCamera: Map<String, Map<String, io.github.mitzacoder.kemiri.features.tasks.graph.bubble.GraphCamera>> = emptyMap(),
    /** Backend origin -> project ID -> parent ID -> explicit family expansion choice. */
    val taskFamilyExpansion: Map<String, Map<String, Map<String, Boolean>>> = emptyMap(),
    /** Waiting calendar dates resolve at this local wall time on this device. */
    val workDayStart: String = DEFAULT_WORK_DAY_START,
    /** Show before/after images individually rather than as one compare slide on this device. */
    val mediaSeparate: Boolean = false,
    /** Deploy attempts whose banner was dismissed on this device (`commit@at`), newest last. */
    val dismissedDeploys: List<String> = emptyList(),
    /** Push: what this device wants from every backend, and its FCM token. */
    val notifications: NotificationSettings = NotificationSettings(),
    val inAppAlerts: InAppAlertSettings = InAppAlertSettings(),
    /** "wrap" or "scroll" once the reader chose with a code block's Wrap toggle, null before (web `aiki.code-wrap.v1`). */
    val codeWrap: String? = null,
    /** Code font ID, shared with web `aiki.code-font.v1`; invalid IDs resolve to Iosevka. */
    val codeFont: String = "iosevka",
    @SerialName("aiki.code-size.v1") val codeSize: String = "auto",
    @SerialName("aiki.terminal-size.v1") val terminalSize: String = "auto",
    /** Wrap source and diff lines independently of chat code blocks. */
    val codeViewWrap: Boolean = true,
    /** One independent open/closed preference per record row, across tasks on this device. */
    val taskRecordFolds: Map<String, Boolean> = emptyMap(),
    /** Task detail design for every project on this device. */
    val taskViewDesignId: String = DEFAULT_TASK_VIEW_DESIGN_ID,
    /** Show state mascots in task lists and project navigation on this device. */
    val taskMascots: Boolean = true,
    val lastOpenedProject: ProjectLocation? = null,
    val lastUsedComputerKey: String? = null,
    val usageComputerKey: String? = null,
    val speechComputerUrl: String? = null,
)
private val Context.deviceData by preferencesDataStore(name = "harness-device")
class DeviceStore(context: Context) {
    private val data = context.applicationContext.deviceData
    private val key = stringPreferencesKey("settings-v1")
    private val codeResumeKey = stringPreferencesKey("code-resume-v1")
    internal suspend fun loadCodeResume(): List<RememberedCodeScope> = data.data.first()[codeResumeKey]?.let { raw ->
        runCatching { wireJson.decodeFromString(ListSerializer(RememberedCodeScope.serializer()),raw).take(24) }.getOrNull()
    }.orEmpty()
    internal suspend fun saveCodeResume(scopes: List<RememberedCodeScope>) {
        data.edit { it[codeResumeKey] = wireJson.encodeToString(ListSerializer(RememberedCodeScope.serializer()),scopes.take(24)) }
    }
    suspend fun load(): DeviceSettings {
        val preferences = data.data.first()
        val existing = preferences[key]?.let { runCatching { wireJson.decodeFromString(DeviceSettings.serializer(), it) }.getOrNull() }
        if (existing != null) return existing
        return DeviceSettings().also { save(it) }
    }
    // Separate keys keep file history writes atomic and independent of settings snapshots.
    private fun filePreferenceKey(prefix: String, vararg scope: String) = stringPreferencesKey(
        prefix + wireJson.encodeToString(ListSerializer(String.serializer()), scope.toList()))
    private fun recentKey(backend: String, project: String, source: String) = filePreferenceKey("recent-files-v1", backend, project, source)
    private fun decodeRecent(raw: String?) = raw?.let {
        runCatching { wireJson.decodeFromString(ListSerializer(String.serializer()), it) }.getOrNull()
    }.orEmpty()
    internal fun recentFiles(backend: String, project: String, source: String) = data.data.map {
        decodeRecent(it[recentKey(backend, project, source)])
    }.distinctUntilChanged()
    internal suspend fun recordRecentFile(backend: String, project: String, source: String, path: String) {
        val recentKey = recentKey(backend, project, source)
        data.edit { preferences ->
            preferences[recentKey] = wireJson.encodeToString(ListSerializer(String.serializer()),
                newestRecentFiles(decodeRecent(preferences[recentKey]), path))
        }
    }
    internal fun fileShowHidden(backend: String, project: String) = data.data.map {
        it[filePreferenceKey("files-show-hidden-v1", backend, project)] == "true"
    }.distinctUntilChanged()
    internal suspend fun setFileShowHidden(backend: String, project: String, show: Boolean) {
        data.edit { it[filePreferenceKey("files-show-hidden-v1", backend, project)] = show.toString() }
    }
    internal suspend fun forgetProjects(gone: GoneProjects) {
        data.edit { preferences -> preferences.asMap().keys.filter { storedForGoneProject(it.name, gone) }.forEach { preferences.remove(it) } }
    }
    suspend fun save(settings: DeviceSettings) {
        data.edit { it[key] = wireJson.encodeToString(DeviceSettings.serializer(), settings) }
    }
}

private val projectKeyPrefixes = listOf("recent-files-v1", "files-show-hidden-v1")
/** Of the device's own store, only the file history and the hidden files switch are written per project under their own key. */
internal fun storedForGoneProject(key: String, gone: GoneProjects): Boolean =
    projectKeyPrefixes.any { key.startsWith(it) && gone.matchesJsonKey(key.removePrefix(it)) }

internal fun newestRecentFiles(previous: List<String>, path: String): List<String> = (listOf(path) + previous).distinct().take(50)
