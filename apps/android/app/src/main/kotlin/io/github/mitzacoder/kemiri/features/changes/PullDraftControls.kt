package io.github.mitzacoder.kemiri.features.changes

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import io.github.mitzacoder.kemiri.data.request
import io.github.mitzacoder.kemiri.features.settings.ProjectSection
import io.github.mitzacoder.kemiri.navigation.Destination
import io.github.mitzacoder.kemiri.navigation.ProjectScreenContext
import io.github.mitzacoder.kemiri.protocol.*
import io.github.mitzacoder.kemiri.ui.components.Lucide
import io.github.mitzacoder.kemiri.ui.components.LucideGlyph
import io.github.mitzacoder.kemiri.ui.theme.Jarvis
import io.github.mitzacoder.kemiri.ui.theme.codeFontFamily
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID

/** The lines a line comment covers, and the code it quotes. */
internal class LineCommentTarget(val start: Int, val end: Int, val quote: String)

/**
 * The comment target for the typed line numbers, or null when they cannot be a comment: empty, not a number,
 * below 1, out of order, or past the end of the open file. [lines] is the open file side, or null when it has no text;
 * then a comment on another file's lines keeps the quote it was saved with.
 */
internal fun lineCommentTarget(first: String, last: String, lines: List<String>?, onCurrentFile: Boolean, savedQuote: String): LineCommentTarget? {
    val start = first.trim().toIntOrNull() ?: return null
    val end = last.trim().toIntOrNull() ?: return null
    if (start < 1 || end < start) return null
    if (onCurrentFile && lines != null) return if (end <= lines.size) LineCommentTarget(start, end, lines.subList(start - 1, end).joinToString("\n")) else null
    return savedQuote.ifEmpty { null }?.let { LineCommentTarget(start, end, it) }
}

/** How long to wait before the next draft reload, or null when nothing is pending and one load on open or resume is enough. */
internal fun pullDraftPollDelayMs(loaded: Boolean, submissionState: String?): Long? = when {
    !loaded -> 2_000
    submissionState == "holding" || submissionState == "publishing" -> 700
    else -> null
}

private fun PullDraftItem.identifier() = when(this) { is PullDraftItemLine -> id; is PullDraftItemReply -> id; is PullDraftItemResolve -> id; else -> "" }
private fun draftLabel(item:PullDraftItem) = when(item) { is PullDraftItemLine -> "${item.anchor.path.substringAfterLast('/')} · line ${item.anchor.startLine}${if(item.anchor.endLine!=item.anchor.startLine)"–${item.anchor.endLine}" else ""}${if(item.anchor.side=="before")" · before" else ""}"; is PullDraftItemReply -> "Reply to a thread"; is PullDraftItemResolve -> if(item.resolved) "Resolve a thread when I submit" else "Unresolve a thread when I submit"; else -> "Unknown draft item" }

@Composable private fun PullLabel(text: String) {
    Text(text.uppercase(), Modifier.padding(top = 16.dp, bottom = 6.dp), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold)
}

