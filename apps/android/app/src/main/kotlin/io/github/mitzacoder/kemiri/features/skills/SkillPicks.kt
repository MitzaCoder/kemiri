package io.github.mitzacoder.kemiri.features.skills

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.ConcurrentHashMap

/**
 * The skills picked for the next message of each chat, by name. A pick made on a skill's page ("Use in this chat") and one
 * made in the message box meet here; they are not part of the draft and go with the message that uses them.
 */
class SkillPicks {
    private val picks = ConcurrentHashMap<String, MutableStateFlow<List<String>>>()
    private fun flow(key: String) = picks.computeIfAbsent(key) { MutableStateFlow(emptyList()) }
    fun of(key: String): StateFlow<List<String>> = flow(key).asStateFlow()
    fun add(key: String, name: String) = flow(key).update { if (name in it) it else it + name }
    fun remove(key: String, name: String) = flow(key).update { list -> list.filter { it != name } }
    fun set(key: String, names: List<String>) { flow(key).value = names }
    fun forgetProject(projectId: String) { picks.filterKeys { it.startsWith("$projectId/") }.forEach { (key, names) -> names.value = emptyList(); picks.remove(key) } }
    private fun MutableStateFlow<List<String>>.update(change: (List<String>) -> List<String>) { value = change(value) }
}

/** The chat a pick belongs to: its project and thread (main when there is none). */
fun skillPickKey(projectId: String, threadId: String?): String = "$projectId/${threadId ?: "main"}"
