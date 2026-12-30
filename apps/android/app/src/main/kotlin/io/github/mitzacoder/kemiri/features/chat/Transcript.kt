package io.github.mitzacoder.kemiri.features.chat

import io.github.mitzacoder.kemiri.protocol.AdminRequest
import io.github.mitzacoder.kemiri.protocol.CodeContextAnchor
import io.github.mitzacoder.kemiri.protocol.EntryRecord
import io.github.mitzacoder.kemiri.protocol.CacheWarmStretch
import kotlinx.serialization.json.*
import io.github.mitzacoder.kemiri.features.coordinators.transcriptMessageIds
import io.github.mitzacoder.kemiri.protocol.ThreadsMessagesResponseMessagesItem

internal fun JsonElement?.obj() = this as? JsonObject
internal fun JsonElement?.objects() = (this as? JsonArray)?.mapNotNull { it as? JsonObject }.orEmpty()
internal fun JsonObject.s(key: String) = (get(key) as? JsonPrimitive)?.contentOrNull.orEmpty()
internal fun contentText(content: JsonElement?): String = when(content) {
    is JsonPrimitive -> content.contentOrNull.orEmpty()
    is JsonArray -> content.objects().filter { it.s("type") == "text" }.joinToString("\n") { it.s("text") }
    else -> ""
}
internal val ATTACHMENT_IMAGE_URL_REGEX = Regex("^/attachments/[a-z0-9][a-z0-9._-]*/[1-9][0-9]*/[a-f0-9]{32}$")

/** An image carried in a transcript entry: either legacy inline base64 [data] or an authenticated backend [url]. */
data class TranscriptImage(
    val data: String? = null,
    val url: String? = null,
    val mimeType: String = "image/png",
    val name: String? = null,
    val size: Long? = null,
)

internal fun contentImages(content: JsonElement?): List<TranscriptImage> =
    content.objects().mapNotNull { block ->
        if (block.s("type") != "image") return@mapNotNull null
        val mimeType = block.s("mimeType").ifBlank { return@mapNotNull null }
        val data = block.s("data").takeIf { it.isNotEmpty() }
        val url = block.s("url").takeIf { ATTACHMENT_IMAGE_URL_REGEX.matches(it) }
        val name = block.s("name").takeIf { it.isNotBlank() }
        val size = (block["size"] as? JsonPrimitive)?.longOrNull
        when {
            data != null -> TranscriptImage(data = data, mimeType = mimeType, name = name, size = size)
            url != null -> TranscriptImage(url = url, mimeType = mimeType, name = name, size = size)
            else -> null
        }
    }

data class ChatPart(val key: String, val kind: String, val text: String = "", val name: String = "", val status: String = "", val arguments: JsonElement? = null, val details: JsonElement? = null, val nested: List<JsonObject> = emptyList(), val viaScript: String? = null, val sourceConversationId: Long? = null, val sourceEntryId: Long? = null, val diagnostics: List<JsonObject> = emptyList(), val timestamp: Long? = null, val durationMs: Long? = null, val detail: String? = null, val peerMessageId: String? = null, val errorCount: Int = 0, val retryAt: Long? = null, val tries: Int? = null, val codeAnchors: List<CodeContextAnchor> = emptyList(), val images: List<TranscriptImage> = emptyList(), val harnessInput: String? = null, val harnessSource: String = "", val resentAt: Long? = null)
/**
 * What a turn (everything the coordinator did between two user messages) took, for the footer under its last row: its
 * start and end, the model, the tokens and cost summed over its requests, the requests that re-billed much of the
 * cached prompt, and its text for the copy button. [streaming] while its message still arrives (the footer waits).
 */
