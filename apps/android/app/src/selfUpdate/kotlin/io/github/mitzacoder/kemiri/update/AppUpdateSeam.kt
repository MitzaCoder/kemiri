package io.github.mitzacoder.kemiri.update

import android.app.Application
import androidx.compose.runtime.Composable
import io.github.mitzacoder.kemiri.HarnessApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/**
 * What the shared app code calls. This file, and the rest of `update/`, exist only in the developer and private
 * builds; `src/publicRelease` holds the same object with nothing in it, so the public APK has no update code,
 * no install permission and no receiver.
 */
object AppUpdateSeam {
    @Volatile internal var updater: AppUpdater? = null

    fun start(app: Application) {
        val updater = AppUpdater(app as HarnessApplication, CoroutineScope(SupervisorJob() + Dispatchers.Default))
        this.updater = updater
        updater.started()
    }
    fun visible(visible: Boolean) { updater?.setVisible(visible) }

    /** The calm in-app notice: "Updated to …", "Update ready", or the one question about permission. */
    @Composable fun Notice() { updater?.let { AppUpdateNotice(it) } }

    /** A group for Settings → About. */
    @Composable fun SettingsGroup() { updater?.let { AppUpdateSettings(it) } }
}
