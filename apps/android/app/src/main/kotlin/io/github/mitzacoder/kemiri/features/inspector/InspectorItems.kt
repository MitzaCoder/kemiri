package io.github.mitzacoder.kemiri.features.inspector

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

internal class ItemFilters(private val source:List<Item>) {
    var query by mutableStateOf("")
    var kind by mutableStateOf("")
    var sort by mutableStateOf(Sort.Carried)
    var descending by mutableStateOf(true)
    var repeats by mutableStateOf(false)
    val results by derivedStateOf {
        sortItems(source.filter { row ->
            (kind.isEmpty() || row.part.kind==kind) && (!repeats || row.copies>1) && row.part.label.contains(query.trim(),ignoreCase=true)
        },sort,descending)
    }
}

@Composable private fun Menu(label:String, options:List<String>, choose:(Int)->Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(onClick={open=true}) { Text("$label ▾") }
        DropdownMenu(open,{open=false}) {
            options.forEachIndexed { index, text -> DropdownMenuItem(text={Text(text)},onClick={open=false;choose(index)}) }
        }
    }
}
internal fun LazyListScope.ledger(filters:ItemFilters, evidence:Finding?, clear:()->Unit, show:(Part)->Unit) {
    with(filters) {
        if(evidence!=null) item { Heading(evidence.title); TextButton(onClick=clear) { Text("All items ×") } }
        item {
            OutlinedTextField(query,{query=it},Modifier.fillMaxWidth(),singleLine=true,placeholder={Text("Filter by part name")})
            Row(verticalAlignment=Alignment.CenterVertically) {
                Menu(categories[kind] ?: "All kinds",listOf("All kinds")+categories.values) { kind=categories.keys.elementAtOrNull(it-1).orEmpty() }
                Menu(sort.name,Sort.entries.map { it.name }) { sort=Sort.entries[it] }
                Choice(if(descending) "↓" else "↑",true) { descending=!descending }
            }
            Row(verticalAlignment=Alignment.CenterVertically) {
                Choice("Repeats only",repeats) { repeats=!repeats }; Spacer(Modifier.width(10.dp));Note("${results.size} parts")
            }
            Note("≈ Tokens per send and in total · API prices · × peak copies in one request. A new stored range starts a new row.")
        }
        items(results) { row ->
            val p=row.part
            InspectorRow(p.label,price(row.cost),p.kind,"${categories[p.kind]} · ${requestRange(p.first, p.last)}" +
                (if(row.copies>1) " · ×${row.copies}" else "")+"\nSize ${amount(row.size)}   Sent ${p.sent}   Carried ${amount(row.carried)}") { show(p) }
        }
        if(results.isEmpty()) item { Note("No matching parts.") }
    }
}
