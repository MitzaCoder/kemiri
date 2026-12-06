package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID

private fun PullDraftItem.identifier() = when(this) { is PullDraftItemLine -> id; is PullDraftItemReply -> id; is PullDraftItemResolve -> id; else -> "" }
private fun draftLabel(item:PullDraftItem) = when(item) { is PullDraftItemLine -> "${item.anchor.path} · ${item.anchor.side} ${item.anchor.startLine}–${item.anchor.endLine}"; is PullDraftItemReply -> "Reply to thread"; is PullDraftItemResolve -> if(item.resolved) "Resolve thread" else "Unresolve thread"; else -> "Unknown draft item" }

@Composable internal fun PullDraftControls(context:ProjectScreenContext,source:PullReviewSource,review:PullReviewSnapshot,path:String?,file:PullReviewReadFileResponse?,mode:String,requestedAnchor:PullDraftAnchor?,requestedThread:String?,onDraftItems:(List<PullDraftItem>)->Unit,onposted:()->Unit) {
    val client=context.backend.client;val project=context.route.projectId;val scope=rememberCoroutineScope()
    var draftState by remember(source){mutableStateOf<PullDraftState?>(null)}
    var preview by remember(source){mutableStateOf<PullReviewPreview?>(null)}
    var draftOpen by remember{mutableStateOf(false)};var previewOpen by remember{mutableStateOf(false)}
    var busy by remember{mutableStateOf(false)};var error by remember{mutableStateOf<String?>(null)};var now by remember{mutableLongStateOf(System.currentTimeMillis())}
    var summary by remember{mutableStateOf("")};var verdict by remember{mutableStateOf("COMMENT")}
    var editorKind by remember{mutableStateOf<String?>(null)};var editing by remember{mutableStateOf<String?>(null)};var body by remember{mutableStateOf("")};var replacement by remember{mutableStateOf("")};var suggestion by remember{mutableStateOf(false)}
    var side by remember{mutableStateOf("after")};var first by remember{mutableStateOf("1")};var last by remember{mutableStateOf("1")};var threadId by remember{mutableStateOf("")}
    val submission=draftState?.submission;val holding=submission?.state=="holding";val locked=holding||submission?.state=="publishing"||submission?.state=="uncertain"
    val stale=draftState?.draft?.version?.let{it.head!=review.version.head||it.base!=review.version.base}==true
    val seconds=if(holding)runCatching{(((Instant.parse(submission!!.undoUntil).toEpochMilli()-now).coerceAtLeast(0)+999)/1000).coerceAtMost(10)}.getOrDefault(0) else 0
    val lines=codeLines((if(side=="before")file?.before?.text else file?.after?.text).orEmpty())
    val start=first.toIntOrNull();val end=last.toIntOrNull();val quote=if(start!=null&&end!=null&&start>=1&&end>=start&&end<=lines.size)lines.subList(start-1,end).joinToString("\n") else null
    fun apply(next:PullDraftState){now=System.currentTimeMillis();val previous=draftState;draftState=next;onDraftItems(if(next.draft.version.head==review.version.head&&next.draft.version.base==review.version.base)next.draft.items else emptyList());if(previous?.draft?.revision!=next.draft.revision){summary=next.draft.summary;verdict=next.draft.verdict};if(previous?.submission?.state!="posted"&&next.submission?.state=="posted")onposted();if(next.submission?.state in listOf("holding","publishing")){draftOpen=false;previewOpen=true}}
    suspend fun reload(){when(val read=fetchChanges{client.request(PullDraftGetRequest(projectId=project,source=source,account=review.account,version=review.version)).state}){is ChangesRead.Ready->if(!busy)apply(read.document);is ChangesRead.Failed->error=read.message;else->Unit}}
    LaunchedEffect(source,review.version){while(true){now=System.currentTimeMillis();if(!busy&&(draftState==null||draftState?.submission?.state in listOf("holding","publishing")||editorKind==null&&summary==draftState?.draft?.summary&&verdict==draftState?.draft?.verdict&&!previewOpen))reload();delay(700)}}
    fun run(action:suspend ()->Unit){if(busy)return;busy=true;error=null;scope.launch{try{action()}catch(e:kotlinx.coroutines.CancellationException){throw e}catch(e:Exception){error=e.message?:"Could not save draft."}finally{busy=false}}}
    suspend fun save(items:List<PullDraftItem>,nextSummary:String=summary,nextVerdict:String=verdict){val existing=draftState?:return;apply(client.request(PullDraftSaveRequest(projectId=project,source=source,account=review.account,version=review.version,expectedRevision=existing.draft.revision,items=items,summary=nextSummary,verdict=nextVerdict)).state)}
    fun line(anchor:PullDraftAnchor?=null){draftOpen=true;editorKind="line";editing=null;body="";suggestion=false;replacement="";side=anchor?.side?:if(file?.after!=null)"after" else "before";first=anchor?.startLine?.toString()?:"1";last=anchor?.endLine?.toString()?:"1"}
    fun reply(id:String){draftOpen=true;editorKind="reply";editing=null;threadId=id;body="";suggestion=false}
    LaunchedEffect(requestedAnchor){if(requestedAnchor!=null)line(requestedAnchor)}
    LaunchedEffect(requestedThread){if(requestedThread!=null)reply(requestedThread)}
    fun openPreview(){run{val initial=draftState?:return@run;if(summary!=initial.draft.summary||verdict!=initial.draft.verdict)save(initial.draft.items);preview=client.request(PullPreviewRequest(projectId=project,source=source,account=review.account,version=review.version,expectedRevision=draftState!!.draft.revision)).preview;draftOpen=false;previewOpen=true}}
    fun undo(){val id=submission?.id?:return;run{apply(client.request(PullCancelRequest(projectId=project,source=source,account=review.account,version=review.version,submissionId=id)).state);preview=null}}
    Column(Modifier.fillMaxWidth().padding(horizontal=8.dp)) {
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(4.dp)) {
            TextButton(onClick={draftOpen=true}){Text("Draft · ${draftState?.draft?.items?.size?:0}")}
            TextButton(onClick={line()},enabled=draftState!=null&&!locked&&!stale&&mode=="all"&&(file?.before!=null||file?.after!=null)){Text("Comment")}
            Button(onClick=::openPreview,enabled=draftState?.posting==true&&!locked&&!stale&&!busy){Text("Submit review…")}
        }
        if(holding)TextButton(onClick=::undo,enabled=seconds>0&&!busy){Text("Undo ($seconds s)")}
        if(draftState?.posting==false)Text("Posting off",style=MaterialTheme.typography.labelSmall)
        if(submission!=null&&!locked)TextButton(onClick={preview=null;previewOpen=true}){Text("Receipt · ${submission.state}")}
        error?.takeIf{!draftOpen&&!previewOpen}?.let{Text(it,color=MaterialTheme.colorScheme.error,style=MaterialTheme.typography.bodySmall)}
    }
    if(draftOpen)ChangeDetailsSheet({draftOpen=false}) {
        Text("Private pull request draft",style=MaterialTheme.typography.titleLarge);Text("Nothing posts until Submit. Drafts stay on this backend.")
        error?.let{Text(it,color=MaterialTheme.colorScheme.error)}
        val current=draftState
        if(current!=null){
            if(!current.posting)Text("Posting is off. Enable Allow posting reviews to GitHub in Project settings → Tickets and pull requests.")
            if(stale){Text("This draft belongs to an earlier head.");TextButton(onClick={run{save(emptyList(),"","COMMENT")}},enabled=!locked&&!busy){Text("Discard earlier draft")}}
            current.draft.items.forEach{item->OutlinedCard(Modifier.fillMaxWidth()){Column(Modifier.padding(8.dp)){Text(draftLabel(item));when(item){is PullDraftItemLine->{Text(item.body);item.suggestion?.let{Text("Suggested replacement: $it")}};is PullDraftItemReply->Text(item.body);else->Unit};Row{if(item is PullDraftItemLine||item is PullDraftItemReply)TextButton(onClick={when(item){is PullDraftItemLine->{if(item.anchor.path==path){line(item.anchor);editing=item.id;body=item.body;suggestion=item.suggestion!=null;replacement=item.suggestion.orEmpty()}else error="Open the drafted file first."};is PullDraftItemReply->{reply(item.threadId);editing=item.id;body=item.body};else->Unit}},enabled=!locked&&!stale&&!busy){Text("Edit")};TextButton(onClick={run{save(current.draft.items.filter{it.identifier()!=item.identifier()})}},enabled=!locked&&!stale&&!busy){Text("Remove")}}}}}
            if(editorKind=="line") {
                Text("Draft line comment · $path",style=MaterialTheme.typography.titleMedium)
                Row(horizontalArrangement=Arrangement.spacedBy(4.dp)){FilterChip(side=="before",{side="before"},{Text("Before")},enabled=file?.before!=null);FilterChip(side=="after",{side="after"},{Text("After")},enabled=file?.after!=null)}
                Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){OutlinedTextField(first,{first=it},Modifier.weight(1f),label={Text("First line")},singleLine=true);OutlinedTextField(last,{last=it},Modifier.weight(1f),label={Text("Last line")},singleLine=true)}
                Text(quote.orEmpty(),style=MaterialTheme.typography.bodySmall)
            }
            if(editorKind!=null){OutlinedTextField(body,{body=it},Modifier.fillMaxWidth(),label={Text(if(editorKind=="reply")"Draft reply" else "Draft comment")});if(editorKind=="line"){Row{Checkbox(suggestion,{suggestion=it});Text("Suggest an edit",Modifier.padding(top=12.dp))};if(suggestion)OutlinedTextField(replacement,{replacement=it},Modifier.fillMaxWidth(),label={Text("Replacement")})};Row{Button(onClick={val id=editing?:UUID.randomUUID().toString();val item=if(editorKind=="reply")PullDraftItemReply(id=id,threadId=threadId,body=body)else PullDraftItemLine(id=id,anchor=PullDraftAnchor(path.orEmpty(),side,start!!.toLong(),end!!.toLong(),quote!!),body=body,suggestion=if(suggestion)replacement else null);run{save(current.draft.items.filter{it.identifier()!=id}+item);editorKind=null}},enabled=!busy&&!locked&&!stale&&(body.isNotBlank()||suggestion)&&(editorKind=="reply"||quote!=null)){Text("Save private draft")};TextButton(onClick={editorKind=null}){Text("Cancel")}}}
            if(review.threads.isNotEmpty())Text("GitHub threads",style=MaterialTheme.typography.titleMedium)
            review.threads.forEach{thread->OutlinedCard(Modifier.fillMaxWidth()){Column(Modifier.padding(8.dp)){Text("${thread.path} · ${if(thread.resolved)"Resolved" else "Unresolved"}");Text(thread.comments.firstOrNull()?.body.orEmpty(),style=MaterialTheme.typography.bodySmall);TextButton(onClick={reply(thread.id)},enabled=!locked&&!stale){Text("Draft reply")};TextButton(onClick={run{save(current.draft.items.filter{it !is PullDraftItemResolve||it.threadId!=thread.id}+PullDraftItemResolve(id=UUID.randomUUID().toString(),threadId=thread.id,resolved=!thread.resolved))}},enabled=!locked&&!stale&&!busy){Text("${if(thread.resolved)"Unresolve" else "Resolve"} when I submit")}}}}
            OutlinedTextField(summary,{summary=it},Modifier.fillMaxWidth(),label={Text("Review summary")},enabled=!locked&&!stale)
            listOf("COMMENT" to "Comment","APPROVE" to "Approve","REQUEST_CHANGES" to "Request changes").forEach{(value,label)->Row{RadioButton(verdict==value,{verdict=value},enabled=!locked&&!stale&&(value=="COMMENT"||review.author!=review.account&&review.state=="OPEN"));Text(label,Modifier.padding(top=12.dp))}}
            Row{OutlinedButton(onClick={run{save(current.draft.items)}},enabled=!locked&&!stale&&!busy){Text("Save summary")};Button(onClick=::openPreview,enabled=current.posting&&!locked&&!stale&&!busy){Text("Preview submit")}}
        }else ChangesLoading()
    }
    if(previewOpen)ChangeDetailsSheet({previewOpen=false}) {
        Text("Submit review to GitHub",style=MaterialTheme.typography.titleLarge);error?.let{Text(it,color=MaterialTheme.colorScheme.error)}
        if(holding||submission?.state=="publishing") { Text(if(holding&&seconds>0)"Posting in $seconds seconds" else "Preparing review…",style=MaterialTheme.typography.titleMedium);Text(submission?.message.orEmpty());Button(onClick=::undo,enabled=holding&&seconds>0&&!busy){Text("Undo")} }
        else if(preview!=null){val shown=preview!!;Text("Posting as ${shown.account} · ${context.backend.config.name}",style=MaterialTheme.typography.titleMedium);Text("Commit ${shown.version.head.take(12)} · ${shown.verdict.replace('_',' ')}");Text("Exactly what will post",style=MaterialTheme.typography.titleMedium);shown.items.forEach{item->OutlinedCard(Modifier.fillMaxWidth()){Column(Modifier.padding(8.dp)){Text("${item.kind} · ${item.location}");Text(item.body);item.notice?.let{Text(it,color=MaterialTheme.colorScheme.error)}}}};Text("Review summary",style=MaterialTheme.typography.titleMedium);Text(shown.summary.ifBlank{"No summary"});Text("Nothing leaves the backend for ten seconds after Submit.");Button(onClick={run{apply(client.request(PullSubmitRequest(projectId=project,source=source,account=review.account,version=review.version,previewId=shown.id,submissionId=UUID.randomUUID().toString())).state);preview=null}},enabled=!busy){Text(when(shown.verdict){"APPROVE"->"Submit approval";"REQUEST_CHANGES"->"Submit request changes";else->"Submit comment"})}}
        else{Text(submission?.message.orEmpty());submission?.url?.let{url->val activityContext=LocalContext.current;TextButton(onClick={runCatching{activityContext.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,android.net.Uri.parse(url)))}}){Text("View posted review on GitHub")}};if(!submission?.failedResolves.isNullOrEmpty())Text("Some thread resolutions were not confirmed.")}
    }
}
