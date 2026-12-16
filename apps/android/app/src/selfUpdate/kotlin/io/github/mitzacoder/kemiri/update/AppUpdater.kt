package io.github.mitzacoder.kemiri.update

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import io.github.mitzacoder.kemiri.BuildConfig
import io.github.mitzacoder.kemiri.HarnessApplication
import io.github.mitzacoder.kemiri.data.BackendSession
import io.github.mitzacoder.kemiri.data.ConnectionStatus
import io.github.mitzacoder.kemiri.data.supports
import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import okhttp3.OkHttpClient
import okhttp3.Request

const val PHONE_UPDATES_FEATURE = "phone-updates"
private const val CHECK_EVERY_MS = 30 * 60_000L
private const val AFTER_RECONNECT_MS = 4_000L

sealed interface UpdateState {
    data object Idle : UpdateState
    data object Checking : UpdateState
    data object UpToDate : UpdateState
    /** Found, not downloaded: automatic install is off. */
    data class Found(val offer: UpdateOffer) : UpdateState
    data class Downloading(val offer: UpdateOffer, val done: Long) : UpdateState
    /** Downloaded and verified, waiting for the app to be left (or for a tap). */
    data class Ready(val offer: UpdateOffer) : UpdateState
    data class NeedsPermission(val offer: UpdateOffer) : UpdateState
    data class Installing(val offer: UpdateOffer) : UpdateState
    /** The system wants one tap to confirm. */
    data class NeedsConfirmation(val offer: UpdateOffer) : UpdateState
    data class Failed(val message: String) : UpdateState
}

/**
 * Keeps this app current from the backend it is paired with. Everything it installs was offered by a signed-in
 * backend, matched its checksum and carries the installed app's own signing certificate; the system checks the
 * certificate again when it installs.
 */
