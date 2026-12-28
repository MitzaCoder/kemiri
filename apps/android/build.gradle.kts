buildscript {
    repositories { google(); mavenCentral() }
    dependencies { classpath("com.google.android.gms:oss-licenses-plugin:0.13.0") }
}
plugins {
    id("com.android.application") version "9.5.3" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.5.0" apply false
    id("org.jetbrains.kotlin.plugin.serialization") version "2.5.0" apply false
}
