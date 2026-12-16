package io.github.mitzacoder.kemiri.features.settings

import io.github.mitzacoder.kemiri.data.collectSettings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import io.github.mitzacoder.kemiri.ui.theme.FontSizeKind
import io.github.mitzacoder.kemiri.ui.theme.LocalCodeSize
import io.github.mitzacoder.kemiri.ui.theme.LocalTerminalSize
import io.github.mitzacoder.kemiri.features.terminal.automaticTerminalFontSp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.HarnessRepository
import io.github.mitzacoder.kemiri.data.TimeFormat
import io.github.mitzacoder.kemiri.data.displayWallTime
import io.github.mitzacoder.kemiri.data.ThemeMode
import io.github.mitzacoder.kemiri.data.ThemePalette
import io.github.mitzacoder.kemiri.features.tasks.TaskViewDesigns
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.CodeFont
import io.github.mitzacoder.kemiri.ui.theme.LocalCodeFont
import io.github.mitzacoder.kemiri.ui.theme.codeFontFamily
import io.github.mitzacoder.kemiri.ui.theme.harnessColors
import kotlinx.coroutines.launch

/** The palettes, as the web's `THEMES` names them. */
internal val THEME_CARDS = listOf(
    Triple(ThemePalette.Jarvis, "Jarvis", "Violet surfaces with a cyan-to-orange gradient."),
    Triple(ThemePalette.Neutral, "Neutral", "Plain greys."),
)

/**
 * General → Appearance. The theme is a palette: each card draws the app in it, light and dark side by side. Light or dark
 * follows the device unless chosen. Saved on this device at once, so there is nothing to confirm.
 */
