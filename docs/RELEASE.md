# Release procedure

The bridge is **v0.1.0-pilot.4**. The verified public prerelease is **v0.1.0-pilot.10**.
Pilot.5 introduced canonical-only releases. Owner approval is required for publication.
Never move main, retarget a published tag, or deploy as a release step.
Past release notes under `releases/` remain historical records.

## Backend candidates before pilot publication

1. Run the pre-publication gates below. Check both macOS smoke logs and both
   Linux logs for the production self-test, rejected pilot.9 simulation and
   restored schema-2 row. The additional macOS job builds the latest stable
   SQLite from sqlite.org, verifies the archive SHA3-256 and checks Bun's
   loaded version before testing. Do not waive a failure or substitute the
   runner's older SQLite. No custom library ships with the binary.
2. **Bootstrap first.** Pilot.10 and earlier clients treat every prerelease as
   a pilot and cannot read the stop list. Until pilot installations have the
   filtering release, keep RC builds in a draft and test downloaded artifacts
   privately. Never assume a public prerelease is hidden from old clients.
3. For an approved backend test tag `vX.Y.Z-rc.N`, write final GitHub notes
   under `docs/releases/TAG.md`. Use the same reviewed tag and draft checks as
   for a pilot. Keep the existing pilot identities, Android signing inputs,
   site index and installer pin unchanged. Only the workflow's backend assets
   are needed for this test. After separate approval, publish as a prerelease.
4. On stopped, backed-up test installations on macOS and Linux, run
   `kemiri update --channel rc --version TAG`, restart and verify the tag.
   Exercise existing projects, new work, restart and recovery for 24–48 hours.
   `kemiri update --channel rc` follows the newest eligible build thereafter.
5. On success, prepare a separate approved pilot tag with the same tested
   code, normal release identities and full gates. Never move a tag. To return
   test machines to pilot, use `kemiri update --channel pilot --version TAG`
   with the approved pilot tag: SemVer sorts rc above pilot on the same core.

## Halt a release by OS

Edit `site/releases/status.json` to add the exact tag, retaining existing entries:

```json
{ "yanked": { "v0.1.0-pilot.9": { "platforms": ["darwin"], "reason": "Session stores fail to open on macOS 27" } } }
```

Use `linux`, `darwin` or both. Run `bun scripts/check-site.ts` and
`bun test scripts/site.test.ts`. Send the reviewed site change through normal
approval and Pages deployment. Verify the served JSON at
`https://kemiri.dev/releases/status.json` after caches refresh. Keep the
assets and tag in place. Publish a fix under a new tag. Remove the entry only
if that exact build is safe again, then repeat the checks and verification.

The next channel lookup skips the tag. Notices refresh daily, but an in-app
update checks the list again before staging, so even a cached offer stops
once Pages serves the change. This does not cancel an in-progress download,
roll back installed code, or block an explicit CLI `--version`, first install
or offline override. If the site fails, GitHub selection still works. If the
site installer pins the broken tag, also replace its pin and links with a
verified safe release following [the site procedure](SITE.md).

## Notes for pilot.11

The [pilot.11 notes](releases/v0.1.0-pilot.11.md) are a draft. They must keep saying what
pilot.8, 9 and 10 users do by hand: the first update is still run by their old supervisor, so
they stop and start Kemiri once after **Update now**. In the release-preparation commit:

1. Remove the `<!-- Draft release notes -->` line and the closing release-step comment. Write
   only what the Linux, Mac and Android rehearsal showed. Check the Android version code
   (**1000011**).
2. Make the site page from its draft, `docs/releases/v0.1.0-pilot.11-page.html`, with the
   publication date. The draft is kept outside `site/` so Pages cannot publish it early.

   ```sh
   bun -e 'import { addReleasePage } from "./scripts/new-release-page.ts";
   await addReleasePage({ tag: "v0.1.0-pilot.11", date: "YYYY-MM-DD",
     headline: "Safer updates, web search and more control from your phone",
     template: "docs/releases/v0.1.0-pilot.11-page.html" })'
   ```

3. Replace the TODO in the new index entry with: “Later updates are tested first and undone if
   they fail. Agents can search the web and ask for administrator commands, and you can delete a
   coordinator.”
