package io.github.mitzacoder.kemiri.features.chat

import android.content.Context
import android.widget.Toast
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.*
import io.github.mitzacoder.kemiri.data.GoneProjects
import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.features.tasks.LocalTaskLinks
import io.github.mitzacoder.kemiri.features.tasks.rememberReducedMotion
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.ChatPage
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.mix
import io.github.mitzacoder.kemiri.ui.theme.textStyle
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer

/**
 * Keeps a choice only while it differs from what the chat does by itself ([automatic]). A card he folds and opens again is
 * then an ordinary card, which folds after his next message.
 */
internal fun rememberFold(choices: Map<String, Boolean>, key: String, folded: Boolean, automatic: Boolean, limit: Int = 300): Map<String, Boolean> =
    if (folded == automatic) choices - key else ((choices - key) + (key to folded)).entries.toList().takeLast(limit).associate { it.toPair() }

/** Which cards the owner folded or opened himself, on this device. His choice wins over the automatic one. */
internal class ChatPageFolds private constructor(context: Context) {
    private val preferences = context.getSharedPreferences("chat-page-folds", Context.MODE_PRIVATE)
    private val serializer = MapSerializer(String.serializer(), Boolean.serializer())
    private var choices by mutableStateOf(preferences.getString("folds-v1", null)
        ?.let { runCatching { wireJson.decodeFromString(serializer, it) }.getOrNull() }.orEmpty())

    private fun key(context: ProjectScreenContext, card: ChatPageCard) = "${context.backend.config.key}|${context.route.projectId}|${card.key}"
    fun folded(context: ProjectScreenContext, card: ChatPageCard): Boolean = choices[key(context, card)] ?: card.folded
    fun choose(context: ProjectScreenContext, card: ChatPageCard, folded: Boolean) {
        choices = rememberFold(choices, key(context, card), folded, card.folded)
        preferences.edit().putString("folds-v1", wireJson.encodeToString(serializer, choices)).apply()
    }

    fun forgetProjects(gone: GoneProjects) {
        val left = choices.filterKeys { !gone.matchesKey(it) }
        if (left.size == choices.size) return
        choices = left
        preferences.edit().putString("folds-v1", wireJson.encodeToString(serializer, left)).apply()
    }

    companion object {
        private var shared: ChatPageFolds? = null
        @Synchronized fun of(context: Context): ChatPageFolds = shared ?: ChatPageFolds(context.applicationContext).also { shared = it }
    }
}

private val foldEasing = CubicBezierEasing(.2f, .8f, .2f, 1f)

/** The card's last drawn height and picture, so a fold starts from what is on screen. Read and written by layout only. */
private class CardFrame {
    var height = 0
    var picture = IntRect.Zero
    var fromHeight = 0
    var fromPicture = IntRect.Zero
    var tapped = false
    var openedByTap = false
}

private fun between(from: Int, to: Int, part: Float) = (from + (to - from) * part).roundToInt()

/**
 * Pages made for the owner, as one card in the chat. The words fold and open it, the picture opens the page. The picture
 * itself moves between its small and large place. [animateChanges] says whether a fold he did not tap may move: only while
 * the chat follows its end, where the list holds the last row still. Discuss writes to
 * [discussIn].
 */
