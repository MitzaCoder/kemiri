# Sourced by the candidate check and the manual installer.
PHONE_CACHE=$STATE_DIR/phone

function phone_tools() {
	source "$REPO_DIR/apps/android/scripts/sdk-env.sh" || return 1
	local tools=${ANDROID_HOME:-}/build-tools/37.0.0
	if [[ -x $tools/apksigner ]]; then export PATH="$tools:$PATH"; fi
}

function phone_signer() {
	local report digest
	# Include API 24 so verification covers v2 even if newer schemes are also present.
	report=$(apksigner verify --min-sdk-version 24 --verbose --print-certs "$1") || return 1
	grep -Eq '^Verified using v2 scheme .*: true$' <<<"$report" || return 1
	# An APK signed for API 24+ has no v1 signature, so apksigner labels the certificate "V2 Signer:" (or V3) instead
	# of "Signer #1". Every scheme must name the one same certificate.
	digest=$(sed -nE 's/^(Signer #[0-9]+|V[0-9.]+ Signer:) certificate SHA-256 digest: //p' <<<"$report" | sort -u)
	[[ $digest =~ ^[[:xdigit:]]{64}$ ]] || return 1
	printf '%s\n' "${digest,,}"
}

function phone_package() {
	local info
	info=$(aapt dump badging "$1") || return 1
	[[ $info =~ package:\ name=\'([a-zA-Z0-9_.]+)\'\ versionCode=\'([0-9]+)\'\ versionName=\'([^\']+)\' ]] || return 1
	printf '%s %s %s\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}"
}
