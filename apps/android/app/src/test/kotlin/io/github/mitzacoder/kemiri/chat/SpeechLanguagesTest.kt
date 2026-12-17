package io.github.mitzacoder.kemiri.chat

import io.github.mitzacoder.kemiri.data.BackendConfig
import io.github.mitzacoder.kemiri.data.ClientException
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.data.speechCallTimeoutSeconds
import io.github.mitzacoder.kemiri.data.speechLanguageCodeValid
import io.github.mitzacoder.kemiri.features.chat.probeSpeech
import io.github.mitzacoder.kemiri.features.chat.speechLanguageLabel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.util.Locale

class SpeechLanguagesTest {
    @Test fun anyLanguageTheBackendReportsIsAccepted() {
        for (code in listOf("auto", "ro", "en", "de", "fr", "es", "ja", "zh", "yue", "haw", "pt-BR", "zh-Hant")) assertTrue(code, speechLanguageCodeValid(code))
    }

    @Test fun codesThatCouldBreakTheQueryAreRefused() {
        for (code in listOf("", "a", "english", "de&x=1", "de fr", "../en", "de\nfr", "de?", "d3", "-de", "de-")) assertFalse(code, speechLanguageCodeValid(code))
    }

    @Test fun uploadingAnotherLanguageReachesTheSignInCheckInsteadOfBeingRejected() {
        val client = HarnessClient(BackendConfig("desk", "https://desk.example.org"))
        try {
            // No paired device, so the request stops at auth. It must not stop earlier with IllegalArgumentException.
            val failure = assertThrows(ClientException::class.java) { runBlocking { client.transcription(ByteArray(44), "de") } }
            assertEquals("auth_required", failure.code)
        } finally { client.close() }
    }

    @Test fun languageLabelsComeFromTheCodeNotAFixedList() {
        assertEquals("Auto", speechLanguageLabel("auto", Locale.ENGLISH))
        assertEquals("German", speechLanguageLabel("de", Locale.ENGLISH))
        assertEquals("French", speechLanguageLabel("fr", Locale.ENGLISH))
        assertEquals("Romanian", speechLanguageLabel("ro", Locale.ENGLISH))
        assertEquals("Hawaiian", speechLanguageLabel("haw", Locale.ENGLISH))
        assertEquals("QQ", speechLanguageLabel("qq", Locale.ENGLISH))
    }

    @Test fun capabilityAndSettingsRequestsGetTimeToCrossASlowLink() {
        assertTrue(speechCallTimeoutSeconds(audio = false) >= 20)
        assertTrue(speechCallTimeoutSeconds(audio = true) >= 150)
    }

    @Test fun oneTimedOutProbeIsRetriedInsteadOfHidingTheMicrophone() = runBlocking {
        var calls = 0
        val waits = mutableListOf<Long>()
        val result = probeSpeech(listOf(1_000, 5_000), wait = { waits += it }) {
            if (++calls < 3) throw java.net.SocketTimeoutException("timeout")
            "ready"
        }
        assertEquals("ready", result)
        assertEquals(3, calls)
        assertEquals(listOf(1_000L, 5_000L), waits)
    }

    @Test fun aProbeThatKeepsFailingGivesUpQuietly() = runBlocking {
        var calls = 0
        assertNull(probeSpeech(listOf(1, 2), wait = {}) { calls++; throw java.io.IOException("offline") })
        assertEquals(3, calls)
    }

    @Test fun aProbeStopsWhenItsScopeIsCancelled() {
        assertThrows(CancellationException::class.java) {
            runBlocking { probeSpeech<String>(listOf(1), wait = {}) { throw CancellationException("left screen") } }
        }
    }

    @Test fun anExplicitAnswerFromTheServerIsNotRetried() = runBlocking {
        var calls = 0
        assertNull(probeSpeech(listOf(1, 2), wait = {}) { calls++; throw ClientException("http_404", "Speech request failed") })
        assertEquals(1, calls)
    }
}