data class TurnMeta(val timestamp: Long? = null, val ended: Long? = null, val model: String? = null, val usage: TurnUsage? = null, val cacheMisses: List<CacheMiss> = emptyList(), val text: String = "", val streaming: Boolean = false)
/** One transcript row: a part, or a group of them (thinking steps, a coding run, a run of other calls); [turn] on a turn's last row. */
data class ChatRow(val key: String, val parts: List<ChatPart>, val turn: TurnMeta? = null, val adminRequest: AdminRequest? = null,
    val pages: ChatPageCard? = null) {
    /** A run of two or more calls that are not coding calls, folded into one "N steps" row. */
    val isSteps: Boolean get() = parts.size > 1 && parts.first().kind == "tool" && parts.first().name !in coding && parts.none { it.name == "thread_start" }
}
/** Insert before Clean folds tools away. Keep the footer on the last row of the original turn. */
internal fun placeAdminRequests(rows: List<ChatRow>, requests: List<AdminRequest>,
    inConversation: (AdminRequest) -> Boolean = { true },
): Pair<List<ChatRow>, List<AdminRequest>> {
    if (requests.isEmpty()) return rows to requests
    val remaining = requests.toMutableList()
    val placed = rows.flatMap { row ->
        val parts = mutableListOf<ChatPart>()
        val cards = mutableMapOf<String, AdminRequest>()
        for (part in row.parts) {
            parts += part
            if (part.kind != "tool" || part.name !in listOf("sudo", "codemode")) continue
            val callId = part.key.removePrefix("call-")
            // Older requests have no call ID, but sudo returned the request ID in its JSON result.
            val resultId = if (part.name == "sudo" && part.text.startsWith("{"))
                runCatching { Json.parseToJsonElement(part.text).obj()?.s("requestId") }.getOrNull() else null
            val matches = remaining.filter { request ->
                if (!inConversation(request)) return@filter false
                when {
                    part.name == "codemode" -> request.callId?.startsWith("$callId/") == true
                    request.callId != null -> request.callId == callId
                    else -> request.requestId == resultId
                }
            }
            for (request in matches) {
                val key = "admin:${request.requestId}"
                parts += ChatPart(key, "admin")
                cards[key] = request
                remaining.remove(request)
            }
        }
        if (cards.isEmpty()) listOf(row) else {
            val split = groupParts(parts)
            split.mapIndexed { index, item -> item.copy(adminRequest = cards[item.key],
                turn = if (index == split.lastIndex) row.turn else null) }
        }
    }
    return placed to remaining
}

/** The kind of a card placed by its finish time. Unlike an "admin" part it stands between replies, not inside one. */
internal const val ADMIN_BY_TIME = "adminByTime"

/**
 * When each row began. A reply spans several rows here, so only the first carries its time and nothing is placed inside
 * a reply. A message to another chat splits the reply around it, as on the web.
 */
internal fun rowTimes(rows: List<ChatRow>, messages: Map<String, ThreadsMessagesResponseMessagesItem>): List<Long?> {
    var inTurn = false
    var inReply = false
    return rows.mapIndexed { index, row ->
        val part = row.parts.first()
        val time = if (isReplyRow(row)) {
            val rest = rows.subList(index, rows.size).asSequence()
            val began = when {
                inReply -> null
                inTurn -> rest.takeWhile(::isReplyRow).flatMap { it.parts }.firstNotNullOfOrNull { it.timestamp }
                else -> rest.firstNotNullOfOrNull { it.turn }?.timestamp
            }
            inTurn = true
            inReply = true
            began
        } else {
            inReply = false
            if (part.kind != "peerMessage") inTurn = false
            messages[part.peerMessageId]?.let { runCatching { java.time.Instant.parse(it.at).toEpochMilli() }.getOrNull() } ?: part.timestamp
        }
        if (row.turn != null) { inTurn = false; inReply = false }
        time
    }
}

/**
 * Place the requests whose call is not in the loaded rows (web `placeByFinishTime`). A finished one becomes a row of its
 * own, before the first row that began after it finished. The second list belongs below the last row: unfinished
 * requests, and finished ones while nothing newer exists. A request that finished before the oldest loaded row is left
 * out, also when the whole history is loaded. [live] is false until the chat's first page has arrived.
 */
