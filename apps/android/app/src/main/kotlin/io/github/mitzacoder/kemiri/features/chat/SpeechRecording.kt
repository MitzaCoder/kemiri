package io.github.mitzacoder.kemiri.features.chat

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.PowerManager
import android.os.SystemClock
import kotlinx.coroutines.*
import java.nio.ByteBuffer
import java.nio.ByteOrder

private const val SAMPLE_RATE = 16000
private const val BYTES_PER_SECOND = SAMPLE_RATE * 2

internal fun speechWav(pcm: ByteArray, length: Int): ByteArray {
    require(length in 2..pcm.size && length % 2 == 0)
    return ByteBuffer.allocate(44 + length).order(ByteOrder.LITTLE_ENDIAN).apply {
        put("RIFF".toByteArray()); putInt(36 + length); put("WAVEfmt ".toByteArray())
        putInt(16); putShort(1); putShort(1); putInt(SAMPLE_RATE); putInt(BYTES_PER_SECOND)
        putShort(2); putShort(16); put("data".toByteArray()); putInt(length); put(pcm, 0, length)
    }.array()
}

internal data class SpeechCapture(val wav: ByteArray, val interrupted: Boolean)

internal fun speechRms(pcm: ByteArray, start: Int, end: Int): Float {
    var sum = 0.0
    for (i in start until end step 2) {
        val sample = (pcm[i].toInt() and 255) or (pcm[i + 1].toInt() shl 8)
        sum += sample.toDouble() * sample
    }
    return (kotlin.math.sqrt(sum / ((end - start) / 2)) / 32768).toFloat()
}

/** Android supplies resampled PCM. Nonblocking reads keep cancellation independent of the capture driver. */
internal suspend fun recordSpeech(context: Context, seconds: Int, stop: CompletableDeferred<Unit>,
                                  onLevel: (Float) -> Unit): SpeechCapture = withContext(Dispatchers.IO) {
    val audio = context.getSystemService(AudioManager::class.java)
    val power = context.getSystemService(PowerManager::class.java)
    val channel = AudioFormat.CHANNEL_IN_MONO
    val encoding = AudioFormat.ENCODING_PCM_16BIT
    val minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE, channel, encoding)
    check(minimum > 0 && context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
    val pcm = ByteArray(seconds * BYTES_PER_SECOND)
    val recorder = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE, channel, encoding, maxOf(minimum, 8192))
    var size = 0
    var measured = 0
    var interrupted = false
    try {
        check(audio.mode == AudioManager.MODE_NORMAL && power.isInteractive)
        recorder.startRecording()
        val deadline = SystemClock.elapsedRealtime() + seconds * 1000L
        while (!stop.isCompleted && size < pcm.size && SystemClock.elapsedRealtime() < deadline) {
            ensureActive()
            check(audio.mode == AudioManager.MODE_NORMAL && power.isInteractive && !audio.isMicrophoneMute &&
                recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING && recorder.activeRecordingConfiguration?.isClientSilenced != true)
            val count = recorder.read(pcm, size, minOf(4096, pcm.size - size), AudioRecord.READ_NON_BLOCKING)
            check(count >= 0)
            size += count
            while (size - measured >= BYTES_PER_SECOND * 120 / 1000) {
                val end = measured + BYTES_PER_SECOND * 120 / 1000
                val rms = speechRms(pcm, measured, end)
                launch(Dispatchers.Main.immediate) { onLevel(rms) }
                measured = end
            }
            if (count == 0) delay(15)
        }
    } catch (failure: Exception) {
        if (failure is CancellationException || size == 0) throw failure
        interrupted = true
    } finally {
        try { if (recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) recorder.stop() }
        catch (_: IllegalStateException) { interrupted = true }
        finally { recorder.release() }
    }
    SpeechCapture(speechWav(pcm, size), interrupted)
}
