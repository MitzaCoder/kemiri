package io.github.mitzacoder.kemiri.features.notifications

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.app.NotificationCompat
import io.github.mitzacoder.kemiri.BuildConfig
import io.github.mitzacoder.kemiri.MainActivity
import io.github.mitzacoder.kemiri.R

/** Local only: the route needing attention cannot deliver its own warning. */
internal fun showRelayRecovery(context: Context, required: Boolean) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    val tag = "relay-recovery"
    if (!required) {
        manager.cancel(tag, 0)
        return
    }
    if (!canPostNotifications(context)) return
    val intent = Intent(context, MainActivity::class.java).apply {
        action = Intent.ACTION_VIEW
        data = Uri.parse("${BuildConfig.APP_ORIGIN}/settings/notifications")
    }
    val open = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
    val notice = NotificationCompat.Builder(context, NotificationAttention.Problems.channelId)
        .setSmallIcon(R.drawable.ic_push_problem).setContentTitle("Phone notifications paused")
        .setContentText("Tap to restore relay notifications in Kemiri.")
        .setContentIntent(open).setOnlyAlertOnce(true).setAutoCancel(true).build()
    try { manager.notify(tag, 0, notice) }
    catch (_: SecurityException) { /* Permission changed. Keep the in-app warning. */ }
}
