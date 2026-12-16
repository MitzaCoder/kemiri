# Already-realized toolchain from the pinned flake on this host. No SDK downloads,
# duplicate images, or writable SDK overlays. Else use nix develop.
if [[ -z "${JAVA_HOME:-}" && -d /nix/store/1slz0vmmgsd7p6i4c0jaywkpw56wl2yg-openjdk-21.0.12+8 ]]; then
  export JAVA_HOME=/nix/store/1slz0vmmgsd7p6i4c0jaywkpw56wl2yg-openjdk-21.0.12+8
fi
if [[ -z "${ANDROID_HOME:-}" && -d /nix/store/5ai22w9xb688944faml6jn1p38x1nira-androidsdk/libexec/android-sdk ]]; then
  export ANDROID_HOME=/nix/store/5ai22w9xb688944faml6jn1p38x1nira-androidsdk/libexec/android-sdk
fi
