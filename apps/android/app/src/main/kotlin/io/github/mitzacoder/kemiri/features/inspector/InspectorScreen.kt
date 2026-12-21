package io.github.mitzacoder.kemiri.features.inspector

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.mitzacoder.kemiri.data.*
import io.github.mitzacoder.kemiri.navigation.*
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.*
import java.text.DateFormat
import java.util.Date

private val colors = listOf(0xff6274af,0xff879fde,0xff9270ba,0xffc486bc,0xff4b95ba,0xffd69744,
    0xff578b73,0xff95b894,0xff49afa6,0xff91cccd,0xffd38869,0xffdcab81).map { Color(it) }
private val palette = categories.keys.zip(colors).toMap()
internal fun color(kind: String) = palette[kind] ?: Color.Gray

@Composable internal fun Note(value: String, modifier: Modifier = Modifier) {
    Text(value, modifier, style = MaterialTheme.typography.bodySmall, color = Jarvis.colors.fgMuted)
}
@Composable internal fun Heading(value: String) {
    Text(value, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
}
@Composable internal fun Tile(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().background(Jarvis.colors.surface2, RoundedCornerShape(14.dp)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp), content = content)
}
@Composable internal fun Choice(text: String, active: Boolean, click: () -> Unit) {
    Box(Modifier.background(if (active) Jarvis.colors.accent2.copy(alpha=.14f) else Color.Transparent, RoundedCornerShape(9.dp))
        .clickable(onClick = click).semantics { selected = active }.heightIn(min = 40.dp).padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
        Text(text, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold,
            color = if (active) Jarvis.colors.accent2 else Jarvis.colors.fgMuted)
    }
}
@Composable internal fun InspectorRow(name: String, value: String, kind: String? = null, detail: String? = null, click: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick=click).heightIn(min=44.dp).padding(vertical=5.dp),
        verticalAlignment=Alignment.CenterVertically, horizontalArrangement=Arrangement.spacedBy(9.dp)) {
        if (kind != null) Box(Modifier.size(10.dp).background(color(kind), RoundedCornerShape(3.dp)))
        Column(Modifier.weight(1f)) {
            Text(name, maxLines=2, overflow=TextOverflow.Ellipsis, style=MaterialTheme.typography.bodyMedium)
            if (detail != null) Note(detail)
        }
        Note(value)
        Text("›", color=Jarvis.colors.accent2)
    }
    HorizontalDivider(color=Jarvis.colors.border)
}

@Composable internal fun InspectorScreen(context: ProjectScreenContext, modifier: Modifier) {
    val route = context.route
    val client = context.backend.client
    val connection by client.state.collectAsStateWithLifecycle()
    val target = InspectorRequestTarget(projectId = route.projectId, threadId = route.threadId ?: MAIN_THREAD_ID, workerId = route.workerId)
    var refresh by remember { mutableIntStateOf(0) }
    key(target, client, connection.generation, refresh) {
        var model by remember { mutableStateOf<InspectorModel?>(null) }
        var error by remember { mutableStateOf<String?>(null) }
        LaunchedEffect(connection.status) {
            if (connection.status != ConnectionStatus.Ready || model != null) return@LaunchedEffect
            try {
                model = withContext(Dispatchers.Default) {
                    InspectorModel(checkNotNull(client.request(InspectorRequest(target=target)).timeline) { "No conversation data." })
                }
            } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message ?: "Could not inspect conversation." }
        }
        val data = model
        if (data == null) Column(modifier.padding(20.dp)) {
            Note(error ?: if (connection.status == ConnectionStatus.Ready) "Reading saved requests…" else "Waiting for the computer…")
            if (error != null) TextButton(onClick = { refresh++ }) { Text("Retry") }
        } else InspectorBody(context, target, data, modifier) { refresh++ }
    }
}

