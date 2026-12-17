# Finds the JDK and Android SDK for the Gradle build. Sourced by build.sh and by deploy/phone-apk.sh.
#
# Use JAVA_HOME (JDK 21) and ANDROID_HOME (SDK with platform 37 and build-tools 37.0.0) if you already export them.
# Otherwise build.sh falls back to `nix develop` from this folder's flake.nix, which provides both.
#
# A machine can keep a faster path or its own cache and heap settings in an optional, untracked file that exports
# JAVA_HOME, ANDROID_HOME, KEMIRI_ANDROID_CACHE and KEMIRI_GRADLE_HEAP. The first of these that exists is sourced:
#   $KEMIRI_ANDROID_ENV
#   $DEPLOY_CONFIG_DIR/android-build.env           (the private deploy configuration folder)
#   ${XDG_CONFIG_HOME:-$HOME/.config}/kemiri-android-build.env  (a file beside, never inside, the product config folders)
# Values you already exported win, because the file only fills in what is unset (use the ${VAR:-default} form).
for _kemiri_android_env in \
  "${KEMIRI_ANDROID_ENV:-}" \
  "${DEPLOY_CONFIG_DIR:+$DEPLOY_CONFIG_DIR/android-build.env}" \
  "${XDG_CONFIG_HOME:-${HOME:-}/.config}/kemiri-android-build.env"; do
  if [[ -n $_kemiri_android_env && -f $_kemiri_android_env ]]; then
    # shellcheck disable=SC1090
    source "$_kemiri_android_env"
    break
  fi
done
unset _kemiri_android_env
