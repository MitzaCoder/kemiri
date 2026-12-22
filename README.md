<p align="center">
  <img src="assets/brand/logo.svg" width="64" height="88" alt="Kemiri candlenut mascot" />
</p>

<h1 align="center">Kemiri</h1>

Kemiri is a personal AI workbench: coordinators delegate to background agents and bring questions and results back to you. [kemiri.dev](https://kemiri.dev)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/graph-dark.webp" />
  <img src="docs/assets/readme/graph-light.webp" alt="Kemiri's live task graph: soft clusters of task bubbles, relationship lines, and small creatures marking active workers and threads." />
</picture>

*Real app, historical capture of a [synthetic demo](docs/assets/readme/README.md).*

## Why Kemiri?

- **Delegate work.** Keep separate coordinator chats on the same project board. On web, choose each coordinator’s model from your own providers.
- **Dictate drafts.** [Set up local speech](docs/OPERATIONS.md#private-dictation) on one computer for all projects on web and Android. [Tidy dictation](docs/OPERATIONS.md#tidy-dictation) can clean up repetitions locally or with a chosen account model.
- **See what needs you.** Follow tasks in a list, board, graph or Overview. Answers gathers replies and open questions in an inbox. Review requests, not every part.
- **Come back later.** Put eligible requests aside without closing them. Durable runs resume after a normal backend restart, and reports and artifacts stay with their tasks.
- **Review the code.** Keep files and diffs open in tabs. Ask about selected lines in chat or follow a guided code tour on web and Android.
- **Choose how skills run.** Set each skill per project to Never, On command, Automatic or Always, and pick one in the message box or with `/name`.
- **Search public sources.** The built-in `internet-search` skill needs no separate Bun. Set a Brave Search API key in Settings → This computer → AI accounts → Web search. Results are unverified leads with dates and a command to read the live source.
- **Watch agents browse.** An optional, off-by-default shared browser lets you watch or take over on web and Android. Linux requires a hidden screen, typically Xvfb. Agents share the browser's computer user, so read the [setup and limit](docs/OPERATIONS.md#shared-browser) first.
- **Read public pages.** The built-in `url-to-markdown` skill needs no separate Bun. It opens a live source, reports its final URL and dates, and searches or outlines the text. Poppler adds PDF support. Local Chromium can replay JavaScript pages without a signed-in session.
- **Review GitHub pull requests.** With the optional GitHub CLI (`gh`), see requests for review, read changes and draft comments. Posting requires separate approval.
- **Approve administrator commands.** From pilot.11, an agent on Linux can ask to run one command as root. You read it and type your password on the web or Android. It is on by default; [turn it off or set who may ask](docs/OPERATIONS.md#administrator-commands). macOS does not have it.
- **Delete a coordinator.** From pilot.11, preview what will be erased and kept, with 10 seconds to undo. Ignored files in its folders are [erased too](docs/OPERATIONS.md#deleting-a-coordinator).

On web and Android, enable **Settings → This computer → Advanced → Inspector** and choose **More actions → Inspect conversation** to explore requests. Inspector keeps new request recordings for 90 days and rebuilds older requests from saved messages. Changes compares consecutive requests and shows what a summary replaced. Items sorts parts by size, sends or cost. Findings links repeated output and overlapping instructions to their sources. Internal separates summaries and maintenance from chat requests. Project compares standing text sent to coordinators and workers. For outside agents, Exchange shows only stored inputs and replies. Wire checks the recorded provider body. Token shares are approximate. Secrets are stored as sent and likely secrets are masked by default.

Usage shows subscription limits, forecasts and prompt cache health. Kemiri can warn or pause new requests when a limit drains fast.

## Upgrading existing installations

**Before updating to pilot.11,** read the [pilot.11 release notes](docs/releases/v0.1.0-pilot.11.md):
back up, check free disk space, and stop and start Kemiri once after **Update now** from pilot.8,
9 or 10. The [install guide](docs/INSTALL.md#update) has the update, go-back and backup steps.

**Before updating from pilot.8:** stop and back up each backend. The database conversion
is one-way. Antigravity workers run without a terminal sandbox and
with automatic permission approvals, including for their subagents.
Read the [update steps and permissions](docs/releases/v0.1.0-pilot.10.md)
before upgrading the backend and Android app together.

Use `kemiri` for commands and `KEMIRI_*` for settings. Pilot.5 and later remove
the old command and process-setting aliases. Startup rewrites old keys in its own
server.env once, preserving values and an original .bak; when both keys exist,
KEMIRI wins and the old assignment is dropped with a key-only log message.
Rename process/build settings yourself before updating. Existing installation
folders, credentials, pairings, service names and project context stay put.
Do not rename or delete them. Fresh installs use Kemiri folders. Pilot.4 is the
bridge: pilot.3 and earlier must update through it before moving to a newer pilot.

## Try Kemiri

Pilot.10 fixes a macOS 27 SQLite failure that blocked sessions on pilot.9. See the [pilot.10 release notes](docs/releases/v0.1.0-pilot.10.md) for changes and how to update from pilot.8 or pilot.9.

[Published install pin: `v0.1.0-pilot.10`](https://github.com/MitzaCoder/kemiri/releases/tag/v0.1.0-pilot.10). Linux tested; macOS/WSL experimental; no Android push in the public APK.

```sh
curl -fL https://github.com/MitzaCoder/kemiri/releases/download/v0.1.0-pilot.10/install.sh -o install.sh
# Review install.sh before running it.
sh install.sh --version v0.1.0-pilot.10 --no-service
kemiri start
```

Alternative download: `curl -fL https://kemiri.dev/install.sh -o install.sh`, then the same review/run steps. This small [bootstrap](site/install.sh) verifies the versioned GitHub release installer before running it. Keep `--version`: GitHub's latest release excludes prereleases. Verify direct downloads with the release checksums. You need git; install jj for isolated workers. The installer prefers a standalone executable on Linux x64/arm64 and macOS arm64; private Bun remains a fallback. It also supplies zellij.

From pilot.3 or earlier, stop it and run `aiki update --version v0.1.0-pilot.4` to reach the bridge. Then, for standalone installs, run `kemiri update --version v0.1.0-pilot.10` and `kemiri start`. Keep existing folders.

For pilot.4 Bun/source installs, Intel Macs and Linux musl, use the verified pilot.10 installer with the same recorded install root instead of pilot.4's embedded updater; see the [fallback upgrade steps](docs/INSTALL.md#updating-rollback-backup-and-removal).

For a user service, use `aiki service remove` before updating and `kemiri service install` afterwards. Install the new Android APK over the old one (same signing key).

In another terminal:

```sh
kemiri open
kemiri pair
```

Open the private pairing URL in the same browser. Then connect a provider, choose a project folder and pick a coordinator model. **New coordinator** in the web sidebar starts another chat on the same project.

**Local models.** On web or Android open **Settings → This computer → Local models**. Kemiri checks common localhost ports and loopback OpenAI-compatible servers in `~/.pi/agent/models.json`. For another trusted machine, enter its API address (for example `https://models.example.org/v1`) and choose **Add server**. Use **Refresh** after adding models. Search by model ID in chat, project worker settings or schedules. The backend must reach the server without a key. Selected models receive conversation and tool data, so use a trusted network. Kemiri records local usage at zero cost.

[Download the signed Android APK](https://github.com/MitzaCoder/kemiri/releases/download/v0.1.0-pilot.10/kemiri-v0.1.0-pilot.10-android-universal.apk) (Android 12+, version code 1000010). Your phone needs your backend reachable over HTTPS; the APK is not a tunnel. Real-network Android pairing and macOS background service acceptance have automated coverage only.

### Install with your coding agent

> Install Kemiri from https://github.com/MitzaCoder/kemiri. Follow docs/AGENT-INSTALL.md exactly and stop where it says to ask me.

The [agent guide](docs/AGENT-INSTALL.md) covers checks, sign-in boundaries and a source fallback.

For media previews in source builds, put FFmpeg (video posters and photo conversion) and Poppler’s `pdftoppm` (PDF first pages) on the backend PATH. ImageMagick 7 with libheif can decode tiled phone photos. Originals remain downloadable without these tools.

## Board view

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/board-dark.webp" />
  <img src="docs/assets/readme/board-light.webp" alt="The same synthetic project in Kemiri's board view: task columns, assigned workers, review questions and waiting notes." />
</picture>

*The graph and board show earlier synthetic examples of the real app.*

Kemiri runs commands with **your permissions** and provider spending authority. Every paired device has full owner access. This is not a sandbox or multi-user service. Keep the backend private.

Built on [pi durable](https://github.com/earendil-works/pi/tree/main/packages/durable). Original code: [MIT](LICENSE); dependencies keep their own licences.

[Install guide](docs/INSTALL.md) · [Pilot notes](docs/releases/v0.1.0-pilot.10.md) · [Design](docs/DESIGN.md) · [Operations](docs/OPERATIONS.md) · [Issues](https://github.com/MitzaCoder/kemiri/issues)