internal fun placeByFinishTime(rows: List<ChatRow>, requests: List<AdminRequest>, live: Boolean = true,
    messages: Map<String, ThreadsMessagesResponseMessagesItem> = emptyMap(),
): Pair<List<ChatRow>, List<AdminRequest>> {
    if (requests.isEmpty()) return rows to requests
    val times = rowTimes(rows, messages)
    val oldest = times.firstNotNullOfOrNull { it }
    val atEnd = mutableListOf<AdminRequest>()
    val beforeRow = mutableMapOf<Int, MutableList<Pair<Long, AdminRequest>>>()
    for (request in requests) {
        val finished = request.finishedAt?.let { java.time.Instant.parse(it).toEpochMilli() }
        if (finished == null) { atEnd += request; continue }
        if (if (oldest == null) !live else finished < oldest) continue
        val next = times.indexOfFirst { it != null && it > finished }
        if (next < 0) atEnd += request else beforeRow.getOrPut(next) { mutableListOf() } += finished to request
    }
    if (beforeRow.isEmpty()) return rows to atEnd
    return rows.flatMapIndexed { index, row ->
        beforeRow[index].orEmpty().sortedBy { it.first }.map { (_, request) ->
            val key = "admin:${request.requestId}"
            ChatRow(key, listOf(ChatPart(key, ADMIN_BY_TIME)), adminRequest = request)
        } + row
    } to atEnd
}

private val standaloneTools = setOf("thread_start", "app_publish")
private val coding = setOf("read","write","edit","bash")
fun groupParts(parts: List<ChatPart>): List<ChatRow> {
    val rows = mutableListOf<ChatRow>(); var i = 0
    while (i < parts.size) {
        val first = parts[i++]; val group = mutableListOf(first)
        if (first.kind == "thinking") {
            while(i < parts.size && parts[i].kind == "thinking") group += parts[i++]
        } else if(first.kind == "tool" && first.name in coding) {
            while(i < parts.size) {
                val next = parts[i]
                if(next.kind == "tool" && next.name in coding) group += parts[i++]
                else if(next.kind == "thinking" && nextNonThinking(parts, i)?.let { it.kind == "tool" && it.name in coding } == true) group += parts[i++]
                else break
            }
        } else if(first.kind == "tool" && first.name !in standaloneTools) {
            // Board writes, schedules, workers, threads, memory: a stack of them between two sentences folds into one row.
            while(i < parts.size && parts[i].kind == "tool" && parts[i].name !in coding && parts[i].name !in standaloneTools) group += parts[i++]
        }
        rows += ChatRow(first.key,group)
    }
    return rows
}

private fun nextNonThinking(parts: List<ChatPart>, start: Int): ChatPart? {
    var k = start
    while (k < parts.size && parts[k].kind == "thinking") k++
    return parts.getOrNull(k)
}

/**
 * Code anchors from the most recent preceding-or-current user message for every row, in one O(N) pass.
 * Keeps visible transcript rows O(1) per frame instead of rescanning `rows.take(index + 1)` and `entries`.
 */
internal fun replyCodeAnchors(rows: List<ChatRow>): List<List<CodeContextAnchor>> {
    if (rows.isEmpty()) return emptyList()
    var current: List<CodeContextAnchor> = emptyList()
    return ArrayList<List<CodeContextAnchor>>(rows.size).apply {
        for (row in rows) {
            val user = row.parts.firstOrNull { it.kind == "user" }
            if (user != null) current = user.codeAnchors
            add(current)
        }
    }
}