@Composable private fun InspectorBody(context: ProjectScreenContext, target: InspectorRequestTarget, data: InspectorModel,
    modifier: Modifier, refresh: () -> Unit) {
    var selected by rememberSaveable { mutableIntStateOf(data.columns.lastIndex) }
    val index = selected.coerceAtMost(data.columns.lastIndex)
    val column = data.columns.getOrNull(index)
    val outside = data.timeline.outside
    val tabs = (if (outside != null) listOf("Exchange") else listOf("Make-up", "Requests", "Items", "Findings")) +
        listOf("Internal", "Project", "Family")
    var tab by rememberSaveable(outside != null) { mutableStateOf(tabs.first()) }
    var mode by rememberSaveable { mutableStateOf("Parts") }
    var kind by rememberSaveable { mutableStateOf("") }
    var detail by rememberSaveable { mutableStateOf(false) }
    var part by remember { mutableStateOf<Part?>(null) }
    var evidence by remember { mutableStateOf<Finding?>(null) }
    val client = context.backend.client
    val extra = rememberInspectorScope(client, target, tab)
    val scope = rememberCoroutineScope()
    val scroll = rememberLazyListState()
    val filters = remember(evidence, data) { ItemFilters(evidence?.rows ?: data.items) }
    val member = data.timeline.family.firstOrNull { it.workerId == target.workerId && it.threadId == target.threadId }
    fun choose(i: Int) {
        selected = i
        if (mode == "Wire" && data.columns[i].request.recordingId == null) mode = "Parts"
        if (tab !in listOf("Make-up", "Requests")) tab = "Requests"
        detail = true; kind = ""
        scope.launch { scroll.scrollToItem(0) }
    }
    fun show(p: Part) { part = p }
    BackHandler(part != null || detail || evidence != null) {
        when { part != null -> part = null; evidence != null -> { evidence = null; tab = "Findings" }; else -> detail = false }
    }
    Box(modifier) {
        LazyColumn(Modifier.fillMaxSize(), state=scroll, contentPadding=PaddingValues(horizontal=16.dp, vertical=8.dp),
            verticalArrangement=Arrangement.spacedBy(5.dp)) {
            item {
                Row(verticalAlignment=Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(member?.title ?: target.workerId ?: target.threadId, style=MaterialTheme.typography.titleMedium, maxLines=2, overflow=TextOverflow.Ellipsis)
                        if (outside != null) Note("Outside agent · ${target.workerId ?: target.threadId}")
                        else Note("${target.workerId?.let { "Worker · $it" } ?: "Coordinator"} · ${data.columns.size} ${if (data.columns.size == 1) "request" else "requests"}")
                    }
                    TextButton(onClick=refresh) { Text("Refresh") }
                }
            }
            if (column != null && extra == null) item {
                Tile {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement=Arrangement.SpaceBetween) {
                        Metric("#${index+1} input", amount(column.total))
                        Metric("Standing", "≈ ${amount(column.fixed)}")
                        Metric("All sends", amount(data.input))
                        Metric("Cached", percent(data.cached,data.input))
                    }
                    Note((data.cost?.let { "${price(it)} in total" } ?: "Missing API prices") + " · ≈ shares by text size")
                }
                Timeline(data,index,::choose)
            }
            item {
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    for (name in tabs) Choice(name,tab==name) {
                        tab=name; detail=false; kind=""; evidence=null
                        scope.launch { scroll.scrollToItem(0) }
                    }
                }
                HorizontalDivider(color=Jarvis.colors.border)
            }
            when {
                extra != null -> scopedRequests(client, target, extra)
                tab == "Exchange" -> outsideExchange(client, target, outside.orEmpty())
                tab == "Family" -> items(data.timeline.family) { relative ->
                    val here = relative == member
                    InspectorRow(relative.title, if(here) "Here" else "Inspect", detail=listOfNotNull(relative.workerId ?: "Coordinator",relative.taskId).joinToString(" · ")) {
                        if (!here) context.navigate(Destination.Inspector(context.route.copy(threadId=relative.threadId,workerId=relative.workerId)))
                    }
                }
                column == null -> item { Note("No stored requests yet.") }
                tab == "Findings" -> {
                    item { Note("Across ${data.columns.size} requests · Estimates, not proof of waste.") }
                    items(data.hints) { hint ->
                        Tile {
                            Heading(hint.title); Note(hint.detail)
                            TextButton(onClick={
                                if(hint.rows.size==1) show(hint.rows.first().part) else {
                                    evidence=hint;tab="Items";scope.launch { scroll.scrollToItem(2) }
                                }
                            }) { Text(if(hint.rows.size==1) "Open ${hint.rows.first().part.label} ›" else "Show ${hint.rows.size} parts ›") }
                        }
                    }
                    if (data.hints.isEmpty()) item { Note("No findings in these requests.") }
                }
                tab == "Items" -> ledger(filters,evidence,{ evidence=null },::show)
                detail -> requestDetail(data,index,client,target,mode,{ mode=it },kind,{ kind="" },{ detail=false },::show)
                tab == "Requests" -> items(data.columns.size) { offset ->
                    val i=data.columns.lastIndex-offset
                    val c=data.columns[i]
                    InspectorRow("#${i+1} · ${if(c.request.summary) "Summary" else c.request.wake.replace('_',' ')}",amount(c.total),
                        detail="${requestTime(c.request)} · ${origin(c.request)} · ${amount(c.request.read)} cached") { choose(i) }
                }
                else -> {
                    item { InspectorRow("Open request #${index+1}",origin(column.request)) { choose(index) } }
                    for (fixed in listOf(true,false)) {
                        item { Heading((if(fixed) "Standing prompt" else "History")+" · ≈ "+amount(if(fixed) column.fixed else column.total-column.fixed)) }
                        for ((id,label) in categories) {
                            val tokens=column.shares[id] ?: 0.0
                            if ((id in standing)==fixed && tokens>0) item {
                                InspectorRow(label,"${amount(tokens)}   ${percent(tokens,column.total)}",id) { detail=true;mode="Parts";kind=id }
                            }
                        }
                    }
                }
            }
        }
        part?.let { p -> key(p) { PartPage(client,target,p,data.item(p)) { part=null } } }
    }
}

