package io.github.mitzacoder.kemiri.features.inspector

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.HarnessClient
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.features.changes.changeDiff
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import kotlinx.coroutines.*

private suspend fun HarnessClient.readPart(target:InspectorRequestTarget,p:Part,reveal:Boolean=false) =
    checkNotNull(request(InspectorRequest(target=target.copy(part=InspectorRequestTargetPart(
        p.recordingId?.toLong(),p.entry.toLong(),p.index.toLong(),reveal)))).content) { "Part unavailable" }

internal fun LazyListScope.requestDetail(data:InspectorModel,index:Int,client:HarnessClient,target:InspectorRequestTarget,
    mode:String,select:(String)->Unit,kind:String,clear:()->Unit,back:()->Unit,show:(Part)->Unit) {
    val column=data.columns[index];val q=column.request
    item {
        Row(verticalAlignment=Alignment.CenterVertically) {
            TextButton(onClick=back) { Text("← Overview") }; Heading("Request #${index+1} · ${origin(q)}")
        }
        Note("${requestTime(q)} · ${q.wake.replace('_',' ')} · ${q.model} · ${price(q.cost)}")
        Note("${amount(q.read)} cached · ${amount(q.write)} written · ${amount(q.output)} out")
        if(q.miss>0) Note("${amount(q.miss)} missed · ${q.reason.replace('_',' ')}")
        if(q.recordingId==null) Note("Rebuilt from saved messages, not the wire.")
        Row {
            for (name in listOfNotNull("Parts","Changes","Wire".takeIf { q.recordingId!=null })) Choice(name,mode==name) { select(name) }
        }
    }
    if(mode=="Wire" && q.recordingId!=null) {
        item { key(q.recordingId) { Wire(client,target,q.recordingId.toLong()) } }
        return
    }
    val stack=data.stack(index)
    if(mode=="Changes") {
        val prior=data.columns.getOrNull(index-1)
        val before=if(prior==null) emptyList() else data.stack(index-1)
        val changes=compareParts(before,stack,q.summary)
        item {
            if(prior==null) Note("This is the first request. Everything in it is new.") else Tile {
                val delta=column.total-prior.total
                Heading("#${index} → #${index+1} · ${if(delta>0) "+" else ""}${amount(delta)} tokens")
                for ((i,c) in listOf(prior,column).withIndex()) {
                    Note("#${index+i} · ${origin(c.request)} · ${amount(c.total)} input")
                    Row(Modifier.fillMaxWidth((c.total/maxOf(column.total,prior.total,1.0)).toFloat()).height(12.dp)) {
                        for ((id,value) in c.shares) if(value>0) Box(Modifier.fillMaxHeight().weight(value.toFloat()).background(color(id)))
                    }
                }
                Note("Cache line · ${amount(prior.request.read)} → ${amount(q.read)} tokens")
                if(changes.prefix<maxOf(before.size,stack.size)) Note("First difference · part ${changes.prefix+1}") else Note("No change to the ordered parts.")
            }
        }
        val summary=stack.firstOrNull { it.kind=="summary" }
        val cut=q.replaced.orEmpty()
        if(q.summary && summary!=null) {
            item {
                val saved=cut.sumOf { it.bytes }-summary.bytes
                Tile {
                    Heading("${cut.distinctBy { it.entry }.size} entries → one summary")
                    Note("${amount(summary.bytes)} B of summary text · ${amount(kotlin.math.abs(saved))} B ${if(saved>=0) "saved" else "more"}")
                    key(summary) { Preview { client.readPart(target,summary).text } }
                    TextButton(onClick={show(summary)}) { Text("Open summary ›") }
                }
            }
            if(cut.isNotEmpty()) item { Heading("Replaced entries") }
            items(cut) { p -> InspectorRow("#${p.entry.toLong()} · ${p.label}","${amount(p.bytes)} B",p.kind) { show(p) } }
        }
        if(changes.edits.isNotEmpty()) item { Heading("Changed · ${changes.edits.size}") }
        items(changes.edits) { edit ->
            Tile {
                Heading(edit.after.label)
                Note("≈ ${amount(edit.before.bytes*(prior?.scale ?: 0.0))} → ${amount(edit.after.bytes*column.scale)} tokens")
                if(edit.retained) Note("The earlier copy is still in the prompt.")
                key(edit) { Preview {
                    val a=client.readPart(target,edit.before).text
                    val b=client.readPart(target,edit.after).text
                    if(a==b) "Visible text matches after masking." else changeDiff(a,b).lines.filter { it.before==null || it.after==null }
                        .joinToString("\n") { (if(it.before==null) "+ " else "− ")+it.text }
                } }
                Row { TextButton(onClick={show(edit.before)}) { Text("Before ›") };TextButton(onClick={show(edit.after)}) { Text("After ›") } }
            }
        }
        for((name,list) in listOf("Moved" to changes.moved,"Added" to changes.added,"Removed" to changes.removed)) {
            if(list.isEmpty()) continue
            val scale=if(name=="Removed") prior?.scale ?: 0.0 else column.scale
            item { Heading("$name · ${list.size} · ≈ ${amount(list.sumOf { it.bytes }*scale)} tokens") }
            items(list) { p -> InspectorRow(p.label,"≈ ${amount(p.bytes*scale)}",p.kind) { show(p) } }
        }
    } else {
        if(q.summary) item { TextButton(onClick={select("Changes")}) { Text("↘ See what the summary replaced ›") } }
        if(kind.isNotEmpty()) item { TextButton(onClick=clear) { Text("${categories[kind]} ×") } }
        var size=0.0
        val boundary=if(q.read>0 && kind.isEmpty()) stack.indexOfFirst { size+=it.bytes*column.scale; size>=q.read-.01 } else -1
        itemsIndexed(stack.filter { kind.isEmpty() || it.kind==kind }) { i,p ->
            InspectorRow(p.label,"≈ ${amount(p.bytes*column.scale)}",p.kind) { show(p) }
            if(i==boundary) Note("┄ Cache line · ${amount(q.read)} read above")
        }
    }
}

