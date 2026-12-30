package io.github.mitzacoder.kemiri.projects

import android.content.SharedPreferences
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.features.coordinators.forgetProjectVisits
import io.github.mitzacoder.kemiri.features.notifications.NotificationSettings
import io.github.mitzacoder.kemiri.features.projects.*
import io.github.mitzacoder.kemiri.features.settings.*
import io.github.mitzacoder.kemiri.features.skills.SkillPicks
import io.github.mitzacoder.kemiri.features.skills.skillPickKey
import io.github.mitzacoder.kemiri.features.tasks.LIVE_SEEN_PREFERENCES
import io.github.mitzacoder.kemiri.features.tasks.TASK_SEARCH_PREFERENCES
import io.github.mitzacoder.kemiri.features.tasks.liveSeenKey
import io.github.mitzacoder.kemiri.navigation.*
import io.github.mitzacoder.kemiri.protocol.*
import org.junit.Assert.*
import org.junit.Test

/** Every store is filled for the deleted project, for another one on the same computer and for the same ID on another computer. */
class ProjectLocalDataTest {
    private val here = "https://one.example"
    private val there = "https://one.example.test"
    private val others = listOf(here to "box-2", there to "orchard-1", here to "orchard-11")
    private val places = listOf(here to "orchard-1") + others
    private val gone = GoneProjects(here, setOf("orchard-1")) { it == "orchard-1" }

    private fun <T> left(entries: List<T>, matches: (T) -> Boolean) = entries.filterNot(matches)

    @Test fun eachFileLosesOnlyTheDeletedProject() {
        val keys: Map<String, (String, String) -> String> = mapOf(
            DISCUSSION_PREFERENCES to { backend, project -> "$backend|$project|message-1" },
            ARTIFACT_REVIEW_PREFERENCES to { backend, project -> artifactReviewKey(backend, project, "page", 2) },
            LIVE_SEEN_PREFERENCES to { backend, project -> liveSeenKey(backend, project, "T1", 1) },
            TASK_SEARCH_PREFERENCES to { backend, project -> "$backend/$project" },
        )
        assertEquals("A new file needs its key here", keys.keys, projectKeyedPreferences.keys)
        val files = keys.mapValues { (_, key) -> FakePreferences(places.associate { (backend, project) -> key(backend, project) to "kept" } + ("other setting" to "kept")) }
        clearProjectPreferences(files::getValue, gone)
        for ((name, key) in keys) assertEquals(name, others.map { (backend, project) -> key(backend, project) }.toSet() + "other setting", files.getValue(name).all.keys)
    }

    @Test fun coordinatorVisitsGo() {
        fun keys(backend: String, project: String) = listOf("last", "reply:shop", "all-tasks", "all-tasks:main").map { "$it|$backend|$project" }
        val preferences = FakePreferences(places.flatMap { (backend, project) -> keys(backend, project) }.associateWith { "x" })
        forgetProjectVisits(preferences, gone)
        assertEquals(others.flatMap { (backend, project) -> keys(backend, project) }.toSet(), preferences.all.keys)
    }

    @Test fun draftsAndTheirPicturesGoExceptSharedOnes() {
        val drafts = DraftCacheState()
        fun picture(id: String) = DraftAttachment(id = id, mimeType = "image/png", size = 1)
        fun save(key: String, vararg pictures: String) = drafts.save(key, DraftContent(text = "x", quotes = emptyList(), attachments = pictures.map(::picture)), SyncedDraft(), 1)
        save("$here|orchard-1|main", "own", "shared")
        save("$here|orchard-1|task-reply:T1")
        for ((backend, project) in others) save("$backend|$project|main", "shared")
        val unused = drafts.keys().filter { gone.matchesKey(it) }.flatMap { drafts.forget(it) }
        assertEquals(listOf("own"), unused)
        assertEquals(others.map { (backend, project) -> "$backend|$project|main" }, drafts.keys())
    }

    @Test fun settingsForgetTheProjectAndKeepTheRest() {
        val kept = DeviceSettings(deviceId = "d", workDayStart = "07:30", lastUsedComputerKey = here,
            seenReplies = mapOf(here to mapOf("box-2" to 4L), there to mapOf("orchard-1" to 5L)),
            projectTasksView = mapOf(here to mapOf("box-2" to "board")),
            notifications = NotificationSettings(mutedProjects = mapOf(there to listOf("orchard-1"))))
        val filled = kept.copy(
            seenReplies = kept.seenReplies + (here to mapOf("box-2" to 4L, "orchard-1" to 3L)),
            projectTasksView = mapOf(here to mapOf("box-2" to "board", "orchard-1" to "graph")),
            projectGraphMode = mapOf(here to mapOf("orchard-1" to "live")),
            taskFamilyExpansion = mapOf(here to mapOf("orchard-1" to mapOf("T1" to true))),
            lastOpenedProject = ProjectLocation(here, "orchard-1"),
            notifications = NotificationSettings(mutedProjects = mapOf(here to listOf("orchard-1"), there to listOf("orchard-1")), timedProjectMutes = mapOf(here to mapOf("orchard-1" to 9L))),
        )
        assertEquals(setOf("orchard-1", "box-2"), filled.projectsOf(here))
        assertEquals(kept, filled.without(gone))
        assertEquals("Nothing to write when nothing is stored", kept, kept.without(gone))
    }

