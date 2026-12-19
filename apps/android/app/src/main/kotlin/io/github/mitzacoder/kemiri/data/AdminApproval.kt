package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.protocol.*
import java.math.BigInteger
import java.security.*
import java.security.interfaces.ECPublicKey
import java.security.spec.*
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.*

internal val ConnectionState.adminAvailable: Boolean
    get() = status == ConnectionStatus.Ready && supports("admin-commands") &&
        hello?.auth?.mode == "required" && !hello.auth.sessionId.isNullOrBlank()

internal suspend fun HarnessClient.refreshAdminRequests() {
    try { request(AdminRequestsListRequest()) }
    catch (e: CancellationException) { throw e }
    catch (_: Exception) { /* Reconnect lists again. Never replay a mutation. */ }
}

internal fun AdminRequest.verifyApproval(sheet: AdminBeginResponse, session: String) {
    // Field order is part of the backend's JSON.stringify contract, including AdminPin.
    val details = buildJsonObject {
        put("argv", JsonArray(argv.map(::JsonPrimitive)))
        put("reason", reason)
        put("cwd", cwd)
        put("timeoutSeconds", timeoutSeconds)
        put("pins", JsonArray(pins.map { wireJson.encodeToJsonElement(AdminPin.serializer(), it) }))
    }
    val digest = MessageDigest.getInstance("SHA-256").digest(details.toString().encodeToByteArray())
    val aad = buildJsonArray {
        add(requestId); add(fingerprint); add(session); add(tries + 1); add(sheet.attempt)
    }
    require(session.isNotBlank() && BigInteger(1, digest).toString(16).padStart(64, '0') == fingerprint &&
        aad.toString() == sheet.aad)
}

private fun BigInteger.coordinate() = toByteArray().let { bytes ->
    ByteArray(32).also { bytes.copyInto(it, maxOf(0, 32 - bytes.size), maxOf(0, bytes.size - 32)) }
}

/** Takes ownership even on validation failure. Only the envelope may cross the socket. */
internal fun AdminBeginResponse.sealPassword(password: ByteArray): String = try {
    require(password.size in 1..254 && password.none { it.toInt() in listOf(0, 10, 13) })
    val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
    val local = pair.public as ECPublicKey
    val raw = Base64.getDecoder().decode(publicKey)
    require(raw.size == 65 && raw[0].toInt() == 4)
    val point = ECPoint(BigInteger(1, raw.copyOfRange(1, 33)), BigInteger(1, raw.copyOfRange(33, 65)))
    val peer = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, local.params))
    val secret = KeyAgreement.getInstance("ECDH").run {
        init(pair.private); doPhase(peer, true); generateSecret()
    }
    try {
        require(secret.size == 32)
        val iv = ByteArray(12).also(SecureRandom()::nextBytes)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(secret, "AES"), GCMParameterSpec(128, iv))
        cipher.updateAAD(aad.encodeToByteArray())
        Base64.getEncoder().encodeToString(byteArrayOf(4) + local.w.affineX.coordinate() +
            local.w.affineY.coordinate() + iv + cipher.doFinal(password))
    } finally { secret.fill(0) }
} finally { password.fill(0) }
