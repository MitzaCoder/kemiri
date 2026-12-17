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

These highlights describe the upcoming [pilot.9](docs/releases/v0.1.0-pilot.9.md).
The [verified installer](#try-kemiri) still installs pilot.8.

- **Delegate work.** Keep separate coordinator chats on the same project board. On web, choose each coordinator’s model from your own providers.
- **Dictate drafts.** [Set up local speech](docs/OPERATIONS.md#private-dictation) on one computer for all projects on web and Android. [Tidy dictation](docs/OPERATIONS.md#tidy-dictation) can clean up repetitions locally or with a chosen account model.
- **See what needs you.** Follow tasks in a list, board, graph or Overview. Answers gathers replies and open questions in an inbox. Review requests, not every part.
- **Come back later.** Put eligible requests aside without closing them. Durable runs resume after a normal backend restart, and reports and artifacts stay with their tasks.
- **Review the code.** Keep files and diffs open in tabs. Ask about selected lines in chat or follow a guided code tour on web and Android.
- **Review GitHub pull requests.** With the optional GitHub CLI (`gh`), see requests for review, read changes and draft comments. Posting requires separate approval.

Usage shows subscription limits, forecasts and prompt cache health. Kemiri can warn or pause new requests when a limit drains fast.

## Upgrading existing installations

**Before pilot.9:** stop and back up each backend. Its database conversion
is one-way. Antigravity workers will run without a terminal sandbox and
with automatic permission approvals, including for their subagents.
Read the [update steps and permissions](docs/releases/v0.1.0-pilot.9.md)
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

Pilot.8 is the verified public prerelease. See the [pilot.8 release notes](docs/releases/v0.1.0-pilot.8.md) for changes and the update from pilot.7.

[Published install pin: `v0.1.0-pilot.8`](https://github.com/MitzaCoder/kemiri/releases/tag/v0.1.0-pilot.8). Linux tested; macOS/WSL experimental; no Android push in the public APK.

```sh
curl -fL https://github.com/MitzaCoder/kemiri/releases/download/v0.1.0-pilot.8/install.sh -o install.sh
# Review install.sh before running it.
sh install.sh --version v0.1.0-pilot.8 --no-service
kemiri start
```

Alternative download: `curl -fL https://kemiri.dev/install.sh -o install.sh`, then the same review/run steps. This small [bootstrap](site/install.sh) verifies the versioned GitHub release installer before running it. Keep `--version`: GitHub's latest release excludes prereleases. Verify direct downloads with the release checksums. You need git; install jj for isolated workers. The installer prefers a standalone executable on Linux x64/arm64 and macOS arm64; private Bun remains a fallback. It also supplies zellij.

From pilot.3 or earlier, stop it and run `aiki update --version v0.1.0-pilot.4` to reach the bridge. Then, for standalone installs, run `kemiri update --version v0.1.0-pilot.8` and `kemiri start`. Keep existing folders.

For pilot.4 Bun/source installs, Intel Macs and Linux musl, use the verified pilot.8 installer with the same recorded install root instead of pilot.4's embedded updater; see the [fallback upgrade steps](docs/INSTALL.md#updating-rollback-backup-and-removal).

For a user service, use `aiki service remove` before updating and `kemiri service install` afterwards. Install the new Android APK over the old one (same signing key).

In another terminal:

```sh
kemiri open
kemiri pair
```

Open the private pairing URL in the same browser. Then connect a provider, choose a project folder and pick a coordinator model. **New coordinator** in the web sidebar starts another chat on the same project.

[Download the signed Android APK](https://github.com/MitzaCoder/kemiri/releases/download/v0.1.0-pilot.8/kemiri-v0.1.0-pilot.8-android-universal.apk) (Android 12+). Your phone needs your backend reachable over HTTPS; the APK is not a tunnel. Real-network Android pairing and macOS background service acceptance have automated coverage only.

### Install with your coding agent

> Install Kemiri from https://github.com/MitzaCoder/kemiri. Follow docs/AGENT-INSTALL.md exactly and stop where it says to ask me.

The [agent guide](docs/AGENT-INSTALL.md) covers checks, sign-in boundaries and a source fallback.

## Board view

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/board-dark.webp" />
  <img src="docs/assets/readme/board-light.webp" alt="The same synthetic project in Kemiri's board view: task columns, assigned workers, review questions and waiting notes." />
</picture>

*The graph and board show earlier synthetic examples of the real app.*

Kemiri runs commands with **your permissions** and provider spending authority. Every paired device has full owner access. This is not a sandbox or multi-user service. Keep the backend private.

Built on [pi durable](https://github.com/earendil-works/pi/tree/main/packages/durable). Original code: [MIT](LICENSE); dependencies keep their own licences.

[Install guide](docs/INSTALL.md) · [Pilot notes](docs/releases/v0.1.0-pilot.8.md) · [Design](docs/DESIGN.md) · [Operations](docs/OPERATIONS.md) · [Issues](https://github.com/MitzaCoder/kemiri/issues)
