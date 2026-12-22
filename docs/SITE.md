# kemiri.dev

`site/` is a complete static site: the homepage, `/privacy/` (also reachable as
`/privacy` on Pages), the release notes under `/releases/`, `/install.sh`, one stylesheet (`style.css`), one script
(`home.js`) and local assets. There is no build, analytics, CDN or external font:
the app's font (Atkinson Hyperlegible Next, latin, OFL) is served from
`assets/fonts/`, and the site check fails on any resource loaded from another origin.
The app/backend deployment is unrelated.

The homepage follows one made-up request ("Add dark mode and fix login on mobile.")
through a product window that plays by itself: ask, delegate, step in, review. Under
it sit the "Kept by hand / With Kemiri" comparison, a two-column "While you're away"
timeline (one column on phones), the real task graph with a five-state explanation,
and the install steps. The homepage demo is illustrative, following one coordinator;
projects can have several. Pilot.8 feature copy covers Overview, Later, the Answers
inbox and task code reviews. The graph images remain historical synthetic captures. The work-tracking defaults remain the same:
check-ins default to every 10 minutes while workers run, quiet in-progress work
becomes Paused after 15 minutes, and nightly memory maintenance requires a configured
model and changed memory. Changing these defaults or conditions means updating the
homepage too. The diagram combines task updates with live facts; it does not claim
that people or agents never set a task status. `home.js` drives the demo (`STEPS` is
the story, `PLAN` its timing), the light/dark button and the copy buttons; it stores and sends nothing. Without scripts
the window is hidden and the four step cards, the comparison and the install steps
still read. The system preference picks light or dark; `prefers-reduced-motion`
starts the demo paused. The privacy page uses the same stylesheet and no script.

The graph images are exact copies of the synthetic README images in
`docs/assets/readme/`; update both together. `assets/logo.svg` is the brand master,
and the demo's animated mascots use the geometry of `assets/brand/mascot-motion.svg`;
tests hold both.

## Live site and owner operations

The owner completed GitHub Pages and the domain cutover: **https://kemiri.dev**
is live, HTTPS is enforced, and **https://kemiri.dev/install.sh** returns 200.
The former install host returns 404; never send users there. The public contact
is **support@kemiri.dev**. This changes marketing/install URLs only, not app/API
origins, paired backends, OAuth callbacks, checkout paths or deployment units.

Pages uses GitHub Actions, not a branch/Jekyll build. Keep its deployment
environment restricted to main, the Pages ownership TXT record, custom domain
matching site/CNAME and Enforce HTTPS enabled. Review the current
[Pages DNS instructions](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)
before changing records. After any site deployment, check /, /privacy/ and
/install.sh over HTTPS. Mail routing is owner-managed inbound forwarding; the
site does not read mail or send messages. Test support delivery separately.

The workflow uses immutable action SHAs. The upload job only reads contents;
only the deployment job can write Pages and request the deployment OIDC token.
There is no repository-content write permission, automatic commit or release sync.
The uploaded artifact is exactly `site/`, not the checkout or its local configuration.

## Published install pin

The bootstrap and download links are pinned to the verified public pilot.10 release.
Download `https://kemiri.dev/install.sh` and read it before running it with `sh`.
Pilot.10 has its own notes and site page dated 18 December 2026. Pages publishes only
from main; never publish a new release page until the release is public and approved.

For each future release, prepare a separate, reviewed site-pin commit (not part of
the release tag) only after its complete public asset set and checksums verify.
The pilot.9 to pilot.10 pin change followed this checklist:

1. In `site/install.sh`, change `version=v0.1.0-pilot.9` to `version=v0.1.0-pilot.10`.
2. In `site/index.html`, change all exact pilot.9 tags to pilot.10: the visible pin,
   release-notes link, displayed install command, its copy-button payload, and
   both tag/name occurrences in the signed APK download URL.
3. In `README.md` and `docs/INSTALL.md`, update the pinned commands, download URLs,
   legacy bridge examples and APK version/code to pilot.10. Remove transitional
   wording about an unpublished candidate; retain historical pilot.7 → pilot.8
   upgrade and pilot.6 rollback details. Keep the pilot.4 bridge itself unchanged.
4. In `docs/AGENT-INSTALL.md`, change the single `KEMIRI_VERSION` assignment to
   `v0.1.0-pilot.10`. Update published-pin wording in the root, web and Android
   READMEs, the installation and operations guides, this document and RELEASE.md.
   Preserve historical release notes and pages; the pilot.7 app-link setup remains relevant.
