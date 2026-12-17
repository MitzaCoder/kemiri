package io.github.mitzacoder.kemiri.features.skills

import io.github.mitzacoder.kemiri.protocol.ProjectSkill

/** The backend announces modes, the text lookup and the picker with this feature. */
const val SKILL_MODES_FEATURE = "skill-modes"
const val PROJECT_SKILLS_FEATURE = "project-skills"
val PROJECT_SKILL_ROLES = listOf("coordinator", "workers", "background")
val PROJECT_SKILL_ROLE_LABELS = mapOf("coordinator" to "Coordinator", "workers" to "Workers", "background" to "Jobs")

/** When a skill is used, from the one that does least to the one that does most. */
enum class SkillMode(val wire: String, val label: String, val line: String) {
    Never("never", "Never", "Agents never see it, and it stays out of the message box."),
    Command("command", "On command", "Used only when you pick it in the message box or type /NAME."),
    Automatic("automatic", "Automatic", "The agent reads it when a task matches the description."),
    Always("always", "Always", "Loaded in full into every conversation."),
}
val SKILL_MODES = SkillMode.entries
/** A backend without `skill-modes` only knows on and off. */
val LEGACY_SKILL_MODES = listOf(SkillMode.Never, SkillMode.Automatic)

/** The mode a skill has; a backend without modes sends roles only, where none means off. */
fun skillMode(skill: ProjectSkill): SkillMode =
    SkillMode.entries.firstOrNull { it.wire == skill.mode } ?: if (skill.roles.isNotEmpty()) SkillMode.Automatic else SkillMode.Never

/** The name as people read it: a marketplace skill's `plugin@market:skill` shows as `plugin:skill`. */
fun skillTitle(name: String): String = name.replace(Regex("@[^:@]*(?=:)"), "")
/** What the owner types after the slash: the part of the name after the last colon. */
fun skillSlash(name: String): String = name.substringAfterLast(':')

enum class SkillSourceIcon { Folder, Box, Home, Cloud }
data class SkillSource(val key: String, val label: String, val place: String, val folder: String, val icon: SkillSourceIcon, val kind: String)
private val sourceNames = mapOf("harness" to "Kemiri", "pi" to "pi", "claude" to "Claude Code", "agents" to ".agents")
private val projectFolders = mapOf("harness" to ".aiki/skills", "pi" to ".pi/skills", "claude" to ".claude/skills", "agents" to ".agents/skills")
private val globalFolders = mapOf("harness" to "Kemiri's own skills folder", "pi" to "~/.pi/agent/skills", "claude" to "~/.claude/skills", "agents" to "~/.agents/skills")
private val sourceOrder = listOf("harness", "pi", "claude", "agents")

/** Where a skill comes from, as a group of the list and a row of Sources. */
fun skillSource(origin: String, source: String, marketplace: io.github.mitzacoder.kemiri.protocol.MarketplaceSkill? = null): SkillSource {
    if (marketplace != null) return SkillSource("github:${marketplace.marketplace}", marketplace.marketplace, "From GitHub", "${marketplace.plugin} ${marketplace.version}", SkillSourceIcon.Cloud, "github")
    if (origin == "builtin") return SkillSource("builtin", "Built in", "Comes with Kemiri", "Kept up to date with the app", SkillSourceIcon.Box, "builtin")
    val project = origin == "project"
    return SkillSource("$origin:$source", sourceNames[source] ?: source, if (project) "This project" else "Every project",
        (if (project) projectFolders else globalFolders)[source] ?: source, if (project) SkillSourceIcon.Folder else SkillSourceIcon.Home, origin)
}
fun skillSource(skill: ProjectSkill) = skillSource(skill.origin, skill.source, skill.marketplace)

data class SkillGroup(val source: SkillSource, val skills: List<ProjectSkill>)
private fun sourceRank(skill: ProjectSkill): Int {
    val info = skillSource(skill)
    val base = when (info.kind) { "project" -> 0; "builtin" -> 10; "global" -> 20; else -> 30 }
    return base + if (info.kind == "project" || info.kind == "global") sourceOrder.indexOf(skill.source).coerceAtLeast(0) else 0
}
/** The skills grouped by source: this project's folders first, then built in, then every project's, then GitHub. */
fun groupSkillsBySource(skills: List<ProjectSkill>): List<SkillGroup> =
    skills.groupBy { skillSource(it).key }.values
        .sortedWith(compareBy<List<ProjectSkill>> { sourceRank(it.first()) }.thenBy { skillSource(it.first()).label })
        .map { group -> SkillGroup(skillSource(group.first()), group.sortedBy { skillTitle(it.name).lowercase() }) }

