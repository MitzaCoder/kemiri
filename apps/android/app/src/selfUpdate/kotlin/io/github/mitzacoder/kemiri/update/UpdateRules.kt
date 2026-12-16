package io.github.mitzacoder.kemiri.update

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/**
 * The decisions behind self-update, with no Android types so they can be tested on the JVM. The phone refuses
 * anything these functions do not approve, whatever the backend says; the system's own signer check comes after.
 */

/** What a backend offers: `GET /phone-update` on a backend that advertises `phone-updates`. */
data class UpdateOffer(
    val commit: String,
    /** Commit time of the build in epoch seconds. */
    val builtAt: Long,
    val packageName: String,
    val versionCode: Long,
    val versionName: String,
    val size: Long,
    val sha256: String,
    val signerSha256: String,
    /** Same-origin path of the APK. */
    val path: String,
)

/** The running app. [builtAt] is 0 and [commit] empty for a build nobody stamped (a manual cable build). */
data class InstalledBuild(
    val packageName: String,
    val versionCode: Long,
    val builtAt: Long,
    val commit: String,
    /** SHA-256 of every signing certificate, lowercase hex. */
    val signers: Set<String>,
)

/** What the system reads from the downloaded file. */
data class ArchiveFacts(val packageName: String, val versionCode: Long, val signers: Set<String>)

sealed interface OfferVerdict {
    data object Newer : OfferVerdict
    data object Current : OfferVerdict
    data class Refused(val reason: String) : OfferVerdict
}

const val MAX_UPDATE_BYTES = 512L * 1024 * 1024
private val HEX64 = Regex("[0-9a-f]{64}")
private val COMMIT = Regex("[0-9a-f]{40,64}")
private val PACKAGE = Regex("[a-zA-Z0-9_.]+")
private val OFFER_PATH = Regex("/phone-update/[0-9a-f]{40,64}/app\\.apk")

/** Reads `{ "offer": null | {...} }`. Anything malformed, or pointing anywhere but the backend's own APK route, is no offer. */
fun parseOffer(body: String): UpdateOffer? = runCatching {
    val offer = Json.parseToJsonElement(body).jsonObject["offer"]
    if (offer == null || offer is JsonNull) return null
    val o = offer.jsonObject
    if (o["schemaVersion"]?.jsonPrimitive?.longOrNull != 1L) return null
    UpdateOffer(
        commit = o.text("commit"), builtAt = o.number("builtAt"), packageName = o.text("packageName"),
        versionCode = o.number("versionCode"), versionName = o.text("versionName"), size = o.number("size"),
        sha256 = o.text("sha256"), signerSha256 = o.text("signerSha256"), path = o.text("path"),
    ).takeIf {
        COMMIT.matches(it.commit) && it.builtAt > 0 && PACKAGE.matches(it.packageName) && it.versionCode > 0 &&
            it.versionName.isNotEmpty() && it.versionName.length <= 64 && it.size in 1..MAX_UPDATE_BYTES &&
            HEX64.matches(it.sha256) && HEX64.matches(it.signerSha256) && OFFER_PATH.matches(it.path)
    }
}.getOrNull()

private fun JsonObject.text(name: String) = getValue(name).jsonPrimitive.contentOrNull ?: error("missing $name")
private fun JsonObject.number(name: String) = getValue(name).jsonPrimitive.longOrNull ?: error("missing $name")

/**
 * Whether an offer is worth downloading. Never a different app, a different signer or an older version. The version
 * code is shared by every private build, so builds of the same code are ordered by commit time.
 */
fun judgeOffer(installed: InstalledBuild, offer: UpdateOffer): OfferVerdict = when {
    offer.packageName != installed.packageName -> OfferVerdict.Refused("The offer is for a different app")
    installed.signers.isEmpty() || installed.signers != setOf(offer.signerSha256) -> OfferVerdict.Refused("The offer is signed by a different key")
    offer.versionCode < installed.versionCode -> OfferVerdict.Refused("The offer is an older version")
    offer.versionCode > installed.versionCode -> OfferVerdict.Newer
    offer.builtAt > installed.builtAt -> OfferVerdict.Newer
    else -> OfferVerdict.Current
}

/** Null when the downloaded bytes may be installed, otherwise why not. Run again right before installing. */
fun judgeDownload(installed: InstalledBuild, offer: UpdateOffer, actualSha256: String, actualSize: Long, archive: ArchiveFacts?): String? = when {
    judgeOffer(installed, offer) !is OfferVerdict.Newer -> "The offer is no longer an update"
    actualSize != offer.size -> "The download has the wrong size"
    !actualSha256.equals(offer.sha256, ignoreCase = true) -> "The download does not match its checksum"
    archive == null -> "The download is not a readable app"
    archive.packageName != installed.packageName || archive.packageName != offer.packageName -> "The download is a different app"
    archive.versionCode != offer.versionCode || archive.versionCode < installed.versionCode -> "The download has an unexpected version"
    archive.signers != installed.signers || archive.signers != setOf(offer.signerSha256) -> "The download is signed by a different key"
    else -> null
}

/** Installing while the app is in use would restart it under the user, so wait until it has been left for a while. */
const val INSTALL_AFTER_LEAVING_MS = 20_000L

fun shouldInstallNow(automatic: Boolean, visible: Boolean, leftForMs: Long): Boolean =
    automatic && !visible && leftForMs >= INSTALL_AFTER_LEAVING_MS

/** The notice after an update: what was installed, shown by the new build once. Null when this is not that build. */
fun updatedNotice(pendingCommit: String?, pendingVersion: String?, runningCommit: String): String? =
    if (pendingCommit != null && pendingVersion != null && pendingCommit == runningCommit)
        "Updated to $pendingVersion · ${runningCommit.take(7)}" else null
