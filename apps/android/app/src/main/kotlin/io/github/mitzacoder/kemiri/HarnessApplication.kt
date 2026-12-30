package io.github.mitzacoder.kemiri

import android.app.Application
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import io.github.mitzacoder.kemiri.data.DeviceAuth
import io.github.mitzacoder.kemiri.data.DeviceAuthStore
import io.github.mitzacoder.kemiri.data.DeviceStore
import io.github.mitzacoder.kemiri.data.HarnessRepository
import io.github.mitzacoder.kemiri.features.notifications.FirebasePush
import io.github.mitzacoder.kemiri.features.notifications.NotificationCenter
import io.github.mitzacoder.kemiri.features.notifications.ensureNotificationChannels
import io.github.mitzacoder.kemiri.features.notifications.PendingPushActions
import io.github.mitzacoder.kemiri.features.notifications.cancelPushCards
import io.github.mitzacoder.kemiri.features.notifications.removeProjectConversations
import io.github.mitzacoder.kemiri.features.notifications.removePushConversation
import io.github.mitzacoder.kemiri.features.projects.clearProjectMemory
import io.github.mitzacoder.kemiri.features.projects.clearProjectPreferences
import io.github.mitzacoder.kemiri.data.GoneProjects
import io.github.mitzacoder.kemiri.data.HarnessFeature
import io.github.mitzacoder.kemiri.data.supports
import io.github.mitzacoder.kemiri.features.coordinators.forgetCoordinatorPreferences
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.protocol.ThreadsDeletionEvent
import io.github.mitzacoder.kemiri.protocol.NotificationPayload
import io.github.mitzacoder.kemiri.data.DraftCache
import io.github.mitzacoder.kemiri.features.notifications.PushActionBinding

class HarnessApplication : Application() {
    private val authStore by lazy { DeviceAuthStore(this) }
    private val authControllers = java.util.concurrent.ConcurrentHashMap<String, DeviceAuth>()
    private val repositoryDelegate = lazy { HarnessRepository(DeviceStore(this), authStore, ::deviceAuthFor, ::forgetDeletedCoordinator, ::forgetGoneProjects) }
    val repository by repositoryDelegate

    private suspend fun forgetDeletedCoordinator(backend: String, event: ThreadsDeletionEvent) {
        for (id in event.threadIds) {
            forgetCoordinatorPreferences(this, Destination.Chat(backend, event.projectId, id))
            DraftCache.of(this).forget("$backend|${event.projectId}|$id")
        }
        fun matches(card: NotificationPayload) = card.backendKey == backend && card.projectId == event.projectId &&
            (card.threadId in event.threadIds || card.coordinatorId in event.threadIds)
        notificationsIfStarted?.forgetCoordinatorAlerts(backend, event)
        cancelPushCards(this) { card, _ -> matches(card) }
        pendingPushActions.forgetMatching(::matches)
        removePushConversation(this, backend, event.projectId, event.threadId)
    }

    private suspend fun forgetGoneProjects(gone: GoneProjects) {
        // First what can still be seen or tapped.
        notificationsIfStarted?.forgetProjectAlerts(gone)
        cancelPushCards(this) { card, _ -> gone.matches(card.backendKey, card.projectId) }
        pendingPushActions.forgetMatching { gone.matches(it.backendKey, it.projectId) }
        removeProjectConversations(this, gone)
        DraftCache.of(this).forgetProjects(gone)
        clearProjectPreferences(this, gone)
        clearProjectMemory(this, gone)
        repository.session(gone.backendKey)?.takeIf { it.client.supports(HarnessFeature.TERMINAL) }?.terminals(this)?.forgetEndedSessions()
    }

    internal fun deviceAuthFor(origin: String): DeviceAuth = authControllers.computeIfAbsent(origin) {
        DeviceAuth(it, authStore, beforeSignOut = { if (repositoryDelegate.isInitialized()) repository.notificationCleanup(it) })
    }

    internal fun notificationClient(backendKey: String) =
        if (repositoryDelegate.isInitialized()) repository.session(backendKey)?.client else null
    internal val pendingPushActions by lazy { PendingPushActions(this) }

    internal suspend fun notificationActionBinding(backendKey: String): PushActionBinding? {
        if (DeviceStore(this).load().backends.none { it.key == backendKey }) return null
        val saved = authStore.read(backendKey) ?: return null
        if (saved.sessionToken == null || saved.signedOut != null) return null
        return PushActionBinding(saved.backendId ?: return null, saved.sessionId ?: return null)
    }
    /** Started by the activity (or a token change), not by every push: a push alone must not open every backend's socket. */
    val notifications by lazy {
        NotificationCenter(repository, FirebasePush, "${Build.MODEL} · Android app", relay = { relayNotifications }, context = this)
            .also { started = it }
    }
    /** A wrapper only; Firebase Auth itself is never created until notification opt-in. */
    val relayAccount by lazy { io.github.mitzacoder.kemiri.features.notifications.relay.FirebaseRelayAccount(this) }
    /** One-time email URL in memory only, never saved in the activity bundle or logs. */
    var relayEmailLink by androidx.compose.runtime.mutableStateOf<String?>(null)
    /** Lazy receive plumbing; opening it does not open backend sockets or relay storage while relay is off. */
    val relayNotifications by lazy {
        io.github.mitzacoder.kemiri.features.notifications.relay.androidRelayNotifications(this, { relayAccount },
            { key -> repository.session(key)?.client?.let {
                io.github.mitzacoder.kemiri.features.notifications.relay.HarnessRelayBackendRpc(it)
            } }, accountRestored = {
                repository.setNotifications {
                    if (it.enabled && it.relayRecoveryRequired) it.copy(relayEnabled = true, relayRecoveryRequired = false) else it
                }
            }) {
            repository.setNotifications {
                if (it.relayEnabled) it.copy(relayEnabled = false, relayRecoveryRequired = true) else it
            }
            if (repository.settings.value.notifications.relayRecoveryRequired) {
                io.github.mitzacoder.kemiri.features.notifications.showRelayRecovery(this, true)
            }
        }
    }
    @Volatile private var started: NotificationCenter? = null
    val notificationsIfStarted: NotificationCenter? get() = started

    override fun onCreate() {
        super.onCreate()
        FirebasePush.initialize(this)
        // Starts reading the chats' saved drafts, so the first chat opened restores its draft at once.
        io.github.mitzacoder.kemiri.data.DraftCache.of(this)
        ensureNotificationChannels(this)
        // Recover a waiting action after process death without opening a socket just for a push receipt.
        pendingPushActions.startRecovery()
        // Developer and private builds look for a newer build of themselves; the public build's seam is empty.
        io.github.mitzacoder.kemiri.update.AppUpdateSeam.start(this)
    }
}
