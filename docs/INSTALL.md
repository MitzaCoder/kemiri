# Install Kemiri locally

The fresh-install commands below follow the verified public pilot.10 release.
**Updating?** Read the [pilot.11 release notes](releases/v0.1.0-pilot.11.md) first, then
follow [Update](#update). Parts of this guide marked pilot.11 apply once you run pilot.11.
We tried pilot.11 on Linux x64, one Apple silicon Mac running macOS 27 and an Android 17 emulator.
<!-- Before tagging: update the next line if the Mac service or a phone was tested. -->
We didn’t try Intel Macs, Linux ARM, the login service on Linux or macOS, or pairing a real phone.
Pilot.4 remains the upgrade bridge. Pilot.3 itself uses `aiki`;
stop it and run `aiki update --version v0.1.0-pilot.4`, then use
`kemiri`. Existing config/data and service names are retained, with no re-pairing.
Pilot.5 and later read only KEMIRI_* process settings and migrate server.env.
Process settings beat file settings. Fresh installs use Kemiri XDG
roots. Existing legacy defaults are reused without copying; populated independent
old/new defaults require an explicit path. The installed launcher keeps using
the [recorded directories](#commands-and-paths).

Kemiri runs your agents and tools as **your user**, with your filesystem access and provider spending authority.
From pilot.11, agents on Linux can also [ask to run a command as administrator](#optional-features); each one needs
your password.
Each person installs their own backend. This experimental installer is for Linux and macOS, x64/arm64; Windows
users run it inside WSL. There is no Node fallback. Fresh data starts with device sign-in **required**. This installer
keeps loopback binding. Do not forward the local port or expose it casually.

For HTTPS on a tailnet, the owner can run `kemiri tailscale status` as the backend account to check setup.
With Kemiri running and device sign-in required, run `kemiri tailscale enable`, then `kemiri pair --tailscale`.
Use `kemiri tailscale enable --port <P>` if 443 is busy. Scan the QR or open its link and enter the separate code
on a tailnet device. Issued HTTPS certificates put machine names in public certificate transparency logs.
`kemiri tailscale disable` removes Kemiri’s setup without changing other Serve mappings or device sign-in.

## Agent app links

**Running apps** shows listening apps, published links and logs for apps Kemiri
manages. To share an app over Tailscale, follow the [one-time app link setup](releases/v0.1.0-pilot.7.md#set-up-app-links-once).
It is separate from device pairing. Publishing requires approval for the project,
and anyone the tailnet rules allow can open the link without Kemiri sign-in.

## Upgrading existing installations

Use `kemiri` for commands and `KEMIRI_*` for settings. Pilot.5 and later remove
the old command and process-setting aliases. Startup rewrites old keys in its own
server.env once, preserving values and an original .bak; when both keys exist,
KEMIRI wins and the old assignment is dropped with a key-only log message.
Rename process/build settings yourself before updating. Existing installation
folders, credentials, pairings, service names and project context stay put.
Do not rename or delete them. Fresh installs use Kemiri folders. Pilot.4 is the
bridge: pilot.3 and earlier must update through it before moving to a newer pilot.

## Install

Install the published `v0.1.0-pilot.10` prerelease:

```sh
curl -fL https://github.com/MitzaCoder/kemiri/releases/download/v0.1.0-pilot.10/install.sh -o install.sh
# Read install.sh before running it.
sh install.sh --version v0.1.0-pilot.10
```

Alternatively, download and review the domain bootstrap before running it:

```sh
curl -fL https://kemiri.dev/install.sh -o install.sh
# Read install.sh before running it.
sh install.sh --version v0.1.0-pilot.10
```

The [small bootstrap](../site/install.sh) downloads the exact version's `install.sh` and `install.sh.sha256`
from GitHub Releases, validates the checksum, then runs that installer with the same arguments. No version
means the pinned `v0.1.0-pilot.10`, not latest. An explicit `--version TAG` selects both the installer and release;
`--version latest` is deliberately rejected. All other arguments (including `--no-service`) pass through.
It requires HTTPS for both downloads and redirects, never executes an unverified installer, and cleans its
temporary downloads on exit. The verified release installer still checks its own archives and runtimes.
Use the direct GitHub commands above if you prefer to inspect the full installer before execution.
Checksums fetched from the same publisher are not signatures. See [the site operations note](SITE.md)
for the trust boundary and how the pinned pilot is maintained.

Keep `--version` explicit for the first pilot install; it remembers the pilot channel for later updates. HTTPS checksums detect download
corruption; they are not a signature or protection against a compromised publisher. Bun 1.4.4 and zellij 0.45.1
archive hashes are pinned in the installer. They are private to Kemiri and never replace your global tools.
For releases with a matching executable, the current installer downloads it instead of Bun or node_modules.
It requires both the executable's `.sha256` sidecar and its matching entry in `SHA256SUMS` before execution.
Only an absent binary (HTTP 404), an unsupported binary platform, or `--runtime bun` selects the existing
pinned-Bun source/web fallback. Network errors or bad/missing checksums never trigger a weaker fallback.
Pilot.2 and later supply Linux x64/arm64 and macOS arm64 executables; pilot.1 predates them and uses Bun.

Install **git** for repositories, **jj** for isolated workers, and **Tailscale** for optional tailnet access. Missing
tools are explained without blocking local setup (except git is required for `--ref`). On minimal Linux images,
bootstrap utilities `curl`, `tar` (with gzip), and `sha256sum` or `shasum` must be available; `unzip` is needed only
for the Bun fallback. No preinstalled Bun is needed, and a matching binary install downloads no Bun runtime or
JavaScript dependencies. macOS supplies these utilities and uses `shasum`. No sudo or system-wide package changes are made. Repository toolchains remain your choice.
`ffprobe` is optional for video metadata. A failed zellij download leaves chat usable; re-run to enable terminals.

The GitHub CLI (`gh`) is optional. `kemiri doctor` checks for it. To use pull requests, install `gh` on the
backend and sign in with `gh auth login`. When a non-archived project links a GitHub repository, the backend
checks linked repositories, review requests and authored pulls through that account every two minutes, even
with no app connected. Set `KEMIRI_PULL_REQUEST_POLLING=off` in that backend's `server.env` and restart
Kemiri to stop the list and shared review-request schedules from polling. Opening a pull request directly
still queries GitHub. Posting reviews requires separate permission.

The default tries to install and start a **user** service. Without a user systemd session (Linux) or a logged-in
launchd GUI session (macOS), continue in the foreground instead:

```sh
sh install.sh --version v0.1.0-pilot.10 --no-service
export PATH="$HOME/.local/bin:$PATH"   # if the installer says it is missing
kemiri start                             # keep this terminal open
# In another terminal:
kemiri open                              # http://127.0.0.1:7317
```

Welcome discovers this computer automatically but cannot read projects/providers before device sign-in. Keep Kemiri
running and run `kemiri pair` in another terminal. It asks the existing local owner socket for a ten-minute one-time
URL and code (the code is already included in the URL). Open that URL in the same browser, confirm full access,
and choose **Open Kemiri**. Treat the URL/code as secrets; do not paste them into logs, screenshots or support reports.
Re-running `kemiri pair` cancels any unused earlier bootstrap grant. Sign in or save an API key in the existing account settings,
choose a project folder, then choose its coordinator model. Providers still connect directly through pi-ai;
Claude Code and Codex CLIs are not required. Subscription access is subject to provider policy/account eligibility;
paid API keys are the straightforward alternative. A saved credential is not proof of successful inference.

### Optional features

**Off until you turn them on:**

- **Shared browser:** agents browse in a browser you can watch. From pilot.11 you can also take over a tab.
  It needs Chrome or Chromium, and on Linux also [Xvfb](OPERATIONS.md#shared-browser). Turn it on in
  **Settings → This computer → Advanced → Shared browser**, then choose projects and roles.
- **Inspector (pilot.11):** shows what each model request contained. Turn it on in
  **Settings → This computer → Advanced → Inspector**. While on, it keeps new requests for 90 days,
  with secrets [as they were sent](OPERATIONS.md#inspector).

**On by default:**

- **Administrator commands (pilot.11):** on Linux with device sign-in required, agents can ask to run one
  command as administrator. Nothing runs until you approve it with your password. Turn it off in
  **Settings → This computer → Advanced → Administrator commands**, switch
  **Let agents ask to run commands as administrator**. macOS does not have it. See
  [limits](OPERATIONS.md#administrator-commands).
- **Local models (pilot.11):** Kemiri lists model servers it finds on this computer. See
  **Settings → This computer → Local models**.

**Need something from you:**

- **Web search (pilot.11):** add your own Brave Search API key in
  **Settings → This computer → AI accounts → Web search**. Reading a web page needs no key.
- **Reading PDFs (pilot.11):** install Poppler on the computer (`sudo apt install poppler-utils` on Debian or
  Ubuntu, `brew install poppler` on macOS).
- **GitHub pull requests:** install the [GitHub CLI](https://cli.github.com/) on
  the backend and run `gh auth login` as the account running Kemiri. Check
  `gh auth status` and make sure the service can find `gh` on its PATH.
  Check **Settings → This project → Advanced → Tickets and pull requests →
  GitHub repositories**. The backend polls GitHub for linked projects.
  Set `KEMIRI_PULL_REQUEST_POLLING=off` in `server.env` and restart to stop polling.
  **Allow posting reviews to GitHub** is separate and off by default.
- **OpenCode Go:** with this account, the backend checks the public model list
  after startup and daily. Set `KEMIRI_MODEL_CATALOG_CHECK=off` in `server.env`
  and restart to turn off this check.
- **Dictation:** [run a local speech engine](OPERATIONS.md#private-dictation)
  on one trusted computer. Pair it in **Settings → This device → Computers**,
  then choose it under **Dictation → Speech server**. Leave **Tidy dictation**
  off for standalone whisper.cpp. Choosing an account model for cleanup sends
  the transcript to that provider before the message is sent.
- **Antigravity workers have wider access than in pilot.8.** Like other workers,
  they run commands with the backend account’s filesystem and network access.
  There is no terminal sandbox. Kemiri automatically accepts native tool
  permission requests from the active worker and its subagents. A separate
  workspace does not confine them. Only enable this for trusted projects.

## Notion sign-in

Pilot.3 fixes “Could not start MCP sign-in” on local installs opened through either
`localhost` or `127.0.0.1`. Both exact local callback origins are accepted at the
actual Kemiri port. If you added the pilot.2 `KEMIRI_ALLOWED_ORIGINS` workaround to
`server.env`, you can keep or remove those local entries after upgrading. Preserve
any other explicitly trusted origins you still need; never add a wildcard.

Use **Copy sign-in link** to finish sign-in in another browser, then paste its
callback URL back into the initiating app if needed. Notion requires an account
before consent; no account is needed to start sign-in and open its authorize page.

## Commands and paths

- `kemiri start`: foreground, loopback only. Ctrl-C closes it cleanly. It never auto-opens a browser.
- `kemiri open`: open the local URL; prints it if no browser is available. `KEMIRI_NO_BROWSER=1` prints only.
- `kemiri pair`: print a one-time local first-device URL and code using this installation’s running owner socket.
- `kemiri auth ...`: existing owner commands, explicitly targeting this installation: `status`, `devices list`,
  `devices revoke ID`, `mode required`, `migration list`, and the other source owner-CLI commands. These and `pair`
  work from a normal shell, SSH, or an agent child shell; they do not depend on an inherited backend or port setting.
- `kemiri status`: check the selected port for Kemiri's local discovery endpoint. A missing supervisor also
  gives a nonzero result, even if its server still responds. Run `kemiri start` to recover. It verifies the old
  server belongs to this installation before stopping it and starting a supervised replacement.
- `kemiri health-check`: owner-socket protocol/status health, including installed version/channel for update notices.
- `kemiri version`: selected release and Bun engine version (embedded for binary installs).
- `kemiri doctor`: tool availability/versions, local paths, platform and whether the configured port is free.
- `kemiri service install|remove`: user unit `aiki-local.service`, or launch agent
  `io.github.mitzacoder.aiki.local`. `--print` generates the platform's definition without writing or running it.
  Linux users who want startup before login may choose to enable linger themselves; Kemiri never does so.
- `kemiri update`: newest release on the saved channel (pilot skips rc and canary builds; stable skips all prereleases; rc includes test builds).
  `--channel pilot|stable|rc` switches channel; `--version TAG` selects an exact tag instead.
  `--runtime bun` forces the source/private-Bun fallback; `--runtime binary` requires a matching executable.
  From pilot.11 it never installs a release older than the one you run unless `--version` names it.
- `kemiri rollback`: return to the previous release. See [go back](#go-back-to-the-previous-version).
  `--keep-data` and `--restore-backups` work only while an update is paused and waiting for your choice.
- `kemiri bug-report`: preview a scrubbed Markdown report. `--copy` copies it, `--save` creates `kemiri-report.md`,
  and `--issue` prints a GitHub issue draft link. Opening that link sends the text to GitHub.
  Settings → About also offers the report and lets you allow skipped releases again.

Default installation root: `${XDG_DATA_HOME:-~/.local/share}/kemiri`; runtime under `runtime/`, immutable releases
under `releases/` (a binary release contains `kemiri` and `.ready`), backend state under `data/`, with `current`
and `previous` symlinks. The launcher checks the selected release, so rollback works across both runtimes.
An explicit runtime change at the same tag prepares a separate immutable `TAG-bun` or `TAG-binary` directory;
the recorded version/channel remain the release's original identity. Configuration defaults to
`${XDG_CONFIG_HOME:-~/.config}/kemiri`. The canonical launcher is `~/.local/bin/kemiri`; an owned stale `~/.local/bin/aiki` launcher is removed. With `--dir /absolute/empty/path`, both
state and config live there (`data/`, `config/`). Trailing slashes and symlinked parent directories work.
The installation directory itself cannot be a symlink. Existing unmanaged directories or another launcher are refused.
From a normal shell, the standalone binary inside a custom install also uses its recorded directories for
`auth`, `pair` and `tailscale` unless given explicit overrides.
Re-running the same version reuses its ready release and does not reinstall dependencies. A normal uninstall
retains the tiny ownership metadata so reinstalling into the same root reuses your data/config.

The installed CLI deliberately uses its recorded data/config directories, not another backend's inherited
`KEMIRI_DATA_DIR`, `KEMIRI_CONFIG_DIR` or `KEMIRI_ENV_FILE`. Activation creates an empty owned `server.env` when absent;
the installed CLI loads that explicit file, never a fallback HOME/XDG file. It loads a private settings snapshot; it does not set process environment variables. The source and installed
entry points then use the same startup/auth dispatcher and live-owner socket check. Startup prints effective data/config
paths before importing the server. CLI-spawned helpers use the same shared child-environment scrubber. Keep
persistent storage identity settings stable; never borrow another installation's environment or credential files.

Changing `XDG_CONFIG_HOME` after installation does not move the launcher's
config or data. For source runs, explicit `KEMIRI_CONFIG_DIR` and `KEMIRI_DATA_DIR`
win for their respective paths. Otherwise a discovered install record takes
precedence over XDG defaults for data. For config, an explicit `XDG_CONFIG_HOME`
wins over an unscoped default installation, but not a record located with
`KEMIRI_INSTALL_DIR`, `XDG_DATA_HOME` or the executable path. Check the paths
printed at startup before changing anything.
Source/deploy entry points use KEMIRI_* only; update unit/deploy inputs before deployment.

Change port by putting `KEMIRI_PORT=17317` in this installation's `server.env`, or supplying `KEMIRI_PORT` to both
`kemiri start` and `kemiri open`. The installer prints the default URL; `kemiri open` resolves your configured port.
Linux service definitions capture the installation-time PATH so git/jj installed through user toolchains are found.
Reinstall the user service after changing tool paths. macOS logs are under the install root at `service.log`;
Linux logs use the user journal.

## Updating, rollback, backup and removal

### Update

Read the release notes first. Then finish running work and [back up](#back-up-and-restore).
Check free disk space: before upgrading a project database, Kemiri needs twice its size plus
128 MiB free. It keeps a copy of each database, so leave room for all of them.

```sh
du -h ~/.local/share/kemiri/data/projects/*/session.sqlite   # your database sizes
df -h ~/.local/share/kemiri                                  # free space
```

`kemiri doctor` prints your **Data** path if it is different.

**From the app:** On web or Android, open **Settings → This computer → Overview** and choose
**Update now**. In **About**, **Update available** takes you to Overview.
On the web, you can also choose **Update now** in the sidebar notice.
Check the from → to versions and confirm. Kemiri downloads and checks the new
version, waits only for commands already running, then restarts. After five minutes of waiting
you may choose **Restart anyway**, which can stop those commands part-way.

**From a terminal:** stop Kemiri, update, start it again.

```sh
systemctl --user stop aiki-local.service    # Linux background service
kemiri update
systemctl --user start aiki-local.service
```

On macOS, use these to stop and start the background service:

```sh
launchctl bootout gui/$(id -u)/io.github.mitzacoder.aiki.local
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/io.github.mitzacoder.aiki.local.plist
```

Without a background service, press Ctrl-C in the terminal that runs `kemiri start`, run
`kemiri update`, then `kemiri start`. Add `--version TAG` to choose an exact release.

Updating the computer does not update the phone. Install the new Android APK over the old app
afterwards, without uninstalling, and reload your browser tabs.

### After your first update to pilot.11

If you used **Update now** from pilot.8, pilot.9 or pilot.10, the old version's supervisor is
still running. (The supervisor is the small program that starts, checks and restarts Kemiri.)
Stop and start Kemiri once to get the new update protection:

```sh
systemctl --user restart aiki-local.service    # Linux background service
```

On macOS run the two `launchctl` commands above. In a terminal, press Ctrl-C and run
`kemiri start`. An update from a terminal needs no extra restart.

From pilot.10, you may see “Updated” within seconds while Kemiri is still copying
a large project. Give it time to open.

Open each project once. If one says there is not enough free disk space, nothing was changed:
free some space and open it again.

### What happens during an update

This applies to updates that **start** from pilot.11 or later, using **Update now**.

1. The new version tests itself on copies of your newest project databases, while the old one
   keeps running. If the test fails, you stay on the old version.
2. Kemiri switches, opens your projects and checks them.
3. It watches the new version for five minutes. The supervisor reloads itself later, when
   nothing is running.

If the new version fails, Kemiri goes back by itself. Databases it had upgraded are put back
from their copies when nothing was written since. If you did work in the meantime, Kemiri does
**not** choose for you: it stops, keeps everything and shows a recovery page at
`http://127.0.0.1:7317` on that computer (or your port). Run one of the two commands it shows:

- `kemiri rollback --keep-data` goes back and keeps recent work. The older version might not
  read upgraded projects.
- `kemiri rollback --restore-backups` goes back with the projects as they were before the
  update. Later changes are set aside for manual recovery.

A version that failed is not offered again until you choose **Allow … again** in
**Settings → About**. If there is too little disk space for the new version, Kemiri stays on
the old one, says how much it needs, and does not set the version aside.

Updates from pilot.10 or older do not have these checks. They restart, and go back only if the
new server does not answer.

`kemiri start` keeps the supervisor alive, in a terminal, systemd --user or launchd. Outside
updates, it restarts a live server only after seven consecutive missed checks over at least a
minute. Keep it running until the outcome appears. An interrupted switch is recovered on the
next `kemiri start`. Never remove `supervisor.pid` or `server.pid` while their processes are
alive. Automatic recovery on macOS has only automated checks.

### Go back to the previous version

1. Stop Kemiri:
   - Linux background service: `systemctl --user stop aiki-local.service`
   - macOS background service: `launchctl bootout gui/$(id -u)/io.github.mitzacoder.aiki.local`
   - in a terminal: press Ctrl-C
2. Run `kemiri rollback` and read all of what it prints.
3. If it lists commands under “Do not start Kemiri yet”, run each of them now.
4. Start Kemiri again:
   - Linux: `systemctl --user start aiki-local.service`
   - macOS:
     `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/io.github.mitzacoder.aiki.local.plist`
   - in a terminal: `kemiri start`

If you stopped with `kemiri service remove`, start with `kemiri service install` instead.

After a full restart on pilot.11, `kemiri rollback` can also go back while Kemiri runs; check
`kemiri status` afterwards. If it cannot, it changes nothing and prints these steps.

What happens to your data when you go back from pilot.11:

- **To pilot.9 or pilot.10:** nothing needs restoring. Do not put back any older copy. In the
  rare case that an agent script with a time limit was still waiting, that chat may stay busy:
  press **Stop** there.
- **To pilot.8:** it cannot read upgraded projects. `kemiri rollback` prints one command for
  each, which sets the newer files aside and puts the older copy back. Work added since the
  copy is not in it. A project made after the update stays closed until you update again, and
  so does one whose copy is gone. See [restore details](RELEASE.md#restore-pilot8-session-stores).
- **To pilot.9 or older:** skills you set to Never are listed as Automatic again.

Going back changes the program, not your data. Never start an older version on upgraded
databases without reading what `kemiri rollback` says.

### Back up and restore

Back up the data and config folders **while Kemiri is stopped**, and your code repositories
separately. The backup holds passwords, keys, chats and files, so keep it private. `kemiri
doctor` prints both folders as **Data** and **Config**. With the standard folders:

```sh
umask 077
tar -C "$HOME" -czpf "$HOME/kemiri-backup.tar.gz" .local/share/kemiri/data .config/kemiri
```

If you installed with `--dir`, use `tar -C THAT_FOLDER -czpf … data config`. Older
installations may use `aiki` instead of `kemiri` in those paths.

To restore, stop Kemiri, move the current folders aside, unpack, then start Kemiri. This
loses everything done since the backup. Use a version that can read it: the one you backed up
from, or a newer one.

```sh
mv "$HOME/.local/share/kemiri/data" "$HOME/.local/share/kemiri/data.replaced"
mv "$HOME/.config/kemiri" "$HOME/.config/kemiri.replaced"
tar -C "$HOME" -xzpf "$HOME/kemiri-backup.tar.gz"
```

### Remove Kemiri

```sh
sh install.sh --uninstall               # keeps state/config; removes its launcher/runtime/releases/tools/service
sh install.sh --uninstall --purge       # also deletes state/config; never deletes project repositories
# Add the same --dir used during installation, if any.
```

After an ordinary uninstall, re-run the installer to use the preserved state or to make the purge command available
again. Purging is permanent. It clears update state and temporary update directories so a fresh install can
reuse the same empty directory. The owner's separate `deploy/` installation, watcher, units and data are never managed
by this CLI. The local service refuses to overwrite an unrelated unit/agent at its chosen path.

### Other update details

Manual updates require a stopped Kemiri. Download, checksum and build failures leave the selected release unchanged.
An interrupted install can leave `.install-lock`; remove it only after confirming no installer is running.
`install.sh --stage-only` prepares a release beside the current one without activating it. Source and development
checkouts and deploy-watcher hosts cannot self-update; About explains why. No unattended or scheduled installation
exists: each update needs your confirmation. Set `KEMIRI_UPDATE_WAIT_TIMEOUT_MS` in `server.env` to change the
five-minute wait before **Restart anyway**. Rolling back as far as pilot.6 preserves finished work but cannot resume
a turn saved in the newer format that pilot.7 introduced.

Settings → About shows available versions and release notes. Installed releases check the public GitHub API and the
per-OS stop list at `https://kemiri.dev/releases/status.json` about once a day, without credentials; turn this off
there for the whole backend. Dismissal hides the bottom-left update notice for that version, not the About row.
Source/deploy checkouts do not check unless explicitly enabled in About.

### Older releases

**From pilot.8 or older:** the database upgrade is one-way; [keep the upgrade backups](#go-back-to-the-previous-version).
If a chat from pilot.8 used Claude Sonnet 4.5 and says “Model no longer available”,
choose another model in that chat.
If the pilot.8 supervisor goes back by itself, check `kemiri version`. When pilot.8 is already selected,
**do not roll back again**: that would select the failed release.

**Pilot.3 and earlier:** stop it and run `aiki update --version v0.1.0-pilot.4`. These releases have no one-click
update, so this stopped manual upgrade is needed first. For a supported binary install, then run
`kemiri update --version v0.1.0-pilot.10`; for source/Bun installs use the downloaded pilot.10 installer as
described below. Finally run `kemiri start`. For a user service, use `aiki service remove` before updating and
`kemiri service install` afterwards. Keep existing folders and data.

**Pilot.1 specifically:** the published exact-version update directly to pilot.4 works; no pilot.2/3 hop is needed.
Its old updater installs pilot.4 through private Bun, not as a binary. Continue with the reviewed,
checksum-verified pilot.10 installer:
`sh install.sh --version v0.1.0-pilot.10 --dir "$ROOT" --runtime bun --no-service`,
where `ROOT` is the same recorded absolute installation root. Then use `kemiri start` or `kemiri service install`.
The bridge path was rehearsed with published assets on Linux x64; the pilot.6 source update and rollback were
rehearsed with the release candidate. Neither certifies other platforms or services. If an old source launcher
prints help for `--version`, use `aiki version` instead; `.aiki-install.json` and `current/.ready` also record the
selected version.

**Pilot.4 source/Bun installs** (including Intel Macs and Linux musl): download and review the new release's
installer and run it with the same `--dir`, because pilot.4's embedded installer only accepts the old archive
layout. Source activation can retain a harmless pilot.4-written `aiki` launcher pointing at the new release; use
`kemiri` from now on. An older installer without channel support needs one exact-version update to gain it. An
installation whose updater predates binary support can rerun the new installer with an explicit reviewed
`--version TAG` and the same `--dir`. Never bypass checksum verification.

The published pilot.10 APK uses the same owner signing key, versionName `0.1.0-pilot.10`, code 1000010.

## Development and release testing

For source testing instead of a published release, use an explicit git ref (not a moving `main` watcher):

```sh
sh install.sh --ref COMMIT_OR_TAG --dir "$HOME/kemiri-test" --no-service
```

This fetches a clean source archive from the public repository, installs the frozen lockfile and builds the web
app without personal backend suggestions. A release tarball already contains the neutral prebuilt web app.
Locally, with Bun 1.4.4, build and install archives without creating a tag or a GitHub release:

```sh
bun scripts/build-release.ts --version v0.0.1-test.1 --out .preview/releases
sh install.sh --version v0.0.1-test.1 --archive .preview/releases/kemiri-v0.0.1-test.1.tar.gz --dir "$HOME/kemiri-test" --no-service
# Build a second version, stop the test server, then:
kemiri update --version v0.0.1-test.2 --archive .preview/releases/kemiri-v0.0.1-test.2.tar.gz
kemiri rollback
```

The builder uses an explicit source allow-list, a clean staging directory, frozen dependencies and a neutral web
build; no `deploy/local`, Android config, node_modules or environment files enter the tarball. Dependencies retain
their notices when installed; Bun and zellij keep their upstream licences. `.github/workflows/release.yml` runs
checks on a `vMAJOR.MINOR.PATCH[-pilot.N|-rc.N]` tag and stages a draft with the tarball, checksum, installer and installer checksum.
The owner attaches the locally signed APK and notices before publication; see [RELEASE.md](RELEASE.md).
The workflow does not create tags. The CLI remembers the channel independently of rollback; no channel installs automatically.

### Single-binary release assets

CI also builds `kemiri-VERSION-linux-x64`, `kemiri-VERSION-linux-arm64` and
`kemiri-VERSION-darwin-arm64`, each with a sibling `.sha256`. They join the existing assets on a
**draft**, never an automatically published release. Linux binaries require glibc; x64 uses Bun's
baseline target. The release also contains `SHA256SUMS`, covering the executables, source archive and
installer. macOS signing/notarization is separate. The installer and `kemiri update` prefer matching binaries;
macOS x64, Linux musl, older releases and `--runtime bun` retain the source/private-Bun path.

Build and smoke locally on Linux x64, without tags, GitHub releases or service management:

```sh
bun install --frozen-lockfile
bun scripts/build-binary.ts --version v0.0.0-test.72 --target bun-linux-x64-baseline --out .preview/binaries
bun scripts/build-binary.ts --version v0.0.0-test.72 --target bun-linux-x64-baseline --out .preview/binaries \
  --archive .preview/binaries/kemiri-v0.0.0-test.72.tar.gz --smoke
python3 scripts/smoke-binary.py --binary .preview/binaries/kemiri-v0.0.0-test.72-linux-x64 \
  --smoke .preview/binaries/kemiri-v0.0.0-test.72-linux-x64-smoke
```

The builder uses the same compiler as `bun build --compile`, a neutral staged web build, explicit
embedded web/worker/WASM files and frozen dependencies. The smoke executable is test-only and is
never uploaded as a release asset. Use `bun-linux-arm64` or `bun-darwin-arm64` for the other targets;
cross-compilation alone does not establish that they run. CI smoke-tests each on its native runner.
The smoke script uses temporary isolated paths, an empty environment and no Bun on runtime PATH.

The standalone binary accepts `start`, `status`, `health-check`, `version`, `--print-config`, `pair`
and `auth`. It defaults to loopback and required device sign-in on fresh data. Use explicit temporary
`KEMIRI_DATA_DIR`, `KEMIRI_CONFIG_DIR`, `KEMIRI_AGENT_DIR`, `KEMIRI_CLAUDE_DIR` and HOME for experiments;
never aim a test at an existing backend. When invoked through the installed launcher, this same executable
also runs the shared installer lifecycle/service/update/rollback CLI. It uses T137's existing installation
metadata and private installed-version/channel settings, not a separate binary identity marker.

Original part-1 local measurements: Linux x64 binary **122.80 MiB**, versus **410.52 MiB** for the neutral installed
source/dependencies plus pinned Bun. Five warm startup medians were **353.1 ms** binary and
**404.8 ms** installed Bun CLI. These are not cold-start or inference benchmarks. Full methodology,
other target sizes and the original part-1 measurements are in
[the binary build note](research/single-binary-build.md).

For a Linux installed-runtime rehearsal, build a binary and a differently versioned source archive, then run:

```sh
bun scripts/smoke-install.ts --binary .preview/binaries/kemiri-v0.0.0-test.72-linux-x64 \
  --binary-version v0.0.0-test.72 --archive .preview/releases/kemiri-v0.0.1-test.1.tar.gz \
  --bun-version v0.0.1-test.1
```

This serves local assets/checksums on loopback, installs into printed temporary HOME/data/config paths with no
Bun on child PATH, and checks fresh binary installation, both runtime update directions, rollback, health/update
identity, required auth and the Welcome HTML shell. Bun fallback uses a private copy of the test runner's pinned
Bun as its download-cache fixture. A fake zellij avoids unrelated downloads. All owned processes and temp trees
are removed afterward. `--release-base-url URL` is available for local mirrors/tests (HTTPS, or loopback HTTP);
normal installs/updates use the public GitHub release assets.

### Troubleshooting

- Pilot download returns 404: check the version and asset name. `/latest` ignores pilots.
  For source testing or a fallback, use `--ref` or a locally built `--archive`.
- Permission errors: choose an empty user-owned `--dir`; do not run as root.
- Checksum mismatch: retry on a trusted connection; do not bypass verification.
- Bun cannot execute: verify OS/architecture and Linux libc compatibility. x64 uses the baseline build (no AVX2
  requirement); Linux musl has separate pins. Very old CPUs/libc/kernel versions may need a newer OS.
- Welcome asks for device sign-in: this is expected for new data. Run `kemiri pair` while Kemiri is running, open its
  one-time URL in that browser and confirm. An expired/used URL needs a fresh `kemiri pair`; never disable auth to fix it.
- Page opens but is disconnected: verify `kemiri status`, configured port, and that the URL is loopback. Remove stale
  saved backends only in this browser's Settings. Static hosted web deployments do not auto-discover a local server.
- Port in use: `kemiri doctor`; choose another `KEMIRI_PORT`. Kemiri never kills a process to reclaim a port.
- Provider auth fails: check account eligibility and provider policy; try an API key. Never attach credentials to
  a support report. No provider credentials are imported from the owner's or vendor CLI installations.
- Missing jj: chat/shared checkout can work; isolated workers cannot. Install jj and restart with it on PATH.

### Manual macOS checklist (not tested on Linux)

On both Apple Silicon and Intel: verify the pinned download hashes and execution, frozen install/build from a ref,
paths with spaces/quotes, browser opening, required-mode loopback HTTP/WebSocket, owner-socket `kemiri pair`,
first-device sign-in and provider/project setup. Generate and inspect the
plist; in a disposable account test launchctl bootstrap/bootout, login restart, PATH discovery and `service.log`.
Then test update/rollback while stopped, running-process refusal, normal uninstall/reinstall and purge. Confirm no
global Bun, shell profile, unrelated launch agent or existing backend is changed. Cross-compilation is not testing.
