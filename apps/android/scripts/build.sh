#!/usr/bin/env bash
# Builds the Android app with Gradle: scripts/build.sh :app:assembleDebug
# Needs JDK 21 and the Android SDK (JAVA_HOME and ANDROID_HOME), or Nix (see sdk-env.sh).
# KEMIRI_ANDROID_CACHE moves the Gradle, Android and temp caches (default: ${XDG_CACHE_HOME:-~/.cache}/kemiri-android).
# KEMIRI_GRADLE_HEAP sets the build JVM heap, for example 10g (default: gradle.properties).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/sdk-env.sh
# This can point at the stable deploy checkout even when building an archived tree.
private_properties="${DEPLOY_CONFIG_DIR:-$(pwd -P)/../../deploy/local}/android.properties"
if [[ -z ${HARNESS_ANDROID_PROPERTIES:-} && -f $private_properties ]]; then export HARNESS_ANDROID_PROPERTIES=$private_properties; fi
cache_root="${KEMIRI_ANDROID_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/kemiri-android}"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$cache_root/gradle}"
export XDG_CACHE_HOME="${XDG_CACHE_HOME:-$cache_root/xdg}"
export TMPDIR="${TMPDIR:-$cache_root/tmp}"
export ANDROID_USER_HOME="${ANDROID_USER_HOME:-$cache_root/android}"
mkdir -p "$GRADLE_USER_HOME" "$XDG_CACHE_HOME" "$TMPDIR" "$ANDROID_USER_HOME" .gradle
gradle_options=()
if [[ -n ${KEMIRI_GRADLE_HEAP:-} ]]; then gradle_options+=("-Dorg.gradle.jvmargs=-Xmx${KEMIRI_GRADLE_HEAP} -Dfile.encoding=UTF-8"); fi
# One build at a time in this checkout (its build/ and configuration cache); other checkouts build in parallel. The
# shared Gradle user home is safe for that: Gradle locks its caches across processes.
exec 9>.gradle/build.lock
if command -v flock >/dev/null 2>&1; then
  flock 9
elif command -v perl >/dev/null 2>&1; then
  # macOS has no flock command. The lock belongs to the open file, so it outlives this perl and ends with descriptor 9.
  perl -MFcntl=:flock -e 'flock(STDOUT, LOCK_EX) or exit 1' >&9
else
  echo "build.sh: neither flock nor perl is available, so two builds in this checkout are not serialized." >&2
fi
# This shell keeps the lock while Gradle runs; Gradle and its daemons never get the descriptor.
if [[ -n "${JAVA_HOME:-}" && -n "${ANDROID_HOME:-}" ]]; then
  ./gradlew --console=plain ${gradle_options[@]+"${gradle_options[@]}"} "$@" 9>&-
elif command -v nix >/dev/null 2>&1; then
  nix --extra-experimental-features 'nix-command flakes' develop --command ./gradlew --console=plain ${gradle_options[@]+"${gradle_options[@]}"} "$@" 9>&-
else
  echo "build.sh: set JAVA_HOME (JDK 21) and ANDROID_HOME (Android SDK 37), or install Nix. See apps/android/README.md." >&2
  exit 1
fi
