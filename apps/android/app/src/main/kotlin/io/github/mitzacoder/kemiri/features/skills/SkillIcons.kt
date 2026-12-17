package io.github.mitzacoder.kemiri.features.skills

import io.github.mitzacoder.kemiri.ui.components.LucideIcon

/** The line icons of the Skills tab, the web's too: the four modes and the few marks the list and Sources use. */
internal object SkillIcons {
    val Never = LucideIcon("skill-never", "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0 -17 0", "M6 18 18 6")
    val Command = LucideIcon("skill-command", "M8.5 3.5h7a5 5 0 0 1 5 5v7a5 5 0 0 1-5 5h-7a5 5 0 0 1-5-5v-7a5 5 0 0 1 5-5Z", "M9.6 16 14.4 8")
    val Automatic = LucideIcon("skill-automatic", "M12 3.5l1.9 6.6 6.6 1.9-6.6 1.9-1.9 6.6-1.9-6.6-6.6-1.9 6.6-1.9z")
    val Always = LucideIcon("skill-always", "M6 16c5 0 7-8 12-8a4 4 0 0 1 0 8c-5 0-7-8-12-8a4 4 0 1 0 0 8")
    val Search = LucideIcon("skill-search", "M4.5 11a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0 -13 0", "m20 20-4.2-4.2")
    val Copy = LucideIcon("skill-copy", "M11.5 9h6A2.5 2.5 0 0 1 20 11.5v6a2.5 2.5 0 0 1-2.5 2.5h-6A2.5 2.5 0 0 1 9 17.5v-6A2.5 2.5 0 0 1 11.5 9Z", "M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15")
    val Folder = LucideIcon("skill-folder", "M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z")
    val Box = LucideIcon("skill-box", "M12 3.5 20 8v8l-8 4.5L4 16V8z", "M4 8l8 4.5L20 8M12 12.5v8")
    val Home = LucideIcon("skill-home", "M4 11.5 12 4.5l8 7", "M6.5 10v9.5h11V10")
    val Cloud = LucideIcon("skill-cloud", "M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 11a3.8 3.8 0 0 1-.5 7.5z")
    val Back = LucideIcon("skill-back", "M14.5 5.5 8 12l6.5 6.5")
    val Chevron = LucideIcon("skill-chevron", "m9.5 6 6 6-6 6")
    val X = LucideIcon("skill-x", "M6.5 6.5l11 11M17.5 6.5l-11 11")
    val Plus = LucideIcon("skill-plus", "M12 5v14M5 12h14")
}

internal fun SkillMode.icon(): LucideIcon = when (this) {
    SkillMode.Never -> SkillIcons.Never
    SkillMode.Command -> SkillIcons.Command
    SkillMode.Automatic -> SkillIcons.Automatic
    SkillMode.Always -> SkillIcons.Always
}
internal fun SkillSourceIcon.icon(): LucideIcon = when (this) {
    SkillSourceIcon.Folder -> SkillIcons.Folder
    SkillSourceIcon.Box -> SkillIcons.Box
    SkillSourceIcon.Home -> SkillIcons.Home
    SkillSourceIcon.Cloud -> SkillIcons.Cloud
}
