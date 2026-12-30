package io.github.mitzacoder.kemiri.features.projects

import android.content.Context
import android.content.SharedPreferences
import coil3.SingletonImageLoader
import io.github.mitzacoder.kemiri.data.GoneProjects
import io.github.mitzacoder.kemiri.data.removeKeys
import io.github.mitzacoder.kemiri.features.chat.*
import io.github.mitzacoder.kemiri.features.coordinators.forgetProjectVisits
import io.github.mitzacoder.kemiri.features.notifications.ReviewPictures
import io.github.mitzacoder.kemiri.features.tasks.LIVE_SEEN_PREFERENCES
import io.github.mitzacoder.kemiri.features.tasks.TASK_SEARCH_PREFERENCES
import io.github.mitzacoder.kemiri.features.tasks.forgetProjectSearches
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/*
 * The app's own files whose entries carry a project ID. These files do not, so they stay: `coordinator-overview`, the
 * memory scope and the projects sidebar (one choice for the whole device), `needs-you-counts` and `in-app-alert-cursors`
 * (one entry per computer; the counts follow the project list), `answers-list`, `shared-limit-notices` and
 * `quiet-push-clears` (receipts that expire after a day and keep a late push from coming back).
 */

/** Files keyed by project: preferences file name to "is this entry of a project that is gone". */
internal val projectKeyedPreferences: Map<String, (String, GoneProjects) -> Boolean> = mapOf(
    DISCUSSION_PREFERENCES to { key, gone -> gone.matchesKey(key) },
    ARTIFACT_REVIEW_PREFERENCES to ::isReviewOfGoneProject,
    LIVE_SEEN_PREFERENCES to { key, gone -> gone.matchesJsonKey(key) },
    TASK_SEARCH_PREFERENCES to { key, gone -> gone.matchesKey(key, '/') },
)

internal fun clearProjectPreferences(open: (String) -> SharedPreferences, gone: GoneProjects) {
    for ((name, matches) in projectKeyedPreferences) open(name).removeKeys { matches(it, gone) }
}

internal fun clearProjectPreferences(context: Context, gone: GoneProjects) {
    clearProjectPreferences({ context.getSharedPreferences(it, Context.MODE_PRIVATE) }, gone)
    forgetProjectVisits(context, gone)
    if (gone.ids.isNotEmpty() && VideoMemoryStore.memory(context).value?.positions.orEmpty().keys.any { it.substringBefore('/') in gone.ids })
        VideoMemoryStore.update(context) { it.withoutProjects(gone.ids) }
}

/** Caches that outlive a screen. Pictures without a project in their key are all dropped; they load again when needed. */
internal suspend fun clearProjectMemory(context: Context, gone: GoneProjects) = withContext(Dispatchers.Main) {
    ChatPageFolds.of(context).forgetProjects(gone)
    forgetProjectSearches(gone)
    MemoryFileLinks.forgetProjects(gone)
    ComposerQuotes.forgetProjects(gone)
    ArtifactReviewDrafts.focus.removeAll { gone.matchesKey(it) }
    ChatArtifactMetadata.forgetProjects(gone)
    VideoPosters.forgetProjects(gone)
    ReviewPictures.forgetProjects(gone)
    if (gone.ids.isNotEmpty()) {
        TranscriptImageCache.clear()
        SingletonImageLoader.get(context).memoryCache?.clear()
    }
}
