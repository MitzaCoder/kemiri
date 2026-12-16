package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import io.github.mitzacoder.kemiri.features.chat.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.data.wireJson
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.launch
import kotlinx.serialization.json.jsonObject

@Composable internal fun PullReviewHelp(context:ProjectScreenContext, source:PullReviewSource, review:PullReviewSnapshot, notes:PullReviewNotesResponse, canDraft:Boolean, open:Boolean, explain:Pair<String,String>?, close:()->Unit, refreshed:(PullReviewSnapshot)->Unit, agentBusy:Boolean, startRead:()->Unit, openFile:(String)->Unit) {
    val client=context.backend.client
    val project=context.route.projectId
    val scope=rememberCoroutineScope()
    val reader = LocalPullReaderChat.current
    val standalone = remember(source) { PullReaderChat() }
    val draft = reader ?: standalone
    var question by draft::question
    var answers by remember(source){mutableStateOf<List<PullReviewAnswer>>(emptyList())}
    var busy by remember{mutableStateOf("")}
    var error by remember{mutableStateOf<String?>(null)}
    var followUps by remember(source){mutableStateOf<List<PullFollowUp>?>(null)}
    var followVersion by remember(source){mutableStateOf<PullReviewVersion?>(null)}
    var testCheck by remember(source){mutableStateOf<PullReviewNotesResponseTestCheck?>(null)}
    var saved by remember(source){mutableStateOf<Set<String>>(emptySet())}
    fun matches(version:PullReviewVersion?)=version!=null && version.head==review.version.head && version.base==review.version.base
    val openReview=review.state in listOf("OPEN","DRAFT") && review.error==null
    suspend fun requestHelp(action:String, snapshot:PullReviewSnapshot=review, text:String?=null):PullReviewNotesResponse {
        val request=PullReviewNotesRequest(projectId=project,source=source,account=snapshot.account,version=snapshot.version,action=action,question=text,codeAnchors=if(text==null)null else draft.anchors.ifEmpty { listOfNotNull(draft.automaticAnchor) },history=if(text==null)null else answers.filter{matches(it.version)}.takeLast(8).map{PullReviewNotesRequestHistoryItem(it.question,it.answer)})
        return client.exchange(request.id,wireJson.encodeToJsonElement(PullReviewNotesRequest.serializer(),request).jsonObject,PullReviewNotesResponse.serializer(),timeoutMs=300_000)
    }
    suspend fun run(label:String, work:suspend ()->Unit){
        if(busy.isNotEmpty())return
        busy=label;error=null
        try { when(val read=fetchChanges{work()}) {is ChangesRead.Failed->error=read.message;else->Unit} } finally {busy=""}
    }
    suspend fun ask(text:String){
        if(!openReview || text.isBlank() || notes.model==null)return
        run("Asking…") { requestHelp("ask",text=text).answer?.let{answers=answers+it;question="";draft.anchors=emptyList()} }
    }
    LaunchedEffect(explain){explain?.let{ask(it.second)}}
    val content: @Composable () -> Unit = {
      Column(Modifier.fillMaxSize()) {
      Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(12.dp), verticalArrangement=Arrangement.spacedBy(6.dp)) {
        Row(Modifier.padding(horizontal=4.dp),verticalAlignment=Alignment.Top,horizontalArrangement=Arrangement.spacedBy(9.dp)){
            LucideGlyph(Lucide.Lock,Modifier.padding(top=2.dp),size=13.dp,tint=Jarvis.colors.fgMuted)
            Text("${notes.model ?: "No worker model is configured. It"}${if(notes.model!=null)" reads" else " would read"} the changes only. It never runs code or posts.",style=MaterialTheme.typography.bodySmall,color=Jarvis.colors.fgMuted)
        }
        val readReport=notes.read?.takeIf{it.status=="ready"&&!notes.stale}
        if(readReport!=null){
            PullReaderLabel("Pre-read · ${readReport.model}")
            Text(readReport.summary,style=MaterialTheme.typography.bodyMedium)
            if(readReport.risks.isNotEmpty())PullReaderLabel("Read in this order")
            readReport.risks.forEachIndexed{index,risk->
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).clickable(role=Role.Button,onClickLabel="Open ${risk.path.substringAfterLast('/')}"){openFile(risk.path)}.padding(vertical=7.dp),horizontalArrangement=Arrangement.spacedBy(10.dp)){
                    Box(Modifier.size(20.dp).clip(CircleShape).background(agentTone.copy(alpha=.16f)),contentAlignment=Alignment.Center){Text("${index+1}",color=agentTone,style=MaterialTheme.typography.labelSmall,fontWeight=FontWeight.Bold)}
                    Column(Modifier.weight(1f)){Text(risk.path.substringAfterLast('/'),style=MaterialTheme.typography.bodyMedium);Text(risk.reason,color=Jarvis.colors.fgMuted,style=MaterialTheme.typography.bodySmall)}
                }
            }
        }else if(notes.read?.status=="running"){
            PullReaderLabel("Pre-read");Text("The agent is reading the changed files…",style=MaterialTheme.typography.bodyMedium,color=Jarvis.colors.fgMuted)
        }else{
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(agentTone.copy(alpha=.09f)).padding(12.dp),verticalArrangement=Arrangement.spacedBy(4.dp)){
                Text("Pre-read this pull request",style=MaterialTheme.typography.titleSmall)
                Text(notes.model?.let{"Changed code is sent to $it. Nothing runs and nothing is posted."}?:"Configure a worker model first.",style=MaterialTheme.typography.bodySmall,color=Jarvis.colors.fgMuted)
                Row(Modifier.offset(x=(-8).dp)){PullLink("Start pre-read",startRead,enabled=!agentBusy&&notes.model!=null&&openReview,tint=agentTone)}
            }
        }
        Row(Modifier.offset(x=(-8).dp)){
            PullLink("Check after pushes",{scope.launch{run("Checking new code…"){
                val fresh=client.request(PullReviewGetRequest(projectId=project,source=source)).review
                check(fresh.account==review.account){"Account changed. Reopen the review."};refreshed(fresh)
                followUps=requestHelp("follow-up",fresh).followUps;followVersion=fresh.version
            }}},dim=true,enabled=busy.isEmpty()&&notes.model!=null)
            PullLink("Run tests in isolation",{scope.launch{run("Checking isolation…"){testCheck=requestHelp("run-tests").testCheck}}},dim=true,enabled=busy.isEmpty())
        }
        testCheck?.let{check->OutlinedCard(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp)){Text("${check.name} · ${check.state}",style=MaterialTheme.typography.titleSmall);Text(check.reason)}}}
        (if(matches(followVersion)) followUps else if(matches(notes.followUpVersion))notes.followUps else null)?.let{rows->
            Text("Follow-up on current head",style=MaterialTheme.typography.titleMedium)
            Text("Private assessment, not a GitHub resolution.",style=MaterialTheme.typography.bodySmall)
            if(rows.isEmpty())Text("No open threads of this account or accepted notes from earlier heads.")
            rows.forEach{row->OutlinedCard(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp),verticalArrangement=Arrangement.spacedBy(4.dp)){
                Text(row.status.replaceFirstChar{it.uppercase()},style=MaterialTheme.typography.titleSmall)
                Text("${if(row.kind=="thread")"Thread" else "Accepted note"} · ${row.path}",style=MaterialTheme.typography.labelSmall)
                Text(row.comment);Text(row.reason,style=MaterialTheme.typography.bodySmall)
            }}}
            if(review.threadsTruncated)Text("Only loaded threads were checked.")
        }
        answers.forEach{answer->OutlinedCard(Modifier.fillMaxWidth()){Column(Modifier.padding(12.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
            Text(answer.question,style=MaterialTheme.typography.titleSmall);Text(answer.answer)
            if(!matches(answer.version))Text("Earlier head · refresh the answer before drafting.")
            answer.citations.forEach{note->Text("${note.path} · ${note.side} ${note.line}",style=MaterialTheme.typography.labelMedium);Text(note.quote,style=MaterialTheme.typography.bodySmall);Text(note.comment)
                if(canDraft)TextButton(enabled=busy.isEmpty()&&matches(answer.version)&&note.id !in saved,onClick={scope.launch{run("Saving private draft…"){
                    val state=client.request(PullDraftGetRequest(projectId=project,source=source,account=review.account,version=review.version)).state.draft
                    if(state.items.none{it is PullDraftItemLine && it.id==note.id})client.request(PullDraftSaveRequest(projectId=project,source=source,account=review.account,version=review.version,expectedRevision=state.revision,items=state.items+PullDraftItemLine(id=note.id,anchor=PullDraftAnchor(note.path,note.side,note.line,note.line,note.quote),body=note.comment),summary=state.summary,verdict=state.verdict))
                    saved=saved+note.id
                }}}){Text(if(note.id in saved)"Saved privately" else "Add as draft comment")}
            }
        }}}
        error?.let{Text(it,color=MaterialTheme.colorScheme.error)}
        if(busy.isNotEmpty())Text(busy)
        draft.error?.let { Text(it, color=MaterialTheme.colorScheme.error) }
      }
      Column(Modifier.fillMaxWidth().padding(start=12.dp,end=12.dp,bottom=12.dp,top=4.dp)) {
        draft.anchors.ifEmpty { listOfNotNull(draft.automaticAnchor) }.forEach { anchor ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement=Arrangement.SpaceBetween) {
                Text(codeChipLabel(anchor), Modifier.weight(1f), style=MaterialTheme.typography.bodySmall)
                TextButton(onClick={ if(anchor in draft.anchors)draft.anchors=draft.anchors-anchor else draft.automaticAnchor=null }) { Text("Remove") }
            }
        }
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(Jarvis.colors.surface2).padding(start=14.dp,end=5.dp),verticalAlignment=Alignment.CenterVertically){
            androidx.compose.foundation.text.BasicTextField(question,{if(it.length<=4000)question=it},Modifier.weight(1f).padding(vertical=12.dp),textStyle=MaterialTheme.typography.bodyMedium.copy(color=Jarvis.colors.fg),cursorBrush=androidx.compose.ui.graphics.SolidColor(MaterialTheme.colorScheme.primary),maxLines=4,
                decorationBox={inner->Box{if(question.isEmpty())Text("Ask about this pull request",color=Jarvis.colors.fgSubtle,style=MaterialTheme.typography.bodyMedium);inner()}})
            val canSend=busy.isEmpty()&&openReview&&question.isNotBlank()&&notes.model!=null
            Box(Modifier.size(40.dp).clip(CircleShape).background(if(canSend)MaterialTheme.colorScheme.primary else Jarvis.colors.surface).clickable(enabled=canSend,role=Role.Button,onClickLabel="Send"){scope.launch{ask(question)}},contentAlignment=Alignment.Center){
                LucideGlyph(Lucide.ArrowUp,size=17.dp,tint=if(canSend)MaterialTheme.colorScheme.onPrimary else Jarvis.colors.fgSubtle,contentDescription="Send")
            }
        }
      }
      }
    }
    val currentContent by rememberUpdatedState(content)
    DisposableEffect(reader) {
        if (reader != null) reader.body = { currentContent() }
        onDispose { if (reader != null) reader.body = null }
    }
    if(reader==null && open) ChangeDetailsSheet(close) { content() }
}

@Composable private fun PullReaderLabel(text: String) {
    Text(text.uppercase(), Modifier.padding(top = 8.dp), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold)
}
