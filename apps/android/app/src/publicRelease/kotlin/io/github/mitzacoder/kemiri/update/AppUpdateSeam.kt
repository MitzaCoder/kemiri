package io.github.mitzacoder.kemiri.update

import android.app.Application
import androidx.compose.runtime.Composable

/** The public and Play builds never update themselves: no downloader, no installer, no permission, no receiver. */
object AppUpdateSeam {
    fun start(app: Application) = Unit
    fun visible(visible: Boolean) = Unit
    @Composable fun Notice() = Unit
    @Composable fun SettingsGroup() = Unit
}