/** One filter chip of the list. */
sealed interface SkillFilter {
    data object All : SkillFilter
    data object New : SkillFilter
    data class Mode(val mode: SkillMode) : SkillFilter
}
fun filterSkills(skills: List<ProjectSkill>, query: String, filter: SkillFilter = SkillFilter.All, source: String? = null): List<ProjectSkill> {
    val words = query.trim().lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
    return skills.filter { skill ->
        if (skill.marketplace?.removed == true) return@filter false
        val passes = when (filter) {
            SkillFilter.All -> true
            SkillFilter.New -> skill.isNew == true
            is SkillFilter.Mode -> skillMode(skill) == filter.mode
        }
        if (!passes) return@filter false
        val info = skillSource(skill)
        if (source != null && info.key != source) return@filter false
        val text = "${skillTitle(skill.name)} ${skill.description} ${info.label} ${info.place}".lowercase()
        words.all { it in text }
    }
}
data class SkillCounts(val all: Int, val byMode: Map<SkillMode, Int>, val new: Int)
fun skillCounts(skills: List<ProjectSkill>): SkillCounts {
    val live = skills.filter { it.marketplace?.removed != true }
    return SkillCounts(live.size, SkillMode.entries.associateWith { mode -> live.count { skillMode(it) == mode } }, live.count { it.isNew == true })
}

/** About what the skills the coordinator can see add to every request, as the backend counted them. */
fun promptTokens(skills: List<ProjectSkill>): Long = skills.filter { it.marketplace?.removed != true }.sumOf { it.tokens ?: 0L }
fun tokensText(tokens: Long): String = if (tokens < 1000) tokens.toString() else String.format(java.util.Locale.ROOT, "%.1fk", tokens / 1000.0)
fun skillModeSentence(skill: ProjectSkill, mode: SkillMode): String = mode.line.replace("/NAME", "/" + skillSlash(skill.name))
/** What a skill adds to each request; nothing is said by a backend that does not count it. */
fun skillCostSentence(skill: ProjectSkill): String? = skill.tokens?.let { if (it > 0) "Adds about ${tokensText(it)} tokens to every request." else "Adds nothing to requests." }
fun skillRolesText(roles: List<String>): String = roles.joinToString(" and ") { (PROJECT_SKILL_ROLE_LABELS[it] ?: it).lowercase() }

/** The text of a SKILL.md without its frontmatter. */
fun skillBody(text: String): String = Regex("^---\\r?\\n[\\s\\S]*?\\r?\\n---\\r?\\n?").find(text)?.let { text.substring(it.value.length) }?.trim() ?: text.trim()

/** Skills the message box offers: on command first, then automatic, each by name. */
fun pickableSkills(skills: List<ProjectSkill>, query: String = ""): List<ProjectSkill> {
    val needle = query.trim().lowercase()
    return skills.filter { it.marketplace?.removed != true && skillMode(it) in listOf(SkillMode.Command, SkillMode.Automatic) }
        .filter { needle.isEmpty() || "${skillSlash(it.name)} ${skillTitle(it.name)}".lowercase().contains(needle) }
        .sortedWith(compareBy<ProjectSkill> { if (skillMode(it) == SkillMode.Command) 0 else 1 }.thenBy { skillSlash(it.name).lowercase() })
}
/** `/name` at the start of a message, with the caret still inside it: what has been typed after the slash. */
data class SlashTrigger(val query: String)
fun slashTrigger(text: String, caret: Int): SlashTrigger? =
    Regex("^/([^\\s/]*)$").find(text.take(caret.coerceIn(0, text.length)))?.let { SlashTrigger(it.groupValues[1]) }

/** A change to one skill: its mode, the roles that use it, or both. */
data class SkillPatch(val mode: SkillMode? = null, val roles: List<String>? = null) {
    fun then(next: SkillPatch) = SkillPatch(next.mode ?: mode, next.roles ?: roles)
}
/** The skill as it will be once a patch is saved, for showing a change before the backend confirms it. */
fun patchedSkill(skill: ProjectSkill, patch: SkillPatch): ProjectSkill {
    val mode = patch.mode ?: skillMode(skill)
    var roles = patch.roles ?: skill.roles
    if ((mode == SkillMode.Automatic || mode == SkillMode.Always) && roles.isEmpty()) roles = PROJECT_SKILL_ROLES
    return skill.copy(mode = mode.wire, roles = if (mode == SkillMode.Never || mode == SkillMode.Command) emptyList() else roles, decided = true, isNew = false)
}
/** What goes on the wire: a backend with modes takes the mode, an older one takes roles only (none is off). */
fun skillChange(name: String, patch: SkillPatch, modes: Boolean): io.github.mitzacoder.kemiri.protocol.SkillsProjectSetRequestChangesItem =
    if (modes) io.github.mitzacoder.kemiri.protocol.SkillsProjectSetRequestChangesItem(name = name, mode = patch.mode?.wire, roles = patch.roles)
    else io.github.mitzacoder.kemiri.protocol.SkillsProjectSetRequestChangesItem(name = name, roles = if (patch.mode == SkillMode.Never) emptyList() else patch.roles ?: PROJECT_SKILL_ROLES)