@Composable
internal fun ChatPageCardView(context: ProjectScreenContext, card: ChatPageCard, discussIn: Destination.Chat, animateChanges: () -> Boolean) {
    val android = LocalContext.current
    val colors = Jarvis.colors
    val folds = remember(android) { ChatPageFolds.of(android) }
    val open = !folds.folded(context, card)
    val keepPosition = LocalKeepTranscriptPosition.current
    val still = rememberReducedMotion()
    val wide = showsTurnOrbs()
    val largeText = LocalDensity.current.fontScale > 1.3f
    val links = LocalTaskLinks.current
    fun taskTitle(page: ChatPage) = page.taskId?.let { links?.title(it) } ?: page.taskTitle
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    val page = card.pages.firstOrNull { it.id == chosen } ?: card.pages.first()
    val several = card.pages.size > 1

    val frame = remember { CardFrame() }
    val progress = remember(open) {
        val moves = frame.height > 0 && !still && (frame.tapped || animateChanges())
        frame.fromHeight = frame.height
        frame.fromPicture = frame.picture
        frame.tapped = false
        Animatable(if (moves) 0f else 1f)
    }
    val whole = remember { BringIntoViewRequester() }
    LaunchedEffect(progress) {
        progress.animateTo(1f, tween(320, easing = foldEasing))
        // A card he opens near the end of the screen continues below it.
        if (frame.openedByTap) { frame.openedByTap = false; whole.bringIntoView() }
    }

    fun openPage(target: ChatPage, newest: Boolean = false) =
        context.navigate(Destination.Artifact(context.route, target.artifactId, if (newest) null else target.version))

    val shape = RoundedCornerShape(18.dp)
    val headStart = if (open) 14.dp else if (several) 88.dp else 84.dp
    Layout(modifier = Modifier.bringIntoViewRequester(whole).widthIn(max = 560.dp).fillMaxWidth().clip(shape).background(colors.surface.mix(colors.bg, 60f)).border(1.dp, colors.border, shape),
        content = {
            CardWords(card, page, open, wide, largeText, ::taskTitle, Modifier.layoutId("words").padding(start = headStart, end = 6.dp),
                toggle = {
                    if (!open) keepPosition()
                    frame.tapped = true
                    frame.openedByTap = !open
                    folds.choose(context, card, open)
                },
                openNewest = { openPage(page, newest = true) })
            if (!open && several) card.pages.drop(1).take(2).reversed().forEach { behind ->
                ChatPagePicture(context, behind, large = false, Modifier.layoutId("behind").clip(RoundedCornerShape(7.dp)).border(1.dp, colors.border, RoundedCornerShape(7.dp)))
            }
            val pictureShape = RoundedCornerShape(if (open) 12.dp else 8.dp)
            ChatPagePicture(context, page, large = open, Modifier.layoutId("picture").clip(pictureShape).border(1.dp, colors.border, pictureShape)
                .clickable(role = Role.Button, onClickLabel = "Open the page") { openPage(page) }
                .clearAndSetSemantics {
                    contentDescription = "Open ${page.title}"
                    role = Role.Button
                    onClick("Open the page") { openPage(page); true }
                })
            if (open) Column(Modifier.layoutId("rest").graphicsLayer { alpha = progress.value }) {
                if (several) {
                    Text(buildAnnotatedString {
                        withStyle(SpanStyle(color = colors.fg, fontSize = 14.sp, fontWeight = FontWeight.Bold)) { append(page.title) }
                        page.sentence?.let { append("  "); append(it) }
                    }, Modifier.padding(start = 14.dp, end = 14.dp, top = 9.dp), style = textStyle(0.8125f, 1.5f), color = colors.fgMuted)
                }
                if (page.latestVersion > page.version) NewestLink(page, Modifier.padding(start = 6.dp)) { openPage(page, newest = true) }
                if (several) PagePicks(context, card.pages, page) { chosen = it.id }
                CardActions(context, page, taskTitle(page) ?: page.job?.title, discussIn)
            }
        }) { measurables, constraints ->
        fun measurable(id: String) = measurables.firstOrNull { it.layoutId == id }
        val width = constraints.maxWidth
        val part = progress.value
        val loose = Constraints(minWidth = width, maxWidth = width)
        val words = measurable("words")!!.measure(loose)
        val rest = measurable("rest")?.measure(loose)
        val inset = 8.dp.roundToPx()
        val target: IntRect
        val height: Int
        if (open) {
            val pictureWidth = width - 2 * inset
            target = IntRect(IntOffset(inset, words.height), IntSize(pictureWidth, pictureWidth * 9 / 16))
            height = target.bottom + (rest?.height ?: 0)
        } else {
            val behind = if (several) 6.dp.roundToPx() else 0
            val size = IntSize((if (several) 62 else 66).dp.roundToPx(), (if (several) 35 else 37).dp.roundToPx())
            height = maxOf(words.height, size.height + behind + 2 * inset)
            target = IntRect(IntOffset(inset, (height - size.height - behind) / 2 + behind), size)
        }
        val shown = IntRect(between(frame.fromPicture.left, target.left, part), between(frame.fromPicture.top, target.top, part),
            between(frame.fromPicture.right, target.right, part), between(frame.fromPicture.bottom, target.bottom, part))
        val picture = measurable("picture")!!.measure(Constraints.fixed(shown.width.coerceAtLeast(0), shown.height.coerceAtLeast(0)))
        val behind = measurables.filter { it.layoutId == "behind" }.map { it.measure(Constraints.fixed(target.width, target.height)) }
        frame.height = between(frame.fromHeight, height, part)
        frame.picture = shown
        layout(width, frame.height) {
            words.place(0, 0)
            rest?.place(0, target.bottom)
            behind.forEachIndexed { index, small ->
                val step = behind.size - index
                small.placeWithLayer(target.left + (5 * step).dp.roundToPx(), target.top - (3 * step).dp.roundToPx()) { alpha = part }
            }
            picture.place(shown.left, shown.top)
        }
    }
}