5. In `scripts/site.test.ts`, update the three hard-coded pilot.9 expectations in
   the bootstrap default dry-run test to pilot.10 (message, forwarded tag and request paths).
6. Run `bun scripts/check-site.ts` and `bun test scripts/site.test.ts`, then the
   required release/public hygiene and deployment checks before moving main.
   Check the live homepage, release notes, privacy and bootstrap over HTTPS after
   deployment. Never move a published tag or silently change the website from CI.

## Release notes

`/releases/status.json` is the public per-OS stop list for installed update
checks, normally `{ "yanked": {} }`. It can only exclude exact GitHub tags,
not supply links or assets. Keep reasons public and free of incident details
that identify anyone. See [halt a release](RELEASE.md#halt-a-release-by-os).
Test-only `-rc.N` builds have GitHub notes, not a site page or bootstrap pin.

`/releases/` lists every pilot and stable release, newest first. Releases from pilot.6 on have their own
page at `/releases/TAG/`; pilot.1 to pilot.5 link to their GitHub release pages. The
homepage links to the index from the header and footer. The install section links
to the pinned pilot’s notes.
Pages share `style.css` (the "release notes" block) and load `home.js` for the theme
switch and copy buttons; the demo part of that script runs only on the homepage. Each
page has highlights, sections of changes, "How to update" and "Limits and help". They
are hand-written HTML with no build step.

Start the next page with `bun scripts/new-release-page.ts TAG YYYY-MM-DD "Headline"`,
which fills `scripts/release-page.template.html` and puts the release first in the
index. A page written before its release waits as a draft in `docs/releases/`, because
everything under `site/` is published with main; pilot.11 does this. The steps, and when
the page may go live, are in [RELEASE.md](RELEASE.md).
`scripts/site.test.ts` checks that every non-RC release with notes in `docs/releases/` is in
the index, that the latest one has a page with its update command and GitHub link, and
that no template TODO is published.

## Installer trust model

Pages cannot provide HTTP redirects, so the domain serves a small, reviewable POSIX
shell **bootstrap**, not a second copy of the full installer that might silently
drift from the release. Download/review it before running; do not use `curl | sh`.

- The default is pinned to `v0.1.0-pilot.10`, never GitHub's `latest` (which excludes
  prereleases). `--version TAG` selects that exact release's installer and is passed
  unchanged to it. `--version latest`, path fragments and URLs are rejected.
- It downloads `install.sh` and `install.sh.sha256` only from that version under
  `https://github.com/MitzaCoder/kemiri/releases/download/`, requiring HTTPS even
  through redirects, bounded curl downloads, and SHA-256 before execution.
- It accepts exactly one checksum entry for `install.sh`, not arbitrary local paths.
  Missing assets, malformed checksums and mismatches stop before running anything.
  Downloads live in a private temporary directory and are removed on exit.
- Other arguments pass through, including `--no-service`, `--dir`, `--runtime`,
  `--ref`, and the release installer's existing archive/base-URL test options.
  Those options do not change where the bootstrap obtains its installer.
- The release installer retains its own archive/runtime checksum verification.
  No production environment variable can replace the bootstrap's download host.

This is corruption detection over HTTPS, **not a signature**, and not protection
against a compromised GitHub publisher or a malicious change to the website's
bootstrap. Trust includes the website deployment, release publisher, GitHub and
local tools. People who want to inspect the full verified release installer before
execution should use the direct GitHub commands in [INSTALL.md](INSTALL.md) or the
preferred agent path in [AGENT-INSTALL.md](AGENT-INSTALL.md).

For a new pilot, review the published release and checksum assets first, then
change the pinned default in `site/install.sh`, the site commands/APK/release links,
and the installation docs together in a reviewed commit. No release workflow
silently changes the website or its pinned version.

## Local checks and preview

```sh
bun scripts/check-site.ts
bun test scripts/site.test.ts
python3 -m http.server 8080 --bind 127.0.0.1 --directory site
```

The checker resolves local HTML links, assets, fragments and stylesheet `url()`
files without external network requests, and rejects scripts, styles, fonts or
images from other origins. Tests dry-run the bootstrap against a synthetic local release
server using a **test-only curl shim**; they check argument/version forwarding,
exit codes, invalid/missing/mismatched checksums and temporary-file cleanup.
No real install, service, provider account or release is used.