internal class AppUpdater(private val app: HarnessApplication, private val scope: CoroutineScope) {
    private val context: Context = app
    private val store = UpdateStore(app)
    private val http = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).build()
    private val mutex = Mutex()
    private val mutableState = MutableStateFlow<UpdateState>(UpdateState.Idle)
    val state: StateFlow<UpdateState> = mutableState.asStateFlow()
    private val mutableAutomatic = MutableStateFlow(store.automatic)
    val automatic: StateFlow<Boolean> = mutableAutomatic.asStateFlow()
    private val mutableNotice = MutableStateFlow<String?>(null)
    /** "Updated to …", once, from the build that was just installed. */
    val notice: StateFlow<String?> = mutableNotice.asStateFlow()
    @Volatile private var visible = false
    @Volatile private var leftAt = SystemClock.elapsedRealtime()
    /** The system's own "install this?" screen for the session in flight; kept so a tap can open it later. */
    @Volatile private var pendingConfirmation: Intent? = null
    private var installTimer: Job? = null
    private var watching: Job? = null

    private val updateDirectory get() = File(context.cacheDir, "app-updates")

    /** Called when the process starts: the new build reports what it became. */
    fun started() {
        // Nothing of an earlier run can still be installing.
        runCatching { context.packageManager.packageInstaller.mySessions.forEach { context.packageManager.packageInstaller.abandonSession(it.sessionId) } }
        val pending = store.installing()
        if (pending != null) {
            updatedNotice(pending.first, pending.second, BuildConfig.BUILD_COMMIT)?.let { mutableNotice.value = it }
            store.forgetInstalling()
        }
        // A finished install leaves nothing behind that would be reused.
        runCatching { updateDirectory.listFiles()?.forEach { if (it.name.endsWith(".apk")) it.delete() } }
    }

    fun dismissNotice() { mutableNotice.value = null }

    fun setAutomatic(on: Boolean) {
        store.automatic = on
        mutableAutomatic.value = on
        if (on) scope.launch { when (val s = state.value) { is UpdateState.Found -> checkNow(false); is UpdateState.Ready -> scheduleInstall(); else -> Unit } }
    }

    fun setVisible(now: Boolean) {
        visible = now
        if (now) {
            installTimer?.cancel()
            startWatching()
            // Back from the system's permission page: carry on where the update stopped.
            scope.launch { if (state.value is UpdateState.NeedsPermission) resumeAfterPermission() else checkNow(false) }
        } else {
            leftAt = SystemClock.elapsedRealtime()
            scheduleInstall()
        }
    }

    /** One check at start-up and resume, one when a backend reconnects (which is how a finished deploy shows), then a gentle poll. */
    private fun startWatching() {
        if (watching?.isActive == true) return
        watching = scope.launch {
            launch {
                app.repository.sessions.flatMapLatest { sessions ->
                    if (sessions.isEmpty()) flowOf(emptyList()) else combine(sessions.map { s -> s.client.state.map { s.config.key to it.generation } }) { it.toList() }
                }.distinctUntilChanged().collect { delay(AFTER_RECONNECT_MS); checkNow(false) }
            }
            while (true) { delay(CHECK_EVERY_MS); checkNow(false) }
        }
    }

    private fun installedBuild(): InstalledBuild? {
        val info = installedInfo() ?: return null
        return InstalledBuild(context.packageName, info.longVersionCode, BuildConfig.BUILD_TIME, BuildConfig.BUILD_COMMIT, signers(info))
    }

    @Suppress("DEPRECATION")
    private fun installedInfo(): PackageInfo? = runCatching {
        if (Build.VERSION.SDK_INT >= 33) context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()))
        else context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
    }.getOrNull()

    private fun signers(info: PackageInfo): Set<String> =
        info.signingInfo?.apkContentsSigners?.map { hex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray())) }?.toSet().orEmpty()

    @Suppress("DEPRECATION")
    private fun archiveFacts(file: File): ArchiveFacts? {
        val info = runCatching {
            if (Build.VERSION.SDK_INT >= 33) context.packageManager.getPackageArchiveInfo(file.path, PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()))
            else context.packageManager.getPackageArchiveInfo(file.path, PackageManager.GET_SIGNING_CERTIFICATES)
        }.getOrNull() ?: return null
        return ArchiveFacts(info.packageName ?: return null, info.longVersionCode, signers(info))
    }

    /** Looks for an update on every connected backend that offers them and follows the newest. [manual] also reports "up to date". */
    suspend fun checkNow(manual: Boolean, thenInstall: Boolean = false) {
        if (!mutex.tryLock()) return
        try {
            val busy = state.value
            if (busy is UpdateState.Installing || busy is UpdateState.NeedsConfirmation) return
            val installed = installedBuild() ?: return mutableState.run { value = UpdateState.Failed("This app cannot read its own signature") }
            if (manual || busy is UpdateState.Idle || busy is UpdateState.UpToDate || busy is UpdateState.Failed) mutableState.value = UpdateState.Checking
            var best: Pair<BackendSession, UpdateOffer>? = null
            var refused: String? = null
            for (session in app.repository.sessions.value) {
                if (session.client.state.value.status != ConnectionStatus.Ready || !session.client.supports(PHONE_UPDATES_FEATURE)) continue
                val offer = runCatching { fetchOffer(session) }.getOrNull() ?: continue
                when (val verdict = judgeOffer(installed, offer)) {
                    OfferVerdict.Newer -> if (best == null || offer.builtAt > best.second.builtAt) best = session to offer
                    OfferVerdict.Current -> Unit
                    is OfferVerdict.Refused -> refused = verdict.reason
                }
            }
            store.lastCheckedAt = System.currentTimeMillis()
            val found = best
            if (found == null) {
                mutableState.value = if (refused != null && manual) UpdateState.Failed("$refused. Nothing was installed.") else UpdateState.UpToDate
                return
            }
            val (session, offer) = found
            val again = state.value
            if (again is UpdateState.Ready && again.offer.sha256 == offer.sha256) { scheduleInstall(); return }
            if (!store.automatic && !manual) { mutableState.value = UpdateState.Found(offer); return }
            download(session, offer, installed, thenInstall)
        } finally { mutex.unlock() }
    }

    private suspend fun fetchOffer(session: BackendSession): UpdateOffer? = withContext(Dispatchers.IO) {
        val token = session.client.deviceAuth?.prepare()
        val request = Request.Builder().url(session.config.url + "/phone-update").header("Cache-Control", "no-store")
            .apply { if (token != null) header("Authorization", "Bearer $token") }.build()
        http.newCall(request).execute().use { if (it.isSuccessful) parseOffer(it.body.string()) else null }
    }

    private suspend fun download(session: BackendSession, offer: UpdateOffer, installed: InstalledBuild, thenInstall: Boolean) {
        mutableState.value = UpdateState.Downloading(offer, 0)
        try {
            withContext(Dispatchers.IO) { fetchApk(session, offer, installed) }
            if (!context.packageManager.canRequestPackageInstalls()) { mutableState.value = UpdateState.NeedsPermission(offer); return }
            mutableState.value = UpdateState.Ready(offer)
            // The install waits for the mutex this check still holds.
            if (thenInstall) scope.launch { install() } else scheduleInstall()
        } catch (e: CancellationException) { throw e
        } catch (e: Exception) {
            mutableState.value = UpdateState.Failed(e.message?.take(160) ?: "The update could not be downloaded")
        }
    }

    /** Resumes a partial file of the same checksum, verifies everything, and leaves `<sha256>.apk`. */
    private suspend fun fetchApk(session: BackendSession, offer: UpdateOffer, installed: InstalledBuild): File? {
        val directory = updateDirectory.apply { mkdirs() }
        directory.listFiles()?.forEach { if (!it.name.startsWith(offer.sha256)) it.delete() }
        val done = File(directory, "${offer.sha256}.apk")
        val part = File(directory, "${offer.sha256}.part")
        if (!done.isFile) {
            val have = if (part.isFile && part.length() < offer.size) part.length() else 0L.also { part.delete() }
            val token = session.client.deviceAuth?.prepare()
            val request = Request.Builder().url(session.config.url + offer.path).header("Cache-Control", "no-store")
                .apply { if (token != null) header("Authorization", "Bearer $token"); if (have > 0) header("Range", "bytes=$have-") }.build()
            http.newCall(request).execute().use { response ->
                if (response.code != 200 && response.code != 206) error("The computer would not send the update (${response.code})")
                val resumed = response.code == 206 && have > 0
                RandomAccessFile(part, "rw").use { out ->
                    if (resumed) out.seek(have) else out.setLength(0)
                    var written = if (resumed) have else 0L
                    val buffer = ByteArray(64 * 1024)
                    val stream = response.body.byteStream()
                    while (true) {
                        val n = stream.read(buffer)
                        if (n < 0) break
                        written += n
                        if (written > offer.size) { part.delete(); error("The download is larger than offered") }
                        out.write(buffer, 0, n)
                        mutableState.value = UpdateState.Downloading(offer, written)
                    }
                }
            }
            if (part.length() != offer.size) error("The download was cut short. It will resume.")
            if (!part.renameTo(done)) error("The download could not be saved")
        }
        val reason = judgeDownload(installed, offer, sha256(done), done.length(), archiveFacts(done))
        if (reason != null) { done.delete(); part.delete(); error(reason) }
        return done
    }

    private fun scheduleInstall() {
        installTimer?.cancel()
        if (!store.automatic || visible || state.value !is UpdateState.Ready) return
        installTimer = scope.launch {
            val wait = INSTALL_AFTER_LEAVING_MS - (SystemClock.elapsedRealtime() - leftAt)
            if (wait > 0) delay(wait)
            if (shouldInstallNow(store.automatic, visible, SystemClock.elapsedRealtime() - leftAt)) install()
        }
    }

    /** The tap on "Install now". */
    fun installNow() { scope.launch { if (state.value is UpdateState.Found) checkNow(manual = true, thenInstall = true) else install() } }

    /** Back from Android's page: the update that was waiting for the permission carries on. */
    private suspend fun resumeAfterPermission() {
        val s = state.value as? UpdateState.NeedsPermission ?: return
        if (context.packageManager.canRequestPackageInstalls()) { mutableState.value = UpdateState.Ready(s.offer); scheduleInstall() }
    }

    private suspend fun install() = mutex.withLock {
        val ready = state.value as? UpdateState.Ready ?: return@withLock
        val offer = ready.offer
        if (!context.packageManager.canRequestPackageInstalls()) {
            mutableState.value = UpdateState.NeedsPermission(offer)
            return@withLock
        }
        val installed = installedBuild() ?: return@withLock
        val file = File(updateDirectory, "${offer.sha256}.apk")
        try {
            withContext(Dispatchers.IO) {
                // Verified again from the bytes about to be installed, not from the earlier check.
                judgeDownload(installed, offer, sha256(file), file.length(), archiveFacts(file))?.let { error(it) }
                mutableState.value = UpdateState.Installing(offer)
                store.rememberInstalling(offer)
                val installer = context.packageManager.packageInstaller
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                    setAppPackageName(offer.packageName)
                    setSize(file.length())
                    setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
                val id = installer.createSession(params)
                installer.openSession(id).use { session ->
                    file.inputStream().use { input -> session.openWrite("base.apk", 0, file.length()).use { out -> input.copyTo(out); session.fsync(out) } }
                    val callback = Intent(context, UpdateInstallReceiver::class.java).setPackage(context.packageName)
                    val pending = PendingIntent.getBroadcast(context, id, callback, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
                    session.commit(pending.intentSender)
                }
            }
        } catch (e: CancellationException) { throw e
        } catch (e: Exception) {
            store.forgetInstalling()
            mutableState.value = UpdateState.Failed(e.message?.take(160) ?: "The update could not be installed")
        }
    }

    /** The system's answer to the install session. */
    fun installResult(status: Int, message: String?, confirm: Intent?) {
        val offer = (state.value as? UpdateState.Installing)?.offer ?: (state.value as? UpdateState.NeedsConfirmation)?.offer
        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                if (offer == null || confirm == null) return
                pendingConfirmation = confirm
                mutableState.value = UpdateState.NeedsConfirmation(offer)
                // Open at once only when the person is here and asked for the install; otherwise a quiet notification.
                UpdateNotifications.confirmInstall(context, confirm, visible && !store.automatic)
            }
            PackageInstaller.STATUS_SUCCESS -> { pendingConfirmation = null; mutableState.value = UpdateState.Idle }
            else -> {
                pendingConfirmation = null
                store.forgetInstalling()
                mutableState.value = UpdateState.Failed(message?.take(160) ?: "The update was not installed")
            }
        }
    }

    /** The tap on "Confirm install": opens Android's own confirmation, or starts the install again if it is gone. */
    fun confirmNow() {
        val intent = pendingConfirmation
        if (intent != null && runCatching { context.startActivity(Intent(intent).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
        val offer = (state.value as? UpdateState.NeedsConfirmation)?.offer ?: return
        runCatching { context.packageManager.packageInstaller.mySessions.forEach { context.packageManager.packageInstaller.abandonSession(it.sessionId) } }
        mutableState.value = UpdateState.Ready(offer)
        installNow()
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) { val n = input.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) }
        }
        return hex(digest.digest())
    }

    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
}
