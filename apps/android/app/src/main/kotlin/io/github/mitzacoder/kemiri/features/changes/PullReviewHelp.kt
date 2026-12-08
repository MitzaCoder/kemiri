package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.layout.*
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

@Composable internal fun PullReviewHelp(context:ProjectScreenContext, source:PullReviewSource, review:PullReviewSnapshot, notes:PullReviewNotesResponse, canDraft:Boolean, open:Boolean, explain:Pair<String,String>?, close:()->Unit, refreshed:(PullReviewSnapshot)->Unit) {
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
      Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(12.dp), verticalArrangement=Arrangement.spacedBy(6.dp)) {
        Text("Private · ${notes.model ?: "No worker model configured"} · Read-only. Never runs code or posts to GitHub.",style=MaterialTheme.typography.bodySmall)
        TextButton(enabled=busy.isEmpty()&&notes.model!=null,onClick={scope.launch{run("Checking new code…"){
            val fresh=client.request(PullReviewGetRequest(projectId=project,source=source)).review
            check(fresh.account==review.account){"Account changed. Reopen the review."};refreshed(fresh)
            followUps=requestHelp("follow-up",fresh).followUps;followVersion=fresh.version
        }}}){Text("Check after pushes")}
        TextButton(enabled=busy.isEmpty(),onClick={scope.launch{run("Checking isolation…"){testCheck=requestHelp("run-tests").testCheck}}}){Text("Run tests in isolation")}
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
        draft.anchors.ifEmpty { listOfNotNull(draft.automaticAnchor) }.forEach { anchor ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement=Arrangement.SpaceBetween) {
                Text(codeChipLabel(anchor), Modifier.weight(1f), style=MaterialTheme.typography.bodySmall)
                TextButton(onClick={ if(anchor in draft.anchors)draft.anchors=draft.anchors-anchor else draft.automaticAnchor=null }) { Text("Remove") }
            }
        }
        OutlinedTextField(question,{if(it.length<=4000)question=it},Modifier.fillMaxWidth(),label={Text("Ask about the diff")},minLines=2)
        Button(enabled=busy.isEmpty()&&openReview&&question.isNotBlank()&&notes.model!=null,onClick={scope.launch{ask(question)}}){Text("Ask")}
      }
    }
    val currentContent by rememberUpdatedState(content)
    DisposableEffect(reader) {
        if (reader != null) reader.body = { currentContent() }
        onDispose { if (reader != null) reader.body = null }
    }
    if(reader==null && open) ChangeDetailsSheet(close) { content() }
}
