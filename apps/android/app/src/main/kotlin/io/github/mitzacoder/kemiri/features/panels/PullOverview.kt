package io.github.mitzacoder.kemiri.features.panels

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import io.github.mitzacoder.kemiri.features.chat.RichMarkdown
import io.github.mitzacoder.kemiri.protocol.*

internal fun reviewWords(decision: String?) = when (decision?.uppercase()) {
    "APPROVED" -> "Approved"
    "REVIEW_REQUIRED" -> "Needs a review"
    "CHANGES_REQUESTED" -> "Changes requested"
    else -> "No review decision"
}

@Composable internal fun PullAvatar(name: String, url: String?) {
    Surface(shape = CircleShape, color = MaterialTheme.colorScheme.secondaryContainer) {
        Box(Modifier.size(32.dp), contentAlignment = Alignment.Center) {
            Text(name.split(' ', '-').filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1) }.uppercase(), style = MaterialTheme.typography.labelSmall)
            if (url?.startsWith("https://avatars.githubusercontent.com/") == true) AsyncImage(url, null, Modifier.fillMaxSize().clip(CircleShape))
        }
    }
}

@Composable internal fun GitHubLink(label: String, url: String) {
    val uri = LocalUriHandler.current
    TextButton(onClick = { runCatching { uri.openUri(url) } }) { Text(label) }
}

@Composable private fun Section(label: String) {
    HorizontalDivider()
    Text(label, style = MaterialTheme.typography.titleMedium)
}