@Composable private fun Preview(load:suspend ()->String) {
    var text by remember { mutableStateOf("Loading…") }
    LaunchedEffect(Unit) {
        try { text=withContext(Dispatchers.Default) { load().take(2400) } }
        catch(e:CancellationException) { throw e } catch(_:Exception) { text="Text unavailable" }
    }
    Text(text,fontFamily=FontFamily.Monospace,style=MaterialTheme.typography.bodySmall,maxLines=10,overflow=androidx.compose.ui.text.style.TextOverflow.Ellipsis)
}

@Composable private fun Actions(text:String,masked:Boolean,reveal:()->Unit) {
    val clipboard=LocalContext.current.getSystemService(ClipboardManager::class.java)
    var copied by remember(text) { mutableStateOf(false) }
    if(masked) Note("Likely secrets masked")
    Row {
        if(masked) TextButton(onClick=reveal) { Text("Reveal") }
        TextButton(onClick={ clipboard?.setPrimaryClip(ClipData.newPlainText("Inspector",text));copied=true }) {
            Text(if(copied) "Copied" else if(masked) "Copy masked" else "Copy text")
        }
    }
}

@Composable internal fun Wire(client:HarnessClient,target:InspectorRequestTarget,id:Long) {
    var reveal by remember { mutableStateOf(false) }
    var wire by remember { mutableStateOf<InspectorResponseWire?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(reveal) {
        try { wire=checkNotNull(client.request(InspectorRequest(target=target.copy(wire=InspectorRequestTargetWire(id,reveal)))).wire) }
        catch(e:CancellationException) { throw e } catch(e:Exception) { error=e.message ?: "Recording unavailable" }
    }
    val w=wire
    if(w==null || error!=null) { Note(error ?: "Verifying…");return }
    Tile {
        Heading(when { w.missing->"Image unavailable · cannot verify"; !w.match->"Hash mismatch"; w.http->"✓ Matches what was sent";else->"✓ Matches the body Kemiri built" })
        Note(if(w.http) "Checked against the full HTTP body before formatting and masking." else "Before transport. A socket or follow-up may send a shorter body.")
        Note("SHA-256 · ${w.digest}")
        Note("${w.images.toInt()} images · retention ${w.retention}")
        if(w.marks.isNotEmpty()) Note("Cache marks · ${w.marks.joinToString()}")
        if(w.settings.isNotEmpty()) Note(w.settings)
    }
    Actions(w.text,w.masked) { reveal=true }
    StoredText(w.text, Modifier.heightIn(max=480.dp))
}

@Composable internal fun PartPage(client:HarnessClient,target:InspectorRequestTarget,p:Part,item:Item?,close:()->Unit) {
    var reveal by remember { mutableStateOf(false) }
    var content by remember { mutableStateOf<InspectorResponseContent?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(reveal) {
        try { content=client.readPart(target,p,reveal) }
        catch(e:CancellationException) { throw e } catch(e:Exception) { error=e.message ?: "Part unavailable" }
    }
    Surface(Modifier.fillMaxSize(),color=Jarvis.colors.surface) {
        Column(Modifier.fillMaxSize().padding(16.dp)) {
            Row(verticalAlignment=Alignment.CenterVertically) {
                Text(p.label,Modifier.weight(1f),style=MaterialTheme.typography.titleMedium,maxLines=2)
                TextButton(onClick=close) { Text("Close ×") }
            }
            Note("${p.source} #${p.entry.toLong()} · ${amount(p.bytes)} bytes")
            val frequency = if (p.sent == 1) "Sent once" else "Sent ${p.sent} times"
            val charge = item?.let { if (it.cost == null) " · unpriced" else " · ≈ ${price(it.cost)} carried" }.orEmpty()
            Note(if (p.sent == 0) "Stored before the summary, not yet sent." else "$frequency · ${requestRange(p.first, p.last)}$charge")
            val result=content
            if(result==null || error!=null) Note(error ?: "Loading…") else {
                Actions(result.text,result.masked) { reveal=true }
                StoredText(result.text, Modifier.fillMaxSize())
            }
        }
    }
}


// A wire body can contain the entire transcript. Lay out only visible lines.
@Composable internal fun StoredText(text: String, modifier: Modifier) {
    val lines by produceState<List<String>>(emptyList(), text) {
        value = withContext(Dispatchers.Default) { text.lines() }
    }
    LazyColumn(modifier) {
        items(lines) { Text(it, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall) }
    }
}
