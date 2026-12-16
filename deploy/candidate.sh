# Sourced by deploy.sh for a full candidate deploy under the ordinary deploy lock.
function candidate_current() {
	[[ $(git rev-parse --verify --quiet "${DEPLOY_REF:-refs/heads/main}") == "$CANDIDATE_BASE" &&
		$(git rev-parse --verify --quiet refs/kemiri/candidate) == "$SHA" ]]
}

function check_public_archive() {
	log "checking: public source"
	# The scanner enumerates indexed paths, including tracked files now ignored.
	# Give it a disposable index before installing any dependencies.
	(cd "$STAGE" && git init -q && git add -f -- . && "$BUN" scripts/check-public.ts && rm -rf .git) ||
		checks_failed "public check failed on $SHA"
}

function check_android_inputs() {
	# Exclude only known unrelated paths. Android consumes protocol, root fixtures
	# AND web test fixtures. A missing baseline or diff error requires a full build.
	if [[ -n ${DEPLOY_ANDROID_CHECKED_SHA:-} && -f $PHONE_CACHE/$DEPLOY_ANDROID_CHECKED_SHA/app.apk && -f $PHONE_CACHE/$DEPLOY_ANDROID_CHECKED_SHA/committed-at ]] &&
		git diff --quiet --no-renames --no-ext-diff "$DEPLOY_ANDROID_CHECKED_SHA" "$SHA" -- \
		':(exclude)docs/' ':(exclude)README.md' ':(exclude)apps/web/src/' ':(exclude)apps/web/static/' \
		':(exclude)packages/server/src/' ':(exclude)deploy/test/'; then
		prepare_phone_apk unchanged || checks_failed "cannot reuse checked phone APK"
		log "Android inputs unchanged since $DEPLOY_ANDROID_CHECKED_SHA"
		return
	fi
	log "checking: Android protocol, unit tests, debug build, lint and private optimized build"
	# The app compares this stamp with an offer's, since every private build shares one version code.
	local built_at
	built_at=$(git -C "$REPO_DIR" show -s --format=%ct "$SHA") || checks_failed "cannot read commit time of $SHA"
	(cd "$STAGE" && "$BUN" apps/android/scripts/generate-protocol.ts --check &&
		KEMIRI_BUILD_COMMIT=$SHA KEMIRI_BUILD_TIME=$built_at timeout 1800 bash apps/android/scripts/build.sh :app:testDebugUnitTest :app:assembleDebug :app:lintDebug :app:assemblePrivateOptimized 9>&-) ||
		checks_failed "Android checks failed on $SHA"
	prepare_phone_apk built || checks_failed "cannot verify and retain signed phone APK"
}

function promote_candidate() {
	# No marker or caller-supplied flag can resume here. Keep the checked tree and
	# build alive only for this bounded approval window. A restart reruns checks.
	local ref=${DEPLOY_REF:-refs/heads/main} deadline=$((SECONDS + 900))
	local approval
	log "READY $SHA"
	while candidate_current; do
		approval=$(git rev-parse --verify --quiet refs/kemiri/approve) || approval=""
		if [[ -n $approval && $approval != "$SHA" ]]; then die "approval names another commit"; fi
		if [[ $approval == "$SHA" ]]; then
			git update-ref --no-deref --stdin <<EOF || die "promotion lost a ref race"
update $ref $SHA $CANDIDATE_BASE
delete refs/kemiri/candidate $SHA
delete refs/kemiri/approve $SHA
EOF
			printf '%s\n' "$SHA" >"$STATE_DIR/last-seen-main"
			publish_phone_apk || log "WARNING: could not publish or prune checked phone APK"
			log "promoted $SHA; reusing checks and web build"
			return
		fi
		((SECONDS < deadline)) || die "candidate approval timed out"
		sleep 1
	done
	die "candidate or main changed before promotion"
}

source "$REPO_DIR/deploy/phone-apk.sh"

function prepare_phone_apk() {
	local previous=$PHONE_CACHE/${DEPLOY_ANDROID_CHECKED_SHA:-} apk
	mkdir -m 700 -p "$PHONE_CACHE" || return 1
	PHONE_PENDING=$(mktemp -d "$PHONE_CACHE/.pending.XXXXXXXX") || return 1
	apk=$PHONE_PENDING/app.apk
	if [[ $1 == unchanged ]]; then
		ln "$previous/app.apk" "$apk" && cp "$previous/build" "$previous/checksum" "$previous/committed-at" "$PHONE_PENDING/" &&
			(cd "$PHONE_PENDING" && sha256sum -c checksum)
		return
	fi
	cp "$STAGE/apps/android/app/build/outputs/apk/privateOptimized/app-privateOptimized.apk" "$apk" || return 1
	record_phone_build "$apk"
}

# Keep Android SDK environment changes local to verification.
function record_phone_build() (
	local apk=$1 signer package
	phone_tools || return 1
	signer=$(phone_signer "$apk") || return 1
	package=$(phone_package "$apk") || return 1
	(cd "$PHONE_PENDING" && sha256sum app.apk > checksum) || return 1
	printf '%s %s %s\n' "$SHA" "$signer" "$package" > "$PHONE_PENDING/build"
	git -C "$REPO_DIR" show -s --format=%ct "$SHA" > "$PHONE_PENDING/committed-at"
)

function publish_phone_apk() {
	local old
	[[ $SHA =~ ^[0-9a-f]{40,64}$ ]] || return 1
	# A rollback can lead to re-promoting the same commit with a fresh build.
	rm -rf -- "$PHONE_CACHE/$SHA" || return 1
	mv -T "$PHONE_PENDING" "$PHONE_CACHE/$SHA" || return 1
	PHONE_PENDING=''
	# A backend configured to serve phone updates offers this commit; written whole so a reader never sees half of it.
	printf '%s\n' "$SHA" >"$PHONE_CACHE/.latest.$$" && mv -f "$PHONE_CACHE/.latest.$$" "$PHONE_CACHE/latest" || return 1
	# Only prune complete commit directories, never an in-progress check.
	while read -r old; do
		rm -rf -- "$PHONE_CACHE/$old" || return 1
	done < <(find "$PHONE_CACHE" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %f\n' |
		grep -E ' [0-9a-f]{40,64}$' | sort -rn | tail -n +6 | cut -d' ' -f2)
}
