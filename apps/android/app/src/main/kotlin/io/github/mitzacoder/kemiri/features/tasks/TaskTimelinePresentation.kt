package io.github.mitzacoder.kemiri.features.tasks

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

internal fun timelineDay(at: String, now: Long, zone: ZoneId = ZoneId.systemDefault()): String {
    val date = runCatching { Instant.parse(at).atZone(zone).toLocalDate() }.getOrNull() ?: return at
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    return when (date) {
        today -> "Today"
        today.minusDays(1) -> "Yesterday"
        else -> date.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))
    }
}
