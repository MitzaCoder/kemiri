# Operator and development reference

For first installation and pairing, use the [install guide](INSTALL.md). The verified
downloads are for pilot.11. See the [pilot.11 release notes](releases/v0.1.0-pilot.11.md) for permissions,
the one-way database conversion from pilot.8 and update steps. We tested the login service on
one Apple silicon Mac running macOS 27, but not after a restart. We did not pair a real phone.
Updating, going back and backups are in the
[install guide](INSTALL.md#updating-rollback-backup-and-removal).
Commands and source paths below are relative to the repository root. For current
authentication behavior, see [device sign-in](DESIGN.md#device-sign-in).

Only `KEMIRI_*` process/build settings are read. Startup migrates its selected
server.env from AIKI_* once with a .bak; update unit/deploy inputs yourself first. Existing deployment roots, units, storage keys and private paths
below intentionally retain their old names; this rename does not move them.

## Local configuration and publication

Machine-specific configuration is **not tracked**. The deploying checkout keeps it under `deploy/local/` (or an
absolute `DEPLOY_CONFIG_DIR`). Start from `deploy/targets.example.json`, `deploy/backends.example.json` and
`deploy/android.example.properties`; example files are never selected automatically.

- `targets.json`: remote SSH targets, optional routing checks, service mode, identity paths and remote tool paths.
  `DEPLOY_TARGETS_FILE` takes precedence; the old `deploy/targets.json`, if present, remains a transition fallback.
  No target file means no remote targets.
- `backends.json`: optional suggestions for web clients. The build reads
  `KEMIRI_PUBLISHED_BACKENDS_FILE`, otherwise the local configuration directory. Missing means no suggestions.
  The deploy exports the stable absolute file path before building its temporary Git archive, so the deployed app
  retains the operator's suggestions without committing them.
- `config.env`: optional trusted shell configuration for deploy tooling, such as `DEPLOY_STATE_DIR` and
  `DEPLOY_WATCH_SERVICE`. This preserves existing state/lock/service identities during a source cleanup.
- `aiki.service`: optional private user-mode backend unit, copied to remote tooling instead of the public
  origin-free template. Set `DEPLOY_<TARGET>_USER_UNIT_FILE` for one target, or `DEPLOY_USER_UNIT_FILE` as the default.
  Host-managed system units are unchanged.
- `server-host.env`, `server-<target>.env`: optional per-installation `KEMIRI_*` settings. Deploy installs these atomically
  as mode 0600 at `${XDG_CONFIG_HOME:-~/.config}/aiki/server.env` on each target, outside releases. Override a source
  with `DEPLOY_HOST_ENV_FILE` / `DEPLOY_<TARGET>_ENV_FILE`, or destination with the corresponding `_ENV_DEST` variable.
  A changed file forces a backend restart even when the source commit did not change. The server loads it before
  registering durable state; explicit `KEMIRI_*` process settings win. `KEMIRI_ENV_FILE` selects another path (an explicit
  missing file is an error). Keep destination and unit environment aligned when overriding the default path.
- `web.env`: optional `KEMIRI_LEGACY_STORAGE_PREFIX`, injected as a Vite define into hosted builds. Missing/empty
  `aiki.*` localStorage keys and absent/empty IndexedDB databases are copied from that namespace before stores load.
  Notification registration cache data is copied as well; original state stays intact. Public builds omit it.
  `KEMIRI_WEB_ENV_FILE` selects another build-time env file.
- `android.properties`: private `harness.appOrigin`, `harness.publishedBackendsUrl` and optional external
  `harness.googleServicesJson`. Optional `harness.applicationId` preserves the installed application identity;
  `harness.preferencesPrefix` and `harness.notificationIntentPrefix` preserve existing device state and intents.
  Firebase client selection follows that application ID. The source namespace is `io.github.mitzacoder.kemiri`; the application ID stays unchanged, and a local
  application-ID override also enables an activity alias so existing shortcuts/notification taps still resolve.
  Keep the same signing key. The Android build wrapper loads the properties file automatically. `HARNESS_ANDROID_PROPERTIES` can
  select another file; Gradle properties and corresponding environment variables override file values.
  Direct Gradle invocations can instead use ignored `apps/android/local.properties`. A generic build has no published
  backend suggestions and an inert example app-link origin; no personal endpoint is built into public source.
- `denylist.txt`: one private term per line, matched case-insensitively by the publication guard. Prefix a term with
  `word:` for whole-word matching (avoids matching part of an unrelated code identifier). Do not put the protected
  terms in committed tests, documentation or the guard implementation itself.

Existing installations can retain all paths and unit names in `config.env`: `DEPLOY_HOST_ROOT`, `DEPLOY_HOST_SERVICE`,
`DEPLOY_APP_ROOT`, `DEPLOY_REMOTE_ROOT`, `DEPLOY_REMOTE_SERVICE`, or per-target `DEPLOY_<TARGET>_ROOT` / `_SERVICE`.
`DEPLOY_STATE_DIR` and `DEPLOY_WATCH_SERVICE` retain watcher state and identity without reinstalling its unit.
For VAPID sharing, `KEMIRI_VAPID_KEY_FILE` or `DEPLOY_HOST_DATA_DIR` can locate the source key on the deploying host.
For each remote target, `DEPLOY_<TARGET>_VAPID_KEY_FILE` overrides the destination. Otherwise deploy reads
`KEMIRI_VAPID_KEY_FILE`, then `KEMIRI_DATA_DIR` (plus `notifications/vapid.json`), from that target's private server.env.
Use absolute or `~/` paths there. Without either setting, deploy uses `DEPLOY_VM_DATA_DIR` if set, otherwise the fresh-install
default `${XDG_DATA_HOME:-$HOME/.local/share}/kemiri`. For an existing installation using a legacy data directory or
a different XDG root in its unit, set the destination explicitly.

Use `bun packages/server/src/main.ts --print-config` to inspect effective paths, binding, origins and storage identity
without opening or changing any data. For an existing store, set `KEMIRI_STATE_NAMESPACE` to its original document/task
namespace, `KEMIRI_PROJECT_CONTEXT_DIR` to its project prompt directory, and `KEMIRI_CONTEXT_EXTENSION` to its context
extension identity. Keep those values stable across releases and rollbacks. New installations need none of them.

Before **every push to a public remote**, run `bun scripts/check-public.ts` (use `--require-scanner` when Nix/Gitleaks
must be available). It checks only the intended current tracked tree, not the old private history, and invokes a
bounded Gitleaks scan when available. Review the exact refs separately: public publication is a clean starting
snapshot, never a push of the archived private history. Preserve third-party notices; Sora's LGPL requirements also
need review before distributing Android binaries.

## Topology

| Address | What |
| --- | --- |
| `https://harness.example.test` | the app, a static SPA served by Caddy on this host |
| `https://harness-pc.example.test` | backend on this host, listening on `127.0.0.1:7317` |
| `https://harness-vm.example.test` | backend on the remote VM, listening on `0.0.0.0:7317` |
| `https://harness-laptop.example.test` | backend on the intermittent laptop, listening on `0.0.0.0:7317` (tailscale only); answers 502 while the laptop sleeps |

Backends are added, renamed and removed in the app itself (name + HTTPS origin, stored in that browser). The app keeps
one WebSocket per backend, groups projects by backend, and routes as `/b/<backend>/projects/<project>`. A backend is
any HTTPS origin; plain HTTP is accepted only for `localhost`/`127.0.0.1` during development. Fresh installs require device sign-in. Each backend also restricts browser WebSockets to configured app origins
(`KEMIRI_ALLOWED_ORIGINS`); Origin checks do not replace device authentication.

Typing an address is rarely necessary:

- `deploy/local/backends.json` is the published list of backends. The app build copies it to `/backends.json` beside the
  app (see `apps/web/vite-plugin-published-backends.ts`), and the app fetches it at startup. A browser with no backends
  offers them as one-tap add buttons plus "Add all"; the backends page lists the ones not added yet. A host that
  publishes no file (or an unreadable one) simply suggests nothing, so the list is optional.
- The backends page makes a "connect another device" link, `<app origin>/connect#<encoded backends>`, with a QR code
  and a copy button. The list stays in the fragment, so it never reaches a server log; opening the link on the other
  device shows the backends, the user confirms, and each one is added there (a URL that device already has is skipped)
  before it lands on its projects. The link shares backend addresses, not sign-in or published app access.
  Only HTTPS origins can travel in a link.
- In the add form a bare name expands: `harness-pc` is that published backend, otherwise
  `https://<name>.<domain the published backends live under>` (or the app's own host's domain). The name field fills
  itself from the address's first label while it is left empty.

To suggest another backend, add it to `deploy/local/backends.json` and deploy; nothing in the code changes.

## Run

```sh
bun install
bun run start                     # backend: http://127.0.0.1:7317, API only
(cd apps/web && bun run dev)      # app: http://localhost:5173
```

Add `http://127.0.0.1:7317` as a backend in the app. The local backend must allow the dev server's origin:

```sh
KEMIRI_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173 bun run start
```

Environment for a backend:

- `KEMIRI_HOST`: bind interface, default `127.0.0.1`; `0.0.0.0` for a machine reached over its network.
- `KEMIRI_PORT`: default 7317.
- `KEMIRI_DATA_DIR`: fresh-install default `${XDG_DATA_HOME:-~/.local/share}/kemiri`; existing installs reuse their recorded paths.
- `KEMIRI_ALLOWED_ORIGINS`: comma-separated list of exact browser origins (scheme, host and any non-default port).
  Applies to `/ws`, device sign-in, speech and artifact requests. Unset adds no origins. The bundled web app
  also accepts its local loopback origins and configured tailnet origin. Native clients need no `Origin` header.
- `KEMIRI_VAPID_KEY_FILE`: the Web Push VAPID key pair (see [Notifications](#notifications)). Default:
  `<data>/notifications/vapid.json`, generated on first start with mode 0600.
- `KEMIRI_VAPID_SUBJECT`: the VAPID `sub`. Default: the app's URL, the first HTTPS origin in
  `KEMIRI_ALLOWED_ORIGINS`.

Hosted deployments build and serve the app separately. The backend serves the API, device-auth routes and artifacts;
the local installer can also serve its bundled web app. See the install guide for first-run device sign-in.

## Private dictation

Pick **one** trusted computer running Kemiri. Only that computer needs an
engine. Keep the engine on loopback; never expose its port on the LAN or
through Tailscale. Phones and browsers connect to Kemiri, not to Whisper.

### Run whisper.cpp

Install Git, CMake and a C++ compiler (Linux: the distribution’s build tools;
macOS: Xcode Command Line Tools and CMake). From a terminal:

```sh
git clone --depth 1 --branch v1.9.6 https://github.com/ggml-org/whisper.cpp.git
cd whisper.cpp
bash models/download-ggml-model.sh tiny
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DGGML_METAL=OFF
cmake --build build --config Release --target whisper-server -j 4
./build/bin/whisper-server --host 127.0.0.1 --port 8080 -l auto -m models/ggml-tiny.bin
```

This is the CPU recipe. For faster inference replace `-DGGML_METAL=OFF`
before building (use a fresh build directory when changing acceleration):

- Linux GPU: `-DGGML_VULKAN=ON` with Vulkan drivers, development headers
  and `glslc`, or `-DGGML_CUDA=ON` with the NVIDIA driver and CUDA toolkit.
- Apple Silicon: `-DGGML_METAL=ON`. Use the CPU recipe on Intel or if Metal
  fails. The macOS instructions have not been tested here.

The download fetches model weights, not a hosted transcription service.
Keep the process running. From a second terminal in the same folder, test
with the bundled sample (expect JSON with English text):

```sh
curl -fsS http://127.0.0.1:8080/inference -F file=@samples/jfk.wav -F response_format=json
```

See the [build options](https://github.com/ggml-org/whisper.cpp/tree/v1.9.6)
and [HTTP server](https://github.com/ggml-org/whisper.cpp/tree/v1.9.6/examples/server).

### Connect Kemiri

1. On each browser or Android device, open **Settings → This device → Computers**.
   Add the speech computer and pair with it. For remote use, connect over
   HTTPS (for example Tailscale Serve). Browser microphone access needs HTTPS
   or localhost. If the browser app runs on a different origin, add its exact
   origin to `KEMIRI_ALLOWED_ORIGINS` in the speech computer’s `server.env`
   (for example `KEMIRI_ALLOWED_ORIGINS=https://app.example.test`). Keep any
   existing entries, separated by commas. Restart that backend. Use the web
   app’s origin, not the speech engine URL, a path or a wildcard.
2. Under **Dictation → Speech server**, select that computer. This one
   device preference covers every project. **Each project’s computer** restores
   the original behavior. There is no automatic failover.
3. Once on the chosen computer’s row, select **Configure engine**, enter
   `http://127.0.0.1:8080/inference`, model `tiny` and **Verbose JSON**.
   Keep **Automatic language only** on and **Tidy dictation** off. Select
   **Save engine**. This changes the server for all devices immediately. No need to locate an install directory or restart.
   For a local OpenAI-compatible router use its loopback transcription URL,
   exact model alias and supported response format instead. Only use an engine
   trusted not to retain audio or send it elsewhere.
4. **Check again** checks the listener, not model loading. If missing, pair or
   update the selected Kemiri server. If unreachable, start the engine and
   check the port. If a request fails, check the endpoint path and model in
   **Configure engine**. Reopen the project and tap **Dictate message**.
   The project backend receives the normal editable draft, not the recording.

Each recording starts on **Auto**. In **Settings → This device → Computers →
Dictation → Configure engine**, turn off **Automatic language only** for an
engine that supports forcing a language. Search **Add language** for two or
more supported languages and choose **Save engine**. For example, Romanian
and English correspond to `"autoLanguages":["ro","en"]`. Reopen the project
to refresh the recording menu. A manual choice applies to that take and its
**Retry**. With **Verbose JSON**, Auto tries all selected languages if the
engine reports another language or none. It compares weak results with the
other choices. Each extra decode takes time. Plain JSON does not restrict
Auto. Leave **Automatic language only** on for engines without overrides.
A file you write by hand should also set
`"autoOnly"` and `"tidy"`: a file with neither `autoOnly` nor `autoLanguages`
is treated as written before these defaults and keeps cleanup on with
`gemma4-e4b` and the pair `ro`, `en`.

### Tidy dictation

In **Settings → This device → Computers → Dictation → Configure engine**,
**Tidy dictation** is off by default. To use it, turn it on, choose a cleanup
model and select **Save engine**. The choice applies to every device using this
speech computer.

- **Local model on speech server**: enter the exact model alias your router
  serves. The local router must serve `/v1/chat/completions`
  on the same host and port as transcription. Standalone whisper.cpp above
  does not serve chat. For speech alone, leave **Tidy dictation** off.
- **Account model**: pick a model from the speech computer’s catalog. Sign in
  there first. The named provider receives the transcript for each take, not
  the audio. Its terms and usage charges apply. No provider is selected
  automatically from saved accounts.

**Cleanup seconds per 100 words** sets how long **Tidying…** can take.
The default is 4 (adjustable from 1 to 10), plus 2 seconds to start. That
allows 6 seconds for 100 words and 14 for 300, up to 30 seconds in total.
If cleanup fails or times out, the original text appears instead.
When an edit is made, **Show original** above the draft reveals the last raw
transcript without undoing later typing. Check names and numbers before sending.

## Agent app links

**Running apps** shows listening apps and links, with logs for apps
Kemiri manages. Run `kemiri tailscale enable --apps` as the backend account to
reserve tailnet HTTPS ports, then use **Tailscale HTTPS (reserved ports)** under
Settings → Advanced → Agent apps. See the [setup and limits](releases/v0.1.0-pilot.7.md#set-up-app-links-once).
Publishing approval covers future apps in the same project. The tailnet rules
control access to those apps; Kemiri device sign-in does not protect their links.

## Shared browser

The shared browser lets you watch an agent browse and, from pilot.11, take over a tab on web or Android.
It is **off by default**. The backend needs Chromium or Google Chrome: it uses
`KEMIRI_BROWSER_EXECUTABLE` if set, otherwise it prefers Google Chrome to Chromium on `PATH`.
Turn it on in **Settings → This computer → Advanced → Shared browser**, then choose
the projects and roles that get browser tools. `KEMIRI_SHARED_BROWSER=off` removes
the capability altogether. Chromium keeps one lasting profile under
`<data>/browser/` and keeps running through a backend restart. Turning the switch
off closes it.

On Linux, pilot.11 runs a normal browser on a hidden screen and needs `Xvfb` on the backend’s `PATH`.
Without it the browser does not start, and its message gives these commands:

```sh
sudo apt install xvfb                      # Debian or Ubuntu
sudo dnf install xorg-x11-server-Xvfb      # Fedora
sudo pacman -S xorg-server-xvfb            # Arch
nix profile install nixpkgs#xvfb           # Nix
```

On NixOS you can instead add `pkgs.xvfb` to `environment.systemPackages`. Alternatively, set
`KEMIRI_BROWSER_DISPLAY` to an existing private X display accessible to the backend.
Do not point it at a personal desktop. Kemiri does not stop an externally supplied display.
A launch failure appears in the Browser tab and Shared browser settings. On macOS the browser runs
headless, without a screen. After changing the setup, turn the shared browser off and
back on when no one is using it. Restarting the backend alone preserves the old browser.

**Limit.** By default the agent’s shell and Chromium run as the same operating-system
user. Kemiri filters what the agent’s tools can see and enforces site rules, but it
cannot stop an agent that deliberately reads that user’s files or the browser’s
debugging port. See the [design](DESIGN.md#shared-browser-t716-watch-t719-take-over-t720-android-t721-and-saved-sign-ins-t722).
Set banks and similar sites to Never, prefer low-privilege accounts and watch the first runs.

## Graphics card for browsers

On Linux, Kemiri's browsers (the shared browser and the workers' test browsers) draw 3D on the processor
unless you choose a graphics card. **This is a change for the shared browser:** it used to take
whichever card the driver preferred. If this computer has a card you want it to use, name it.

1. Find the card's address with `lspci -D | grep -Ei 'vga|3d|display'`, for example `0000:01:00.0`.
2. Put `KEMIRI_BROWSER_GRAPHICS_CARD=0000:01:00.0` in the backend's `server.env`.
3. Restart the backend. A running shared browser restarts once when its setting changed; its tabs and sign-ins stay.

Both browsers then use that card and cannot open any other. This needs `unshare` (util-linux) and a
system that allows unprivileged user namespaces; some, such as recent Ubuntu versions, restrict them. If the card is
missing or does not draw, the browsers use the processor. The backend log says why, and so does
**Settings → This computer → Advanced → Shared browser** while the shared browser runs.
A worker keeps what it started with, so its before and after pictures stay comparable.

The setting has been tested with AMD cards; NVIDIA cards are untested. It is not used together with
`KEMIRI_BROWSER_DISPLAY`. macOS ignores the setting.

## Administrator commands

Agents can ask to run one command as administrator (root). It is **on by default** on Linux backends
that require device sign-in and use glibc and a working `sudo`. macOS and Linux without glibc (such
as Alpine) show it as unavailable. Nothing runs until a paired device reads the exact command and
types the account’s sudo password. There are no remembered approvals. The output goes to the agent
unless you tick **Only show me the output**. Requests expire after 24 hours.

Turn it off in **Settings → This computer → Advanced → Administrator commands** with
**Let agents ask to run commands as administrator**, which also withdraws waiting requests. The same
group chooses which agents may ask in each project.

Kemiri checks the program and the files named in the command for changes before it runs. The card
says **Contents not checked** for files only root can read and for very large files. It does not
check what a script reads by itself. Read every command before you approve it: root can change
anything on that computer.

## Inspector

The Inspector shows what each model request contained. It is **off by default**: turn it on in
**Settings → This computer → Advanced → Inspector**, then open a conversation and choose
**More actions → Inspect conversation**.

While on, it keeps new request recordings on the backend for 90 days. **Secrets are stored as they
were sent.** Likely secrets are masked on screen until you reveal them, but masking cannot find all
of them. In particular, cookies passed as command options such as `curl -b` are not masked. Older
requests are rebuilt from saved messages. Treat the data folder and its backups as secret.

## Deleting a coordinator

**Manage → Delete…** in the conversation list shows what will be erased, changed and kept. General
cannot be deleted. There are 10 seconds to **Undo**; after that it is permanent.

- Ignored files in the coordinator’s and its workers’ folders, such as `.env`, and repositories
  nested inside those folders are erased. Commits in the repository stay.
- A folder Kemiri cannot save whole, for example one with a very large new file, moves to
  `<data>/projects/<id>/saved-changes` instead.
- The chats and records are erased from disk after Kemiri next starts. That project may answer that
  it is busy for a moment. With too little free space, you are told how much is needed and Kemiri
  tries again at a later start. Nothing is erased while an update is being checked.
- That project’s upgrade backups are removed too, so it can no longer go back to pilot.8.
- Backups and filesystem snapshots you made yourself still contain the deleted data.

## Web search and page reading

Agents search with Brave Search and read pages with a built-in reader. Neither needs Bun or Node on
the computer. Search needs your own Brave Search API key, saved under **Settings → This computer →
AI accounts → Web search**. Reading needs no key. PDFs need
Poppler (`sudo apt install poppler-utils`, or `brew install poppler` on macOS). Pages built only by
JavaScript use the same browser search as the shared browser, including the usual Chrome app on macOS,
but with a separate disposable profile. On Ubuntu, if Chromium cannot start its sandbox, install a supported
browser package such as Google Chrome. Do not disable sandboxing.

## Notifications

Kemiri streams in-app alerts to connected web and Android clients independently
of push. Pilot.8 adds Later for eligible requests and standalone questions, scoped
Answers read actions, and quiet clearing of handled notifications across devices. Use Settings → Notifications → In the app to set pop-ups, sounds, Do not
disturb and device mutes. The web inbox keeps alerts even when banners are muted.
The public Android APK does not include phone push. The push configuration below
covers browser Web Push and operator-managed Android builds. Operator push-enabled
Android builds can show optional review proof pictures and authenticated question
and reply actions with Undo. Browser push remains navigation-only.

A browser with Web Push enabled holds one push subscription and registers it with each backend it is connected to; a backend then
pushes its own events to the devices that want them: a coordinator reply, a worker's report or failure, a scheduled
task done (or failed/skipped), a deploy that failed or rolled back, a sign-in waiting for an answer, a compaction or a
memory maintenance that failed. Payloads are encrypted end to end (RFC 8291 aes128gcm) and signed with VAPID, so the
push service cannot read them. `packages/server/src/notifications.ts` is the only thing the rest of the server calls.

- **One key pair for every backend.** A browser holds one push subscription, so the key it subscribed with has to be
  the key every backend signs with. The host's backend keeps it in `<data>/notifications/vapid.json` (mode 0600,
  generated on first start, never committed); `KEMIRI_VAPID_KEY_FILE` moves it and
  `KEMIRI_VAPID_SUBJECT` overrides the `sub`, which defaults to the app's URL. The deploy copies the host's
  key to the VM when the VM's is missing or different (`deploy/vapid-key.sh`, before the VM restarts); it warns rather
  than failing, because the VM keeps working with the key it has.
- **By hand**, when the deploy cannot reach the VM:

  ```sh
  ssh user@vm.example.test 'umask 077 && mkdir -p ~/.local/share/aiki/notifications \
    && cat > ~/.local/share/aiki/notifications/vapid.json' \
    < ~/.local/share/aiki/notifications/vapid.json
  ssh user@vm.example.test systemctl --user restart aiki   # the key is read at start
  ```

  A device that subscribed against a different key must subscribe again; it learns the current key from
  `notifications.config`.
- **Devices** are persisted in `<data>/notifications/devices.json` (subscription, label, what the device calls this
  backend, preferences, last delivery), and the dedupe state in `<data>/notifications/state.json`, so a restart
  notifies nothing twice.
- **Filtering**: per kind on or off, muted projects, quiet hours in the device's own timezone (a window crossing
  midnight works; failures can be let through), and nothing while the device has a visible connection on that
  project. A push the service answers 404/410 for drops the device; any other failure is recorded as its last delivery
  and logged, never raised at the caller.

## Check

```sh
bun run test:release && bun run typecheck
(cd apps/web && bun run check)
```

Run one full suite at a time. `test:release` runs the root Bun suite with up to 12 workers,
a 15-second default per test and separate Vite caches. It uses a fresh HOME and XDG directories,
umask 022 and `/tmp`, without inheriting service settings. It retries each failed file once,
one file at a time in a fresh environment. The unstable list names every retry. A failure alone
or an incomplete failure report blocks release. Use `bun test ./path/to/file.test.ts` for focused
work. Run standalone web checks separately from the root suite. The web check includes the build.

## Deploy

This host deploys this repository to the app and to every backend whenever the `main` bookmark moves: this host's, the
remote VM's and the intermittent laptop's. Everything is in `deploy/`. The remote backends are listed in `deploy/local/targets.json`
(see "Remote targets" below); the laptop is intermittent, so a deploy that cannot reach it skips it and the watcher
catches it up later.

### Land a checked candidate

Run Git commands in the **deploying colocated checkout**, not a worker workspace or a public remote.
The watcher must already be running this version (operator restart once after upgrading the watcher).
The watcher acts on **local** refs. Nothing in this recipe pushes to a remote. The normal public review,
source scan and explicit push policy still apply after landing. Only submit reviewed code: as with direct
main, the service executes it as the deploying account. Keep private config and the service checkout trusted.

Finish the commit, including trailers, on top of current main. Use one candidate at a time.

**Build and ship when checks pass (already approved).** Submit both refs atomically in one step and end
the turn. The deploy watcher service runs the checks and promotes immediately at `READY`. No follow-up
command, polling or second approval is needed.

```sh
sha=$(jj log --no-graph -r '<finished revision>' -T commit_id)
printf 'create refs/kemiri/candidate %s\ncreate refs/kemiri/approve %s\n' "$sha" "$sha" | git update-ref --no-deref --stdin
```

**Outcome.** The app receives the backend deploy status automatically, including failed checks for an
approved candidate. The coordinator can read the linked task's deploy milestone with the project deploy
feed enabled. Failure or rollback raises a deploy alert. No log tail or coordinator polling loop is needed.
For diagnosis, see the deploy watcher service log for `checking candidate`, `READY <full sha>`, `FAILED`
and the preceding error. Invalid requests, superseded candidates and unapproved checks are log-only.

**Still awaiting a decision.** Instead submit just the candidate:

```sh
sha=$(jj log --no-graph -r '<finished revision>' -T commit_id)
printf 'verify refs/kemiri/approve\ncreate refs/kemiri/candidate %s\n' "$sha" | git update-ref --no-deref --stdin
```

Once approved, use that same full Git ID (not the jj change ID) and end the turn. Approval can arrive
during checks or within 15 minutes after `READY`:

```sh
printf 'verify refs/kemiri/candidate %s\ncreate refs/kemiri/approve %s\n' "$sha" "$sha" | git update-ref --no-deref --stdin
```

Allow the watcher poll (normally 10 seconds), a full release suite (budget 20 minutes), type and web checks,
plus up to 30 minutes for Android when needed. Do not start a parallel worker suite. Candidates also
require the private denylist. The first candidate after watcher startup runs Android protocol validation,
unit tests, debug assembly, lint and private optimized assembly. Each Android build uses its own Gradle JVM
with a 10 GiB heap limit, plus native memory and worker processes. Budget for each concurrent checkout.
Subsequent candidates skip Android only
for known unrelated changes since a successful candidate. Promotion keeps the signed APK locally. It never installs it.

The watcher atomically consumes both refs and advances main only if main still has the expected base.
The checked web build publishes before backend drain. A local simulation with tiny assets and stubbed
checks took about one second from separate approval to verified web publication, not a production guarantee.
The next colocated jj operation imports the Git move.

Before promotion, failures leave main alone. To cancel, delete the exact request
with `git update-ref --no-deref -d refs/kemiri/candidate "$sha"`. If approval is left over after an interrupted
request, clear it with `git update-ref --no-deref -d refs/kemiri/approve "$sha"` after confirming no active request.
Fix failures, rebase if needed and submit again. Restarting loses readiness and runs checks again. The watcher
holds the deploy lock through verification and approval, so catch-ups wait. A direct main move supersedes
an unpromoted candidate and keeps its existing behavior: it does **not** prevent a bad main move.

### Update a phone from a checked candidate

Run from the deploying Git checkout after promotion, only when an update is requested.
The watcher and installer need Java, `apksigner` and `aapt` (SDK build-tools 37.0.0 via the
build wrapper’s pinned SDK, `ANDROID_HOME` or PATH). The installer also needs adb.

1. In ignored `deploy/local/config.env`, set `PHONE_SIGNER_SHA256` to the trusted **private installation**
   certificate SHA-256 (64 hex digits, no separators). Verify it independently against the known installation
   key, not the APK about to be installed. Do not use the public release key.
2. Select the connected phone by serial, isolated adb server port, or both:

   ```sh
   deploy/phone-install.sh -s "$serial" -P "$port"
   ```

   `PHONE_SERIAL` and `PHONE_ADB_PORT` in the same private file make the corresponding arguments optional.
   With a configured target, run `deploy/phone-install.sh`. A port alone requires one device.
3. Check the printed main commit, build commit, package, version and final `lastUpdateTime`.
   The command verifies the retained checksum and both the retained and installed v2 signers before
   `adb install -r`, then requests `cmd package compile -m speed-profile -f`. It never clears data.
   A failure after installation does not undo the update.

The last five promoted commits live under `phone/` in deploy state. An unchanged candidate references
its original build even after that build's own entry expires. Direct main moves do not create entries.
If no APK matches main, build that exact checkout with `apps/android/scripts/build.sh :app:assemblePrivateOptimized`
and follow the private update instructions in `apps/android/README.md`. Do not substitute an older entry.
Automatic installation on connection is deferred; connecting a phone alone is not consent to update it.

### Update the phone over the air

The private phone app can fetch and install the newest kept APK from a backend it is paired with. No cable is needed.
The deploying host's backend is the one that serves it, because the retained APKs live in that host's deploy state.

On the deploying host, once:

1. In ignored `deploy/local/server-host.env` set `KEMIRI_PHONE_UPDATES_DIR` to the `phone/` directory under the deploy
   state (`$DEPLOY_STATE_DIR/phone`, by default `~/.local/state/aiki-deploy/phone`). Optionally set
   `KEMIRI_PHONE_UPDATES_SIGNER_SHA256` to the same 64-digit pin as `PHONE_SIGNER_SHA256`, so the backend never offers
   a build from another key. The next deploy restarts the backend and it advertises `phone-updates`.
2. The backend runs as a user that can read that directory. The files are read-only to it.

On the phone, once (private build only):

1. Pair with that backend as usual. Open **Settings → This device → About and licences → App updates**.
2. Leave **Install updates automatically** on (it is on by default in the private optimized build).
3. When an update has downloaded, a banner says "Update ready. Allow installs to finish it." Tap **Allow**, read the
   explanation, tap **Open Android settings** and switch on **Allow from this source** for Kemiri. Press Back.

After that, each promoted commit that changes the app arrives by itself: the phone downloads it, checks the checksum
and the signing key, and installs it after the app has been out of sight for 20 seconds. Android only skips its own
confirmation when Kemiri is the installer of record and the app was not updated in the last days, so after a cable
install or several updates in a day expect a quiet notification "Kemiri update ready, tap to finish installing" and
one confirmation tap. The next launch shows "Updated to … · commit".

Notes:

- Only a newer build with the same package name and the same signing certificate as the installed app is installed.
  A different key, package, older version code or older commit time is refused. A manual build made without
  `KEMIRI_BUILD_TIME` counts as oldest, so with automatic installs on it is replaced by the kept APK. To keep a
  cable-installed build, switch automatic installs off in the same settings group.
- **Check now** looks again and downloads; **Install now** installs at once, and asks Android to confirm.
- The cable install in "Update a phone from a checked candidate" still works as the recovery path.
- Public and Play builds have no updater, no install permission and no receiver.
- If a backend offers nothing, check that its `phone/latest` file names a directory holding `app.apk`, `build`,
  `checksum` and `committed-at`. Entries made before this feature lack `committed-at`; the next promoted candidate
  that rebuilds Android creates a complete one, and a candidate that reuses an older entry builds again.

### Direct main moves and publication

On each direct move (a promoted candidate joins at step 3):

1. `deploy/watch.sh` (the deploy watcher service on this host) polls `refs/heads/main` with git only —
   running jj here would snapshot the working copy. A move starts a deploy; a failed deploy is logged and waits for
   the next move instead of retrying. A new commit takes priority over a due catch-up round.
2. `deploy/deploy.sh <sha>` materialises that commit with `git archive` — never the working copy — and runs
   `bun install --frozen-lockfile`, `bun run test:release`, `bun run typecheck` and the web check once on that tree.
   A failure stops the deploy before anything is published and records the failed attempt on every backend that
   answers (`deploy-status.json` below), so the app can say that the commit never started.
3. If a new revision only changes deploy tooling or docs since the published release and the published backend list
   is unchanged, the app keeps that release. Checks and the web build still run. Set `DEPLOY_FORCE_WEB=1` for a full
   deploy that must republish, for example after changing private `web.env` settings.
   Otherwise the app build goes to `/var/lib/aiki-web/releases/<name>`, then the `current` symlink moves. Caddy serves
   `current`. If the published files do not verify, `deploy/web.sh` restores the previous release. The release carries
   `/backends.json` — the app's published backend list, built from `deploy/local/backends.json` — and a real `connect.html`
   beside the `200.html` fallback, so `/connect` works whether Caddy rewrites to the fallback or to `{path}.html`.
   `web.sh` logs the published list it finds (or that there is none); it is optional, and a release without it simply
   suggests no backends.
4. The backend on this host is published under `~/.local/share/aiki-deploy/` (unless nothing it runs changed,
   see below), drains the running server until no tool call executes (see below), and is restarted with
   `systemctl restart aiki.service`,
   then health-checked deeply on its configured bind address (loopback for a wildcard). The system unit belongs
   to nix-config; while it does not exist the step logs a clear skip line and
   the rest of the deploy continues.
5. After the host step, all remote targets start in parallel. An optional target's SSH probe no longer
   delays other targets. The deploy waits for every result under the same lock. `deploy/vapid-key.sh` shares this
   host's Web Push VAPID key pair with it when its copy is missing or different (one browser subscription has to verify
   against the key every backend signs with; it only warns when it cannot, and the target keeps whatever key it has;
   the destination is resolved per target as described above). Then the tree and the tooling go over ssh, and
   `backend.sh` publishes, drains, restarts and checks the backend on its configured address. The VM
   is a `demo` user service that the deploy installs; the laptop is a system service from nix-config (restarted through
   polkit like this host's, no unit file installed). Each target is then checked over the tailnet (warning only).
6. Each backend rolls itself back to its previous release, restarts and re-checks if the new release is not healthy.
   Targets are independent: one failure is reported at the end and exits non-zero, but does not stop the others.

On every backend the release layout is `~/.local/share/aiki-deploy/`: `releases/<UTC timestamp>-<sha7>/`, an
`incoming/` tree while it is copied, `tools/` (the deploying host's `backend.sh`, `health-check.ts`, `deploy-status.ts`
and, on the VM, the unit), and `current` beside the releases. The data directory (`~/.local/share/aiki`) is
never touched, so switching releases keeps conversations. The newest 5 releases are kept, plus whatever `current`
points at.

Every release directory gets a `RELEASE.json` — `name`, the full `commit`, the commit's first line as `description` and
`deployedAt` — written by `deploy/backend.sh` before the release can start. It is what `server.status` reports as the
running release, so the app and the health check can tell which commit is live. A release from before this file existed
(a rollback target) simply reports no release; nothing needs it to be there.

A backend is only published and restarted when the commit can change what it runs. `deploy.sh` reads the commit each
backend runs from its `current/RELEASE.json` (over the existing ssh for the VM) and lists the paths that changed since
with `git diff --name-only --no-renames`. When every one is under `apps/web/`, `apps/android/`, `docs/` or
`deploy/test/`, a Markdown file at the root, or a script directly in `deploy/` (`*.sh`, `*.ts`: those go to `tools/` on
every deploy anyway), `deploy/local/targets.json` or `deploy/local/backends.json`, the backend keeps running: it gets the new tooling, `backend.sh <mode> unchanged` checks that it
answers `hello`, and the attempt is recorded as `ok` with `backendUnchanged: true`. The app then does not flag the older
running release as unexpected, and its release line says "<new> deployed, backend unchanged since <running>". Anything
else — `packages/**`, `package.json`, `bun.lock`, `deploy/systemd/**`, any other path — restarts as below, and so do an
unknown running commit (no `RELEASE.json`), a commit the repository lacks, a failing diff, a server that does not answer
the `hello`, and a target that just received the VAPID key (step 5; the server reads it at start). The app is always
published.

Before each restart the deploy drains the backend instead of waiting for it to be idle: the remote VM almost always has
workers running, so an idle wait would always time out. `deploy/health-check.ts --wait-idle` sends `server.drain` and
then polls it every `DEPLOY_IDLE_POLL_SECONDS` (5) until `toolCalls` is 0, at most `DEPLOY_IDLE_TIMEOUT_SECONDS` (600 =
10 minutes), then restarts anyway and logs that it did. While the drain lasts, every new tool call a model makes, in
every conversation, thread and worker, waits before it starts, so the count of executing calls can only fall. Each poll
asks for the drain again, which extends it by the server's default of 2 minutes, so a deploy that dies leaves held calls
waiting at most that long. Calls a running tool makes (a code mode script's) are neither held nor counted: the script's
own call covers them, and holding them would keep the script running.

What happens to a call held at the restart: the drain holds it in a `beforeTool` hook, before pi-durable commits the
call's intent. Its tool task is still in phase `call`, so after the restart the Harness resumes it from the start and
the tool runs once, as if it had never been held — for every tool, not only `replay: "safe"` ones. (A call cut off
after its intent, which the drain is there to avoid, would rerun only if replay-safe and otherwise reach the model as
`interrupted` and "may have partially run".) A generation in progress is cut off and asked again after the restart;
nothing is lost but its tokens.

A server without the `drain` feature (an older release, a rollback target) gets the old wait: `server.status` until no
conversation and no worker is running, with the same poll and cap. A server that is down, or has neither feature, is
not waited for.

The health check after the restart is deeper than `hello` (`deploy/health-check.ts --deep`): it asks for
`server.status` and fails unless `release.commit` is the deployed commit, then lists the projects and pages a
coordinator conversation (`conversation.page`) for each project that was open before the restart. Projects open lazily,
so right after a restart `projects.list` reports none open; the deploy therefore records the open ones just before
restarting (`--record-open-projects`, into `.open-projects` in the deploy root) and pages exactly those afterwards, which
opens them again. A project that was not open before stays unchecked, so a project with a vanished path cannot block
deploys. Any failure rolls the backend back as before. On a server without the `server-status` feature the commit check
is skipped — it prints that it did — and the rest still runs. It retries until `DEPLOY_HEALTH_TIMEOUT_MS`, so a release
that starts slowly is not rolled back early. It is 60 seconds by default.

Each attempt ends with `~/.local/share/aiki-deploy/deploy-status.json` on every backend (temporary file, then
rename): `ok`, `failed` (nothing was published) or `rolled_back`, with the commit, its description, a message and when,
plus `backendUnchanged: true` for an `ok` that did not restart the backend, and, on a laptop that came back and is being
caught up, an optional `pending` note (below). The server serves it as `server.status.deploy`, so the app shows the
outcome without reading the deploy log.

### Remote targets, and the intermittent laptop

`deploy/local/targets.json` lists the remote backends: `name`, `label` (log lines say "VM backend: …"), `ssh` (`user@host`),
`tailnet` (the host the deploy requests over HTTP afterwards), `unit` (`user`: a systemd user unit that the deploy
installs from `tools/`; `system`: nix-config's unit, which the deploy only restarts; `launchd`: see below), `bun` (the remote `bun` for a
system or launchd unit), `identity` (a private key, passed as `-i … -o IdentitiesOnly=yes`), `shell` (the remote login shell when it
is not bash: commands then go through `bash -c`), `port`, `optional` and `enabled`. `deploy/targets.ts` reads it. The
overrides that existed before still steer the VM (`DEPLOY_SSH_TARGET`, `DEPLOY_TAILNET_HOST`, empty skips the tailnet
check), and every target answers `DEPLOY_<NAME>_SSH_TARGET`, `_TAILNET_HOST`, `_BUN`, `_IDENTITY`, `_SHELL`, `_PORT`,
`_OPTIONAL` (1/0) and `_ENABLED` (0 leaves it out), e.g. `DEPLOY_LAPTOP_ENABLED=0`; `DEPLOY_TARGETS_FILE` names another list.
Each target also accepts `_ROOT`, `_SERVICE`, `_ENV_FILE`, `_ENV_DEST`, `_USER_UNIT_FILE`, `_VAPID_KEY_FILE`,
`_HEALTH_USER` and `_HEALTH_ENV_FILE`. The health checker normally uses the installed env file if deploy provides one.
Use `_HEALTH_ENV_FILE` to match a unit that reads a different file. Required-auth checks only reach local addresses;
discovery uses the built-in loopback HTTP Host and private checks go through the owner Unix socket.
The optional external tailnet check cannot query a raw IP that the backend does not approve as an HTTP host.

For a macOS target use `"unit": "launchd"`, the actual login `shell` (including `fish`), an absolute
`bun` path and `optional: true` for intermittent links. Start disabled until the host is ready.

- Provision a system LaunchDaemon (`_SERVICE`, default `org.kemiri.backend`) outside the releases.
  Use RunAtLoad, unconditional KeepAlive and a short throttle. Run as the unprivileged SSH account,
  with the same HOME. The stable launcher must wait for prerequisites including `_ROOT/current`,
  then **exec** the backend in that release, not fork it. Set `_ENV_DEST` and `_HEALTH_ENV_FILE`
  to the same private file read by the daemon. Omit `_HEALTH_USER` or use the SSH account.
- `_PATH` defaults to `/run/current-system/sw/bin:/usr/bin:/bin:/usr/sbin:/sbin`. Use absolute directories
  without spaces. Provision Bash 5, GNU coreutils (including kill, tee, mv and sha256sum), GNU findutils,
  Perl with Fcntl, tar, awk, Bun and optional zellij on the host. Include runtime tools in the daemon's
  own PATH as well. The watcher never installs Linux tools or a unit on this target.
- Verify the account can inspect `system/<label>` with launchctl and signal its own job. The watcher
  filters the job report to its PID and checks ownership before SIGTERM. KeepAlive starts the release;
  no privileged commands are required. Publishing the first `current` releases the waiting launcher
  without a signal or drain. During backoff a loaded job with no PID gets time to start via
  the normal health retry window. Status and unchanged deploys also require a live job owned by the SSH
  account after the health check. An answering port alone does not count. Inspect configured daemon
  logs locally; raw launchctl output may contain private values. Confirm actual restart, cold boot,
  logout and rollback on the host before relying on it.

The laptop is `optional`: it is often asleep or away.

- **Skip, not fail.** During the remote step, `deploy.sh` probes it (`ssh -o BatchMode=yes -o ConnectTimeout=6 … true`,
  `DEPLOY_PROBE_TIMEOUT_SECONDS`). No answer: the log says `laptop backend: SKIPPED …`, `~/.local/state/aiki-deploy/pending/laptop.json`
  records the commit, and the deploy exits 0 for it. A laptop that answers and then fails (a health check, a rollback, an
  unhealthy server) is a real failure as for the VM. A step that fails because the laptop stopped answering is taken for it
  going away: pending again, not a failure.
- **A dropped connection never leaves a broken release.** For an optional target `backend.sh` runs with
  `DEPLOY_SURVIVE_DISCONNECT=1`: it ignores SIGHUP and SIGPIPE and writes through a `tee` into `last-deploy.log` in the
  deploy root, so losing the ssh session cannot stop it between moving `current` and the health check (a write to the
  closed pipe used to kill it exactly there). It ends by itself with `ok`, or rolls back. A lock (`.backend.lock`) keeps a
  second run out meanwhile. A half-copied tree sits in `incoming/`, which is never a release, and the next deploy clears it.
  A laptop that suspends in the middle of the restart answers late; its `deploy-status.json` says how it went.
- **Catch-up.** While a target is pending, `watch.sh` runs `deploy/deploy.sh --catch-up <main>` every
  `DEPLOY_CATCHUP_SECONDS` (120), in its own loop, so it never overlaps a deploy it started; `deploy.sh` also takes the
  same lock as a hand deploy (exit 75 when it is held; the watcher tries again). Per pending target it probes and reads
  the target's `current/RELEASE.json` and `deploy-status.json` in one ssh. Still away: nothing, silently. Already on main
  (or recorded `ok` for it, e.g. the deploy finished there after a drop), or its record says main already failed or rolled
  back there: the pending file is cleared (the next move of `main` tries again). Behind: that target alone gets main, no
  app and no host backend. The checks are skipped when a full deploy on this host already ran them for that commit (a
  marker `~/.local/state/aiki-deploy/verified/<sha>`), else they run once and leave the marker. A catch-up that fails
  is not repeated for that commit. A hand version: `deploy/deploy.sh --only=laptop`.
- **What the app shows.** A backend that is away cannot say so itself: the app shows it disconnected, and the laptop's
  own `deploy-status.json` is stale until it is caught up. When it answers again and is behind, the catch-up writes a
  `pending` note into that file (`DeployStatus.pending`: `commit`, `description`, `message`, `since`; optional, no new
  feature flag) before it starts, and the release line reads "Catching up to a1b2c3d: back online, deploying …" until the
  real record replaces it. The Android app ignores the field. The skip itself is in the deploy log and the pending file.
- Rollback: `deploy/rollback.sh --target laptop [release]`, and `--list` / `--status`.

### Adding a backend host

1. **Service:** For a system unit, set up the unit and passwordless restart rule in the target's host config,
   with Bun and Git on its PATH. For a user unit, deploy installs the unit; set `DEPLOY_<TARGET>_USER_UNIT_FILE`
   for a custom one and enable linger separately for that user. Run the service as the data owner from the deploy
   root's `current` directory. User units should start `%h/.local/bin/bun`: deploy provisions pinned Bun before
   the first start and installs pinned zellij in the same directory. Use `KEMIRI_HOST=<tailnet IP>` in the private
   server env to bind only that address, or a wildcard only if the firewall limits access. Set the web app's
   origin with `KEMIRI_ALLOWED_ORIGINS` and keep the unit's env file path and port aligned with the deploy target.
   Give the deploying account noninteractive SSH to the service account, using a key or Tailscale SSH.
2. **Caddy vhost** on this host: `harness-<host>.example.test` → `<tailnet IP>:7317` (nix-config), so the app can
   reach it over HTTPS.
3. **`deploy/local/targets.json`:** `name`, `label`, `ssh`, `tailnet`, `unit`, `bun`, `identity`, `shell`; `"optional": true`
   when the machine is often off. Check `ssh -o BatchMode=yes <ssh> true` works as this user from this host.
4. **`deploy/local/backends.json`:** `{ "name": "harness-<host>", "url": "https://harness-<host>.example.test" }`, so the app
   offers it. Deploy once by hand (`deploy/deploy.sh --only=<name>`, or the first move of `main`): a target needs a first
   release before `current` exists. A disabled target can be selected for one run with
   `DEPLOY_<TARGET>_ENABLED=1`. Enable it in the persistent config for the watcher to include it and catch it up.
5. **Provider logins** on that machine, as the service user: whatever the models there use (the app's Backends and
   Settings pages start the sign-ins; credentials stay on that backend).
6. **`gh auth login`** as the service user (pull request and issue state and cards), and `acli` if Jira links matter.
7. **Notifications:** the VAPID key pair is copied by the deploy; the FCM service-account key is not: put it in
   `<data dir>/notifications/fcm-service-account.json` by hand (mode 0600) and restart the service.

A deploy refuses to run from inside the `aiki` unit's own cgroup — that is, from a tool of the server it is
about to restart: the restart would kill the script after `current` moved, before the health check and the rollback.
Moving `main` uses the watcher, which is not in that cgroup. For a remote-only first deploy from a backend tool,
start a separate transient user **service** (not a shell child) with
`systemd-run --user --wait --pipe --collect bash deploy/deploy.sh --only=<name>` from the deploying checkout.
Use the deploying account and its normal deploy PATH. `--only` leaves the local backend and web app alone.

The app root `/var/lib/aiki-web` is created and owned by `operator` in nix-config, as are Caddy, the
`aiki` system unit and the polkit rule that lets `operator` restart it. The unit must set
`KEMIRI_ALLOWED_ORIGINS=https://harness.example.test`; nix-config
(`<host-config>/default.nix`) is the only definition of that unit. The VM unit
(`deploy/systemd/aiki.service`, installed by the deploy) sets it too.

Setup once:

```sh
deploy/deploy.sh            # publish the app and both backends now
deploy/install-watcher.sh   # enable and start aiki-deploy-watch
```

The watcher records where `main` is when it starts and deploys only after `main` moves. The deploying user must have linger enabled
(`loginctl enable-linger <user>`; nix-config leaves it unmanaged, so rebuilds keep it), so the
watcher runs without a session and starts at boot. The scripts do not set linger themselves.

By hand:

```sh
deploy/deploy.sh                       # deploy refs/heads/main now
deploy/deploy.sh <git rev>             # deploy another commit
deploy/deploy.sh --only=laptop            # just the laptop (no app, no host backend)
deploy/deploy.sh --catch-up            # what the watcher runs for pending targets
deploy/rollback.sh --target laptop --list
deploy/rollback.sh --list              # VM backend releases
deploy/rollback.sh --target host --list
deploy/rollback.sh --target web --list
deploy/rollback.sh [--target vm|laptop|host|web] [release-name]
deploy/rollback.sh --target host --status

journalctl --user -u aiki-deploy-watch -f              # deploy log (this host)
journalctl -u aiki -f                          # host backend
ssh user@vm.example.test journalctl --user -u aiki -f   # VM backend
ssh user@laptop.example.test journalctl -u aiki -f         # laptop backend (when it is awake)
ls ~/.local/state/aiki-deploy/pending                  # targets waiting for a deploy
```

Overrides: `DEPLOY_SSH_TARGET`, `DEPLOY_TAILNET_HOST` (empty skips the tailnet check; both are the VM's, see Remote
targets for the per-target names), `DEPLOY_TARGETS_FILE`, `DEPLOY_PROBE_TIMEOUT_SECONDS`, `DEPLOY_CATCHUP_SECONDS`, `DEPLOY_PORT`, `BUN`,
`DEPLOY_POLL_SECONDS`, `DEPLOY_KEEP_RELEASES`, `DEPLOY_HEALTH_TIMEOUT_MS`, `DEPLOY_IDLE_TIMEOUT_SECONDS`,
`DEPLOY_IDLE_POLL_SECONDS`, `DEPLOY_APP_ROOT`, `DEPLOY_FORCE_WEB`, `DEPLOY_HOST_ROOT`, `DEPLOY_HOST_SERVICE`, `DEPLOY_TARGET`.
See [local configuration](#local-configuration-and-publication) for private units, environment files and VAPID overrides.
