package io.github.mitzacoder.kemiri.features.panels

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.protocol.ContextActivityModelSpeedsItem
import io.github.mitzacoder.kemiri.ui.theme.Jarvis

private fun speedLabel(value: Double) = if (value >= 100) "%.0f".format(value) else "%.1f".format(value)

@Composable internal fun ModelSpeeds(models: List<ContextActivityModelSpeedsItem>) {
    var provider by rememberSaveable { mutableStateOf("") }
    var model by rememberSaveable { mutableStateOf("") }
    var days by rememberSaveable { mutableLongStateOf(7L) }
    var menu by remember { mutableStateOf(false) }
    val selected = models.find { it.provider == provider && it.model == model } ?: models.firstOrNull()
    val muted = Jarvis.colors.fgMuted
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        GlanceHeading("Model speeds", "This project")
        if (selected == null) {
            Text("Waiting for timed requests", style = MaterialTheme.typography.bodySmall, color = muted)
            return@Column
        }
        Box {
            OutlinedButton(onClick = { menu = true }) { Text("${selected.provider} / ${selected.model}  ▾") }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                models.forEach { item ->
                    DropdownMenuItem(text = { Text("${item.provider} / ${item.model}") }, onClick = {
                        provider = item.provider
                        model = item.model
                        menu = false
                    })
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            selected.ranges.forEach { range ->
                FilterChip(days == range.days, { days = range.days }, { Text(if (range.days == 1L) "24 h" else "${range.days} d") })
            }
        }
        val range = selected.ranges.find { it.days == days } ?: return@Column
        if (range.latencyMs == null) {
            Text("No timed requests in this range", style = MaterialTheme.typography.bodySmall, color = muted)
            return@Column
        }
        val buckets = range.buckets
        SpeedChart("Generation", range.generation, range.generationSamples, "tok/s", buckets.map { it.generation })
        SpeedChart("Prompt · estimate", range.prompt, range.promptSamples, "tok/s", buckets.map { it.prompt })
        if (range.prompt == null) Text(range.unavailable, style = MaterialTheme.typography.bodySmall, color = muted)
        val label = when (range.latencySource) {
            "fit" -> "Latency · intercept"
            "small" -> "Latency · ≤512 tokens"
            else -> "First token · all sizes"
        }
        SpeedChart(label, range.latencyMs, range.latencySamples, "ms", buckets.map { it.latencyMs }, buckets.map { it.latencySource != "fit" })
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            listOf(if (days == 1L) "24 h ago" else "$days d ago", if (days == 1L) "Hourly" else "Daily", "Now").forEach {
                Text(it, style = MaterialTheme.typography.labelSmall, color = muted)
            }
        }
        Text("Generation: median, ≥32 output tokens and ≥50 ms. Prompt and latency: fitted from time to first token, including queue and network. Pale bars: median first token instead. Gaps: no estimate.", style = MaterialTheme.typography.bodySmall, color = muted)
    }
}

@Composable private fun SpeedChart(label: String, value: Double?, count: Long, unit: String, bars: List<Double?>, fallback: List<Boolean> = emptyList()) {
    val primary = MaterialTheme.colorScheme.primary
    val muted = Jarvis.colors.fgMuted
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.labelMedium, color = muted)
        Text(if (value == null) "—" else "${speedLabel(value)} $unit · n=$count", style = MaterialTheme.typography.labelLarge)
    }
    val peak = bars.filterNotNull().maxOrNull()
    if (peak == null) {
        if (value != null) Text("No bucket estimates", style = MaterialTheme.typography.labelSmall, color = muted)
        return
    }
    Canvas(Modifier.fillMaxWidth().height(38.dp)) {
        val step = size.width / bars.size
        bars.forEachIndexed { index, rate ->
            if (rate == null) return@forEachIndexed
            val height = size.height * (rate / peak.coerceAtLeast(0.001)).toFloat()
            drawRect(primary.copy(alpha = if (fallback.getOrNull(index) == true) .32f else .8f), Offset(index * step, size.height - height), Size(step * .82f, height))
        }
    }
    Text("0 – ${speedLabel(peak)} $unit", style = MaterialTheme.typography.labelSmall, color = muted)
}