/** Pure projection over retained history. Results and live slots enrich a single stable call identity. */
fun transcript(entries: List<EntryRecord>, liveValue: JsonElement?, keepWarm: List<CacheWarmStretch> = emptyList(),
    peerMessages: Map<String, ThreadsMessagesResponseMessagesItem> = emptyMap(), showCoordinatorNotes: Boolean = false): List<ChatRow> {
    val warmByAnchor = cacheWarmByAnchor(keepWarm, entries.map { it.id }.toSet())
    val live = liveValue.obj()
    val resends = ResendHistory(entries)
    val failure = live?.get("runFailure").obj()
    val firstFailedEntry = (failure?.get("first") as? JsonPrimitive)?.longOrNull ?: entries.lastOrNull { it.kind == "pi.user" }?.id ?: 0L
    val results = mutableMapOf<String,Pair<JsonObject,JsonElement?>>()
    entries.forEach { e -> e.model.orEmpty().mapNotNull { it.obj() }.filter { it.s("role") == "toolResult" }.forEach { results[it.s("toolCallId")] = it to e.data } }
    val slots = live?.get("tools").objects().associateBy { it.s("callId") }
    val nested = live?.get("nestedTools").objects()
    val seen = mutableSetOf<String>(); val parts = mutableListOf<ChatPart>()
    val cache = CacheMissTracker()
    class Turn(val start: Int) { var timestamp: Long? = null; var ended: Long? = null; var model: String? = null; var usage: TurnUsage? = null; val misses = mutableListOf<CacheMiss>(); var streaming = false }
    var turn: Turn? = null
    val turns = mutableMapOf<String,TurnMeta>()
    fun ensureTurn(): Turn = turn ?: Turn(parts.size).also { turn = it }
    fun flush() {
        val current = turn ?: return
        turn = null
        if(parts.size <= current.start) return
        val text = parts.subList(current.start,parts.size).filter { it.kind == "text" }.joinToString("\n\n") { it.text }
        turns[parts.last().key] = TurnMeta(current.timestamp,current.ended,current.model,current.usage,current.misses.toList(),text,current.streaming)
    }
    fun absorb(message: JsonObject) {
        val current = ensureTurn()
        (message["timestamp"] as? JsonPrimitive)?.longOrNull?.let { time ->
            if(current.timestamp == null) current.timestamp = time
            current.ended = maxOf(current.ended ?: time,time)
        }
        message.s("model").takeIf(String::isNotEmpty)?.let { current.model = it }
        message["usage"].obj()?.let { usage ->
            fun n(o: JsonObject?, key: String) = (o?.get(key) as? JsonPrimitive)?.doubleOrNull ?: 0.0
            val sum = current.usage ?: TurnUsage()
            val reported = when {
                sum.tokenCountsReported == false || usage["tokenCountsReported"] == JsonPrimitive(false) -> false
                sum.tokenCountsReported == true || usage["tokenCountsReported"] == JsonPrimitive(true) -> true
                else -> null
            }
            current.usage = TurnUsage(sum.input + n(usage,"input"),sum.output + n(usage,"output"),sum.cacheRead + n(usage,"cacheRead"),sum.cacheWrite + n(usage,"cacheWrite"),sum.cost + n(usage["cost"].obj(),"total"), reported)
        }
    }
    fun tool(call: JsonObject, fallbackId: String) {
        val id = call.s("id").ifBlank { call.s("callId").ifBlank { fallbackId } }
        if(!seen.add(id)) return
        val result = results[id]; val message = result?.first; val slot = slots[id]
        val output = message?.let { contentText(it["content"]) } ?: slot?.s("output").orEmpty()
        val images = message?.let { contentImages(it["content"]) }.orEmpty()
        val diagnostics = (result?.second.obj()?.get("diagnostics").objects() + slot?.get("diagnostics").objects()).distinct()
        val error = message?.get("isError") == JsonPrimitive(true)
        val status = when {
            error && diagnostics.any { it.s("code") == "exit_code" } && output.isNotEmpty() -> "exited"
            error -> "error"
            message != null -> "done"
            slot != null -> slot.s("status").let { if(it == "pending") "preparing" else it }
            live?.get("generation") != null -> "preparing"
            else -> "interrupted"
        }
        val details = message?.get("details") ?: slot?.get("details")
        val children = if(message != null) details.obj()?.get("calls").objects() else nested.filter { it.s("parentCallId") == id }
        val peers = (transcriptMessageIds(result?.second) + transcriptMessageIds(details)).distinct()
        if (peers.isNotEmpty() && peers.all(peerMessages::containsKey)) {
            peers.forEach { parts += ChatPart("call-$id-peer-$it", "peerMessage", peerMessageId = it) }
            return
        }
        parts += unwrapScript(ChatPart("call-$id","tool",output,call.s("name").ifBlank { message?.s("toolName") ?: "tool" },status,call["arguments"],details,children,diagnostics = diagnostics, timestamp = (message?.get("timestamp") as? JsonPrimitive)?.longOrNull, durationMs = (message?.get("durationMs") as? JsonPrimitive)?.longOrNull, images = images))
    }
    fun assistant(message: JsonObject, key: String, active: Boolean = false, entryId: Long? = null) {
        ensureTurn()
        val blocks = message["content"].objects()
        blocks.forEachIndexed { index,b ->
            when(b.s("type")) {
                "toolCall" -> tool(b,"$key-$index")
                // Only the live message's last block is still being written; thinking before its text is done (web `buildTranscript`).
                "thinking" -> if(b["redacted"] != JsonPrimitive(true)) parts += ChatPart("$key-$index","thinking",b.s("thinking"),status = if(active && index == blocks.lastIndex) "running" else "done")
                "text" -> parts += ChatPart("$key-$index","text",b.s("text"),status = if(active) "running" else "",timestamp = (message["timestamp"] as? JsonPrimitive)?.longOrNull)
            }
        }
        when(message.s("stopReason")) {
            "error" -> {
                val error = message.s("errorMessage").ifBlank { "The model response failed." }
                val terminalDetail = failure?.let { it.s("assistantError").ifBlank { it.s("detail") } }
                if (entryId == null || entryId < firstFailedEntry || terminalDetail != error) {
                    val previous = parts.lastOrNull()
                    if (previous != null && previous.errorCount > 0 && previous.detail == error) {
                        val count = previous.errorCount + 1
                        parts[parts.lastIndex] = previous.copy(errorCount = count, text = "The model request failed $count times.")
                    } else parts += ChatPart("$key-end", "notice", "The model request failed.", status = "error", detail = error, errorCount = 1)
                }
            }
            "aborted" -> parts += ChatPart("$key-end","notice","Stopped.",status = "stopped")
        }
    }
    entries.forEach { e ->
        val messages = e.model.orEmpty().mapNotNull { it.obj() }
        // Compactions, resets and instruction changes move the cache tracker; assistant messages are fed below.
        if(e.kind != "pi.assistant") cache.observeEntry(e.kind,e.model)
        if(e.kind in setOf("pi.user","kemiri.owner-resend","pi.reset","pi.compaction")) flush()
        when(e.kind) {
            "kemiri.coordinator-note" -> if (showCoordinatorNotes) {
                val data = e.data.obj()
                val label = when (data?.s("channel")) {
                    "memory" -> "Memory changed elsewhere"
                    "coordinators" -> "Coordinators changed"
                    "repository" -> "Integration ref moved"
                    "turn" -> "Landing turn"
                    else -> null
                }
                val summary = data?.s("summary").orEmpty()
                if (label != null && summary.isNotBlank()) {
                    flush()
                    val plain = Regex("&(amp|lt|gt|quot);").replace(summary) { match ->
                        when (match.groupValues[1]) { "amp" -> "&"; "lt" -> "<"; "gt" -> ">"; else -> "\"" }
                    }
                    parts += ChatPart("entry-${e.id}", "coordinatorNote", "$label · $plain")
                }
            }
            "pi.assistant" -> {
                val start = parts.size
                messages.forEachIndexed { i,m ->
                    absorb(m)
                    cache.observe(m)?.takeIf(::isNotableCacheMiss)?.let { ensureTurn().misses += it }
                    assistant(m,"entry-${e.id}-$i", entryId = e.id)
                }
                // Link once, after the entry's last visible prose block rather than after every Markdown block.
                val lastText = (parts.lastIndex downTo start).firstOrNull { parts[it].kind == "text" && parts[it].text.isNotBlank() }
                if (lastText != null) parts[lastText] = parts[lastText].copy(sourceEntryId = e.id)
            }
            "pi.user" -> messages.forEachIndexed { i,m ->
                val ids = transcriptMessageIds(e.data)
                val joined = ids.isNotEmpty() && ids.all(peerMessages::containsKey)
                if (joined && i == 0) ids.forEach { parts += ChatPart("entry-${e.id}-peer-$it", "peerMessage", sourceEntryId = e.id, peerMessageId = it) }
                if (e.id in resends.original) return@forEachIndexed
                val text = if (joined) contentText(e.data.obj()?.get("peerDisplayContent")) else contentText(m["content"])
                val images = contentImages(m["content"])
                val label = e.data.obj()?.s("harnessInput")?.ifEmpty { null }
                val source = e.data.obj()?.s("sourceId").orEmpty()
                val injected = images.isEmpty() && injectedInput(text, label, source) != null
                if(text.isNotEmpty()) parts += ChatPart("entry-${e.id}-$i",if(injected) "notice" else "user",text,harnessInput = label,harnessSource = source,sourceEntryId = e.id,resentAt = resends.resentAt(e.id),codeAnchors = codeChipsFromEntry(e.data),timestamp = (m["timestamp"] as? JsonPrimitive)?.longOrNull)
                images.forEachIndexed { n, img -> parts += ChatPart("entry-${e.id}-$i-image-$n","image",img.data.orEmpty(),img.mimeType,images = listOf(img),resentAt = if (text.isEmpty() && n == 0) resends.resentAt(e.id) else null,sourceEntryId = e.id.takeIf { text.isEmpty() && n == 0 },timestamp = (m["timestamp"] as? JsonPrimitive)?.longOrNull) }
            }
            "pi.compaction" -> parts += ChatPart("entry-${e.id}","compaction",messages.map { contentText(it["content"]) }.filter(String::isNotBlank).joinToString("\n"),sourceConversationId = e.conversationId,sourceEntryId = e.id,
                timestamp = messages.firstNotNullOfOrNull { (it["timestamp"] as? JsonPrimitive)?.longOrNull })
            "pi.reset" -> parts += ChatPart("entry-${e.id}","notice","Context reset. Earlier messages are still in the transcript.",status = "info")
            "pi.tool-result" -> messages.forEach { m ->
                val id = m.s("toolCallId")
                // A call may be outside the paged window; keep its output visible.
                if(id !in seen) { ensureTurn(); tool(buildJsonObject { put("id",id); put("name",m.s("toolName")) },id) }
            }
        }
        warmByAnchor[e.id].orEmpty().forEach { stretch ->
            flush()
            parts += ChatPart("cache-warm-${stretch.id}", "cacheWarm", cacheWarmLabel(stretch), detail = cacheWarmDetail(stretch), timestamp = stretch.startedAt.toLong())
            stretch.lastReadAt?.let { cache.touch(it.toLong()) }
        }
    }
    val generation = live?.get("generation").obj()?.get("message").obj()
    if(generation != null && entries.none { e -> e.model.orEmpty().any { m -> m == generation || (generation["timestamp"] != null && m.obj()?.get("timestamp") == generation["timestamp"] && m.obj()?.get("content") == generation["content"]) } }) { absorb(generation); ensureTurn().streaming = true; assistant(generation,"live",active = true) }
    slots.values.forEach { if(it.s("callId") !in seen) ensureTurn(); tool(it,it.s("callId")) }
    flush()
    live?.get("compactions").objects().forEachIndexed { i,c -> parts += ChatPart("compacting-$i","compaction",status = "running",detail = c.s("reason").ifBlank { null }) }
    val outage = live?.get("providerOutage").obj()
    if (outage != null) {
        val provider = outage.s("label").ifBlank { "the model provider" }
        parts += ChatPart("provider-outage", "notice", "Can't reach $provider. Check this computer’s connection.", status = "warning",
            detail = outage.s("error").ifBlank { null }, retryAt = (outage["retryAt"] as? JsonPrimitive)?.longOrNull, tries = (outage["tries"] as? JsonPrimitive)?.intOrNull)
    } else live?.get("generation").obj()?.get("retry").obj()?.let { parts += ChatPart("retry","notice","The model request failed; retrying.",status = "warning",detail = it.s("error").ifBlank { null }) }
    failure?.let {
        val provider = it.s("providerLabel").ifBlank { "the model provider" }
        val text = when (it.s("reason")) {
            "network_error" -> "The last run stopped because it couldn't reach $provider."
            "aborted" -> "The last run was stopped."
            else -> "The last run didn't finish."
        }
        parts += ChatPart("runFailure", "notice", text, status = "error", detail = it.s("detail").ifBlank { it.s("reason") }.ifBlank { null })
    }
    live?.get("compactionFailure").obj()?.let { parts += ChatPart("compactionFailure","notice","Compaction failed.",status = "error",detail = it.s("error").ifBlank { null }) }
    return groupParts(parts).map { row -> turns[row.parts.last().key]?.let { row.copy(turn = it) } ?: row }
}
