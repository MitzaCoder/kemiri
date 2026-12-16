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

/** Android supplies resampled PCM. Nonblocking reads keep cancellation independent of the capture driver. */
internal suspend fun recordSpeech(context: Context, seconds: Int, stop: CompletableDeferred<Unit>): ByteArray = withContext(Dispatchers.IO) {
    val audio = context.getSystemService(AudioManager::class.java)
    val power = context.getSystemService(PowerManager::class.java)
    val channel = AudioFormat.CHANNEL_IN_MONO
    val encoding = AudioFormat.ENCODING_PCM_16BIT
    val minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE, channel, encoding)
    check(minimum > 0 && context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
    val pcm = ByteArray(seconds * BYTES_PER_SECOND)
    val recorder = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE, channel, encoding, maxOf(minimum, 8192))
    var size = 0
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
            if (count == 0) delay(15)
        }
    } finally {
        try { if (recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) recorder.stop() }
        finally { recorder.release() }
    }
    speechWav(pcm, size)
}
