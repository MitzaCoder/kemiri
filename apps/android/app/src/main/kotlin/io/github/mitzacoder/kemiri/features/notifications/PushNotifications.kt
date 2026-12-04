package io.github.mitzacoder.kemiri.features.notifications

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.service.notification.StatusBarNotification
import androidx.annotation.ChecksSdkIntAtLeast
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import io.github.mitzacoder.kemiri.HarnessApplication
import io.github.mitzacoder.kemiri.MainActivity
import io.github.mitzacoder.kemiri.R
import io.github.mitzacoder.kemiri.data.DeviceStore
import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.protocol.MAIN_THREAD_ID
import io.github.mitzacoder.kemiri.protocol.NotificationPayload
import io.github.mitzacoder.kemiri.protocol.NotificationPayloadResolvedItem
import java.time.Duration
import java.time.Instant

/** The intent a notification tap sends to [MainActivity], with the payload it should open. */
const val ACTION_OPEN_NOTIFICATION = io.github.mitzacoder.kemiri.BuildConfig.NOTIFICATION_INTENT_PREFIX + ".OPEN_NOTIFICATION"
const val EXTRA_NOTIFICATION_PAYLOAD = io.github.mitzacoder.kemiri.BuildConfig.NOTIFICATION_INTENT_PREFIX + ".NOTIFICATION_PAYLOAD"

private const val EXTRA_PUSH_IDENTITY = "kemiri.pushIdentity"
private const val EXTRA_PUSH_HAS_DETAILS = "kemiri.pushHasDetails"
private const val EXTRA_BADGE_BASE_SUBTEXT = "kemiri.badgeBaseSubtext"
private val pushCardsLock = Any()
private val finishedWorkLifetime = Duration.ofDays(1)

/** Android 13 asks for POST_NOTIFICATIONS; before it, only the app's notification switch in system settings counts. */
@get:ChecksSdkIntAtLeast(api = Build.VERSION_CODES.TIRAMISU)
val needsNotificationPermission get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU

fun canPostNotifications(context: Context): Boolean =
    (!needsNotificationPermission || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
        NotificationManagerCompat.from(context).areNotificationsEnabled()

internal fun notificationTime(at: String): Instant? = runCatching { Instant.parse(at) }.getOrNull()

internal fun finishedWorkTimeout(payload: NotificationPayload, now: Instant): Long? =
    finishedWorkLifetime.takeIf { notificationAttention(payload.kind) == NotificationAttention.FinishedWork }
        ?.let { lifetime -> Duration.between(now, (notificationTime(payload.at) ?: now).plus(lifetime)).toMillis() }

internal fun pushTimeout(payload: NotificationPayload, now: Instant): Long? =
    payload.expiresAt?.let(::notificationTime)?.let { Duration.between(now, it).toMillis() } ?: finishedWorkTimeout(payload, now)

/** A task view is not a chat read. Neither one is enough to mark an individual question seen. */
internal fun AppPresence.handlesPush(payload: NotificationPayload): Boolean {
    if (!visible || backendKey != payload.backendKey || projectId != payload.projectId || projectId == null) return false
    return when (payload.kind) {
        "task_review", "task_steps" -> taskId != null && taskId == payload.taskId
        "reply", "work_finished", "thread_finished" -> coordinatorId == (payload.coordinatorId ?: payload.threadId ?: MAIN_THREAD_ID)
        else -> false
    }
}

private fun NotificationPayload.routingIdentity() = copy(title = hiddenNotificationTitle(this), body = "", message = null,
    projectName = null, computerName = null, coordinatorName = null, taskTitle = null, proofArtifactId = null, question = question?.copy(choices = null))

internal fun notificationOpenIntent(context: Context, identity: String, payload: NotificationPayload) =
    Intent(context, MainActivity::class.java)
        .setAction(ACTION_OPEN_NOTIFICATION)
        // Extras do not identify PendingIntents. Two computers may use the same tag for different cards.
        .setData(Uri.Builder().scheme("kemiri-notification").appendPath(identity).build())
        .putExtra(EXTRA_NOTIFICATION_PAYLOAD, wireJson.encodeToString(NotificationPayload.serializer(), payload.routingIdentity()))
        .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)