    @Test fun codeHistoryAndVideoPlacesGo() {
        fun file(prefix: String, vararg parts: String) = prefix + wireJson.encodeToString(kotlinx.serialization.builtins.ListSerializer(kotlinx.serialization.serializer<String>()), parts.toList())
        assertTrue(storedForGoneProject(file("recent-files-v1", here, "orchard-1", "main"), gone))
        assertTrue(storedForGoneProject(file("files-show-hidden-v1", here, "orchard-1"), gone))
        for ((backend, project) in others) assertFalse(storedForGoneProject(file("recent-files-v1", backend, project, "main"), gone))
        assertFalse(storedForGoneProject("settings-v1", gone))
        assertTrue(gone.matchesJsonKey(codeResumeScope(Destination.Chat(here, "orchard-1", "shop"))))
        val videos = VideoMemory(2.0, mapOf(videoKey("orchard-1", "a") to VideoPosition(1.0, 1), videoKey("orchard-11", "a") to VideoPosition(2.0, 1)))
        assertEquals(VideoMemory(2.0, mapOf(videoKey("orchard-11", "a") to VideoPosition(2.0, 1))), videos.withoutProjects(gone.ids))
    }

    @Test fun pickedSkillsGo() {
        val picks = SkillPicks()
        for (project in listOf("orchard-1", "orchard-11")) picks.add(skillPickKey(project, null), "jj")
        picks.forgetProject("orchard-1")
        assertTrue(picks.of(skillPickKey("orchard-1", null)).value.isEmpty())
        assertEquals(listOf("jj"), picks.of(skillPickKey("orchard-11", null)).value)
    }

    @Test fun theBackStackLosesEveryScreenOfTheProject() {
        val project = ProjectLocation(here, "orchard-1")
        val chat = Destination.Chat(here, "orchard-1")
        val other = Destination.Chat(here, "box-2")
        val settings = Destination.ProjectSettings(chat, ProjectSection.General)
        assertEquals(BackStack(), BackStack().push(chat).push(settings).withoutProject(project))
        assertEquals(listOf(Destination.Home, other), BackStack().push(other).push(chat).push(Destination.Terminal(here, "orchard-1")).push(other).withoutProject(project).entries)
        // The device's settings stay open. Closing them no longer leads back to the project.
        val device = Destination.Settings(GeneralPage(GeneralSection.Archived))
        val archived = BackStack().push(chat).push(device).withoutProject(project)
        assertEquals(listOf(Destination.Home, device), archived.entries)
        assertNull(archived.settingsProjectContext())
        assertEquals(listOf(Destination.Home), archived.close().entries)
        val untouched = BackStack().push(other).push(device)
        assertSame(untouched, untouched.withoutProject(project))
    }
}

private class FakePreferences(initial: Map<String, Any?>) : SharedPreferences {
    private val values = LinkedHashMap(initial)
    override fun getAll(): MutableMap<String, *> = LinkedHashMap(values)
    override fun getString(key: String, default: String?) = values[key] as String? ?: default
    override fun getStringSet(key: String, default: MutableSet<String>?) = default
    override fun getInt(key: String, default: Int) = default
    override fun getLong(key: String, default: Long) = default
    override fun getFloat(key: String, default: Float) = default
    override fun getBoolean(key: String, default: Boolean) = default
    override fun contains(key: String) = key in values
    override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {}
    override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) {}
    override fun edit() = object : SharedPreferences.Editor {
        override fun putString(key: String, value: String?) = also { values[key] = value }
        override fun putStringSet(key: String, value: MutableSet<String>?) = error("unused")
        override fun putInt(key: String, value: Int) = error("unused")
        override fun putLong(key: String, value: Long) = error("unused")
        override fun putFloat(key: String, value: Float) = error("unused")
        override fun putBoolean(key: String, value: Boolean) = error("unused")
        override fun remove(key: String) = also { values.remove(key) }
        override fun clear() = error("unused")
        override fun commit() = true
        override fun apply() {}
    }
}
