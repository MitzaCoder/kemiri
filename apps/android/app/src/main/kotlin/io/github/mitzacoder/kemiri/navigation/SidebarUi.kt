package io.github.mitzacoder.kemiri.navigation

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.github.mitzacoder.kemiri.features.status.StatusGlyphs
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideIcon
import io.github.mitzacoder.kemiri.ui.components.TaskMascotKind
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.mix

internal fun attentionIcon(kind: AttentionKind): LucideIcon = when (kind) {
    AttentionKind.Question -> StatusGlyphs.CircleHelp
    AttentionKind.Warning -> StatusGlyphs.TriangleAlert
    AttentionKind.Steps -> StatusGlyphs.ListChecks
    AttentionKind.Review -> StatusGlyphs.CheckCheck
    AttentionKind.Task -> Lucide.CircleAlert
    else -> StatusGlyphs.CircleX
}

/** The fallback picture when mascots are off or the row has no mascot kind. */
internal fun projectFallbackIcon(action: AttentionAction?, mascotKind: TaskMascotKind?): LucideIcon? = when {
    action != null -> attentionIcon(action.kind)
    mascotKind == TaskMascotKind.Working -> Lucide.LoaderCircle
    mascotKind == TaskMascotKind.Clarifying -> StatusGlyphs.CircleHelp
    mascotKind == TaskMascotKind.Failed -> StatusGlyphs.CircleX
    else -> null
}

@Composable
internal fun AttentionCountPill(count: Long, tone: AttentionNumberTone, modifier: Modifier = Modifier) {
    val colors = Jarvis.colors
    val background = when (tone) {
        AttentionNumberTone.Warn -> colors.warning.copy(alpha = .13f)
        AttentionNumberTone.Calm -> colors.surface2
        AttentionNumberTone.Bad -> colors.danger.copy(alpha = .13f)
    }
    val foreground = when (tone) {
        AttentionNumberTone.Warn -> colors.warning.mix(colors.fg, 62f)
        AttentionNumberTone.Calm -> colors.fgMuted
        AttentionNumberTone.Bad -> colors.danger.mix(colors.fg, 78f)
    }
    Surface(modifier.height(18.dp), shape = RoundedCornerShape(9.dp), color = background, contentColor = foreground) {
        Box(Modifier.defaultMinSize(minWidth = 20.dp).height(18.dp).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
            Text(
                if (count > 99) "99+" else count.toString(),
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, lineHeight = 11.sp, fontWeight = FontWeight(650), fontFeatureSettings = "tnum"),
            )
        }
    }
}

@Composable internal fun UnreadDot() {
    Box(Modifier.size(6.dp).background(Jarvis.colors.accent2, CircleShape))
}

@Composable internal fun WorkingSpinner() {
    CircularProgressIndicator(Modifier.size(12.dp), color = Jarvis.colors.accent2, strokeWidth = 1.6.dp)
}