@Composable
internal fun AppearanceSection(repository: HarnessRepository) {
    val mode by repository.collectSettings { it.mode }
    val palette by repository.collectSettings { it.palette }
    val timeFormat by repository.collectSettings { it.timeFormat }
    val workDayStart by repository.collectSettings { it.workDayStart }
    val taskMascots by repository.collectSettings { it.taskMascots }
    val taskViewDesignId by repository.collectSettings { it.taskViewDesignId }
    val codeWrap by repository.collectSettings { it.codeWrap }
    val codeViewWrap by repository.collectSettings { it.codeViewWrap }
    val timelineNewestFirst by repository.collectSettings { it.timelineNewestFirst }
    val mediaSeparate by repository.collectSettings { it.mediaSeparate }
    val taskRecordFolds by repository.collectSettings { it.taskRecordFolds }
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    SettingsSectionPage(GeneralSection.Appearance) {
        SettingsGroup(title = "Chat view") {
            GroupRow { io.github.mitzacoder.kemiri.features.chat.ChatViewSwitch(repository) }
        }
        SettingsGroup(title = "Theme") {
            GroupRow {
                Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    THEME_CARDS.forEach { (palette, name, description) ->
                        ThemeCard(palette, name, description, chosen = palette == palette) { scope.launch { repository.setTheme(palette, mode) } }
                    }
                }
            }
            SettingsRow("Light or dark", hint = "Follows your device's setting unless you choose.", control = RowControl.Wide) {
                Row(Modifier.selectableGroup().fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ThemeMode.entries.forEach { mode ->
                        val chosen = mode == mode
                        FilterChip(
                            chosen, { scope.launch { repository.setTheme(palette, mode) } }, label = { Text(if (mode == ThemeMode.System) "Device" else mode.name) },
                            leadingIcon = when (mode) {
                                ThemeMode.Light -> ({ LucideGlyph(SettingsGlyphs.Sun, size = 16.dp) })
                                ThemeMode.Dark -> ({ LucideGlyph(SettingsGlyphs.Moon, size = 16.dp) })
                                ThemeMode.System -> null
                            },
                            border = FilterChipDefaults.filterChipBorder(true, chosen, borderColor = Jarvis.colors.borderStrong, selectedBorderColor = Jarvis.colors.accent2),
                            modifier = Modifier.heightIn(min = 44.dp).weight(1f),
                        )
                    }
                }
            }
        }
        SettingsGroup(title = "Tasks") {
            SettingsRow("Task mascots", hint = "Show coloured characters for agent work and tasks needing attention.") {
                SettingsSwitch(taskMascots, { on -> scope.launch { repository.setTaskMascots(on) } }, "Task mascots")
            }
        }
        SettingsGroup(title = "Time") {
            SettingsRow("Time format", hint = "Automatic follows your device locale. Saved on this device.", control = RowControl.Wide) {
                Row(Modifier.selectableGroup().fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TimeFormat.entries.forEach { format ->
                        FilterChip(timeFormat == format, { scope.launch { repository.setTimeFormat(format) } },
                            label = { Text(format.label) }, modifier = Modifier.heightIn(min = 44.dp).weight(1f))
                    }
                }
            }
        }
        SettingsGroup(title = "Waiting tasks") {
            SettingsRow("Waiting tasks come back at", term = "Work day start", hint = "A task waiting until a date returns at this time, in this device's time zone.") {
                TextButton(onClick = {
                    val time = java.time.LocalTime.parse(io.github.mitzacoder.kemiri.data.normalizeWorkDayStart(workDayStart))
                    android.app.TimePickerDialog(context, { _, hour, minute ->
                        scope.launch { repository.setWorkDayStart(String.format(java.util.Locale.ROOT, "%02d:%02d", hour, minute)) }
                    }, time.hour, time.minute, timeFormat == TimeFormat.Hour24 || (timeFormat == TimeFormat.Automatic && android.text.format.DateFormat.is24HourFormat(context))).show()
                }) { Text(displayWallTime(workDayStart)) }
            }
        }
        SettingsGroup(title = "Reading") {
            SettingsRow("Code font", hint = "Used in code, reports, artifacts and the terminal.") {
                var expanded by remember { mutableStateOf(false) }
                val chosen = LocalCodeFont.current
                Box(Modifier.fillMaxWidth()) {
                    OutlinedButton(onClick = { expanded = true }, modifier = Modifier.fillMaxWidth()) {
                        Text(chosen.label, Modifier.weight(1f))
                        LucideGlyph(Lucide.ChevronDown, size = 16.dp)
                    }
                    DropdownMenu(expanded, { expanded = false }) {
                        CodeFont.entries.forEach { font ->
                            DropdownMenuItem(
                                text = { Text(font.label) },
                                trailingIcon = if (font == chosen) ({ LucideGlyph(Lucide.Check, size = 16.dp) }) else null,
                                onClick = { expanded = false; scope.launch { repository.setCodeFont(font) } },
                            )
                        }
                    }
                }
                Text("const answer = 42;", fontFamily = codeFontFamily, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
            }
            SettingsRow("Code size", hint = "Source, diffs and code blocks.", control = RowControl.Wide) {
                FontSizeStepper("Code size", FontSizeKind.Code, LocalCodeSize.current, 13, "const answer = 42;") {
                    scope.launch { repository.setFontSize(FontSizeKind.Code, it) }
                }
            }
            SettingsRow("Terminal size", hint = "Changes the terminal text and fits its rows and columns.", control = RowControl.Wide) {
                val widthDp = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.width.toDp().value.toInt() }
                FontSizeStepper("Terminal size", FontSizeKind.Terminal, LocalTerminalSize.current, automaticTerminalFontSp(context, widthDp), "$ echo \"Hello\"") {
                    scope.launch { repository.setFontSize(FontSizeKind.Terminal, it) }
                }
            }
            if (TaskViewDesigns.entries.size > 1) {
                val taskViewDesign = TaskViewDesigns.resolve(taskViewDesignId)
                SettingsRow("Task view", hint = "${taskViewDesign.description} Saved on this device.", control = RowControl.Wide) {
                    Row(Modifier.selectableGroup().fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TaskViewDesigns.entries.forEach { design ->
                            FilterChip(taskViewDesign.id == design.id, { scope.launch { repository.setTaskViewDesign(design.id) } },
                                label = { Text(design.label) }, modifier = Modifier.heightIn(min = 44.dp))
                        }
                    }
                }
            }
            SettingsRow("Wrap chat code", hint = when (codeWrap) {
                "wrap" -> "Wrap lines"
                "scroll" -> "Scroll sideways"
                else -> "Use each view's default"
            })
            SettingsRow("Wrap source and diffs", hint = if (codeViewWrap) "Wrap lines" else "Scroll sideways")
            SettingsRow("Timeline order", hint = if (timelineNewestFirst) "Newest first" else "Oldest first")
            SettingsRow("Before and after images", hint = if (mediaSeparate) "Show separately" else "Compare side by side")
            SettingsRow("Task record folds", hint = if (taskRecordFolds.isEmpty()) "Use each row's default" else "Remember your open and closed rows")
            GroupRow {
                OutlinedButton(onClick = { scope.launch { repository.resetReadingChoices() } }) { Text("Reset reading choices") }
            }
        }
        Text("These choices are saved on this device.", Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgSubtle)
    }
}

