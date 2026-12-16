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
	if [[ -n ${DEPLOY_ANDROID_CHECKED_SHA:-} ]] && git diff --quiet --no-renames --no-ext-diff "$DEPLOY_ANDROID_CHECKED_SHA" "$SHA" -- \
		':(exclude)docs/' ':(exclude)README.md' ':(exclude)apps/web/src/' ':(exclude)apps/web/static/' \
		':(exclude)packages/server/src/' ':(exclude)deploy/test/'; then
		log "Android inputs unchanged since $DEPLOY_ANDROID_CHECKED_SHA"
		return
	fi
	log "checking: Android protocol, unit tests, debug build, lint and private optimized build"
	(cd "$STAGE" && "$BUN" apps/android/scripts/generate-protocol.ts --check &&
		timeout 1800 bash apps/android/scripts/build.sh :app:testDebugUnitTest :app:assembleDebug :app:lintDebug :app:assemblePrivateOptimized 9>&-) ||
		checks_failed "Android checks failed on $SHA"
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
			log "promoted $SHA; reusing checks and web build"
			return
		fi
		((SECONDS < deadline)) || die "candidate approval timed out"
		sleep 1
	done
	die "candidate or main changed before promotion"
}
