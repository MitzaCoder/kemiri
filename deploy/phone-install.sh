#!/usr/bin/env bash
# Explicit update only. Never uninstall, downgrade or choose a default adb target.
set -euo pipefail
REPO_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
DEPLOY_CONFIG_DIR=${DEPLOY_CONFIG_DIR:-$REPO_DIR/deploy/local}
if [[ -f $DEPLOY_CONFIG_DIR/config.env ]]; then source "$DEPLOY_CONFIG_DIR/config.env"; fi
STATE_DIR=${DEPLOY_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/aiki-deploy}
source "$REPO_DIR/deploy/phone-apk.sh"
function fail() { echo "$*" >&2; exit 1; }
function main_commit() { git -C "$REPO_DIR" rev-parse --verify "${DEPLOY_REF:-refs/heads/main}^{commit}"; }

serial=${PHONE_SERIAL:-}
port=${PHONE_ADB_PORT:-}
while getopts ':s:P:' opt; do
	case $opt in
		s) serial=$OPTARG ;;
		P) port=$OPTARG ;;
		*) fail 'Usage: deploy/phone-install.sh [-s serial] [-P adb-server-port]' ;;
	esac
done
shift $((OPTIND - 1))
(( $# == 0 )) || fail 'Unexpected arguments'
sha=$(main_commit)
kept=$PHONE_CACHE/$sha
[[ -f $kept/app.apk && -f $kept/build && -f $kept/checksum ]] ||
	fail "No retained phone APK matches main ($sha). From that commit run apps/android/scripts/build.sh :app:assemblePrivateOptimized and follow apps/android/README.md."
[[ -n $serial || -n $port ]] || fail 'Select a device (-s serial) or isolated adb server (-P port).'
[[ ${PHONE_SIGNER_SHA256:-} =~ ^[[:xdigit:]]{64}$ ]] || fail 'Set PHONE_SIGNER_SHA256 in private config.env.'
phone_tools
adb=(adb)
if ! command -v adb >/dev/null; then adb=("${ANDROID_HOME:?Set ANDROID_HOME or put adb on PATH}/platform-tools/adb"); fi
if [[ -n $port ]]; then adb+=(-P "$port"); fi
if [[ -z $serial ]]; then
	serial=$("${adb[@]}" get-serialno)
	[[ -n $serial && $serial != unknown ]] || fail 'Select one device with -s.'
fi
adb+=(-s "$serial")

# Snapshot before verification so pruning cannot change the bytes sent to adb.
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cp "$kept/app.apk" "$kept/checksum" "$work/"
(cd "$work" && sha256sum -c checksum) || fail 'Retained APK checksum mismatch.'
read -r built signer package code version < "$kept/build"
apk=$work/app.apk
[[ $signer == "${PHONE_SIGNER_SHA256,,}" && $(phone_signer "$apk") == "$signer" ]] || fail 'Unexpected phone APK signer or invalid v2 signature.'
[[ $(phone_package "$apk") == "$package $code $version" ]] || fail 'Unexpected APK package or version.'
echo "main $sha; built $built; $package $version ($code)"
base=$("${adb[@]}" shell pm path "$package" | tr -d '\r' | sed -n 's/^package:\(.*\/base.apk\)$/\1/p')
[[ -n $base && $base != *$'\n'* ]] || fail 'Expected an existing installation on the selected device.'
"${adb[@]}" pull "$base" "$work/base.apk"
[[ $(phone_signer "$work/base.apk") == "$signer" ]] || fail 'Installed APK signer mismatch.'
[[ $(main_commit) == "$sha" ]] || fail 'Main moved during verification. Run again.'
"${adb[@]}" install -r "$apk"
"${adb[@]}" shell cmd package compile -m speed-profile -f "$package"
"${adb[@]}" shell dumpsys package "$package" | grep 'lastUpdateTime='