@Composable
private fun ThemeCard(palette: ThemePalette, name: String, description: String, chosen: Boolean, onPick: () -> Unit) {
    val colors = Jarvis.colors
    Surface(
        Modifier.fillMaxWidth().selectable(chosen, role = Role.RadioButton, onClick = onPick).semantics { contentDescription = "$name theme. $description" },
        shape = RoundedCornerShape(14.dp), color = cardColor(colors),
        border = if (chosen) BorderStroke(2.dp, colors.accent2) else BorderStroke(1.dp, colors.borderStrong),
        shadowElevation = if (chosen) 3.dp else 0.dp,
    ) {
        Column {
            Row(Modifier.fillMaxWidth()) {
                ThemePreview(palette, dark = false, Modifier.weight(1f))
                ThemePreview(palette, dark = true, Modifier.weight(1f))
            }
            Row(Modifier.fillMaxWidth().background(cardColor(colors)).padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f)) {
                    Text(name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    Text(description, style = MaterialTheme.typography.bodySmall, color = colors.fgMuted)
                }
                if (chosen) Box(Modifier.size(20.dp).background(colors.accent2, CircleShape), contentAlignment = Alignment.Center) {
                    LucideGlyph(Lucide.Check, size = 12.dp, tint = androidx.compose.ui.graphics.Color.White)
                } else Box(Modifier.size(20.dp).border(1.dp, colors.borderStrong, CircleShape))
            }
        }
    }
}

/** A small drawing of the app in one palette and mode: its page, a sidebar, a message pair and the gradient. */
@Composable
internal fun ThemePreview(palette: ThemePalette, dark: Boolean, modifier: Modifier = Modifier) {
    val preview = harnessColors(palette, dark)
    Box(modifier.height(92.dp).background(preview.bg)) {
        Row(Modifier.fillMaxSize()) {
            Column(Modifier.width(26.dp).fillMaxHeight().background(preview.surface).padding(5.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                repeat(3) { Box(Modifier.fillMaxWidth().height(5.dp).background(if (it == 0) preview.surface2 else preview.border, RoundedCornerShape(2.dp))) }
            }
            Column(Modifier.weight(1f).fillMaxHeight().padding(8.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(Modifier.align(Alignment.End).width(46.dp).height(12.dp).background(preview.userBubble(), RoundedCornerShape(6.dp)))
                Box(Modifier.fillMaxWidth(0.8f).height(6.dp).background(preview.fgMuted.copy(alpha = .5f), RoundedCornerShape(3.dp)))
                Box(Modifier.fillMaxWidth(0.55f).height(6.dp).background(preview.fgSubtle.copy(alpha = .5f), RoundedCornerShape(3.dp)))
                Spacer(Modifier.weight(1f))
                Box(Modifier.fillMaxWidth().height(14.dp).background(preview.surface2, RoundedCornerShape(7.dp)).padding(horizontal = 4.dp)) {
                    Box(Modifier.align(Alignment.CenterEnd).size(8.dp).background(preview.grad(), CircleShape))
                }
            }
        }
    }
}

@Composable
private fun FontSizeStepper(label: String, kind: FontSizeKind, preference: Int?, automaticSize: Int, sample: String, onChange: (Int?) -> Unit) {
    val size = preference ?: automaticSize
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { onChange((size - 1).coerceIn(kind.range)) }, enabled = size > kind.range.first,
                modifier = Modifier.semantics { contentDescription = "Decrease $label" }) { Text("−") }
            Text(if (preference == null) "Automatic" else "$size sp", Modifier.weight(1f), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
            OutlinedButton(onClick = { onChange((size + 1).coerceIn(kind.range)) }, enabled = size < kind.range.last,
                modifier = Modifier.semantics { contentDescription = "Increase $label" }) { Text("+") }
            TextButton(onClick = { onChange(null) }, enabled = preference != null,
                modifier = Modifier.semantics { contentDescription = "Reset $label" }) { Text("Auto") }
        }
        Text(sample, fontFamily = codeFontFamily, fontSize = size.sp, lineHeight = (size * 1.5f).sp, color = Jarvis.colors.fgMuted)
    }
}