internal fun notificationTap(context: Context, identity: String, payload: NotificationPayload): PendingIntent =
    PendingIntent.getActivity(context, 0, notificationOpenIntent(context, identity, payload), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

private fun publicNotification(context: Context, channel: String, icon: Int, title: String, time: Long) =
    NotificationCompat.Builder(context, channel).setSmallIcon(icon).setContentTitle(title)
        .setWhen(time).setShowWhen(true).build()

/** Direct FCM, relay and the debug receiver share this presentation. Reading preferences does not open sockets. */
suspend fun showPushNotification(context: Context, payload: NotificationPayload, restoringTag: String? = null): Boolean {
    if (payload.kind == "resolved") {
        val targets = validResolvedTargets(payload) ?: return false
        val configured = DeviceStore(context).load().backends.map { it.key }.toSet()
        synchronized(pushCardsLock) {
            saveResolvedTargets(context, payload.backendKey, targets, System.currentTimeMillis())
            cancelPushCards(context) { card, _ -> targets.any { matchesResolvedTarget(payload.backendKey, it, card) } }
            applyPushBadgeSnapshot(context, payload, configured)
        }
        return false // A clear is never presented, even if Android grants permission.
    }
    if (!canPostNotifications(context)) return false
    val manager = context.getSystemService(NotificationManager::class.java) ?: return false
    val attention = notificationAttention(payload.kind)
    val channel = attention.channelId
    if (manager.getNotificationChannel(channel)?.importance == NotificationManager.IMPORTANCE_NONE) return false
    val app = context.applicationContext as? HarnessApplication
    val center = app?.notificationsIfStarted
    val silent = restoringTag != null || center?.silentPush(payload) == true
    val stored = DeviceStore(context).load()
    val backend = resolveBackend(payload.backendKey, stored.backends)
    val backendName = backend?.name ?: payload.computerName
    val projectName = payload.projectName ?: center?.notificationProjectName(payload) ?: legacyNotificationProjectName(payload)
    val showPicture = stored.inAppAlerts.showMessageText && payload.kind == "task_review" && payload.proofArtifactId != null &&
        !pushWasResolved(context, payload, System.currentTimeMillis()) && center?.presence?.value?.handlesPush(payload) != true
    val picture = if (showPicture && app != null && backend != null && backend.key == payload.backendKey) ReviewPictures.load(app, backend, payload) else null
    val showDetails = stored.inAppAlerts.showMessageText && (picture == null || DeviceStore(context).load().inAppAlerts.showMessageText)
    val now = Instant.now()
    val time = (notificationTime(payload.at) ?: now).toEpochMilli()
    val timeout = pushTimeout(payload, now)
    if (timeout != null && timeout <= 0) return false
    val sharedLimit = sharedLimitCard(payload)
    val cardTag = sharedLimit?.tag ?: "${payload.backendKey}|${payload.tag}"
    val conversation = if (showDetails) pushConversation(payload, projectName) else null
    val projectGroup = payload.projectId?.takeIf { conversation == null }?.let { "project|${payload.backendKey}|$it" }
    val icon = notificationIcon(payload.kind)
    return synchronized(pushCardsLock) {
        if (pushWasResolved(context, payload, now.toEpochMilli()) || center?.presence?.value?.handlesPush(payload) == true) return@synchronized false
        val configured = stored.backends.map { it.key }.toSet()
        val number = applyPushBadgeSnapshot(context, payload, configured)
        val badgeNumber = number.takeIf { attention.hasNeedsYouNumber() }
        val previous = manager.activeNotifications.firstOrNull { it.tag == cardTag }?.notification
        if (restoringTag != null && (restoringTag != cardTag || previous != null)) return@synchronized false
        val previousRoute = previous?.routingIdentity()
        val previousComputers = sharedLimit?.previousComputers(previous).orEmpty()
        if (sharedLimit != null) {
            // A swiped-away limit stays gone. A second source updates the visible card without sounding again.
            if (payload.backendKey in previousComputers || (previous == null && sharedLimit.announced(context, now))) return@synchronized false
        } else if (previousRoute != null && (payload.key != null && payload.key == previousRoute.key ||
                notificationTime(previousRoute.at)?.isAfter(Instant.ofEpochMilli(time)) == true)) return@synchronized false
        val computers = if (sharedLimit != null) previousComputers + (payload.backendKey to backendName.orEmpty()) else emptyMap()
        val text = pushNotificationText(payload, projectName, backendName, showDetails, computers.values.filter { it.isNotBlank() })
        val route = if (sharedLimit != null) previousRoute ?: payload else payload
        val tap = notificationTap(context, cardTag, route)
        val notification = NotificationCompat.Builder(context, channel)
            .setSmallIcon(icon)
            .setContentTitle(text.title)
            .setContentText(text.body)
            .setSubText(text.context)
            .apply {
                if (projectGroup != null) setGroup(projectGroup).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
                if (timeout != null) setTimeoutAfter(timeout)
                if (conversation != null) showConversation(context, conversation, payload, text, time, previous)
                else {
                    if (showDetails && picture != null) setStyle(NotificationCompat.BigPictureStyle().bigPicture(picture).setSummaryText(text.body))
                    else setStyle(NotificationCompat.BigTextStyle().bigText(text.body))
                    if (showDetails) notificationBadge(context, payload.kind, projectName, payload.projectId)?.let { setLargeIcon(it) }
                }
                extras.putString(EXTRA_PUSH_IDENTITY, wireJson.encodeToString(NotificationPayload.serializer(), route.routingIdentity()))
                extras.putBoolean(EXTRA_PUSH_HAS_DETAILS, showDetails)
                sharedLimit?.saveComputers(this, computers, showDetails)
                if (showDetails) addPushActions(context, payload, tap)
                if (attention.hasNeedsYouNumber()) {
                    val base = conversation?.projectName ?: text.context
                    extras.putString(EXTRA_BADGE_BASE_SUBTEXT, base)
                    badgeNumber?.let { setNumber(it) }
                    if (showDetails) setSubText(needsYouSubtext(base, badgeNumber))
                }
            }
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicNotification(context, channel, icon, hiddenNotificationTitle(payload), time))
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setSilent(silent || attention == NotificationAttention.QuietUpdates)
            .setOnlyAlertOnce(sharedLimit != null && previous != null)
            .setAllowSystemGeneratedContextualActions(false)
            .setWhen(time)
            .setShowWhen(true)
            .setCategory(if (attention == NotificationAttention.Problems) NotificationCompat.CATEGORY_ERROR else NotificationCompat.CATEGORY_MESSAGE)
            .build()
        try {
            manager.notify(cardTag, 0, notification)
            sharedLimit?.remember(context, now)
            if (projectGroup != null) {
                val title = projectName?.takeIf { showDetails } ?: "Project updates"
                val projectTap = payload.copy(kind = "work_finished", threadId = null, workerId = null, scheduleId = null,
                    taskId = null, coordinatorId = null, entryId = null, answerId = null, artifactId = null, question = null)
                val summary = NotificationCompat.Builder(context, channel)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setSubText(title)
                    .setContentTitle(title)
                    .setContentIntent(notificationTap(context, projectGroup, projectTap))
                    .setGroup(projectGroup).setGroupSummary(true).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
                    .setSilent(true).setOnlyAlertOnce(true)
                    .apply {
                        if (attention.hasNeedsYouNumber()) {
                            badgeNumber?.let { setNumber(it) }
                            extras.putString(EXTRA_BADGE_BASE_SUBTEXT, title)
                            extras.putBoolean(EXTRA_PUSH_HAS_DETAILS, showDetails)
                            if (showDetails) setSubText(needsYouSubtext(title, badgeNumber))
                        }
                    }
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPublicVersion(publicNotification(context, channel, R.drawable.ic_notification, "Project updates", time))
                    .setWhen(time).setShowWhen(true).build()
                manager.notify(projectGroup, 0, summary)
            }
            true
        } catch (_: SecurityException) {
            false
        }
    }
}