/** The part that folds and opens: what it is, one sentence, and when it was saved. */
@Composable
private fun CardWords(card: ChatPageCard, page: ChatPage, open: Boolean, wide: Boolean, largeText: Boolean, taskTitle: (ChatPage) -> String?,
    modifier: Modifier, toggle: () -> Unit, openNewest: () -> Unit) {
    val colors = Jarvis.colors
    val several = card.pages.size > 1
    // The count stays readable beside a long task title.
    val origin = if (several) pageCardOrigin(card, taskTitle) else null
    val title = if (several) listOfNotNull(origin, pageCardCount(card)).joinToString(", ") else page.title
    val about = if (several) pageCardNames(card.pages) else page.sentence
    val newest = card.pages.first()
    val time = listOfNotNull("Version ${newest.version}".takeIf { !several && newest.version > 1 }, clockTime(isoMs(newest.savedAt))).joinToString(" · ")
    val replaced = !open && !several && page.latestVersion > page.version
    val turn by animateFloatAsState(if (open) 90f else 0f, tween(if (rememberReducedMotion()) 0 else 280, easing = foldEasing), label = "fold")
    val lines = if (open) Int.MAX_VALUE else 1
    @Composable fun Time() = Text(time, style = textStyle(0.75f, 1.25f / 0.75f), color = colors.fgMuted, maxLines = 1)
    @Composable fun Chevron() = LucideGlyph(Lucide.ChevronRight, Modifier.padding(end = 5.dp).graphicsLayer { rotationZ = turn }, size = 16.dp, tint = colors.fgSubtle)
    Column(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).clip(RoundedCornerShape(9.dp)).semantics { stateDescription = if (open) "Expanded" else "Collapsed" }
                .clickable(role = Role.Button, onClickLabel = if (open) "Fold" else "Unfold", onClick = toggle)
                .heightIn(min = 57.dp).padding(vertical = if (open) 10.dp else 8.dp),
                verticalAlignment = if (open) Alignment.Top else Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.Center) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                        val style = textStyle(0.9375f, 1.35f, 650)
                        if (origin != null && !open) Row(Modifier.weight(1f)) {
                            Text(origin, Modifier.weight(1f, fill = false), style = style, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(", ${pageCardCount(card)}", style = style, color = colors.fg, maxLines = 1)
                        } else Text(title, Modifier.weight(1f), style = style, color = colors.fg, maxLines = lines, overflow = TextOverflow.Ellipsis)
                        if (open && !largeText) { Time(); Chevron() }
                    }
                    if (about != null) Text(about, Modifier.padding(end = if (open) 10.dp else 0.dp), style = textStyle(0.8125f, 1.45f), color = colors.fgMuted,
                        maxLines = lines, overflow = TextOverflow.Ellipsis)
                    if (open && largeText) Time()
                }
                if (!open || largeText) {
                    Spacer(Modifier.width(8.dp))
                    if (!open && wide) { Time(); Spacer(Modifier.width(8.dp)) }
                    if (!(replaced && !largeText)) Chevron()
                }
            }
            if (replaced && !largeText) NewestLink(page, onClick = openNewest)
        }
        if (replaced && largeText) NewestLink(page, onClick = openNewest)
    }
}

