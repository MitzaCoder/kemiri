package io.github.mitzacoder.kemiri.features.settings

/** The Info panel's note on skills this project's choices keep out of a conversation's prompt. */
fun skillsHeldBackLabel(count: Long?): String? = count?.takeIf { it > 0 }?.let { "$it ${if (it == 1L) "skill" else "skills"} held back by this project's settings" }