internal fun origin(q:Request) = if(q.recordingId==null) "Rebuilt" else "Exact"
internal fun requestTime(q:Request):String = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(q.at.toLong()))
@Composable private fun Metric(name:String,value:String) {
    Column { Note(name); Text(value,style=MaterialTheme.typography.titleMedium,fontWeight=FontWeight.Bold) }
}
@Composable private fun Timeline(model:InspectorModel, index:Int, choose:(Int)->Unit) {
    val state=rememberLazyListState(initialFirstVisibleItemIndex=(index-6).coerceAtLeast(0))
    LaunchedEffect(index) { if(state.layoutInfo.visibleItemsInfo.none { it.index==index }) state.scrollToItem((index-4).coerceAtLeast(0)) }
    LazyRow(Modifier.fillMaxWidth().padding(top=6.dp),state=state,horizontalArrangement=Arrangement.spacedBy(2.dp)) {
        items(model.columns.size) { i ->
            val column=model.columns[i];val q=column.request
            Column(Modifier.width(32.dp).clickable { choose(i) }.semantics { contentDescription="Request ${i+1}";selected=i==index },horizontalAlignment=Alignment.CenterHorizontally) {
                Note(when { q.summary->"↘";q.startWorker->"⚑";q.miss>0->"●";else->"" })
                Box(Modifier.fillMaxWidth().height(80.dp).then(if(i==index) Modifier.border(2.dp,Jarvis.colors.accent2) else Modifier).padding(2.dp),contentAlignment=Alignment.BottomCenter) {
                    Column(Modifier.fillMaxWidth().fillMaxHeight((column.total/model.peak).toFloat().coerceIn(0f,1f))) {
                        for (id in categories.keys.reversed()) {
                            val share=column.shares[id] ?: 0.0
                            if(share>0) Box(Modifier.fillMaxWidth().weight(share.toFloat()).background(color(id)))
                        }
                    }
                }
                Note("${i+1}")
            }
        }
    }
    Note("↘ Summary   ● Cache miss   ⚑ Worker started", Modifier.padding(vertical=4.dp))
}