@Composable internal fun PullOverview(ref: String, row: PullRequestRow?, load: suspend (String) -> RefDetailsPull?, snapshot: PullReviewSnapshot? = null) {
    var details by remember(ref) { mutableStateOf<RefDetailsPull?>(null) }
    var loading by remember(ref) { mutableStateOf(true) }
    LaunchedEffect(ref) { details = runCatching { load(ref) }.getOrNull(); loading = false }
    val pr = details
    val extra = pr?.overview
    val login = pr?.author ?: row?.author ?: snapshot?.author
    val author = extra?.authorName ?: row?.authorName ?: login ?: "Unknown"
    val url = pr?.url ?: row?.url ?: snapshot?.url
    val base = pr?.baseBranch ?: row?.baseBranch ?: snapshot?.baseBranch
    val number = pr?.number ?: row?.number ?: snapshot?.number
    val title = pr?.title ?: row?.title ?: snapshot?.title
    if (title != null) {
        Text(title, style = MaterialTheme.typography.titleLarge)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            PullAvatar(author, extra?.avatarUrl ?: row?.avatarUrl)
            Column {
                Text(listOfNotNull(author,login?.takeIf { it != author }).joinToString(" · "), style = MaterialTheme.typography.titleSmall)
                Text(listOfNotNull((extra?.createdAt ?: row?.createdAt)?.let { "Opened ${panelRelativeTime(it)}" }, (pr?.updatedAt ?: row?.updatedAt)?.let { "updated ${panelRelativeTime(it)}" }).joinToString(" · "), style = MaterialTheme.typography.bodySmall)
            }
        }
        val state = pr?.state ?: snapshot?.state ?: if (row?.draft == true) "draft" else "open"
        Text("${state.lowercase().replaceFirstChar { it.uppercase() }} · ${pr?.headBranch ?: row?.headBranch ?: snapshot?.headBranch} into $base", style = MaterialTheme.typography.labelLarge)
    }
    if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
    else if (pr == null || pr.stale == true) Text("Could not refresh this overview. Check the link or try again later.", color = MaterialTheme.colorScheme.error)
    if (pr == null) {
        Text(snapshot?.body ?: row?.description.orEmpty())
        if (snapshot != null) {
            Text(reviewWords(snapshot.reviewDecision))
            Text(when (snapshot.mergeable) { "CONFLICTING" -> "Has conflicts with $base"; "MERGEABLE" -> "No conflicts with $base"; else -> "Checking for conflicts" })
            snapshot.checks.forEach { Text("${it.name} · ${it.state.lowercase().replace('_',' ')}") }
        }
        url?.let { GitHubLink("Open on GitHub ↗", it) }
        return
    }
    Text("+${pr.additions} −${pr.deletions} in ${pr.changedFiles} files · ${extra?.commitCount ?: snapshot?.commits?.size ?: 0} commits", style = MaterialTheme.typography.labelLarge)
    val answers = pr.reviews
    val reviewers = listOf("Waiting on" to answers.waitingOn, "Changes requested by" to answers.changesRequestedBy, "Approved by" to answers.approvedBy)
    val checks = pr.checks
    val summary = checks?.let { listOf(it.failing to "failing", it.running to "running", it.passed to "passed", it.skipped to "skipped").filter { pair -> pair.first > 0 }.joinToString(" · ") { pair -> "${pair.first} ${pair.second}" } } ?: "No checks"
    val merge = when (extra?.mergeState) {
        "CLEAN", "HAS_HOOKS" -> "Ready to merge"
        "BEHIND" -> "Out of date with $base"
        "BLOCKED", "DRAFT", "DIRTY", "UNSTABLE" -> "Not ready to merge yet"
        else -> "Merge status unknown"
    }
    val conflicts = when (pr.conflicts) { true -> "Has conflicts with $base"; false -> "No conflicts with $base"; null -> "Checking for conflicts" }
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val responses = reviewers.filter { it.second.isNotEmpty() }.joinToString(" · ") { (answer, names) -> "$answer ${names.joinToString()}" }
            Text("Review · ${responses.ifEmpty { reviewWords(answers.decision) }}", style = MaterialTheme.typography.titleSmall)
            Text("Checks · $summary", color = if ((checks?.failing ?: 0) > 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)
            if (pr.state in listOf("open", "draft")) Text("Merge · $merge. $conflicts.")
        }
    }
    Section("About")
    RichMarkdown((extra?.body ?: snapshot?.body ?: row?.description).orEmpty().ifBlank { "No description" }, compact = true, imageLink = pr.url)
    Section("People")
    for ((answer, logins) in reviewers) for (account in logins) {
        val person = extra?.people?.find { it.login == account }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PullAvatar(person?.name ?: account, person?.avatarUrl)
            Text(listOfNotNull(answer, person?.name, account, person?.submittedAt?.takeUnless { answer == "Waiting on" }?.let(::panelRelativeTime)).joinToString(" · "))
        }
    }
    Text("Assigned to ${extra?.assignees.orEmpty().joinToString().ifBlank { "nobody" }}")
    Section("Checks · $summary")
    checks?.failingNames?.forEach { GitHubLink("$it failed ↗", "${pr.url}/checks") }
    extra?.checkNames?.takeIf { it.isNotEmpty() }?.let { Text(it.joinToString(" · ")) }
    Section("Changes")
    extra?.folders?.take(6)?.forEach { Text(it) }
    (snapshot?.commits?.map { "${it.hash.take(8)} · ${it.subject}" } ?: extra?.commits.orEmpty()).forEach { Text(it) }
    GitHubLink("All commits ↗", "${pr.url}/commits")
    extra?.let {
        Section("Comments · ${it.commentCount ?: 0}")
        Text("On the code: ${it.openThreads} still open · ${it.settledThreads} settled" + if (it.moreThreads) " · More on GitHub" else "")
        it.latestComment?.let { comment -> Text(comment) }
        Section("Linked")
        if (it.labels.isNotEmpty()) Text(it.labels.joinToString(" · "))
        it.milestone?.let { milestone -> Text("Milestone · $milestone") }
        it.issues.forEach { issue -> GitHubLink("#${issue.number} ${issue.title} · ${issue.state.lowercase()}", issue.url) }
        if (it.issues.isEmpty()) Text("No linked issues")
    }
    Text("${pr.repo} #$number · Checked ${panelRelativeTime(pr.checkedAt)}", style = MaterialTheme.typography.labelSmall)
    GitHubLink("Open on GitHub ↗", pr.url)
}
