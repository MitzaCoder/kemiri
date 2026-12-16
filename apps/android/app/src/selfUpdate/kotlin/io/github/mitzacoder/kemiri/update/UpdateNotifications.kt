package io.github.mitzacoder.kemiri.update

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import io.github.mitzacoder.kemiri.R

/** The one question Android may ask: confirm the install. Shown at once if the app is open, otherwise as a quiet notification. */
internal object UpdateNotifications {
    private const val CHANNEL = "app-updates"

    fun confirmInstall(context: Context, confirm: Intent, appVisible: Boolean) {
        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (appVisible) { runCatching { context.startActivity(confirm) }; return }
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "App updates", NotificationManager.IMPORTANCE_LOW))
        val tap = PendingIntent.getActivity(context, 0, confirm, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
        manager.notify(7031, android.app.Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Kemiri update ready").setContentText("Tap to finish installing").setContentIntent(tap).setAutoCancel(true).build())
    }
}
