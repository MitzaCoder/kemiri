package io.github.mitzacoder.kemiri.features.browser

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.*
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.*
import kotlinx.coroutines.*
import java.util.UUID

import androidx.compose.ui.platform.*
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.*
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.ui.geometry.Offset
import androidx.core.net.toUri

@Composable
internal fun MenuRow(label: String, enabled: Boolean = true, action: () -> Unit) {
    TextButton(action,Modifier.fillMaxWidth(),enabled = enabled) { Text(label,Modifier.fillMaxWidth()) }
}

@Composable
internal fun BrowserTabRow(name: String, detail: String, selectedTab: Boolean, choose: () -> Unit, close: () -> Unit,
    nested: Boolean = false, enabled: Boolean = true) {
    Row(Modifier.fillMaxWidth().padding(start = if (nested) 20.dp else 0.dp).heightIn(min = 60.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).semantics { selected = selectedTab }.clickable(enabled = enabled,onClick = choose).padding(vertical = 8.dp)) {
            Text((if (selectedTab) "✓  " else "") + name, fontWeight = FontWeight.Medium)
            Text(detail,style = MaterialTheme.typography.bodySmall,color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        IconButton(close,enabled = enabled) { LucideGlyph(Lucide.X,contentDescription = "Close $name") }
    }
}

@Composable
internal fun BrowserToolbar(
    tab: BrowserTab, page: BrowserPage, address: String, count: Int, driving: Boolean, short: Boolean,
    edit: Boolean, editing: (Boolean) -> Unit, section: (String) -> Unit, close: () -> Unit, go: (String,String?) -> Unit,
) {
    val narrow = (LocalWindowInfo.current.containerSize.width / LocalDensity.current.density) < 360
    val child = tab.rootPageId != page.pageId
    val loading = page.load == "loading"
    val title = if (child) "Window · ${page.origin.removePrefix("https://")}" else listOfNotNull(tab.taskId,tab.label).joinToString(" ")
    @Composable fun more() {
        IconButton({ section("More") }) { LucideGlyph(Lucide.MoreHorizontal,contentDescription = "More") }
    }
    @Composable fun tabs() {
        IconButton({ section("All tabs") },Modifier.semantics { contentDescription = "All tabs, $count" }) {
            Text(count.toString(),Modifier.border(1.dp,LocalContentColor.current,RoundedCornerShape(6.dp)).padding(horizontal = 5.dp),
                style = MaterialTheme.typography.labelLarge)
        }
    }
    if (!short && !edit) {
        Row(Modifier.fillMaxWidth(),verticalAlignment = Alignment.CenterVertically) {
            IconButton(close) { LucideGlyph(Lucide.X,contentDescription = "Close Browser") }
            Text(title,Modifier.weight(1f).clickable { section("All tabs") }.padding(vertical = 10.dp),maxLines = 1,
                overflow = TextOverflow.Ellipsis,style = MaterialTheme.typography.titleSmall)
            tabs()
            IconButton({ go("new",null) },enabled = driving) { LucideGlyph(Lucide.Plus,contentDescription = "New tab") }
            more()
        }
    }
    Row(Modifier.fillMaxWidth().heightIn(min=48.dp),verticalAlignment = Alignment.CenterVertically) {
        if (edit) {
            val focus = remember { FocusRequester() }
            var value by remember { mutableStateOf(TextFieldValue(address,TextRange(0,address.length))) }
            var invalid by remember { mutableStateOf(false) }
            BasicTextField(value,{ value = it; invalid = false },Modifier.weight(1f).focusRequester(focus).padding(horizontal = 12.dp)
                .semantics { contentDescription = "Address" },singleLine = true,readOnly = !driving,
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = if (invalid) MaterialTheme.colorScheme.error else LocalContentColor.current),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri,imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = {
                    val text = value.text.trim()
                    val url = if ("://" in text) text else "https://$text"
                    val uri = url.toUri()
                    if (uri.scheme !in listOf("https","http") || uri.host.isNullOrBlank() || url.any { it.isWhitespace() }) invalid = true
                    else go("go",url)
                }))
            TextButton({ editing(false) }) { Text("Cancel") }
            LaunchedEffect(Unit) { focus.requestFocus() }
        } else {
            if (short) tabs()
            IconButton({ go("back",null) },enabled = driving && page.canBack) { LucideGlyph(Lucide.ChevronLeft,contentDescription = "Back") }
            if (!short) {
                if (!narrow) IconButton({ go("forward",null) },enabled = driving && page.canForward) { LucideGlyph(Lucide.ChevronRight,contentDescription = "Forward") }
                IconButton({ go(if (loading) "cancel" else "reload",null) },enabled = driving) {
                    LucideGlyph(if (loading) Lucide.X else Lucide.Refresh,contentDescription = if (loading) "Cancel loading" else "Reload")
                }
            }
            Row(Modifier.weight(1f).padding(end = 6.dp).clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainer),
                verticalAlignment = Alignment.CenterVertically) {
                val secure = page.security == "secure"
                IconButton({ section("Connection") }) {
                    LucideGlyph(if (secure) Lucide.Lock else Lucide.Info,size = 18.dp,
                        contentDescription = if (secure) "Secure connection" else if (page.security == "insecure") "Not secure" else "Connection details")
                }
                val muted = MaterialTheme.colorScheme.onSurfaceVariant
                Text(buildAnnotatedString {
                    append(page.origin.removePrefix("https://").ifEmpty { "New tab" })
                    withStyle(SpanStyle(color = muted)) { if (page.origin.isNotEmpty() && address.startsWith(page.origin)) append(address.removePrefix(page.origin)) }
                },Modifier.weight(1f).clickable { editing(true) }.padding(top = 10.dp,bottom = 10.dp,end = 6.dp),
                    style = MaterialTheme.typography.bodyMedium.copy(textDirection = androidx.compose.ui.text.style.TextDirection.Ltr),maxLines = 1,overflow = TextOverflow.Ellipsis)
            }
            if (short) more()
        }
    }
    if (loading) {
        LinearProgressIndicator(Modifier.fillMaxWidth().height(2.dp))
        page.pendingHost?.let { Text("Loading $it…",Modifier.padding(horizontal = 12.dp),style = MaterialTheme.typography.bodySmall,maxLines = 1) }
    }
}