4. Delete the draft page file and update this section. Check the page as described under
   [Release notes page](#release-notes-page-on-kemiridev).

After the public assets verify, follow [the site pin checklist](SITE.md#published-install-pin).
It also covers the pilot.10 wording and commands left in the README and guides.

## Notes for pilot.10

Read the [pilot.10 notes](releases/v0.1.0-pilot.10.md) before upgrading. They fix
macOS 27 (system SQLite 3.54), where pilot.9 failed to open or back up session
stores, and add the Skills and Info tabs and an optional watch-only shared browser.
Pilot.9 warnings still apply when updating from pilot.8. Going back to pilot.9
or earlier loses the four-mode skill choices (Never reads as Automatic).
The macOS fix, the macOS background service and real-network Android pairing have
automated coverage only; the notes must keep saying so.

## Notes for pilot.9

Read the [pilot.9 notes](releases/v0.1.0-pilot.9.md) before upgrading.

**Choose GPT-6.3 Astra.** Open the model picker in main chat, or choose it for
workers, with OpenAI or OpenAI Codex. Its thinking choices are Low, Medium,
High, Xhigh and Max. Existing model defaults stay as they are. OpenCode Go
no longer offers `hy3` or `hy4-preview`. Saved choices are marked unavailable
so they can be replaced deliberately.

### Database conversion from pilot.8

**Pilot.8 (Pi 1.6.0) → Pi 1.10.0 is a one-way SQLite schema 2 → 3 upgrade.**
Drain work first. On each backend, stop Kemiri and back up the entire data and
config directories before updating. Budget **2 × logical database size + 128 MiB**
free per conversion, in addition to the copies already made for other projects.

During an in-app update, pilot.8 can still roll back a failed health check:
conversion waits until the supervisor confirms the release and clears its recovery
journal. Pilot.8's supervisor replaces `previous` with the failed candidate
on automatic rollback. Check `kemiri version` and do not roll back a second
time if pilot.8 is already selected. The new supervisor preserves the earlier
`previous` link on failure, but it does not run until the next full restart.

After a successful switch, even closed and archived projects can convert during startup.
Kemiri saves a private `session.sqlite.schema-2-*.backup` beside each old store
before converting it. **Keep the copies.** `kemiri rollback` switches code only.
See [Restore pilot.8 session stores](#restore-pilot8-session-stores) before restarting.

For installations already on Pi 1.8.0, SQLite stays at schema 3 but Pi 1.10.0
changes saved tools and retry waits. Those installations need the
[Pi 1.10.0 session-store rollback](#pi-1100-session-store-rollback) procedure instead.

## Upgrade path

**Pilot.3 and earlier must go through pilot.4.** Stop the old release, run
`aiki update --version v0.1.0-pilot.4`, then use `kemiri` for later updates.
Pilot.4's installed installer already fetches `kemiri-TAG-PLATFORM` executables,
checks their sidecar and SHA256SUMS entry, and requires `Kemiri TAG`. Pilot.5
and later no longer build legacy asset names or the legacy version probe.

Important source-fallback limit: pilot.4's embedded installer still validates an
`aiki/` source tree. Pilot.5 and later archives use `kemiri/`. Pilot.4's normal supported
binary update works. Intel Macs and Linux musl x64/ARM64 have no standalone
asset; they always use the fallback. For these platforms or `--runtime bun`, download,
review and run the **new release's installer** with the same `--dir`, rather than
using pilot.4's embedded installer. Never weaken archive-path or checksum checks.
The retained pilot.4 binary may drive source activation and leave its old `aiki`
launcher; rehearsal confirms it selects pilot.5 harmlessly. Use `kemiri` thereafter.

Canonical activation writes only `kemiri` launchers. It removes an old `aiki` launcher only
when it belongs to that installation, and updates its recorded service launcher.
Server startup rewrites its own server.env keys to KEMIRI_* atomically, keeps the
original in .bak and logs key names only. Process/build/signing settings must be
renamed before updating. Both prefixes stay scrubbed from child/MCP environments.
Existing config/data folders, .aiki project context, storage IDs, sockets and
service/state names stay in place. Never rename them as part of this release.

## Preparation identity

Bump the four workspace package versions and bun.lock, SERVER_VERSION in
packages/protocol/src/common.ts, the Android default release tag and its increasing
version-code regression, and scripts/release-workflow.test.ts. Pilot.10 is
`0.1.0-pilot.10` / Android code `1000010`. The release builders embed the approved
tag and commit; do not manufacture RELEASE.json or signed metadata in source.
Prepare each future site-pin commit separately, using the checklist in [SITE.md](SITE.md).
Keep that commit off main until the public assets verify.
Tag the release-preparation commit, not the site-pin commit. Prepare source docs
before tagging: GitHub’s source snapshot, the workflow’s source archive and the
Android notices bundle are built from the release commit.

## Assets

Workflow: **14 files** — source archive plus checksum, three platform executables
(linux-x64, linux-arm64, darwin-arm64) each with checksum and dependency notices,
install.sh, install.sh.sha256 and SHA256SUMS. Every payload name starts `kemiri-`
except the installer and manifest. Source archive layout is `kemiri/`.

Owner attachments: **6 files** — `kemiri-TAG-android-universal.apk`, its checksum,
`kemiri-TAG-android-notices-and-source.tar.gz`, its checksum,
RELEASE-MANIFEST.json and RELEASE-NOTES.md. Total: **20 assets**. No `aiki-*`
aliases, smoke executables, logs, signing inputs, private config or caches.

## Check before publishing

Use the exact approved commit in an isolated checkout, Bun 1.4.4, JDK 21 and SDK
37.0.0. Inspect `pgrep -fa gradle` first; stop owned Gradle daemons afterwards.
Run each gate in order, with isolated HOME/XDG and both private prefixes unset:

```sh
bun install --frozen-lockfile
bun run test:release
bun run typecheck
(cd apps/web && bun run check && bun test)
bun apps/android/scripts/generate-protocol.ts --check
apps/android/scripts/build.sh :app:checkReleaseVersion :app:testDebugUnitTest :app:assembleDebug :app:lintDebug
bun scripts/check-public.ts --denylist="$PRIVATE_DENYLIST" --require-scanner
bun scripts/check-public.ts --public-ci
bun scripts/check-site.ts
bun test scripts/site.test.ts
```

Allow 1,200 seconds for the root suite. Run just one suite at a time, separate
from web and Android checks. Record any files retried alone. The web check
already builds the app. Before tagging, run the Release workflow manually
on the candidate to exercise the same checks without staging a release.

Use an explicit empty external HARNESS_ANDROID_PROPERTIES, never operator config.
Rehearse pilot.4's installed updater with only canonical binary assets, disposable
HOME/XDG, USER set, loopback ports and no service operations. Verify retained
config/data/pairings, restart and rollback. The source-fallback exception above
must be in the next release notes. Self-update acceptance also covers held tools,
Cancel, force confirmation, checksum refusal and broken-candidate rollback.
A code rollback never rolls back data. Rehearse updating a stopped, backed-up pilot.8
installation using a local `--release-base-url` with the candidate assets.
Verify credentials, pairings, data and health after upgrading. Exercise both
failed activation before conversion and a return to pilot.8 after conversion
using the [restore procedure](#restore-pilot8-session-stores).

## Release notes page on kemiri.dev

Every pilot or stable release gets a page at `https://kemiri.dev/releases/TAG/`, listed first in
`site/releases/index.html`. It is written for people who use Kemiri: what is new and
why it matters, what changed, how to update. It is not the commit log and not a copy
of `docs/releases/TAG.md`, which stays the GitHub release text with the exact upgrade
detail. Only the next pilot may have notes marked `<!-- Draft release notes -->`
without an index entry. Remove that marker and prepare the page in the same
release-preparation commit as the version bump:

```sh
bun scripts/new-release-page.ts "$TAG" YYYY-MM-DD "One line on what this release is about"
```

This writes `site/releases/TAG/index.html` from `scripts/release-page.template.html`,
adds TAG to the index as Latest and turns the previous latest into an ordinary row.
Then, by hand:

1. Read `git log PREVIOUS_TAG..COMMIT` (subjects, bodies, Kemiri-Task trailers) and the
   board tasks. Group changes by what a user notices; skip internal work. Claim only
   what the commits and docs support. Name no task IDs, hosts, people or private details.
2. Replace every TODO in the page and in its index entry: the lead, three highlights,
   the sections (copy the section block as often as needed and keep the "On this page"
   links in step), and anything special about this update. Keep the update and limits
   sections true for this release; they must agree with `docs/releases/TAG.md`.
3. Run `bun scripts/check-site.ts && bun test scripts/site.test.ts`. The tests fail while
   a TODO is left, a listed release has no page or link, or a release with notes under
   `docs/releases/` is missing from the index. Look at the page in light and dark, wide
   and narrow (preview command in [SITE.md](SITE.md)).
4. The page links to the GitHub release and names `kemiri update --version TAG`, so it
   must not go live before the release is published. Pages publishes `site/` when main
   moves: let main reach the page commit only together with, or after, publication.
   Change the pinned version on the homepage and in `site/install.sh` separately, after
   the public assets verify (see SITE.md).

## Signing and publication (owner approval required)

Android is signed locally, not in CI. Public package stays
`io.github.mitzacoder.aiki`; reuse the permanent owner-held PKCS12 key and
`aiki-pilot` alias. Certificate SHA-256:
`a97bdfae948d34c2589afb4bc78acce22f079d51e6aaa2e4025f7d7d38e611e2`.
Never generate a new key for an update. Keep external inputs in
KEMIRI_RELEASE_KEYSTORE and KEMIRI_RELEASE_PASSWORD_FILE; optional
KEMIRI_RELEASE_KEY_ALIAS defaults to `aiki-pilot`. Do not print their contents.

```sh
# TAG and COMMIT are the owner-approved next release identity.
apps/android/scripts/sign-release.sh "$TAG" .preview/release-assets "$COMMIT"
apps/android/scripts/bundle-release-notices.sh "$TAG" .preview/release-assets "$COMMIT"
```

The signer uses neutral properties, checks manifest/DEX/notices/BuildConfig,
aligns with zipalign -P 16, signs once and writes RELEASE-MANIFEST.json. Verify
certificate, application ID, increasing version code, commit and APK hash. Test
same-key emulator `install -r` without clearing data; never use the owner's phone.
Native macOS service acceptance and real-network Android pairing remain gates.
Record automated coverage separately; neither cross-compilation nor emulator or
fixture testing establishes hands-on acceptance. The published notes disclose
that both currently have automated coverage only.

Only after approval, push the single reviewed annotated tag. The release workflow
checks root/web, protocol generation and public hygiene, smoke-tests all three
native executables and stages a draft using `docs/releases/TAG.md`. Missing notes
or a non-Kemiri heading fail closed. Notes still marked as drafts also block staging. It does not sign Android or publish the draft.

Download the draft into a fresh directory, add only the six reviewed manual files,
verify `kemiri/RELEASE.json` inside the source archive, all sidecars and APK
signature/alignment. Rebuild SHA256SUMS from payloads, notices, installer and manual
metadata, excluding checksum files themselves. Upload manual files and replace
only SHA256SUMS. Download everything again and verify hashes, exact 20-file list,
installer bootstrap and native version probes before owner-approved publication.
Do not replace workflow binaries with local builds. Do not publish partial runs.

### Restore pilot.8 session stores

Prefer a forward fix. **Restoring a copy discards later work in that store.** Keep
**Upgrade backups** unticked in **Review and free up** while rollback is possible.
A healthy project open starts a 14-day wait before a copy can be offered for removal.
Insufficient space or invalid indexed strings leave schema 2 unchanged, without a new copy.
From pilot.11, deleting a coordinator removes that project's copies at the next start.

On an installed release, stop Kemiri and run `kemiri rollback`. From pilot.11 it prints one
command for each project that pilot.8 cannot read. Each sets the newer files aside and puts the
identified copy back. Run them **before** starting Kemiri. A project with no single identifiable
copy is named and left alone. While Kemiri runs, such a rollback changes nothing and says to
stop first. Use the manual steps below on source and deploy installations, from an older
release's CLI, or when the printed commands cannot be used.

On **every backend** that ran the new code:

1. Stop Kemiri, including its supervisor or user service. Keep it stopped. To select
   the retained pilot.8 release, run `kemiri rollback` once and check the version it
   prints. Skip the switch if pilot.8 is already selected. This does not restore data.
2. Check every `projects/<id>/session.sqlite` under the data directory, including
   archived projects. Run `SELECT version FROM durable_schema WHERE singleton = 1;`
   in SQLite. Leave schema 2 alone. For schema 3, identify the matching complete
   `session.sqlite.schema-2-<UTC date>-<unique id>.backup` beside that store.
   `SELECT name FROM kemiri_upgrade_copies;` on the converted store identifies
   its backup. Never guess between copies or use a `.partial` file.
3. For each converted store, move `session.sqlite` and any `session.sqlite-wal`,
   `session.sqlite-shm` and `session.sqlite-journal` together to a separate safe
   directory per project. Copy the matching backup to `session.sqlite` with its
   original private permissions. Do **not** put newer sidecars beside it.
4. Check that the version query returns `2` and `PRAGMA integrity_check;` returns
   `ok` for every restored database. Only then restart pilot.8. Keep the saved files.

A project created under the new version has no pilot.8 copy. If any store has no
verified copy, or other changes outside the session stores must also be reversed,
restore the complete pre-upgrade data and config snapshot instead. If that is not
available, keep all current files and use the newer release rather than starting pilot.8.

### Pi 1.11.0 session-store rollback

**Going back from pilot.11 to pilot.9 or pilot.10 needs no restore.** Schema 3 is unchanged
and those releases read the upgraded stores. Do not put an older copy back: that would discard
work for no reason. `kemiri rollback` says so.

The one exception is a script with a time limit that was still waiting when Kemiri stopped. Pi
1.10.0 cannot resume its `pi.codemode.deadline` task. `kemiri rollback` names the project; if
that chat stays busy, press **Stop** there.

Only restore a copy if that exact waiting work matters more than everything done since. Drain
work, stop the server and follow the steps in the next section, using
`session.sqlite.pre-pi-1.11.0.backup` for each store upgraded from pi 1.10.0 (or directly from
pi 1.8.0). Use the copy from the upgrade being undone, not an earlier release's backup. Keep
stores first created on pi 1.11.0 aside. Space and retention rules below still apply.

### Pi 1.10.0 session-store rollback

No published pilot used pi 1.8.0. This concerns source and deploy installations only.

In builds with **Review and free up**, keep **Upgrade backups** unticked while a rollback may still be needed.
The review can offer a verified copy after 14 days without store open errors. Confirming its removal takes away
that rollback option. Legacy copies without a matching upgrade record are not offered.

Update at a quiet moment. Back up the whole backend's config and data while it
is stopped. SQLite remains at schema 3, but pi 1.8.0 cannot read the newer
`pi.live` and `pi.tool` records. The updater and deploy watcher roll back code,
not data. Prefer a forward fix if possible.

Each existing schema-3 `session.sqlite` gets a private, consistent
`session.sqlite.pre-pi-1.10.0.backup`, including committed WAL data, before the
new code writes to that store. The upgrade requires twice the logical database
size plus 128 MiB of free space before copying each store. Copies from earlier
projects also occupy space. An insufficient-space refusal leaves the store
unupgraded. A file ending in `.partial` is not a rollback copy.

To return to pi 1.8.0, do the following on **every backend** before starting
old code, even if a backend upgraded later than the others:

1. Stop the server. Keep each active `session.sqlite` and any `session.sqlite-wal`
   and `session.sqlite-shm` sidecars together in a separate directory.
2. Restore the corresponding `session.sqlite.pre-pi-1.10.0.backup` to
   `session.sqlite` with its original permissions. Do not copy the newer WAL or
   SHM alongside it. If the upgrade started with schema 2 instead, restore the
   dated schema-2 copy from that upgrade. Pi 1.8.0 will convert it on open.
3. Check `PRAGMA integrity_check` on the restored databases and restart only
   after all affected stores are restored. An untouched store needs no restore.
   For projects first used under 1.10.0, there is no older store to restore.
   Keep their entire store aside for a forward recovery rather than opening it
   on 1.8.0. Restore the full pre-upgrade data backup if the rollback must also
   undo data written outside the session stores or remove newly created projects.

Restoring a copy discards later changes in that store. Keep the saved files
until rollback is no longer needed. Archive copies separately before updating
again if they must survive a fresh snapshot.
