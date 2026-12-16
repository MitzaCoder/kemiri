package io.github.mitzacoder.kemiri.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateRulesTest {
    private val signer = "c".repeat(64)
    private val commit = "a".repeat(40)
    private val installed = InstalledBuild("com.example.app", 1_000_008, builtAt = 1_700_000_000, commit = "b".repeat(40), signers = setOf(signer))
    private val offer = UpdateOffer(commit, 1_700_000_100, "com.example.app", 1_000_008, "0.1.0-pilot.8", 1000, "d".repeat(64), signer, "/phone-update/${"e".repeat(40)}/app.apk")
    private val archive = ArchiveFacts("com.example.app", 1_000_008, setOf(signer))
    private fun json(patch: (String) -> String = { it }) = patch("""{"offer":{"schemaVersion":1,"commit":"$commit","builtAt":1700000100,"packageName":"com.example.app","versionCode":1000008,"versionName":"0.1.0-pilot.8","size":1000,"sha256":"${"d".repeat(64)}","signerSha256":"$signer","path":"/phone-update/${"e".repeat(40)}/app.apk"}}""")

    @Test fun readsAnOfferAndAnEmptyAnswer() {
        assertEquals(offer, parseOffer(json()))
        assertNull(parseOffer("""{"offer":null}"""))
        assertNull(parseOffer("not json"))
    }

    @Test fun refusesMalformedOffersAndOtherPaths() {
        listOf(
            { s: String -> s.replace("\"schemaVersion\":1", "\"schemaVersion\":2") },
            { s: String -> s.replace("/phone-update/${"e".repeat(40)}/app.apk", "https://evil.example.net/app.apk") },
            { s: String -> s.replace("/phone-update/${"e".repeat(40)}/app.apk", "/phone-update/../x/app.apk") },
            { s: String -> s.replace("\"size\":1000", "\"size\":0") },
            { s: String -> s.replace("\"size\":1000", "\"size\":999999999999") },
            { s: String -> s.replace("d".repeat(64), "xyz") },
            { s: String -> s.replace("\"packageName\":\"com.example.app\"", "\"packageName\":\"bad/package\"") },
            { s: String -> s.replace("\"versionCode\":1000008", "\"versionCode\":0") },
            { s: String -> s.replace("\"commit\":\"$commit\"", "\"commit\":\"main\"") },
        ).forEach { assertNull(parseOffer(json(it))) }
    }

    @Test fun newerOnlyByVersionOrCommitTime() {
        assertEquals(OfferVerdict.Newer, judgeOffer(installed, offer))
        assertEquals(OfferVerdict.Newer, judgeOffer(installed, offer.copy(builtAt = 1, versionCode = 1_000_009)))
        assertEquals(OfferVerdict.Current, judgeOffer(installed, offer.copy(builtAt = installed.builtAt)))
        assertEquals(OfferVerdict.Current, judgeOffer(installed, offer.copy(builtAt = installed.builtAt - 1)))
        // An unstamped manual build counts as the oldest.
        assertEquals(OfferVerdict.Newer, judgeOffer(installed.copy(builtAt = 0, commit = ""), offer))
    }

    @Test fun neverDowngradesChangesPackageOrSigner() {
        assertTrue(judgeOffer(installed, offer.copy(versionCode = 1_000_007, builtAt = Long.MAX_VALUE)) is OfferVerdict.Refused)
        assertTrue(judgeOffer(installed, offer.copy(packageName = "com.example.other")) is OfferVerdict.Refused)
        assertTrue(judgeOffer(installed, offer.copy(signerSha256 = "f".repeat(64))) is OfferVerdict.Refused)
        assertTrue(judgeOffer(installed.copy(signers = setOf(signer, "f".repeat(64))), offer) is OfferVerdict.Refused)
        assertTrue(judgeOffer(installed.copy(signers = emptySet()), offer) is OfferVerdict.Refused)
    }

    @Test fun installsOnlyBytesThatMatchEverything() {
        assertNull(judgeDownload(installed, offer, "d".repeat(64), 1000, archive))
        assertNull(judgeDownload(installed, offer, "D".repeat(64), 1000, archive))
        assertNotNull(judgeDownload(installed, offer, "0".repeat(64), 1000, archive))
        assertNotNull(judgeDownload(installed, offer, "d".repeat(64), 999, archive))
        assertNotNull(judgeDownload(installed, offer, "d".repeat(64), 1000, null))
        assertNotNull(judgeDownload(installed, offer, "d".repeat(64), 1000, archive.copy(packageName = "com.example.other")))
        assertNotNull(judgeDownload(installed, offer, "d".repeat(64), 1000, archive.copy(signers = setOf("f".repeat(64)))))
        assertNotNull(judgeDownload(installed, offer, "d".repeat(64), 1000, archive.copy(signers = setOf(signer, "f".repeat(64)))))
        assertNotNull(judgeDownload(installed, offer, "d".repeat(64), 1000, archive.copy(versionCode = 1_000_007)))
        assertNotNull(judgeDownload(installed, offer, "d".repeat(64), 1000, archive.copy(versionCode = 1_000_009)))
        // Already current by the time the bytes arrive: nothing to install.
        assertNotNull(judgeDownload(installed.copy(builtAt = offer.builtAt), offer, "d".repeat(64), 1000, archive))
    }

    @Test fun waitsUntilTheAppHasBeenLeft() {
        assertTrue(shouldInstallNow(true, false, INSTALL_AFTER_LEAVING_MS))
        assertTrue(!shouldInstallNow(true, false, INSTALL_AFTER_LEAVING_MS - 1))
        assertTrue(!shouldInstallNow(true, true, 10 * INSTALL_AFTER_LEAVING_MS))
        assertTrue(!shouldInstallNow(false, false, 10 * INSTALL_AFTER_LEAVING_MS))
    }

    @Test fun announcesOnlyTheBuildItInstalled() {
        assertEquals("Updated to 0.1.0-pilot.8 · aaaaaaa", updatedNotice(commit, "0.1.0-pilot.8", commit))
        assertNull(updatedNotice(commit, "0.1.0-pilot.8", "b".repeat(40)))
        assertNull(updatedNotice(null, null, commit))
    }
}