/** Keep the number current on cards already in Android's shade without making them alert again. */
private fun refreshNeedsYouNumbers(context: Context, total: Int?) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    val number = total ?: 0
    for (card in manager.activeNotifications) {
        val notification = card.notification
        val channel = NotificationAttention.entries.firstOrNull { it.channelId == notification.channelId } ?: continue
        if (!channel.hasNeedsYouNumber() || notification.number == number) continue
        notification.number = number
        notification.flags = notification.flags or Notification.FLAG_ONLY_ALERT_ONCE
        if (notification.extras.getBoolean(EXTRA_PUSH_HAS_DETAILS)) {
            val base = if (notification.extras.containsKey(EXTRA_BADGE_BASE_SUBTEXT)) notification.extras.getString(EXTRA_BADGE_BASE_SUBTEXT)
                else notification.extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString().also { notification.extras.putString(EXTRA_BADGE_BASE_SUBTEXT, it) }
            notification.extras.putCharSequence(Notification.EXTRA_SUB_TEXT, needsYouSubtext(base, total))
        }
        try { manager.notify(card.tag, card.id, notification) } catch (_: SecurityException) { }
    }
}

private fun applyPushBadgeSnapshot(context: Context, payload: NotificationPayload, configured: Set<String>): Int? {
    val store = NeedsYouBadgeStore(context)
    if (payload.backendKey in configured) {
        // A foreground catalogue is authoritative. Android can freeze its socket in the background;
        // a data push then carries the newer server snapshot even if the client still says Ready.
        val center = (context.applicationContext as? HarnessApplication)?.notificationsIfStarted
        val live = center?.liveNeedsYouCount(payload.backendKey)
        if (live != null && (center.presence.value.visible || payload.needsYouTotal == null || payload.needsYouAt == null)) {
            store.updateFromProjects(payload.backendKey, live)
        } else {
            val previous = store.read(payload.backendKey)
            val snapshot = store.updateFromPush(payload)
            if (snapshot != previous && snapshot?.count == 0L) cancelPushCards(context) { card, _ -> card.clearedByZeroNeedsYou(payload.backendKey, 0L) }
        }
    }
    return store.total(configured).also { refreshNeedsYouNumbers(context, it) }
}