/** A newer version exists, maybe in another chat, so this opens it instead of scrolling to it. */
@Composable
private fun NewestLink(page: ChatPage, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Box(modifier.clip(RoundedCornerShape(9.dp)).clickable(role = Role.Button, onClickLabel = "Open the newest version", onClick = onClick)
        .semantics { contentDescription = "Open version ${page.latestVersion} of ${page.title}, the newest" }
        .heightIn(min = 48.dp).padding(horizontal = 8.dp), contentAlignment = Alignment.CenterStart) {
        Text("See version ${page.latestVersion}", Modifier.clearAndSetSemantics {}, style = textStyle(0.8125f, 1.4f, 550), color = Jarvis.colors.link, maxLines = 1)
    }
}

/** The pages of one card, three beside each other. A tap shows that page large; its large picture then opens it. */
@Composable
private fun PagePicks(context: ProjectScreenContext, pages: List<ChatPage>, shown: ChatPage, choose: (ChatPage) -> Unit) {
    val colors = Jarvis.colors
    val shape = RoundedCornerShape(9.dp)
    Column(Modifier.padding(start = 8.dp, end = 8.dp, top = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        pages.chunked(3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { page ->
                    key(page.id) {
                        val selected = page.id == shown.id
                        Column(Modifier.weight(1f).clip(shape).selectable(selected, role = Role.Tab, onClick = { choose(page) })) {
                            ChatPagePicture(context, page, large = false, Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(shape)
                                .border(if (selected) 2.dp else 1.dp, if (selected) colors.accent2 else colors.border, shape).clearAndSetSemantics {})
                            Text(page.title, Modifier.padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 2.dp), style = textStyle(0.78f, 1.4f, if (selected) 600 else 400),
                                color = if (selected) colors.fg else colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun CardActions(context: ProjectScreenContext, page: ChatPage, task: String?, discussIn: Destination.Chat) {
    val colors = Jarvis.colors
    val android = LocalContext.current
    val scope = rememberCoroutineScope()
    val artifact = remember(page, context.route) { page.asArtifact(context.route.projectId, context.route.threadId ?: "main") }
    val pin = rememberArtifactPinAction(context, artifact)
    val shape = RoundedCornerShape(9.dp)
    Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(task.orEmpty(), Modifier.weight(1f), style = textStyle(0.78f, 1.4f), color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Row(Modifier.clip(shape).clickable(role = Role.Button, onClickLabel = "Attach it to your next message") {
            scope.launch {
                try { discuss(android, context, artifact, discussIn) }
                catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { Toast.makeText(android, "Could not attach the page. Try again.", Toast.LENGTH_SHORT).show() }
            }
        }.semantics { contentDescription = "Discuss ${page.title}" }.heightIn(min = 48.dp).padding(horizontal = 9.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LucideGlyph(Lucide.MessageSquare, size = 15.dp, tint = colors.fgMuted)
            Text("Discuss", Modifier.clearAndSetSemantics {}, style = textStyle(0.8125f, 1.4f, 550), color = colors.fgMuted, maxLines = 1)
        }
        if (pin != null) Box(Modifier.size(48.dp).clip(shape).toggleable(page.pinned, enabled = pin.enabled, role = Role.Switch) { pin.invoke() }
            .semantics { contentDescription = "Pin ${page.title}" }, contentAlignment = Alignment.Center) {
            LucideGlyph(Lucide.Pin, size = 15.dp, tint = if (page.pinned) colors.link else colors.fgMuted, filled = page.pinned)
        }
    }
}

/** The page goes to the message box of [chat], and that chat opens when it is not the one on screen. */
private suspend fun discuss(android: Context, context: ProjectScreenContext, artifact: io.github.mitzacoder.kemiri.protocol.Artifact, chat: Destination.Chat) {
    appendArtifactReviewDraft(android, context, chat, discussHeader(artifact), artifact.taskId, discussion = true)
    if (!sameThread(context.route.threadId, chat.threadId)) context.navigate(chat)
}
