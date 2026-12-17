package io.github.mitzacoder.kemiri.features.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.features.skills.*
import io.github.mitzacoder.kemiri.protocol.ProjectSkill
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

/**
 * The skills the owner can name in a message, as big rows a thumb can hit: the ones set to On command first, then the
 * automatic ones. It sits right above the composer. The web's `SkillPicker`.
 */
@Composable internal fun SkillPicker(choices: List<ProjectSkill>, searching: Boolean, onPick: (ProjectSkill) -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(16.dp)
    Surface(modifier.fillMaxWidth().shadow(8.dp, shape).semantics { contentDescription = "Skills" }, shape = shape, color = Jarvis.colors.bg, border = androidx.compose.foundation.BorderStroke(1.dp, Jarvis.colors.border)) {
        if (choices.isEmpty()) Text(if (searching) "No skill by that name." else "No skills to pick. Set one to On command or Automatic in the Skills tab.",
            Modifier.padding(horizontal = 16.dp, vertical = 14.dp), style = MaterialTheme.typography.bodyMedium, color = Jarvis.colors.fgSubtle)
        else LazyColumn(Modifier.heightIn(max = 288.dp).padding(4.dp)) {
            items(choices, key = { it.name }) { skill ->
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClickLabel = "Use ${skillSlash(skill.name)}") { onPick(skill) }.padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LucideGlyph(if (skillMode(skill) == SkillMode.Command) SkillMode.Command.icon() else SkillMode.Automatic.icon(), size = 15.dp, tint = Jarvis.colors.link)
                    Column(Modifier.weight(1f)) {
                        Text("/" + skillSlash(skill.name), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                        Text(skill.description, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

/** The composer's skill button: opens the picker; tinted while a skill is picked or the picker is open. */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable internal fun SkillPickerButton(active: Boolean, onClick: () -> Unit) {
    TooltipBox(positionProvider = TooltipDefaults.rememberPlainTooltipPositionProvider(),
        tooltip = { PlainTooltip { Text("Use a skill") } }, state = rememberTooltipState()) {
        IconButton(onClick = onClick, modifier = Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp)) {
            Box(Modifier.size(36.dp).clip(CircleShape).background(if (active) Jarvis.colors.surface2 else androidx.compose.ui.graphics.Color.Transparent), contentAlignment = Alignment.Center) {
                LucideGlyph(SkillMode.Command.icon(), size = 18.dp, contentDescription = "Use a skill", tint = if (active) Jarvis.colors.accent2 else Jarvis.colors.fgSubtle)
            }
        }
    }
}

/** A picked skill above the message: its name with a way to take it off. */
@Composable internal fun SkillPickChip(name: String, mode: SkillMode, onRemove: () -> Unit) {
    val colors = Jarvis.colors
    Row(Modifier.heightIn(min = 32.dp).clip(CircleShape).background(colors.accent2.copy(alpha = .18f)).padding(start = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        LucideGlyph(mode.icon(), size = 13.dp, tint = colors.link)
        Text(skillSlash(name), color = colors.link, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
        IconButton(onClick = onRemove, Modifier.size(40.dp)) { LucideGlyph(SkillIcons.X, size = 12.dp, tint = colors.link, contentDescription = "Remove ${skillSlash(name)}") }
    }
}