@Composable private fun PullItem(who: String, body: String? = null, extra: String? = null, actions: @Composable RowScope.() -> Unit = {}) {
    Column(Modifier.fillMaxWidth().padding(bottom = 6.dp).clip(RoundedCornerShape(14.dp)).background(Jarvis.colors.surface2).padding(start = 12.dp, end = 12.dp, top = 9.dp, bottom = 2.dp)) {
        Text(who, color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.labelMedium)
        if (!body.isNullOrBlank()) Text(body, Modifier.padding(top = 3.dp), style = MaterialTheme.typography.bodyMedium)
        if (extra != null) Text(extra, Modifier.padding(top = 3.dp), color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
        Row(Modifier.offset(x = (-8).dp), content = actions)
    }
}

/** The sheet frame the review uses: a title, a scrolling body and an optional footer that never scrolls away. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun PullSheet(close: () -> Unit, title: String, subtitle: String?, tall: Boolean = true, footer: (@Composable ColumnScope.() -> Unit)? = null, body: @Composable ColumnScope.() -> Unit) {
    ModalBottomSheet(close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().then(if (tall) Modifier.fillMaxHeight(.94f) else Modifier).imePadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 18.dp, end = 8.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    if (subtitle != null) Text(subtitle, color = Jarvis.colors.fgMuted, style = MaterialTheme.typography.bodySmall)
                }
                IconButton(close) { LucideGlyph(Lucide.X, size = 18.dp, contentDescription = "Close") }
            }
            Column(Modifier.weight(1f, fill = tall).verticalScroll(rememberScrollState()).padding(horizontal = 18.dp).padding(bottom = 16.dp), content = body)
            if (footer != null) Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 10.dp).navigationBarsPadding().padding(bottom = 14.dp), content = footer)
        }
    }
}

@Composable internal fun PullDraftControls(context:ProjectScreenContext,source:PullReviewSource,review:PullReviewSnapshot,path:String?,file:PullReviewReadFileResponse?,mode:String,handle:PullDraftHandle,onDraftItems:(List<PullDraftItem>)->Unit,onposted:()->Unit) {
    val client=context.backend.client;val project=context.route.projectId;val scope=rememberCoroutineScope()
    var draftState by remember(source){mutableStateOf<PullDraftState?>(null)}
    var preview by remember(source){mutableStateOf<PullReviewPreview?>(null)}
    var draftOpen by remember{mutableStateOf(false)};var previewOpen by remember{mutableStateOf(false)}
    var busy by remember{mutableStateOf(false)};var error by remember{mutableStateOf<String?>(null)};var now by remember{mutableLongStateOf(System.currentTimeMillis())}
    var summary by remember{mutableStateOf("")};var verdict by remember{mutableStateOf("COMMENT")}
    var editorKind by remember{mutableStateOf<String?>(null)};var editing by remember{mutableStateOf<String?>(null)};var body by remember{mutableStateOf("")};var replacement by remember{mutableStateOf("")};var suggestion by remember{mutableStateOf(false)}
    var side by remember{mutableStateOf("after")};var first by remember{mutableStateOf("1")};var last by remember{mutableStateOf("1")};var threadId by remember{mutableStateOf("")}
    var editorPath by remember{mutableStateOf<String?>(null)};var editorQuote by remember{mutableStateOf("")};var changeLines by remember{mutableStateOf(false)}
    val submission=draftState?.submission;val holding=submission?.state=="holding";val publishing=submission?.state=="publishing";val locked=holding||publishing||submission?.state=="uncertain"
    val stale=draftState?.draft?.version?.let{it.head!=review.version.head||it.base!=review.version.base}==true
    val seconds=if(holding)runCatching{(((Instant.parse(submission!!.undoUntil).toEpochMilli()-now).coerceAtLeast(0)+999)/1000).coerceAtMost(10)}.getOrDefault(0) else 0
    val lines=(if(side=="before")file?.before?.text else file?.after?.text)?.let(::codeLines)
    val target=lineCommentTarget(first,last,lines,editorPath==path,editorQuote)
    val quote=target?.quote
    val start=target?.start;val end=target?.end
    fun apply(next:PullDraftState){now=System.currentTimeMillis();val previous=draftState;draftState=next;onDraftItems(if(next.draft.version.head==review.version.head&&next.draft.version.base==review.version.base)next.draft.items else emptyList());if(previous?.draft?.revision!=next.draft.revision){summary=next.draft.summary;verdict=next.draft.verdict};if(previous?.submission?.state!="posted"&&next.submission?.state=="posted")onposted();if(next.submission?.state in listOf("holding","publishing")){draftOpen=false;previewOpen=false}}
    suspend fun reload(){when(val read=fetchChanges{client.request(PullDraftGetRequest(projectId=project,source=source,account=review.account,version=review.version)).state}){is ChangesRead.Ready->if(!busy)apply(read.document);is ChangesRead.Failed->error=read.message;else->Unit}}
    // One load when the review opens and each time the screen comes back; the hold countdown and a first load that has not arrived poll.
    val resumed=LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState().value==Lifecycle.State.RESUMED
    val pollDelay=pullDraftPollDelayMs(draftState!=null,submission?.state)
    LaunchedEffect(source,review.version,resumed){if(resumed&&(draftState==null||editorKind==null&&summary==draftState?.draft?.summary&&verdict==draftState?.draft?.verdict&&!previewOpen))reload()}
    LaunchedEffect(source,review.version,resumed,pollDelay){if(resumed&&pollDelay!=null)while(true){delay(pollDelay);reload()}}
    LaunchedEffect(source,review.version,resumed,submission?.state=="holding"){if(resumed&&submission?.state=="holding")while(true){now=System.currentTimeMillis();delay(200)}}
    fun run(action:suspend ()->Unit){if(busy)return;busy=true;error=null;scope.launch{try{action()}catch(e:kotlinx.coroutines.CancellationException){throw e}catch(e:Exception){error=e.message?:"Could not save draft."}finally{busy=false}}}
    suspend fun save(items:List<PullDraftItem>,nextSummary:String=summary,nextVerdict:String=verdict){val existing=draftState?:return;apply(client.request(PullDraftSaveRequest(projectId=project,source=source,account=review.account,version=review.version,expectedRevision=existing.draft.revision,items=items,summary=nextSummary,verdict=nextVerdict)).state)}
    fun line(anchor:PullDraftAnchor?=null){editorKind="line";editing=null;body="";suggestion=false;replacement="";changeLines=false;side=anchor?.side?:if(file?.after!=null)"after" else "before";first=anchor?.startLine?.toString()?:"1";last=anchor?.endLine?.toString()?:"1";editorPath=anchor?.path?:path;editorQuote=anchor?.quote.orEmpty()}
    fun reply(id:String){editorKind="reply";editing=null;threadId=id;body="";suggestion=false}
    fun openPreview(){run{val initial=draftState?:return@run;if(summary!=initial.draft.summary||verdict!=initial.draft.verdict)save(initial.draft.items);preview=client.request(PullPreviewRequest(projectId=project,source=source,account=review.account,version=review.version,expectedRevision=draftState!!.draft.revision)).preview;draftOpen=false;previewOpen=true}}
    fun undo(){val id=submission?.id?:return;run{apply(client.request(PullCancelRequest(projectId=project,source=source,account=review.account,version=review.version,submissionId=id)).state);preview=null}}
    val canComment=draftState!=null&&!locked&&!stale&&mode=="all"&&(file?.before!=null||file?.after!=null)
    // The dock and the line bar read this; the sheets below belong to this composable.
    SideEffect {
        handle.available=true;handle.count=draftState?.draft?.items?.size?:0;handle.posting=draftState?.posting;handle.holdSeconds=seconds.toInt();handle.publishing=publishing
        handle.posted=submission?.state=="posted";handle.canComment=canComment
        handle.openReview={draftOpen=true};handle.openComment={anchor->line(anchor)};handle.openReply={id->reply(id)};handle.undo=::undo
    }
    DisposableEffect(handle){onDispose{handle.available=false;handle.holdSeconds=0;handle.publishing=false}}
    error?.takeIf{!draftOpen&&!previewOpen&&editorKind==null}?.let{Text(it,Modifier.padding(horizontal=14.dp),color=MaterialTheme.colorScheme.error,style=MaterialTheme.typography.bodySmall)}
    if(draftOpen){
        val current=draftState
        PullSheet({draftOpen=false},"Your review","Private until you submit",footer={
            if(current!=null){
                if(submission?.state=="posted"&&current.draft.items.isEmpty()){
                    Text("Posted as ${review.account}. Tap to see it on GitHub.",Modifier.padding(horizontal=4.dp,vertical=4.dp),color=Jarvis.colors.fgMuted,style=MaterialTheme.typography.bodySmall)
                    val activityContext=LocalContext.current
                    submission.url?.let{url->PullPill("View on GitHub",{runCatching{activityContext.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,android.net.Uri.parse(url)))}},Modifier.fillMaxWidth(),icon=Lucide.ExternalLink)}
                }else if(current.posting){
                    Text("Posts as ${review.account} from ${context.backend.config.name}. You can undo for ten seconds.",Modifier.padding(horizontal=4.dp,vertical=4.dp),color=Jarvis.colors.fgMuted,style=MaterialTheme.typography.bodySmall)
                    PullPill("Preview and submit",::openPreview,Modifier.fillMaxWidth(),solid=true,enabled=!locked&&!stale&&!busy)
                }else{
                    Row(Modifier.padding(horizontal=4.dp,vertical=4.dp),horizontalArrangement=Arrangement.spacedBy(8.dp)){LucideGlyph(Lucide.Lock,Modifier.padding(top=2.dp),size=14.dp,tint=Jarvis.colors.fgMuted);Text("Posting to GitHub is off for this project. Your drafts stay on this backend.",color=Jarvis.colors.fgMuted,style=MaterialTheme.typography.bodySmall)}
                    PullPill("Turn posting on",{draftOpen=false;context.navigate(Destination.ProjectSettings(context.route,ProjectSection.Tickets))},Modifier.fillMaxWidth())
                    Spacer(Modifier.height(8.dp))
                    PullPill("Submit…",{},Modifier.fillMaxWidth(),solid=true,enabled=false)
                }
            }
        }){
            error?.let{Text(it,Modifier.padding(bottom=6.dp),color=MaterialTheme.colorScheme.error,style=MaterialTheme.typography.bodySmall)}
            if(current==null)ChangesLoading() else {
                if(stale){Text("This draft belongs to an earlier head.",color=Jarvis.colors.warning,style=MaterialTheme.typography.bodySmall);PullLink("Discard earlier draft",{run{save(emptyList(),"","COMMENT")}},enabled=!locked&&!busy)}
                if(submission!=null&&!locked&&submission.state!="posted"&&submission.message.isNotBlank())Text(submission.message,Modifier.padding(bottom=6.dp),color=Jarvis.colors.fgMuted,style=MaterialTheme.typography.bodySmall)
                PullLabel("Comments · ${current.draft.items.size}")
                if(current.draft.items.isEmpty())Text("No comments yet. Tap a line in the code to add one.",Modifier.padding(vertical=10.dp),color=Jarvis.colors.fgMuted,style=MaterialTheme.typography.bodyMedium)
                current.draft.items.forEach{item->PullItem(draftLabel(item),when(item){is PullDraftItemLine->item.body;is PullDraftItemReply->item.body;else->null},(item as? PullDraftItemLine)?.suggestion?.let{"Suggested replacement: $it"}){
                    if(item is PullDraftItemLine||item is PullDraftItemReply)PullLink("Edit",{when(item){is PullDraftItemLine->{line(item.anchor);editing=item.id;body=item.body;suggestion=item.suggestion!=null;replacement=item.suggestion.orEmpty()};is PullDraftItemReply->{reply(item.threadId);editing=item.id;body=item.body};else->Unit}},enabled=!locked&&!stale&&!busy)
                    PullLink("Remove",{run{save(current.draft.items.filter{it.identifier()!=item.identifier()})}},dim=true,enabled=!locked&&!stale&&!busy)
                }}
                if(review.threads.isNotEmpty()){
                    val open=review.threads.count{!it.resolved}
                    PullLabel("On GitHub · $open open ${if(open==1)"thread" else "threads"}")
                    review.threads.forEach{thread->PullItem("${thread.path.substringAfterLast('/')} · ${thread.comments.firstOrNull()?.author?:"Unknown"}${if(thread.resolved)" · resolved" else ""}",thread.comments.firstOrNull()?.body.orEmpty()){
                        PullLink("Draft reply",{reply(thread.id)},enabled=!locked&&!stale)
                        PullLink("${if(thread.resolved)"Unresolve" else "Resolve"} when I submit",{run{save(current.draft.items.filter{it !is PullDraftItemResolve||it.threadId!=thread.id}+PullDraftItemResolve(id=UUID.randomUUID().toString(),threadId=thread.id,resolved=!thread.resolved))}},dim=true,enabled=!locked&&!stale&&!busy)
                    }}
                }
                PullLabel("Summary")
                OutlinedTextField(summary,{summary=it},Modifier.fillMaxWidth(),placeholder={Text("Add a summary (optional)")},enabled=!locked&&!stale,minLines=2)
                PullLabel("Verdict")
                val reviewable=review.author!=review.account&&review.state=="OPEN"
                PullSegmented(listOf("COMMENT" to "Comment","APPROVE" to "Approve","REQUEST_CHANGES" to "Request changes"),verdict,{verdict=it},Modifier.fillMaxWidth(),fill=true,enabled={!locked&&!stale&&(it=="COMMENT"||reviewable)})
                if(summary!=current.draft.summary||verdict!=current.draft.verdict)PullLink("Save summary and verdict",{run{save(current.draft.items)}},enabled=!locked&&!stale&&!busy)
            }
        }
    }
    if(editorKind!=null){
        val reply=editorKind=="reply"
        PullSheet({editorKind=null},if(reply)"Draft a reply" else "Comment on ${if(start!=null&&end!=null&&start!=end)"lines $start–$end" else "line ${start?:"?"}"}","Saved as a private draft",tall=false,footer={
            error?.let{Text(it,Modifier.padding(bottom=6.dp),color=MaterialTheme.colorScheme.error,style=MaterialTheme.typography.bodySmall)}
            PullPill("Save to draft",{val id=editing?:UUID.randomUUID().toString();val current=draftState?:return@PullPill;val item=if(reply)PullDraftItemReply(id=id,threadId=threadId,body=body)else{val line=target?:return@PullPill;PullDraftItemLine(id=id,anchor=PullDraftAnchor(editorPath.orEmpty(),side,line.start.toLong(),line.end.toLong(),line.quote),body=body,suggestion=if(suggestion)replacement else null)};run{save(current.draft.items.filter{it.identifier()!=id}+item);editorKind=null}},Modifier.fillMaxWidth(),solid=true,enabled=draftState!=null&&!busy&&!locked&&!stale&&(body.isNotBlank()||suggestion)&&(reply||target!=null))
        }){
            val shownQuote=if(reply)review.threads.find{it.id==threadId}?.comments?.firstOrNull()?.body.orEmpty() else quote.orEmpty()
            if(shownQuote.isNotEmpty())Text(shownQuote,Modifier.fillMaxWidth().padding(bottom=10.dp).clip(RoundedCornerShape(14.dp)).background(Jarvis.colors.surface2).padding(horizontal=12.dp,vertical=8.dp),style=if(reply)MaterialTheme.typography.bodySmall else MaterialTheme.typography.bodySmall.copy(fontFamily=codeFontFamily),maxLines=6)
            OutlinedTextField(body,{body=it},Modifier.fillMaxWidth(),placeholder={Text(if(reply)"Write your reply" else "Write your comment")},minLines=3)
            if(!reply){
                Row(verticalAlignment=Alignment.CenterVertically,modifier=Modifier.heightIn(min=48.dp)){Switch(suggestion,{suggestion=it});Text("Suggest an edit",Modifier.padding(start=10.dp),style=MaterialTheme.typography.bodyMedium)}
                if(suggestion)OutlinedTextField(replacement,{replacement=it},Modifier.fillMaxWidth(),placeholder={Text("Replacement")},textStyle=MaterialTheme.typography.bodySmall.copy(fontFamily=codeFontFamily),minLines=2)
                if(editorPath==path)PullLink(if(changeLines)"Keep these lines" else "Change lines",{changeLines=!changeLines},dim=true)
                if(changeLines&&editorPath==path){
                    PullSegmented(listOf("before" to "Before","after" to "After"),side,{side=it},enabled={if(it=="before")file?.before!=null else file?.after!=null})
                    Row(Modifier.padding(top=8.dp),horizontalArrangement=Arrangement.spacedBy(8.dp)){OutlinedTextField(first,{first=it},Modifier.weight(1f),label={Text("First line")},singleLine=true,isError=target==null,keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number));OutlinedTextField(last,{last=it},Modifier.weight(1f),label={Text("Last line")},singleLine=true,isError=target==null,keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number))}
                    if(target==null)Text("Enter line numbers from 1 to ${lines?.size?:"the end of the file"}, with the last line not before the first.",Modifier.padding(top=4.dp),color=MaterialTheme.colorScheme.error,style=MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
    if(previewOpen){
        PullSheet({previewOpen=false},"Submit to GitHub",preview?.let{"As ${it.account} · ${context.backend.config.name} · commit ${it.version.head.take(7)}"},footer={
            val shown=preview
            if(shown!=null){
                Text("Nothing leaves this backend for ten seconds after you submit.",Modifier.padding(horizontal=4.dp,vertical=4.dp),color=Jarvis.colors.fgMuted,style=MaterialTheme.typography.bodySmall)
                Row(horizontalArrangement=Arrangement.spacedBy(10.dp)){
                    PullPill("Back",{previewOpen=false;draftOpen=true},Modifier.weight(1f))
                    PullPill(when(shown.verdict){"APPROVE"->"Submit approval";"REQUEST_CHANGES"->"Submit request for changes";else->"Submit comment"},{run{apply(client.request(PullSubmitRequest(projectId=project,source=source,account=review.account,version=review.version,previewId=shown.id,submissionId=UUID.randomUUID().toString())).state);preview=null}},Modifier.weight(1.4f),solid=true,enabled=!busy)
                }
            }
        }){
            error?.let{Text(it,color=MaterialTheme.colorScheme.error,style=MaterialTheme.typography.bodySmall)}
            val shown=preview
            if(shown!=null){
                PullLabel("Exactly what will post")
                shown.items.forEach{item->PullItem("${item.kind} · ${item.location}",item.body,item.notice)}
                PullItem("Verdict",shown.verdict.replace('_',' ').lowercase().replaceFirstChar{it.uppercase()})
                PullItem("Summary",shown.summary.ifBlank{"No summary"})
            }else{
                Text(submission?.message.orEmpty(),style=MaterialTheme.typography.bodyMedium)
                if(!submission?.failedResolves.isNullOrEmpty())Text("Some thread resolutions were not confirmed.",color=Jarvis.colors.fgMuted)
            }
        }
    }
}
