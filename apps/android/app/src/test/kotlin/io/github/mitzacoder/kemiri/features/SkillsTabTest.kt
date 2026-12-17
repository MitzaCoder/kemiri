package io.github.mitzacoder.kemiri.features

import io.github.mitzacoder.kemiri.features.settings.ProjectSection
import io.github.mitzacoder.kemiri.features.settings.projectSectionFor
import io.github.mitzacoder.kemiri.features.settings.skillsHeldBackLabel
import io.github.mitzacoder.kemiri.features.skills.*
import io.github.mitzacoder.kemiri.navigation.PanelTab
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.*
import org.junit.Assert.*
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SkillsTabTest {
    private fun skill(name: String = "demo", origin: String = "project", source: String = "pi", roles: List<String> = PROJECT_SKILL_ROLES, decided: Boolean = false, mode: String? = "automatic",
                      isNew: Boolean? = false, tokens: Long? = 60) =
        ProjectSkill(name = name, description = "Synthetic skill", path = "/example/$name/SKILL.md", origin = origin, source = source, hides = emptyList(), roles = roles, decided = decided,
            mode = mode, isNew = isNew, tokens = tokens)

    @Test fun theTabNeedsProjectSkillsAndSettingsNoLongerListSkills() {
        assertEquals("project-skills", PanelTab.Skills.feature)
        assertTrue(ProjectSection.entries.none { it.id == "skills" })
        assertNull(projectSectionFor("skills"))
    }
    @Test fun aBackendWithoutModesReadsOnAndOffFromTheRoles() {
        assertEquals(SkillMode.Never, skillMode(skill(mode = null, roles = emptyList())))
        assertEquals(SkillMode.Automatic, skillMode(skill(mode = null, roles = listOf("workers"))))
        assertEquals(SkillMode.Command, skillMode(skill(mode = "command", roles = emptyList())))
        assertEquals(listOf(SkillMode.Never, SkillMode.Automatic), LEGACY_SKILL_MODES)
        assertEquals(SkillsProjectSetRequestChangesItem(name = "a", roles = emptyList()), skillChange("a", SkillPatch(mode = SkillMode.Never), modes = false))
        assertEquals(SkillsProjectSetRequestChangesItem(name = "a", roles = PROJECT_SKILL_ROLES), skillChange("a", SkillPatch(mode = SkillMode.Automatic), modes = false))
        assertEquals(SkillsProjectSetRequestChangesItem(name = "a", mode = "always", roles = listOf("workers")), skillChange("a", SkillPatch(SkillMode.Always, listOf("workers")), modes = true))
    }
    @Test fun namesReadPlainlyAndTheSlashTakesTheLastPart() {
        assertEquals("web-kit:speed-audit", skillTitle("web-kit@studio-skills:speed-audit"))
        assertEquals("plain", skillTitle("plain"))
        assertEquals("speed-audit", skillSlash("web-kit@studio-skills:speed-audit"))
    }
    @Test fun skillsGroupBySourceInTheWebsOrder() {
        val market = MarketplaceSkill(marketplace = "studio", plugin = "m", version = "1", commit = "abc", removed = false, replacedLocal = false)
        val groups = groupSkillsBySource(listOf(
            skill("z"), skill("g", "global", "claude"), skill("a", source = "harness"), skill("b", "builtin", "harness"), skill("m:x", source = "claude").copy(marketplace = market), skill("c", "global", "harness"),
        ))
        assertEquals(listOf("Kemiri/This project", "pi/This project", "Built in/Comes with Kemiri", "Kemiri/Every project", "Claude Code/Every project", "studio/From GitHub"),
            groups.map { "${it.source.label}/${it.source.place}" })
        assertEquals(".pi/skills", skillSource(skill()).folder)
    }
    @Test fun filtersCombineWithSearchAndCountByMode() {
        val gone = skill("gone").copy(marketplace = MarketplaceSkill("s", "p", "1", "c", removed = true, replacedLocal = false))
        val skills = listOf(skill("cranes", isNew = true), skill("kites", mode = "never", roles = emptyList(), decided = true), skill("boats", mode = "always", decided = true), gone)
        val counts = skillCounts(skills)
        assertEquals(3, counts.all); assertEquals(1, counts.new)
        assertEquals(1, counts.byMode[SkillMode.Never]); assertEquals(1, counts.byMode[SkillMode.Always]); assertEquals(1, counts.byMode[SkillMode.Automatic]); assertEquals(0, counts.byMode[SkillMode.Command])
        fun names(filter: SkillFilter, query: String = "", source: String? = null) = filterSkills(skills, query, filter, source).map { it.name }
        assertEquals(listOf("cranes", "kites", "boats"), names(SkillFilter.All))
        assertEquals(listOf("kites"), names(SkillFilter.Mode(SkillMode.Never)))
        assertEquals(listOf("cranes"), names(SkillFilter.New))
        assertEquals(listOf("cranes"), names(SkillFilter.All, "SYNTHETIC CRAN"))
        assertTrue(names(SkillFilter.All, "", "project:harness").isEmpty())
    }
    @Test fun thePromptCostAddsWhatTheBackendCounted() {
        assertEquals(960L, promptTokens(listOf(skill(tokens = 60), skill("b", tokens = 900), skill("c", tokens = null))))
        assertEquals("960", tokensText(960)); assertEquals("1.5k", tokensText(1500))
        assertEquals("Adds nothing to requests.", skillCostSentence(skill(tokens = 0)))
        assertNull(skillCostSentence(skill(tokens = null)))
    }
    @Test fun thePickerOffersOnCommandFirstThenAutomaticAndNeverTheOthers() {
        val skills = listOf(skill("b-auto"), skill("a-auto"), skill("z-cmd", mode = "command", roles = emptyList()), skill("off", mode = "never", roles = emptyList()), skill("full", mode = "always"))
        assertEquals(listOf("z-cmd", "a-auto", "b-auto"), pickableSkills(skills).map { it.name })
        assertEquals(listOf("a-auto", "b-auto"), pickableSkills(skills, "AUTO").map { it.name })
        assertTrue(pickableSkills(skills, "off").isEmpty())
    }
    @Test fun aSlashAtTheStartOfTheMessageOpensThePickerAndNothingElseDoes() {
        assertEquals(SlashTrigger(""), slashTrigger("/", 1))
        assertEquals(SlashTrigger("rel"), slashTrigger("/rel", 4))
        assertNull(slashTrigger("/rel notes", 10)); assertNull(slashTrigger("see /etc", 8)); assertNull(slashTrigger("/usr/bin", 8))
    }
    @Test fun theFrontmatterIsLeftOffTheTextShown() {
        assertEquals("# Title\nText", skillBody("---\nname: a\ndescription: b\n---\n\n# Title\nText\n"))
        assertEquals("# No frontmatter", skillBody("# No frontmatter"))
    }
    @Test fun picksAreKeptPerChatUntilTheyGoWithAMessage() {
        val picks = SkillPicks()
        val key = skillPickKey("p", null)
        assertEquals("p/main", key)
        picks.add(key, "a"); picks.add(key, "a"); picks.add(key, "b")
        assertEquals(listOf("a", "b"), picks.of(key).value)
        picks.remove(key, "a")
        assertEquals(listOf("b"), picks.of(key).value)
        assertTrue(picks.of(skillPickKey("p", "job")).value.isEmpty())
        picks.set(key, emptyList()); assertTrue(picks.of(key).value.isEmpty())
    }
    @Test fun heldBackHintsHaveNoZeroNoise() {
        assertNull(skillsHeldBackLabel(null)); assertNull(skillsHeldBackLabel(0))
        assertEquals("1 skill held back by this project's settings", skillsHeldBackLabel(1))
        assertEquals("2 skills held back by this project's settings", skillsHeldBackLabel(2))
    }
    @Test fun rapidEditsBatchByNameAfterAMomentOfQuiet() = runTest {
        var catalogue = listOf(skill("a"), skill("b"))
        val writes = mutableListOf<List<SkillsProjectSetRequestChangesItem>>()
        val choices = ProjectSkillsChoices(backgroundScope, { catalogue }, { changes ->
            writes.add(changes)
            catalogue = catalogue.map { row -> changes.firstOrNull { it.name == row.name }?.let { row.copy(mode = it.mode ?: row.mode, decided = true) } ?: row }
            catalogue
        })
        choices.refresh(); runCurrent()
        choices.change("a", SkillPatch(mode = SkillMode.Never)); runCurrent()
        assertEquals(SkillMode.Never, skillMode(choices.state.value.skills[0]))
        assertTrue(choices.state.value.skills[0].decided)
        advanceTimeBy(200)
        choices.change("b", SkillPatch(mode = SkillMode.Command)); choices.change("a", SkillPatch(mode = SkillMode.Always)); runCurrent()
        advanceTimeBy(299); runCurrent(); assertTrue(writes.isEmpty())
        advanceTimeBy(1); runCurrent()
        assertEquals(1, writes.size)
        assertEquals(mapOf("a" to "always", "b" to "command"), writes.single().associate { it.name to it.mode })
        assertFalse(choices.state.value.saving)
    }
    @Test fun switchingASkillBackOnRestoresAllAgentsWhenNoneWereLeft() = runTest {
        val choices = ProjectSkillsChoices(backgroundScope, { listOf(skill()) }, { listOf(skill()) })
        choices.refresh(); runCurrent()
        choices.change("demo", SkillPatch(mode = SkillMode.Never)); runCurrent()
        assertTrue(choices.state.value.skills.single().roles.isEmpty())
        choices.change("demo", SkillPatch(mode = SkillMode.Automatic)); runCurrent()
        assertEquals(PROJECT_SKILL_ROLES, choices.state.value.skills.single().roles)
    }
    @Test fun failedSaveRevertsAndExplainsWithoutRetrying() = runTest {
        val choices = ProjectSkillsChoices(backgroundScope, { listOf(skill()) }, { error("Offline") })
        choices.refresh(); runCurrent()
        choices.change("demo", SkillPatch(mode = SkillMode.Never)); runCurrent()
        advanceTimeBy(300); runCurrent()
        assertEquals(SkillMode.Automatic, skillMode(choices.state.value.skills.single()))
        assertFalse(choices.state.value.skills.single().decided)
        assertEquals("Offline", choices.state.value.error)
        advanceTimeBy(10_000); runCurrent()
        assertEquals("Offline", choices.state.value.error)
    }
    @Test fun newerEditsSurviveAnInflightFailure() = runTest {
        val reply = CompletableDeferred<List<ProjectSkill>>()
        var attempts = 0
        val choices = ProjectSkillsChoices(backgroundScope, { listOf(skill()) }, {
            attempts++
            if (attempts == 1) reply.await() else listOf(skill(decided = true, mode = "always"))
        })
        choices.refresh(); runCurrent()
        choices.change("demo", SkillPatch(mode = SkillMode.Never)); runCurrent(); advanceTimeBy(300); runCurrent()
        choices.change("demo", SkillPatch(mode = SkillMode.Always)); runCurrent()
        reply.completeExceptionally(IllegalStateException("First write failed")); runCurrent()
        assertEquals(SkillMode.Always, skillMode(choices.state.value.skills.single()))
        advanceTimeBy(300); runCurrent()
        assertEquals(2, attempts)
        assertNull(choices.state.value.error)
    }
    @Test fun refreshCannotOverwriteOptimisticChoices() = runTest {
        var catalogue = listOf(skill())
        val choices = ProjectSkillsChoices(backgroundScope, { catalogue }, { catalogue })
        choices.refresh(); runCurrent()
        choices.change("demo", SkillPatch(mode = SkillMode.Never)); runCurrent()
        catalogue = listOf(skill().copy(description = "Changed remotely"))
        choices.refresh(); runCurrent()
        assertEquals("Changed remotely", choices.state.value.skills.single().description)
        assertEquals(SkillMode.Never, skillMode(choices.state.value.skills.single()))
    }
    @Test fun aLoadErrorCanBeRetried() = runTest {
        var fail = true
        val choices = ProjectSkillsChoices(backgroundScope, { if (fail) error("No connection") else listOf(skill()) }, { emptyList() })
        choices.refresh(); runCurrent()
        assertFalse(choices.state.value.loaded)
        assertEquals("No connection", choices.state.value.error)
        fail = false; choices.refresh(); runCurrent()
        assertTrue(choices.state.value.loaded)
        assertNull(choices.state.value.error)
    }
}