@Composable
internal fun DriverDock(tab: BrowserTab, driver: String, online: Boolean, driving: Boolean, live: Boolean,
    short: Boolean, pending: String, stopping: Boolean, available: Boolean, stop: () -> Unit, control: () -> Unit) {
    val stopped = tab.stopped == true
    val width = (LocalWindowInfo.current.containerSize.width / LocalDensity.current.density)
    val large = LocalDensity.current.fontScale > 1.3f
    val detail = when {
        !online -> "Offline · Stop unavailable"
        stopped -> "Agent stopped"
        !available -> "Manual control unavailable"
        tab.standIn != null && tab.standIn !is BrowserStandInDatalist -> "Page question"
        !live -> if (tab.control != null && !driving) "Private" else "Waiting for picture"
        tab.held == true -> "Live · Agent waiting"
        driving -> "Live · Agent paused"
        else -> "Live" + (tab.steps.lastOrNull()?.text?.let { " · $it" } ?: "")
    }
    HorizontalDivider()
    @Composable fun status(modifier: Modifier) {
        Column(modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
            Text(if (width < 360 && online) driver.removeSuffix(" driving") else driver,
                style = MaterialTheme.typography.labelLarge,maxLines = 1,overflow = TextOverflow.Ellipsis)
            Text(buildAnnotatedString {
                if (live && detail.startsWith("Live")) withStyle(SpanStyle(color = androidx.compose.ui.graphics.Color(0xff399669))) { append("● ") }
                append(detail)
            },style = MaterialTheme.typography.bodySmall,color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = if (!online) 2 else 1,overflow = TextOverflow.Ellipsis)
        }
    }
    if (large) status(Modifier.fillMaxWidth().padding(horizontal = 8.dp))
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp).heightIn(min = if (short) 56.dp else 64.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp,Alignment.End),verticalAlignment = Alignment.CenterVertically) {
        if (!large) status(Modifier.weight(1f))
        val label = if (stopped) "Resume" else "Stop"
        TextButton(stop,Modifier.semantics { contentDescription = "$label agent on ${tab.label}" },enabled = online && !stopping,
            colors = ButtonDefaults.textButtonColors(contentColor = if (stopped) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error)) {
            if (width >= 400 && !stopped) LucideGlyph(Lucide.Square,size = 16.dp)
            Text(label)
        }
        Button(control,Modifier.heightIn(min=48.dp),enabled = online && pending.isEmpty() && available && (driving || tab.loaded),
            contentPadding = PaddingValues(horizontal = 14.dp)) {
            Text(pending.ifEmpty { if (driving) "Hand back" else "Take over" })
        }
    }
}
