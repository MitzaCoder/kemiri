package io.github.mitzacoder.kemiri.update

import android.content.Context
import io.github.mitzacoder.kemiri.BuildConfig

/** The few things self-update remembers. Private to this app, never synced or exported. */
internal class UpdateStore(context: Context) {
    private val prefs = context.getSharedPreferences("app-updates", Context.MODE_PRIVATE)

    /** Developer (debug) builds keep what a cable put there until the owner turns this on. */
    var automatic: Boolean
        get() = prefs.getBoolean("automatic", BuildConfig.BUILD_TYPE != "debug")
        set(value) { prefs.edit().putBoolean("automatic", value).apply() }

    /** Written just before handing the APK to the system, read by the new build when it first starts. */
    fun rememberInstalling(offer: UpdateOffer) {
        prefs.edit().putString("installing-commit", offer.commit).putString("installing-version", offer.versionName).commit()
    }
    fun installing(): Pair<String, String>? {
        val commit = prefs.getString("installing-commit", null) ?: return null
        val version = prefs.getString("installing-version", null) ?: return null
        return commit to version
    }
    fun forgetInstalling() { prefs.edit().remove("installing-commit").remove("installing-version").apply() }

    var lastCheckedAt: Long
        get() = prefs.getLong("checked-at", 0)
        set(value) { prefs.edit().putLong("checked-at", value).apply() }
}