internal fun reconcileNeedsYouProjects(context: Context?, backendKey: String, count: Long, configured: Set<String>) {
    if (context == null || backendKey !in configured) return
    synchronized(pushCardsLock) {
        val store = NeedsYouBadgeStore(context)
        store.updateFromProjects(backendKey, count)
        if (count == 0L) cancelPushCards(context) { card, _ -> card.clearedByZeroNeedsYou(backendKey, count) }
        refreshNeedsYouNumbers(context, store.total(configured))
    }
}

internal fun forgetNeedsYouBackend(context: Context?, backendKey: String, configured: Set<String>) {
    if (context == null) return
    synchronized(pushCardsLock) {
        val store = NeedsYouBadgeStore(context)
        store.remove(backendKey)
        refreshNeedsYouNumbers(context, store.total(configured - backendKey))
    }
}

/** Live and replayed resolutions share the push lock and durable exact receipts with quiet FCM clears. */
internal fun clearAlertPushCards(context: Context?, backendKey: String, targets: List<NotificationPayloadResolvedItem>, cutoffs: Map<String, Instant>) {
    if (context == null || (targets.isEmpty() && cutoffs.isEmpty())) return
    synchronized(pushCardsLock) {
        val receipts = targets.toMutableList()
        cancelPushCards(context) { card, _ ->
            matchesAlertResolution(backendKey, targets, cutoffs, card).also { matched ->
                if (matched && card.backendKey == backendKey) receipts.add(NotificationPayloadResolvedItem(card.tag, card.at, card.key))
            }
        }
        if (receipts.isNotEmpty()) saveResolvedTargets(context, backendKey, receipts.distinct(), System.currentTimeMillis())
    }
}

/** Don’t clear a replacement card that arrived while the action was being staged. */
internal fun cancelPushActionCard(context: Context, token: String, source: PushActionSource): Boolean = synchronized(pushCardsLock) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return@synchronized false
    if (findPushActionSource(manager, token) != source) return@synchronized false
    val payload = source.payload
    cancelPushCards(context) { card, _ ->
        card.backendKey == payload.backendKey && card.tag == payload.tag && card.key == payload.key && card.at == payload.at
    }
    true
}

/** Recover card identities from Android, including after a process restart. Prune summaries emptied by the app. */
internal fun cancelPushCards(context: Context?, matches: (NotificationPayload, Boolean) -> Boolean) {
    val manager = context?.getSystemService(NotificationManager::class.java) ?: return
    synchronized(pushCardsLock) {
        val cards = manager.activeNotifications
        val removed = cards.filter { card ->
            val notification = card.notification
            val identity = notification.routingIdentity()
            identity != null && matches(identity, notification.extras.getBoolean(EXTRA_PUSH_HAS_DETAILS))
        }.toSet()
        removed.forEach { manager.cancel(it.tag, it.id) }
        val emptiedGroups = removed.mapNotNull { it.notification.group }.toSet() -
            cards.filter { it !in removed && !it.isGroupSummary() }.mapNotNull { it.notification.group }.toSet()
        cards.filter { it.isGroupSummary() && it.notification.group in emptiedGroups }.forEach { manager.cancel(it.tag, it.id) }
    }
}

private fun StatusBarNotification.isGroupSummary() = (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0

private fun Notification.routingIdentity(): NotificationPayload? = extras.getString(EXTRA_PUSH_IDENTITY)?.let { raw ->
    runCatching { wireJson.decodeFromString(NotificationPayload.serializer(), raw) }.getOrNull()
}
