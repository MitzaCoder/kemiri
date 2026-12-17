# Design

## Task identity and reference highlight (T205 / Q227)

Collapsed task IDs use a small accent chip (option A): 6 px/dp corners,
5 px/dp horizontal inset, 12 px/sp semibold monospace and an 18 px/sp line.
Web list/sidebar/search/family rows, board cards, parent relations and graph
nodes share it. Web list rows keep the ID alone on the right (T245 / D94).
Android keeps the chip for relation links and graph nodes. In Android Tasks
(T499 / D145), list, search and family rows and Board cards show the task ID
and ticket or pull request labels as quiet monospace text beside the state.
The title no longer reserves a badge column and can use up to three lines.
The list shows two refs and Board cards show three, with a state dot where known
and a count for the rest. Metadata wraps when needed. The task sheet still opens
all refs. Needs you and coordinator scopes share the same list row, and
project-level Needs you counts contain no task ID. IDs remain identity, never
status, selection or a preview trigger. T206's task-navigation opt-out remains
in force.

Jarvis uses #4338ca text in light and #c7d2fe in dark, on a 12% accent tint.
The accent is #6366f1 light / #818cf8 dark. Neutral stays achromatic. Web
composites the chip fill over the page background; Android composites over its
surface. All supported pairs meet WCAG AA, including question/warning surfaces.

Hovering or focusing a live T… prose reference immediately tints matching visible
list rows and board cards: 9% accent wash, an inset accent edge and one 700 ms
pulse. Leaving clears the tint; keyboard blur does too. This is independent of
preview-open delays and never selects, expands, scrolls or moves a task. Web
checks viewport and ancestor scrollport clipping; off-screen targets do nothing.
Reduced motion keeps only the static tint. Android scopes the same tint to the
current project's preview ID while its reference preview is open, clears it on
dismissal, and respects the system animation setting. Task-list/card taps still
navigate straight to the task, never to a reference preview.

Inside a task's details (T273 / D101), mentions of the open task render as a
**this task** chip, using a green tint distinct from the ordinary ID accent.
On web, hover or keyboard focus reveals the ID; the accessible label includes
it (for example, “this task, T63”). On Android, long-press reveals the ID. The
sheet header still identifies the task, and other references, chat, board rows
and stored text are unchanged.

## Artifact review passes (T216 / D88 / T337)

The web text viewer (HTML, Markdown, plain text and Source) collects a review
before sending it. Select a passage, or choose **Pick a block** in an HTML page
(any visible block, including charts, mock-ups, images, code and paragraphs).
Finishing a selection or picking a block opens a comment card beside the target.
The card shows the location and quote, an optional intent (Clarify, Change, Show
differently, Cut, Keep) and a growing plain-text note. Either intent or note is
enough to save. Desktop Enter or Cmd/Ctrl+Enter saves and Shift+Enter adds a line.
On a coarse pointer the card does not take focus and Enter adds a line. Escape
cancels the editor or dismisses a pin preview before closing the viewer.

The floating Review control opens the comments tray or starts HTML block picking.
Saving a picked block rearms that mode until it is cancelled. An unfinished card
is saved separately on the device and can be resumed from the Review control; it
is not sent. Each intent has an icon next to its label.

A pin at each commented part counts its comments. Hover or keyboard focus opens
the preview; click keeps it open, and a touch tap toggles it. The preview offers
Edit and Delete. A comment with a missing anchor can still be edited in the tray.
At modal widths of 640 px and above the tray sits beside the document; below that
it is a bottom sheet behind the comment counter, and opening a card or preview
closes it. Clicking an anchored tray comment jumps to the target and briefly outlines
it. Removing a comment offers Undo until the next removal or a successful send.
The whole-page note sits above the list. HTML's source/version/print actions remain separate. Markdown/text retain
their metadata, download and delete controls. Images/video/audio have no review controls.

`artifact-review.ts` owns the framework-free selection validator, Markdown
formatter and local persistence contract. Comments and the whole-page note stay
only in this device's localStorage, under `kemiri.artifact-review.v1:` plus a JSON
array `[backendId, projectId, stableArtifactId, version]`. Closing/reloading keeps
the review; selecting another version mounts that version's review. Storage
failure shows a warning rather than promising reload persistence. At most 100
comments are restored/added; quote/note/overall text is capped at 4,000 characters,
headings at 300 and element IDs at 120. Long quotes end with an ellipsis. Pin
anchors are local to a version and never sent: `p:` paths start at the HTML body,
`m:` paths start at the rendered Markdown root, and `s:` offsets count characters
from the start of plain text or Source. Old comments without anchors stay in the
tray. If a script changes element ordering on reload, its anchors can shift or
stop resolving.

HTML receives `artifact-review-frame.ts` only in the app-owned viewer, not in a
new tab or an inline preview. `kemiri:artifact-selection` has required string
`type`/`text` and optional string `section`/`elementId`/`block`/`anchor`. An empty
text clears an untouched selection. `kemiri:artifact-anchors` has `type` and a
single `rects` string with entries `path=x,y,width,height` in frame viewport pixels;
`*` is the live selection. The parent can watch up to 100 valid child-index paths
and clear the frame selection or scroll a validated element path into view. The
frame reports changed geometry directly on scroll dispatch; resize, load and
layout changes also refresh it. Messages must come from the mounted frame window, use exact text-only
keys without accessors, and pass path, rectangle and vocabulary checks. The app
clips its overlay to the reading surface and keeps cards inside it. HTML pins
follow the target's top edge out of view instead of waiting at the viewport edge. A hostile artifact can fabricate a selection or
move its own pins within that surface, but cannot send a review or access host
credentials or DOM. No iframe permissions, origin or network policy changed.
Exact parent-only strings still toggle/cancel picking. Keyboard arrows and Enter
can choose a block. Escape cancels picking inside the frame.
Both web and Android resolve a nested pointer target to its enclosing graphic
(`role="img"`, SVG, canvas, image, figure or embedded media), then a semantic
text block, then the nearest visible layout block (including div/flex/grid),
falling back to an inline element. Hidden/zero-size candidates are skipped and
keyboard candidates are deduplicated. This replaces the tag-only allowlist that
missed div-based mock-ups (T240); CSS `user-select:none` does not prevent picking.
Descriptions prefer aria-label/aria-labelledby, alt, caption, heading and rendered
text, with a text-only block/tag fallback for empty drawings. Existing block labels
stay unchanged; generic targets use `block`. No HTML, selectors or DOM objects
cross the sandbox boundary. Text selection remains independent; an empty Range
change caused by clicking a block cannot erase its pending description.
`artifact-review-frame.test.ts` executes both shipped scripts over role=img,
nested flex/grid divs, unselectable text, SVG, img, canvas and plain text cases.
Markdown/text/Source selections use the chat's whole-word/quote helpers and the
nearest preceding rendered heading. The app maps Range and element rectangles
into the same overlay, updating on scroll, resize and comment changes. The app
outlines the active target even when focus leaves the native selection.

**Send 1 comment** or **Send N comments** submits exactly one Markdown message. Task-linked artifacts
mirror TaskReply: main coordinator, `taskId`, `whenBusy: steer`, `keepDraft: true`,
so the server records one task feedback entry without clearing an unrelated chat
draft. Without a task, the recipient is the viewer's route thread or main when
unknown. Retries of unchanged text retain the submission request ID. Failure keeps
the local review; acknowledgement clears it and shows success. **Add to chat draft**
appends after a blank line, preserving existing text, quotes and attachments,
attaches the artifact task, clears the review and opens/focuses that recipient's
composer. A mounted composer consumes the append through an app-local CustomEvent;
otherwise it restores from `drafts.ts` on navigation and uses normal draft sync.
Nothing is sent by adding a draft.

The message contract is pinned in the portable Android-ready JSON cases at
`apps/web/test/fixtures/artifact-review.json`: `Comments on "<display title>"`,
then `(artifact <stable-id>~<version>, <filename>)`, blank line, numbered comments.
Each is `<number>. <intent or Note>` plus ` · <section> (<block>)` when known,
then a quote with every line prefixed `> ` (an empty line as `>`), then a blank line and its note
if supplied (without the blank line Markdown would render the note inside the quote). Comments
are separated by blank lines; `Overall: <note>` is last. Double quotes in titles
become prime marks. The server alone supplies the task/feedback prefix. The same
plain TypeScript contracts and fixtures are the starting point for Android;
shared server storage, picture/video comments, review transcript cards and
re-anchoring/highlights across versions are deferred.

**Android (T217)** uses the same message contract, intents, text limits and
backend/project/stable-ID/version review key. `ArtifactReview.kt` is the plain
Kotlin port; JVM tests read the web JSON fixture directly and compare UTF-8 bytes.
Reviews live in private, device-local SharedPreferences, not WebView storage.
A floating Comment / Pick a block / Comments counter accompanies HTML; the ⋮
menu also offers Comment. Intent/note composition and the editable review tray
use Material 3 bottom sheets; system Back dismisses the sheet before the viewer.
An overall note may be sent alone. In-flight sends cannot collect new comments
that the acknowledgement would discard. Failed sends retain the review and reuse
the request ID for unchanged text during the visit; acknowledged sends clear it.

Android HTML reads text selection after Comment through `evaluateJavascript`.
Picking a block opens the comment sheet automatically. Saving returns to the page,
where a native Compose pin counts the comments at that element. Tapping it opens a
filtered sheet with Edit and Delete. Anchors are local to the artifact version;
the native layer reads bounded geometry only for watched paths on WebView layout,
scroll, load and scale changes. It takes the page scroll offset with each sample
and uses the WebView's live scroll offset to place pins for page-relative targets
without waiting for JavaScript. Sticky and fixed targets use refreshed viewport
rectangles. Geometry reads are coalesced without restarting a pending read.
No new origin permissions or JavaScript interface
are used. Native Markdown, text and Source retain their paragraph picker and tray.

Pick mode installs a document-local click listener through the same API; a
300 ms poll reads its bounded text result until selection or cancellation. Pick
mode outlines pointer/keyboard candidates, supports arrows/Enter/Escape, and
suppresses native page clicks only while picking; cancellation removes its outline.
Kotlin requires the exact string-only keys, selection type, block vocabulary and caps
before showing a quote. No JavaScript bridge, navigation-based data channel,
shared origin or new WebView permissions are introduced. Print, link policy,
CSP/theme prelude, source/versions and pinch zoom retain their existing paths.
Native Markdown, text and HTML Source use an app-owned **Pick a paragraph**
sheet instead of accessing Compose's private selection state. Blank-line blocks
retain source formatting and the nearest preceding Markdown heading.

Android sends one `conversation.submit` with the artifact task, `whenBusy: steer`
and `keepDraft: true`; task reviews target main, others the viewer's source chat.
Add to chat draft appends after a blank line, preserves quotes/images and attaches
the artifact task. Mounted composers update in place; others restore the append
from `DraftCache`, then normal `DraftSync` handles backend sync. The destination
composer receives focus. Both successful transfers clear only that version's review.
Unsubmitted comment composition is visit-local; collected comments survive closing,
process restart and theme changes. Pictures/video review remains out of scope.

## HTML artifact viewers (T191)

HTML/XHTML source is read whole up to 20 MiB on web and Android (T202),
including embedded screenshots. This allows image-heavy design pages while
bounding decoded source and iframe/WebView memory on phones. Readers retain
one extra byte only to detect overflow, so a page exactly at the cap still renders;
unknown sizes and servers ignoring Range remain bounded. Above the cap, the
existing truncated-source note and download action apply. Plain text/Markdown
retain their existing preview caps (web 256 KiB; Android 1 MiB). SVG uses the
separate image path, not this text reader. Sandbox/CSP grants are unchanged.
Signed-URL refusals renew and retry with a bounded attempt count on both clients.
The server's existing streaming route serves large HTML, including full-file ranges;
its 256 KiB small-text buffering threshold is not a response-size limit.

On web at widths of 640 px and above, HTML opens in a centred modal over a
dimmed backdrop: 90dvh tall, min(80vw, 100rem) wide, with a subtle 1 px themed
border and small rounded corners. This viewer's backdrop dims without a blur filter
(T212), avoiding backdrop sampling behind the independently scrolling sandboxed
iframe. Other dialogs keep their shared backdrop styling. Width is deliberately
predictable rather than measured from opaque-origin sandbox content, whose natural width is not reliably
available. Phones below 640 px stay edge-to-edge and full height, without a border.
There is no filename, note or metadata panel: the document supplies its own title.
Backdrop clicks, Escape and menu Close dismiss it; the standard dialog traps focus
and restores the opener. A themed, floating ⋮ button stays inside the top right. Its keyboard
menu contains Page/Source, source wrapping, Print, Open in a new tab, Copy HTML
source, retained-version navigation, Download, Delete (confirmed) and Close.
Escape dismisses the menu and restores its trigger focus before it can dismiss
the viewer; arrow keys and Enter use the standard Bits UI menu behavior.
Version changes keep that trigger mounted. Other artifact kinds keep their
existing layouts and controls. The new-tab wrapper also fills its viewport,
with Print and Close tab behind its own ⋮ popover instead of a title banner.

The opaque-origin sandbox and optional CSP are unchanged. Full-space web
frames omit the injected Print button: an exact parent-window message requests
printing inside the frame, without exposing any host DOM or credentials.
Escape inside the frame sends a close message; the host accepts it only from
that viewer's frame window. Source, copy and download still use original bytes,
not decorated HTML.

Android's HTML branch also drops its filename, Page/Source/version bars and
app header/sidebar. The existing WebView fills the system-inset viewport;
its ⋮ menu offers Page/Source, wrapping, native Print, Copy HTML source,
versions, Save a copy, confirmed Delete and Close. Native Print uses the
WebView's print adapter directly, without a JavaScript bridge. HTML's existing
scrolling and pinch zoom are unchanged; no gesture is added. Images, videos,
Markdown and text keep their existing native screen.

## Device-local clock format (T190)

Settings → Appearance → Time offers Automatic (default), 24-hour and 12-hour
on web and Android. Automatic follows the browser/device locale; an explicit
choice overrides its hour cycle without changing dates, seconds, timezone or
relative-time wording. Midnight in 24-hour mode is 00, not 24. The preference
belongs to the device, never a backend: web stores `aiki.time-format.v1` in
localStorage; Android adds `timeFormat` to the existing DeviceSettings DataStore
record, with Automatic for older records. There is no protocol change.

Web's `lib/time-format.ts` owns all clock-bearing Intl formatters, including
full date-time labels and display-only protocol wall times. Its store-backed
reader tracks Svelte derivations; formatter cache keys include the current
locale, timezone and hour cycle. Android's `data/TimeFormat.kt` owns all
clock-bearing DateTimeFormatter construction. Repository load/save updates its
observable device choice; formatters are created at use rather than frozen at
file initialization, and memoized worker times include the choice in their key.

Chat, workers, task/board timelines and waiting dates, artifact metadata, usage
resets/cache history, schedules and nightly memory maintenance, notifications,
devices and deploy details all use these entry points. Date-only labels and
elapsed durations are unchanged. Schedule/quiet-hours/editor values remain
canonical HH:mm; web TimeInput presents a formatted clock button and delegates
editing to the native browser picker (with a visible input fallback);
formatted schedule and maintenance descriptions use the display preference.
Arbitrary transcript text, artifact contents, cron expressions and wire timestamps
are not rewritten.

## Conversation panel controls

On web at 40 rem and above, the quiet Panel button carries the current scope's attention count.
It leaves the chat bar while the panel is docked open. The panel's own 56 px
bar holds its view tabs, their counts and its Close control; closing returns
focus to Panel. Tasks, Answers and Jobs use muted text with a 2 px accent
underline and full-strength text for selection (foreground in Neutral). Tasks
and the Panel opener share an amber count capped at 99+, Answers has an inline
unread dot, and Jobs shows a quiet ring and number while unarchived jobs in
that panel's coordinator scope are working. The `background` tab key is unchanged.
Info, Artifacts and Memory live in More, which shows text or an ellipsis as space
allows and represents the selected folded section by its name or icon. The row
measures its labels and badges: at expanded widths the reference tabs unfold
after a divider; at smaller widths More becomes an icon, padding tightens, then
Jobs and Answers fold in that order. More carries folded signals. ARIA tabs have
roving focus with Left/Right/Home/End; the menu supports keyboard selection and
Escape returns focus to More. Secondary phone sheets use the same row with 44 px targets.
Selecting Answers in the row preserves the docked width; direct answer links still expand.
Worker transcripts retain their titled panel header.

On Android, selected header pills use accent text/icons; unselected panels
stay muted. Overflow rows follow the same selection rule, while hover/focus
and badges remain distinct. Neutral stays achromatic.

Android follows the same header-only panel selection rule (T192). Its panel surface already supplies the title and
close action, so PanelsScreen draws only the selected body. Header buttons retain question/running badges and expose
selected semantics; the phone overflow also keeps every panel reachable. Artifacts, previously reachable only through
the removed tab row, now has a header action too. Its viewer and artifact page components are unchanged.

## Agent mascot state mapping (T177 / Q199)

Chat activity uses the 40 px/dp mascot (T182): A while a run works, C for an open
blocking question/approval belonging to that conversation, and B once on a
successful live working-to-idle transition. Initial history, reconnects, failures,
stops and merely answering/withdrawing a question must not replay Done. C is not
network waiting, queued user messages, provider retries or timed task waiting.
Warnings default non-blocking. Thread IDs scope coordinator questions; worker
transcripts use their linked task and thread rather than unrelated project asks.
MCP approvals already surface as board questions, so no speculative wire state
is invented. F68/Q205 removes the standalone waiting row entirely, mascot and
label included: the question card is the cue. Ordinary activity keeps the visible
“Working…” row with its working mascot. Existing real reply avatars remain;
waiting does not create a new avatar or a synthetic assistant message.
Both clients test the activity-row visibility rule separately: waiting suppresses
it even if working/completion flags are also set. Web also tests rendered markup.
The reply avatar is the same 40 px/dp component, including its Android gutter.
This is clearly larger than the old 26 px/dp orb without crowding phone text.
At 40, use full vector motion (12-unit bob, 42-unit hop, 4.5° leaf sway);
web instances at 32 px or smaller retain the reduced-travel treatment.

Streaming reply gutters match the larger mascot on large screens. A transient
completion row makes the one-shot visible on phone, then disappears; desktop
reply avatars settle to the still mascot. Idle/empty and Usage decoration may
retain the orb, as do lists/graphs whose status glyphs are not assistant avatars.
Reduced motion is static on web and Android, including animator duration scale 0.
Android renders generated vector parts in Compose with the same pivots/timings,
without new dependencies. The static logo and launcher icons do not animate.

## Mascot motion previews (T177)

This is a review surface, not a chat integration. The static `logo.svg` stays
byte-identical. `mascot-motion.svg` is a grouped derivative of the same paths:
pose/body, leaf and stem, independent eyes, and mouth. Its padded square viewport
leaves room for motion. `mascot-motion.css` defines working (12 s reading, scribbling, looking up,
humming, and a grounded squash/stretch), done (one 1.3 s hop/landing), and thinking (3.5 s
stationary-body gaze/holds/blink/twitch), sleeping (6 s, 2% belly breath and one
rising z; hidden below 28 px), and failed (one 0.5 s shake, then a 9° slump).
Sleeping keeps closed eyes, an 11° drooped leaf and 72% opacity; failed keeps a
downturned mouth and a red ! badge. These poses remain under reduced motion.
Small working instances exaggerate rock and leaf sway, with one simple pencil
stroke at the left side. At 40 px/dp and above the pencil has detail, two ink
marks and two sparks accompany the stretch. Props disappear in still poses.
Reduced motion and print render static poses. No animation library or raster.

### Task state and browser tab assets (T547)

`assets/brand/mascot-states.ts` is the artwork and timing table for all twelve
protocol state kinds plus Later (the independent postponement takes priority).
Each entry contains a default label, face and resting transforms in master
coordinates, optional saturation and badge shape/tone, motion policy (still,
loop or arrival only), and eased keyframe tracks with full/small-size values.
Working shares one 12 s cycle across surfaces, with stable phases spanning the
full loop. Reading and ink growth use linear rather than eased interpolation. Clarifying uses the still-body gaze; Answer needed
waves briefly every 4.5 s and Your steps nods every 5 s. Review, failure and Done
have finite arrival motions. Waiting outside and Later loop only at header size.
Quiet list rows retain the existing small marks. Chat/graph retain their current
faces and share the same tracks rather than defining a second animation.

`bun scripts/generate-brand.ts --states-only` writes the shared CSS (also copied
into the web app), the web `task-mascot.ts` SVG renderer and `tab-icons.ts`, and
Android `GeneratedMascot.kt` plus vector layers and badge glyphs. Web calls
`taskMascotSvg(kind, size, uniqueId, options)` with an optional full state label,
visibility/loop permission and explicit arrival permission. Import the generated
motion CSS, use `--mascot-delay` for phases, and keep adjacent text decorative.
Android consumes `taskMascotPicture` for layer resource IDs, badge tone, label and
motion policy, and `taskMascotPose` for eased transforms at a given elapsed time.
The caller owns live transitions, loop budgets, background/offscreen pausing and
reduced-motion permission. Legacy Compose `mascotPose` now reads generated tracks.

**Android task lists (T550).** Appearance → Tasks → Task mascots saves the
per-device `taskMascots` boolean (default true). The task list draws the six
coloured live/attention states at 24 dp, request titles at 32 dp, and the project
drawer's top attention or live state at 20 dp. Quiet states retain their existing
marks; disabling the preference restores the original marks and spacing. The
narrow rail and parts progress bar are unchanged. A single app-wide budget grants
at most twelve visible mascots motion permission, releasing slots on exit or
when an arrival finishes. List scrolling holds the still poses to reserve frame
time for scrolling; the moving canvas has an isolated render layer. Clipped
rows, unfocused windows, backgrounded screens
and animator scale zero do not run a frame loop. Working and Clarifying loop
with task-specific phases; Answer needed and Your steps play only the final
nudge of their generated tracks. Review and Failed play their finite tracks.
Task identity, state kind and server `since` retain the arrival checkpoint across
scrolling in the session. Vector transforms and badges draw in one Compose
canvas, with frame-clock reads confined to draw; each picture has a TalkBack
state label.

**Android overview and banners (T552).** The same scoped overview priority as
web chooses one 56 dp picture beside the opening sentence. It shares the
window, scrolling, animator-scale and twelve-slot budget with task rows. A
single in-app banner uses the event's corresponding 24 dp picture, always
still, in place of its severity symbol. Hidden text, grouped notifications and
events without a single state retain their original markers. The canvas now
honours the generated outline, muted saturation, opacity and all badge tones
for quiet states on these surfaces. Both surfaces respect the existing device
Task mascots switch; notification delivery, severity and actions are unchanged.

`tabIconSvg` renders a standalone 16 or 32 px SVG with precedence: offline, red
failure/count (or !), amber count, indigo news dot, working arc, plain mascot.
Counts above nine show 9+; items only in other projects use an outlined badge.
It is still and has no dependence on theme CSS, timers or project state. The
caller supplies attention scope and seen state; a global red problem badge can
use a normal face when the tab's own project has no problem. The OS draws
installed app counts or dots over the generated monochrome badge mark. The
assets themselves do not count attention or deliver notifications.

`--check-states` checks the generated files byte for byte without a browser.
Brand tests also compare table keys with the protocol and validate labels and
resting frames. `bun scripts/generate-task-mascot-preview.ts` generates the
self-contained 24/32 px light/dark motion and still sheet, including the tab set.

### Task mascots in the web lists (T548)

`TaskStateMascot` replaces the existing glyph in Tasks list rows and board cards
at 24 px, requests with parts and the task sheet status control at 32 px, and
expanded project sidebar rows at 20 px. Only working, clarifying, failed,
answer needed, your steps and review use the coloured artwork; Later and archived
override the underlying kind. Quiet states, legacy servers without task-state,
reference chips, the parts checklist and graph keep their previous marks.
Contextual parent/part pointers remain compact. State text remains authoritative;
when it already names the state the picture is decorative, otherwise the SVG is
labelled. Sidebar state uses the existing project attention order and the running
count, without subscribing to each project's board. The narrow rail is unchanged.

Appearance → Tasks → Task mascots is a per-browser switch, on by default. Its
local preference updates other tabs and restores the original glyph and spacing
when off. One shared IntersectionObserver tracks the glyph slots through clipped
scroll containers. A budget of twelve covers the entire visible app, including
sidebar, cards and sheets; stable phases reuse the graph's phase calculation.
Only working and clarifying loop. An already-visible state transition to Needs
you may play one arrival nudge (generated timing skips the rest interval), then
settles; initial mounts and offscreen transitions never replay arrivals. Moving a
row between keyed sections carries its previous visible state through that
render only. The budget stops offscreen, hidden-tab, covered-sheet and reduced
motion instances. It changes CSS animation attributes only on transitions and
intersection events, not at each animation frame. No per-row timers except
finite arrivals. The synthetic `task-mascots-demo.ts` seeds a working request,
blocked parts, four attention states and a long list for repeatable browser proof.

**Overview and pop-ups (T552).** The web Overview places one 56 px picture beside
its existing opening sentence. It chooses from the snapshot's in-flight request
states and waiting items only: current failure, answer, steps, review, clarifying,
working, then quiet states. Running jobs count as live work; historical failure
counts and another coordinator's board rows do not raise the picture. An empty
scope has no picture unless it has completed requests in the reported week.
The same task mascot visibility budget and switch apply. A single in-app popup
uses a 24 px still picture for the notification's event kind, in place of the
severity glyph, while retaining its severity word, border and actions. Grouped
notifications and hidden message text keep their original presentation; no
picture reveals a hidden event kind. The `overview-mascots-demo.ts` fixture
provides the scoped overview and a live question on another project for proof.

`bun scripts/generate-mascot-preview.ts` also generates `working-motion.html`
with the historical breathing comparison at four sizes and ten staggered rows. It regenerates the standalone animated SVG
and self-contained `assets/brand/previews/mascot-animations.html` from the master,
CSS and local HTML template. Each inline instance gets unique gradient IDs.
`data-state="working|done|thinking|sleeping|failed|static"` selects a pose; `data-size="small"`
is the 20–32 px treatment. Done uses `data-play`; the preview's replay button
restarts it explicitly. Pause/theme controls do not use storage or the network.

The preview compares all five at 24, 32 and 128 px on both backgrounds, plus
26 px mock working rows beside today's orb. Web's pending-work row has a 26 px
spinning gradient orb, a 12/16 px phone/desktop gap and shimmering “Working…”.
Android uses the matching 26 dp orb and text with a 14 dp gap. Reply-turn gutter
orbs are separate: hidden below 640 px/dp, visible beside the first reply row
on larger screens. Both platforms respect reduced motion. Owner review decides
whether any motion should replace an orb or accompany a different state.

## Candlenut identity (T173 / Q196)

`assets/brand/logo.svg` is the hand-drawn, transparent master: a blue–violet–pink
candlenut with a pointed base, navy face and two-tone orange leaf/stem. It uses
only paths and linear gradients; no generated raster or automatic tracing is
embedded. `logo-mark-mono.svg` is a single-colour seed/leaf silhouette with the
face cut out, for notifications and themed icons. Preserve these proportions.

`bun scripts/generate-brand.ts` renders derived web/site PNGs with headless
Chromium and writes Android VectorDrawables from the same paths. Normal icons
use a soft background; maskable icons use #6366f1 with the whole mark inside the
central safe circle. Adaptive launcher foregrounds fit the 66 dp safe zone in a
108 dp viewport; their monochrome layer has the same geometry. Notification
marks are white on transparent, with generous padding. Application IDs, signing,
notification channels and stored identities do not change.

The mascot identifies the product in Welcome/pairing, About, install icons and
the public site header. The animated assistant orb remains an activity indicator,
not the product logo: replacing it would conflate identity with running state.
The colourful outline and pointed base remain visible on #09090f. Site social
cards use the logo, Kemiri wordmark and “Your personal AI workbench” tagline.

## Links inside HTML artifacts (T175)

Both web viewers prepend the same capture-phase link policy, without adding sandbox grants.
Plain clicks and keyboard link activation scroll raw `#ids` inside the artifact without history;
HTTP(S) links open a new tab with no opener, regardless of author/base target. Relative links
resolve against an explicit author base; otherwise unsupported URLs stay blocked. Cancelled
and modified clicks retain browser/author handling. Email and telephone links attempt a new
window and also show a selectable address: browsers cannot tell us whether an external app
handled the request. No host document or credentials are involved.

Android also intercepts fragments in its document prelude, before an origin-less WebView can
resolve them as an external navigation. HTTP(S) use ACTION_VIEW, email ACTION_SENDTO and
telephone ACTION_DIAL (never CALL). All other navigation schemes remain blocked. No bridge,
base origin, multiple-window support or new WebView permissions are added.

## Video artifact failures and installed shell caching (T172)

The installed web service worker must leave signed `/artifacts/` requests and
all Range requests to the browser network stack, including navigations. They
must never enter the offline shell/runtime caches: capabilities expire, content
is private, and Cache.put rejects 206 partial responses. The worker never caches
206 or no-store responses, even outside these bypasses. Cache writes are best
effort and must not turn a successful network response into a failed request.
This applies equally to installed binaries and production web builds; Vite dev
mode does not exercise the worker.

A web video error is visible immediately, even while bounded URL recovery runs.
If metadata has not arrived within eight seconds of assigning a source, show
“This video can't play here” with Download, Open in new tab and Try again instead
of an empty 0:00 timeline. Late metadata clears the timeout warning; source
changes and unmounts cancel the timer. Thumbnails retain their kind placeholder
when decoding fails. Android's native Media3 path does not use this worker; it
already reports playback errors visibly and keeps Download in the artifact
screen footer. Its wording and loading timeout are separate from the web player.

## Light compatibility removal (T171 / D80)

Kemiri alone is the command, settings prefix, release asset family, Android custom
link scheme and newly written task trailer. Server startup atomically rewrites its
selected server.env from AIKI_* to KEMIRI_*, keeping the original bytes in .bak.
When both spellings exist, the KEMIRI value wins; logs name keys, never values.
Process settings are not migrated or read through aliases. Both prefixes remain
private at child/MCP boundaries. Existing folders, .aiki project context, tokens,
storage keys, attachment markers, sockets, application IDs and service/state names
stay in place: they identify user data, not branding. Historical Aiki-Task trailers
remain readable so existing task/commit history stays linked.

Pilot.3 must update through pilot.4 before the canonical-only release. Pilot.4's
installed installer already requests kemiri-* assets. Its binary path accepts the
next release; its forced Bun fallback still requires the old source archive layout
and needs the current installer instead when moving to a kemiri/ source archive.

## Web branding and source packages (T167)

Web display text and manifests say Kemiri; commands shown to users use `kemiri`.
Build inputs accept only KEMIRI_*, with process values ahead of web.env. Browser keys, cache/IDB names, discovery URLs, client
names keep their installed identity; task trailer writers use Kemiri-Task. Workspace packages
use @kemiri/* atomically; this changes source imports, not the wire protocol.

## Android Kemiri source identity and in-place upgrades (T167)

The Kotlin namespace is `io.github.mitzacoder.kemiri`; it is not the installed
application ID. The public application ID remains `io.github.mitzacoder.aiki`,
and private builds retain their configured ID. Preferences and notification
intent prefixes still come from their existing explicit build settings/fallbacks,
never from the namespace. Signing aliases, encrypted-store names, key aliases,
DataStore files, channel IDs and wire strings do not change. Explicit legacy
`@SerialName` values keep saved navigation/highlight and pending-link discriminators
byte-compatible despite the source package move.

MainActivity is the sole launcher; old activity aliases are removed. Custom
connect links accept only `kemiri://`; HTTPS origins remain configured per install.
Android MCP environment imports reject both private prefixes. Public release
scripts sign one canonical `kemiri-TAG-android-universal.apk`. Notices/source
archives are canonical only too; each filename has its own checksum sidecar.

## Public site and documentation identity (T167)

Kemiri is the public product name; canonical marketing and support addresses are
`https://kemiri.dev` and `support@kemiri.dev`. The public repository is
`https://github.com/MitzaCoder/kemiri`. This marketing move does not move paired
backend origins, OAuth callbacks, persisted identities or installed data. Current
guides use `kemiri` and `KEMIRI_*`; old command/process-setting aliases are removed. Historical release notes and protocol literals
keep their original names. See SITE.md for the owner-operated DNS/mail cutover.

`site/` is static HTML with one local script (`home.js`), a shared stylesheet and
self-hosted font/assets. The homepage has a self-playing product demo, a
Kept-by-hand/With-Kemiri comparison, a two-column "While you're away" timeline,
the task graph with a five-state explanation, and installation steps. The timeline
stacks on phones and the state descriptions remain visible. Work-tracking claims
are limited to the published pilot.6; check-ins are described as a configurable
10-minute default while workers run, Paused applies to quiet in-progress work after
15 minutes, and nightly memory maintenance requires automatic cleanup enabled, a configured model and changed
memory. SITE.md records the homepage/defaults coupling. Inline SVG icons and shared
theme tokens add no network loads or scripts. Site checks reject off-site resources;
privacy shares the stylesheet. The Website workflow installs locked workspace
dependencies before running the site checks, which import protocol and server
defaults. Changes to `packages/protocol/src/projects.ts` or
`packages/server/src/task-activity.ts` also trigger the workflow so these public
promises are checked when their defaults change.

`/releases/` lists releases newest first. From pilot.6, each release has a full
`/releases/TAG/` page; pilot.1–5 link to GitHub. The homepage header, Current pilot
line and footer link to the index. Release pages share the homepage's theme and
copy controls; `home.js` skips the demo when it is absent. SITE.md describes the
layout and RELEASE.md the publication procedure.

## Kemiri compatibility bridge (T167)

Launcher and supervisor diagnostics use Kemiri even when rejecting legacy
installation metadata or service paths; ownership markers remain unchanged.

Kemiri is the only command and fresh XDG config/data default. Recorded installation paths, service paths, ownership markers and
storage/wire identities remain authoritative. Existing default `aiki` directories
are reused without copying; independent populated defaults require an explicit path.
Settings resolve process KEMIRI → migrated file KEMIRI → default.
Both prefixes are private and scrubbed from children, which receive both child markers.
The release publishes only canonical Kemiri assets and a `kemiri/` source tree.
The internal `scripts/aiki.ts` entry remains for installed metadata/rollback.
Updates never rename a service or migrate data. Both task trailer spellings are read;
agents write `Kemiri-Task:`.

## Versioned full-height HTML previews (T165 / T166 / T162)

Resolve the selected retained snapshot before reading its bytes, then apply the current-theme prelude to those bytes.
Web keys the player and its source lease by the selected immutable address; Android renews and reads that address
before rebuilding the origin-less WebView document. Bare IDs still follow latest, and pinned IDs keep their snapshot.
Android's HTML branch stays outside the details scroller: a weighted WebView owns the viewport,
with controls in the floating actions menu (T191). WebView owns scrolling and pinch zoom. Web frames also allow modal dialogs
for printing (owner approval Q188); origin isolation remains unchanged.

## HTML artifact design and privacy (T165 / D74)

Authors give each section a heading and stable `id`, keeping ids across revisions so reviews can identify a place.

Every project is offered the bundled `html-artifacts` skill through the ordinary lazy skill catalogue. Only its name,
short description and read path enter the prompt; the body and four self-contained templates are read on demand.
User/project design instructions outrank the defaults. Source and binary releases both ship the skill and templates.
Both materialize all bundled skill folders and their files under `<configDir>/builtin-skills/<content-hash>/`,
with private directories (0700) and files (0600). The hash covers sorted relative names and file contents, not the
release location, so unchanged deploys keep the same read paths and rendered skills section for prompt caching.
Missing or edited copies are repaired on render; identical files are not rewritten. Old hash directories are retained
because another server may still use them. Relative template paths remain siblings of their materialized `SKILL.md`.

The bundled `agent-browser` skill (T247–T248 / D95 stages 1–2) is generic across projects: isolated CLI sessions,
ref-based web UI checks, viewport/media emulation, screenshots and short recordings, named proof files, and cleanup.
Both source releases and the binary builder's `builtinSkillFiles` enumeration ship the skill, not the native CLI.
`builtinSkillAvailable` gates only this bundled fallback, before shadowing and role choices in `loadAgentContext`, so
prompts and `skills.project.get` share availability. `html-artifacts` stays unconditional; personal/project overrides
are not gated. Before building any prompt, the backend checks for a browser and either an executable override or
its already-installed, verified CLI pin. Startup never installs or repairs the CLI. An unchanged installation offers
the same skill from the first prompt after a restart. If the CLI is not installed yet, a successful first-use install
can add the skill to the next prompt and catalogue read. Availability is cached by the backend's worker browser
service after success, without further checks on prompt renders. Restart after changing explicit settings. Ordinary
PATH agent-browser installs do not replace the managed pin.

### Agent-served apps (T411, T412, T413, T420)

The optional `apps` feature lets workers, threads and coordinators register an HTTP server they already run, with
`app_publish`, `app_list` and `app_unpublish`. Workers default to their assigned task. Before publishing, the backend
makes a short HTTP HEAD request only to IPv4 loopback. Any HTTP status counts. It never follows redirects and refuses
its own port and ports below 1024. The port check does not prove that a device can reach the advertised address.
The check is for explicit agent publish and approval only, not for listener discovery.

Settings → Computers → the backend → Advanced on web, and Settings → This computer → Advanced on Android, store the publishing policy (`off`, `ask`, `on`) and address mode in
that backend's existing settings. The defaults are `ask` and Tailscale HTTPS (reserved ports). Without setup this mode publishes no link. With `ask`, a publish has no URL
until the owner presses Allow in Running apps. This allows that app and later publishes in the same project, not
in other projects. Mode `off` records new apps without a link.

Address modes are separate from publishing policy and storage. Template mode substitutes `{port}` in the host or
port and `{path}` in the path, or appends the path when `{path}` is absent, as in `http://oven.example.test:{port}`.
Templates use HTTP(S) only, without credentials, query or fragment. Links have a different origin from the known
Kemiri origins. A template doesn't open a firewall, add a proxy or apply tailnet ACLs: the owner configures an
address already reachable only by the intended tailnet devices. Kemiri sign-in does not protect these app links.

Tailscale HTTPS (reserved ports, `tailscale-reserved`) uses the owner’s one-time Serve setup. It does not
need operator rights in the backend. The range defaults to HTTPS 47300–47319, mapped one-to-one to IPv4
loopback 57300–57319. Serve terminates TLS and Kemiri binds a TCP proxy only for an assigned app. It passes
HTTP and WebSocket upgrades as-is, so the app must accept the public Host and port, such as
`https://oven.example-tailnet.ts.net:47300/`. App ports must be outside both reserved ranges. Do not run other
programs on the loopback forwarder ports, even while no app is assigned. Neither mode uses Funnel, modifies the
firewall or configures Caddy. Tailnet ACLs still apply; Kemiri sign-in does not protect these links.

The backend reads Serve status and its reservation journal and does not change Serve configuration in reserved
mode. If the reservation is unverified or full, an app stays registered without a URL and shows the reason. The
owner can select Address template instead for links that are already reachable over the tailnet. Publishing
allocates an available proxy across all projects, skipping busy loopback listeners and known backend origins.
Live assignments keep their port across backend restarts. Unpublishing, process stop and cleanup close the proxy
and active connections. Ports can be reused for other apps, so an old URL is not a permanent app identity.
Switching to an HTTPS mode updates running apps; switching away closes reserved proxies and updates their URLs.
The reserved-mode integration test asks the OS for a free range of HTTPS and corresponding forwarder ports,
then keeps one forwarder busy to exercise allocation fallback. Fixed test ports can collide with ephemeral
TCP connections even when nothing is listening on them.

Tailscale HTTPS (advanced, `tailscale-serve`) lets Kemiri change Serve at runtime. It requires separately granting
the backend account operator permission. It allocates from the configured range, skipping host listeners, Serve
configuration, reserved ports and app-owned ports. The backend journals each app’s exact route before writing it,
repairs missing live mappings and removes unclaimed matching routes while in operator mode. A stopped app keeps
its mapping until removed or pruned. Existing operator settings migrate to reserved ports without changing Serve;
explicit Off and Address template choices and publishing policy are preserved. Saving advanced mode again is an
explicit opt-in. The owner’s app setup commands also clean up matching legacy app routes. Until then, old copied
operator URLs may still resolve even if Kemiri no longer shows them.

Each version-1 `project.json` holds optional app records, approval and the app activity log. Reads normalize absent
fields; an older release can still read the project. Serve records are stored as mode `off` with optional Serve
fields so an older release can read the row without advertising a link. Before rolling back, the owner can run
`kemiri tailscale disable --apps` to remove app Serve routes. Publishing, approval and
unpublishing record the app, task and publisher, and who made the change. Unpublish only removes the link when
Kemiri did not start the process. Reserved mode closes the local proxy; operator mode revokes copied addresses by removing matching Serve routes. A task that closes or archives loses its publications. For an app without a
task, forgetting its worker or archiving its thread does the same. An attached publication can outlast its worker.

On Linux, the backend samples `ss -ltnpH` on list requests and about every 30 seconds for registries and observed
projects. Listener and workspace probes run before taking the project document update lock. A stale scan does not
apply to rows added or changed while it was running. It never connects to a port to check liveness. If nothing listens on a published port, the app becomes
stopped and its link is disabled. If a listener returns within a day, the app becomes live again. Reserved mode can assign a new address if the previous port was reused. Stopped and unpublished records and old activity are pruned after one day. A stopped record is stored as
live plus an optional `stoppedAt` timestamp so rollback can still read the same version-1 record. Stage 1 does not
interpret that timestamp. An unavailable listener scan leaves the previous app state intact and shows a note in the list.

`app_start` runs a foreground command in the project or a workspace with the scrubbed child environment. It reserves
an app record before starting, waits up to 30 seconds for HTTP on the selected port, then uses the same publishing
policy and address selection. Terminals and apps share the user-scope probe. An app in a user scope survives backend
service restarts; the detached process-group fallback does not survive service cgroup cleanup. A private optional
record stores the command, working directory, log path and ownership (unit, PID, group and start time). Restart
checks the same identity and marks it stopped if the process is gone. It cleans up starts interrupted before publish.
Stop, task cleanup and pruning only signal a matching managed process; a recycled PID is not a match. An older
release can still read the version-1 row but cannot manage the process. Stop managed apps before rolling back if they
must not remain running. The app runner keeps stdout and stderr in two rolling files totaling at most 1 MiB; pruning
the app deletes them. Running apps on web and Android offers a bounded log tail through the owner-only `apps.log`
RPC and says whether Stop ends a process or only unpublishes a link.

Listening sockets on loopback or a wildcard bind can be suggested when `/proc/<pid>/cwd` belongs to the project,
its managed worker or thread checkout, or a linked Git or Jujutsu workspace. The backend excludes its own port,
privileged ports and ports already registered. It reads no process arguments and shows nothing if cwd is inaccessible.
Detected ports are never registered or exposed automatically. The owner can explicitly Publish a detected port with a
default name, or Ignore it until the socket disappears from a successful scan. Owner publication does not grant
agents approval; it uses the same address mode and network controls as other publications.

One generated Apps instruction line gives the bind and address facts on each run. The built-in `serve-apps` skill
holds practical details, and coordinator project facts include active app names, tasks, addresses and states. There
are no agent environment variables, technology detection or managed processes.
Project headers on web and Android open Running apps, with Open, Copy link, QR, Allow, Stop, Remove for stopped
apps and Publish and Ignore for detected ports. Chat publish cards resolve the latest app state from the registry
rather than opening historical tool output. The task view lists its apps beside its files. Web opens a new tab with
`noopener`; Android uses the system browser and shares the pairing QR renderer. App surfaces are gated on `apps`.

### Managed worker browsers (T248)

`agent-browser-pin.ts` carries native agent-browser **0.43.0**, upstream `vercel-labs/agent-browser`, with each npm
package name, tarball URL and sha512 SRI for Linux x64/arm64 glibc/musl and macOS x64/arm64. Refresh with
`bun scripts/pin-agent-browser.ts <version>` and review the generated diff as part of a Kemiri release. Runtime does
not resolve npm metadata or use Node/npm: it fetches the pinned native package directly, verifies the complete archive's
sha512 **before** decompression, reads only the exact regular `package/bin/agent-browser` member in memory (never
extracting archive paths or links), then atomically renames a private staging directory. The executable is mode 0755.
At startup the backend checks the executable bit and the version/platform/integrity/binary-sha256 marker in
`install.json` for the current pin. If verification fails, the first worker that needs the CLI can repair or install
it. Missing or corrupt copies are removed before downloading; a successful verified binary path is cached for that
process. Successful install removes other version/staging directories. The installation is
`<data>/tools/agent-browser/<version>-<platform>/agent-browser`. `WorkerBrowserService.ensureReady()` performs any
remaining discovery/install/verification outside durable transactions: both
`worker_spawn.execute` and scheduled firing await it before opening their creation commit. Concurrent callers share
one in-flight readiness promise; success is cached for the process and failures retry on a later pre-commit call.
Inside the commit, `prepare()` accepts only that settled binary/browser result (or its plain unavailable reason), never
fetching, hashing the executable, probing Chromium or awaiting startup cleanup. It only makes small local directory,
launcher and index writes. A stable coordinator/spawn-call key serializes and reuses the same directory across commit
retries, even if a retried transaction allocates a different conversation ID; the index is rebound instead of leaving
extra `kab-` directories. Failed downloads/checksums/unsupported platforms are logged, leave no runnable candidate, and retry only at a later
worker spawn, never every prompt. A Kemiri update with a different pin therefore installs that pin at the next spawn;
no extra self-update channel is involved. A durable worker resumed after a backend restart verifies/ensures the
current pin through the same process-cached readiness result at its first request boundary, outside a durable commit,
rewriting its existing launcher without changing persisted instructions
or restrictions. A failed resume disables that launcher with a plain stderr reason rather than running an obsolete pin;
it does not retry on every model step. Linux libc detection uses the runtime report's glibc version.

Browser discovery happens before any download: `KEMIRI_BROWSER_EXECUTABLE` first, otherwise the child PATH's
`chromium`, `chromium-browser`, `google-chrome`, `google-chrome-stable`, `chrome`, then common macOS app bundles.
An explicit missing executable does not silently fall back. Without a browser, no install is attempted and the persisted
worker instructions say `Browser unavailable: no Chromium or Chrome found; install one or set KEMIRI_BROWSER_EXECUTABLE.`
`KEMIRI_AGENT_BROWSER_COMMAND` is an explicit executable path/command override that skips the managed CLI install,
but keeps worker isolation, browser discovery and restrictions. `KEMIRI_BROWSER_ALLOWED_DOMAINS` can widen the default
`localhost,127.0.0.1,[::1],::1`; an empty setting uses the default. These are private server settings, scrubbed from
normal tool environments with the other KEMIRI/AIKI settings. They are not project/browser-profile settings.

Every worker creation (main, background thread or schedule; shared or jj-isolated) gets a distinct mode-0700
`<tmp>/kab-<random>/` with `home/`, `s/` sockets, `tmp/` Chromium scratch profiles, `proof/` and a mode-0700
`agent-browser` shell launcher. The short temp path avoids putting Unix sockets under deep backend/workspace paths.
The launcher exports HOME, TMPDIR, AGENT_BROWSER_SESSION, AGENT_BROWSER_SOCKET_DIR, AGENT_BROWSER_EXECUTABLE_PATH,
AGENT_BROWSER_NO_VERSION_CHECK=1, AGENT_BROWSER_ALLOWED_DOMAINS and BROWSER_PROOF_DIR, then execs the pinned native
binary. It works across independent shell tool calls without relying on inherited shell functions or exports.
No real profile, browser attachment or auto-connect is used. Proof is outside the backend data directory under the
system temp directory, so existing `artifact_save` source rules accept it without adding a secret-bearing source root.
The coding environment factory is shared and keyed by cwd, not worker conversation; it is deliberately not given a
worker PATH/HOME override (shared workers have identical cwd). Workers instead use the absolute launcher named in
instructions as `ab`, and the named proof folder. The short environment paragraph names launcher, session, proof,
allowlist, no real profile/auto-connect, and automatic close/proof retention. It is rendered once at creation and
persisted with the other instructions; it does not flap or retry setup during later prompts. Before delivering a
worker's answer, its durable reporter may send one proof reminder (T249): select files with `artifact_save` or explain
why they are not worth keeping. This is advisory, never auto-save; see **Unsaved worker proof** under Artifacts.

A private `<data>/tools/browser-workers/<hash(project,conversation)>.json` index survives restarts. Run-end hooks
start cleanup without awaiting it in report delivery; the next request waits for any outstanding cleanup so an old
close cannot race a new browser run. Failures, explicit stop and forget also request cleanup. Forget removes the entire
browser directory and index; normal report/stop/startup keeps proof and launcher for later use. Startup sweeps indexed
crash leftovers before schedules/listening; orderly shutdown sweeps too. Cleanup errors are logged, never delivered as
worker/report errors; graceful `close` has 1.5 seconds and each cleanup has a six-second budget (on timeout retain the
directory/index for retry). Cleanup removes Chromium scratch files, not proof.

Ownership is not a broad executable-name match. Before close, enumerate processes: Linux `/proc` provides inherited
HOME/socket environment and start ticks; macOS `ps eww` provides environment, parent and start time. Exact private
HOME+socket identifies the daemon/session; exact `--user-data-dir` under the worker's TMPDIR identifies orphaned
Chromium too. Read the session pid file but trust its PID only when ownership also matches; capture its descendants
and other verified browser roots before graceful close. Re-scan afterwards, then SIGTERM/SIGKILL only captured session processes whose start identity
still matches, guarding PID reuse. Unrelated sessions/processes are left alone. This is lifecycle hygiene under the
backend account, not a security boundary against an agent deliberately changing process environment/state.
Proof is kept until forget (or host temp-directory eviction). A private `saved-proof.json` beside the proof folder
records saved source real paths, independently of artifact retention/deletion. It is atomically replaced through a
per-worker write queue after successful `artifact_save` calls (including batch entries, versions and replay). The
worker's browser index and these receipts survive backend restarts; forget removes them with the browser directory.

HTML previews on web (dialog and new tab) and Android prepend theme defaults with zero-specificity selectors, matching
`--tone-*` colours, type, spacing and radius tokens. The document's `data-theme` follows the app's light/dark choice;
changes reload an open preview (interactive page state resets). Author styles still win. Print controls (in the full-space viewer's actions menu) and
print CSS are supplied without granting an app origin: web never grants `allow-same-origin`, Android never adds a bridge.
Android maps `window.print()` to a gesture-checked internal navigation handled by native PrintManager.
Q188 permits `allow-modals` in both web artifact frames, so the visible Print button can open the browser's print dialog.

The per-project **Block artifact pages from sending data** switch defaults off. Restored previews fail closed until
their project's summary arrives, so an enabled policy never has a brief unprotected first load; a known older project
without this field defaults off. On, a first-in-head meta CSP allows
inline scripts/styles and cdnjs, HTTPS/data/blob images and media, cdnjs/data fonts, but denies fetch/XHR/WebSocket and
form submission. This reduces outgoing channels, not all exfiltration: allowed image/media/CDN requests and explicit
external navigation can still send data. It is not a promise of an offline page. Google Fonts only work with the switch
off; self-contained files need no network. A later page policy cannot loosen the injected policy. Opaque-origin
isolation remains the primary boundary, whether CSP is on or off. The pinned library list lives with the skill.

## Artifact versions (T166 / D74)

Identity is the stable artifact ID within a project. Without `artifactId`, a save looks up the case-sensitive
sanitized basename and scope: the home task, or the original conversation (thread ID + worker ID) for a taskless
artifact. Later tasks may also match; see the artifact library below. Titles and source directories are not lookup keys.
Re-saving appends a snapshot of bytes and metadata, including saver thread/worker and saved time (`createdAt`),
and replaces the card under its stable artifact ID.
`artifacts.list` includes retained version metadata; optional `artifactId` finds one outside the recent-list window.
`artifactId~version` addresses a snapshot with the existing signed URL API. A bare ID follows latest, including board references. URL minting pins even latest to a version so an already
issued capability cannot change content. HMAC binds the full version address; all existing auth and sandbox rules stay.

Legacy index rows read as version 1 without writes or byte moves. Only the next save extends their metadata. Existing
same-name cards are not merged retroactively (no lost IDs or history). Version 1 retains its original file location;
new snapshots use `<artifactId>.versions/<number>/<name>` (a sibling cannot collide with any legacy filename).
A project write queue serializes copy/index publication; replay receipts keep a durable tool rerun from creating
another version. Batch `artifact_save` calls use one memoized receipt per input index, so each file versions independently;
single-`path` calls retain the original `artifactId` memo key for in-flight replay compatibility. Keep the most recent 20 snapshots
(`ARTIFACT_VERSION_LIMIT`), or 60 when living, with monotonic numbers even after pruning. Publish the index before pruning old bytes;
a crash can leave extra bytes but never references missing bytes. Deleting the artifact deletes all versions.
Web and Android artifact dialogs and full-screen media viewers select retained metadata and fetch its version address;
cards show the total saves. Old servers still show a single snapshot without controls. Editing tags targets latest,
not an older snapshot. Bare-ID web preview leases refresh on the version push; Android poster and image-cache keys
include the version so a new card thumbnail cannot reuse old pixels.

### Web read-only code view (T379)

The viewer uses the existing artifact URL request and tool-card bodies without a dedicated server capability. There are
no new requests or write paths. Compare versions lives with the artifact viewer’s version controls and requires the
existing `artifact-versions` feature and two retained text versions. The library’s before/after image slider is unchanged.
The browser loads CodeMirror only when showing source, opening a full tool-card view, or comparing retained text versions. The production build checks static
imports for editor modules, including shared chunks. Language support is a fixed set of first-party and legacy modes,
plus Svelte and Nix. Shiki stays on chat blocks and small edit-card diffs; jsdiff adds bounded word-level marks.
If a row pair exceeds jsdiff's 8 ms time budget, it keeps the line-level marks without word-level marks.
The word-range test fixes jsdiff's clock so it checks offsets independently of that time budget.

Artifact Source and text retain the existing preview limits. CodeMirror and each comparison side are also capped at
1 MiB and 20,000 lines; the app falls back to plain previews above those limits. Compare pins both signed reads to
retained snapshots. It uses bounded merge scanning (500 steps, 100 ms timeout) and labels approximate comparisons.
Phones show unified changes. Artifact Source review reads selections from the editor document, not from visible DOM lines.
It translates normalized line endings back to the original UTF-16 offset for existing `s:` anchors. Review messages are
unchanged. HTML Page keeps its sandbox.

CodeMirror uses the Catppuccin token palette over white in light mode and the app's dark tone background in dark mode.
The same deterministic contrast pass applies to Shiki's custom Latte syntax theme. Keep hue and saturation fixed, lower
HSL lightness by one percentage point per step, and stop at the first rounded sRGB hex that reaches 4.5:1 against white.
Changed Latte syntax colours (original → adjusted):

- Sky `#04a5e5` → `#037dae`, teal `#179299` → `#148187`, sapphire `#209fb5` → `#1a8192`.
- Green `#40a02b` → `#358423`, lavender `#7287fd` → `#4a65fc`, overlay 1 `#8c8fa1` → `#70748a`, overlay 0 `#7c7f93` → `#717489`.
- Rosewater `#dc8a78` → `#c94f34`, flamingo `#dd7878` → `#d04343`, yellow `#df8e1d` → `#a46915`.
- Maroon `#e64553` → `#e22a3a`, pink `#ea76cb` → `#d421a4`, peach `#fe640b` → `#cb4b01`.


Re-saving answers `Saved version 3 of report.html`.

## Artifact library and living artifacts (T371)

The `artifact-library` hello feature adds a backend-wide library and a trail for each artifact. `artifact_save`
with `artifactId` and exactly one file appends to that project-local identity from any task or chat, even if the
filename changes. The home `taskId` stays fixed (including null). A save for a different task records
`madeForTaskId` on its version, and the artifact keeps all such `laterTaskIds` in first-use order, even after
pruning. An implicit save from a later task matches the latest basename; a home-task match wins. Task Files lists
include both home and later tasks. Task live activity credits the task that saved the file. When continuing by ID,
omitted title, note and tags carry forward, and the version name always comes from the new file.

The owner can set `living` and/or replace `tags` with `artifacts.update`. The living mark keeps its first `since`
while on, raises retention from 20 to 60, and is not copied onto snapshots. Turning it off trims history on the next
save, not on update. An empty update is `bad_request`. Updates push `artifacts.changed` without moving the save time.

`artifacts.library` returns the latest artifact rows plus retained version metadata across this backend, including
archived projects. It includes project names and archive state and facts for home and later tasks that still exist
(status, archive state, settlement time and report summary). Rows sort by latest save, newest first; filter with
`projectIds` and page with a strict `before` timestamp (default 300 rows, with ties kept together at the boundary).
`artifacts.trail` ignores a version suffix and returns the root row, home and later task folders with their decisions,
and feedback from any task mentioning the artifact. Comments run oldest first and retain their referenced version,
state and note. Neither request starts project agents. Catalogue pages use the current Harness snapshot for an
open project. Closed-project facts and comment trails use read-only SQLite on a worker, not the HTTP thread.

For feedback about an artifact whose task is done, the coordinator answers plain questions in chat without a task.
For a change it adds a small follow-up with `foundWhile` pointing to the original task and has its worker save the
revision by `artifactId`, then says in chat what changed. An explicit request to reopen or only answer takes priority.

### Project Artifacts tab (T423)

The project header opens Artifacts beside Tasks and Info (More actions on narrow screens). The tab is scoped to the
project, not to a coordinator, job or worker. It lists pinned HTML first, then other HTML, both newest save first.
Other files start folded and can be filtered by kind. Search covers titles, filenames, notes, tags and home tasks.
The row shows the home task, total saves and last save time. The cached board supplies task titles when available;
if a task is no longer in that cache, the row still names its ID. Opening a row uses the existing versioned viewer
and its Continue in chat action. The global Vitrine remains a separate way to browse across projects.

The `project-artifacts` capability adds `catalogue: true` to `artifacts.list`: one project's latest rows, including
older pins, without embedded snapshots. The panel requests it on open and reconnect. `artifacts.changed` applies
one upsert or deletion live, including changes that arrive during a read. Board pushes update task titles from the
cached board, not the catalogue. The viewer reads the history for its one artifact only.

`artifacts.update { pinned }` pins the stable HTML identity in the project's artifact index. The tab, viewer and chat
save card can all change that one flag, and other clients see it in `artifacts.changed`. Pinning neither changes the
save time nor sets Keep alive. Keep alive remains a separate 60-version option for any kind. A pin marks an HTML
page the owner intends to return to and protects every retained and subsequent version from automatic pruning.
There is no need to remember a second switch while iterating. Unpinning leaves the living mark and the existing
versions alone. On the next save, normal retention applies again. A pin cannot restore versions already pruned,
and it does not block explicit deletion. A pinned page must be unpinned before it can be replaced by a non-page.

### Web library and Studio

`/artifacts` merges all connected backends (D121). Keys include backend and project so an artifact or task ID on
one backend never collides with another. The sidebar only shows a catalogue count while Artifacts is open. A backend
without `artifact-library` contributes up to 500 files per project and task facts from any readable board, including
archived work. Entering Artifacts or reconnecting there loads the catalogue. Artifact pushes (`artifacts.changed`) apply incrementally
without re-paging the full catalogue; missing task or archived-project metadata is hydrated on demand with a single
targeted `artifacts.trail` or single-project `artifacts.library` (`limit: 1`) read (or one project's board on legacy
backends). Pushes arriving while initial pagination is in flight are replayed onto the loaded snapshot without restarting
pagination. Board pushes do not reload it. At most one full load is in flight per backend; leaving Artifacts cancels
queued refreshes and stops pagination when the current response returns. The old backend still has a Studio, without Keep
alive or the server comment trail.

Vitrine's task, kind, time, before-and-after and living lenses share project, tag and search filters. A done task
keeps its shelf. Matched before pictures come before their after pictures. The compare lens uses the task gallery's
image matching and wipe control, and titles pairs by their subject. Shelves look like objects
rather than file rows, and rearrange with FLIP unless motion is reduced. On narrow screens shelves scroll sideways.
HTML thumbnails use the same stored WebP snapshots as project and task lists.

Studio keeps the shelves mounted so closing it preserves the browsing position and filters. The existing artifact
viewers still offer review on text and pages. An immutable version filmstrip marks the boundary at task settlement
and labels versions made for a later task. The trail shows comment text without its artifact reference line or review
header. The owner can
switch Keep alive on or off in the header.

#### Discuss (T374 / D122)

Discuss opens the artifact's project main chat from shelves and viewers. Dragging an artifact card to the composer
uses the same path. The chat says when it switches projects. Discuss extends the existing review draft append event and
sync: the draft's plain text starts with `Discuss "<title>"` and `(artifact <id>~<version>, <file>)`, followed by the
message. The composer hides those two lines behind a version chip. Old clients can still edit and send the draft as text.
The task-folder checkbox changes the draft's `taskId`; it starts checked when the artifact has a home task. The artifact
trail supplies the home task, decision count, and count of earlier comments.

A sent Discuss about settled work offers two confirmed owner actions. Reopen moves the home task to In progress and
attaches it to the instruction to continue there. Only answer sends its instruction without a task. Both drop the newest
coordinator follow-up created after the message, if it exists. Status writes use the board's current revisions and the
same owner moves as Tasks. The server's existing artifact-reference prompt and feedback indexing need no change.

### Android library and Studio

Artifacts in the projects drawer opens the library across saved backends. It pages `artifacts.library` where
available, or reads the artifact list and board for each project on older backends. Artifact changes and reconnects
refresh the library. Projects, tasks and versions remain scoped to their backend. Project and tag filters and search
apply to every lens. Task shelves stay after completion. Horizontal shelves move visible objects on lens changes,
use the capped page thumbnails, and keep the living ring still when Android animations are off.

Studio opens on the same back stack. Back and its toolbar arrow return to the library with its filters and scroll
position. The existing artifact viewers and review controls sit above the filmstrip, task context and history.
Version markers show saves before and after task completion. The trail supplies task decisions and addressed notes.
The owner can switch Keep alive on or off on supported backends.

Android Discuss opens the project’s main chat from a shelf’s actions menu, Studio, or an artifact viewer. Its
version chip hides the pinned header without changing the synced review-draft format. Removing the chip keeps the
text and clears its task. Bring its task folder uses the trail to show the task, decision count and earlier comment count.
Sent messages about settled work offer the same two confirmed actions as web. Android rereads the board before the
status writes, and retries the short instruction with the same admission ID without clearing the current draft.

## MCP preset catalogue and registered OAuth apps (T157 / D73)

Add server offers a searchable catalogue grouped by issue tracking, code, docs,
observability, cloud, databases, design and productivity, and browsers and testing.
Presets describe authentication, link vendor documentation and token/app creation,
and never connect or enable a project automatically. Command presets populate the
existing exact-command review, including environment-secret names. Read-only vendor
routes are preferred. Only documented, non-secret URL options are allowed; access
credentials never belong in a URL.

Registered OAuth apps use pi-mcp's `clientId` / `clientSecret` settings, not a
second OAuth implementation. Users register the exact displayed web-origin callback
`/mcp/oauth/callback`, then paste an app ID and optional secret. Both stay only in
backend MCP credentials; forms clear before sending and neither is returned in
catalogue responses. The callback and settings survive refresh/restart, while PKCE,
state, issuer, one-use completion and paired-session binding remain unchanged.
Local installs accept the two fixed loopback shell origins from T156; a vendor may
still require an HTTPS callback or administrator app approval. Unsupported vendor
OAuth discovery is not presented as a working integration.

Atlassian and GitHub explain that agents often work better with acli / gh. Their
button submits a plain setup request through the existing coordinator conversation
submission path, then opens that chat. Select a project on this backend if none is
selected; do not create a project, install software or sign in automatically.


## Installed self-update (T139 / D65)

Only a managed release started through the installed CLI's supervisor can self-update.
Source checkouts, `--ref` installs and deploy-watcher backends report a reason instead.
Any authenticated paired owner can start/cancel an update; the session ID and action
are logged, never its token. Clients confirm the exact from → to version and link
release notes. Restart anyway is offered only after the wait cap and requires a separate confirmation.

The existing installer gains stage-only mode: identical platform selection,
checksum verification and private Bun fallback, but no activation, launcher rewrite
or garbage collection. Backend-wide state is persisted separately from update
notices. After staging, acquire the deploy watcher's `ToolCallDrain` hold: new
model tool calls wait in pi-durable's `beforeTool` hook, before execution intent.
Only already executing calls delay the switch; conversations, workers, generation
and opening harnesses do not. Held calls resume after restart. Nested calls belong
to the already running outer call and are not held separately. With zero executing
calls the backend switches immediately. Cancel releases the hold without changing
the release. After `AIKI_UPDATE_WAIT_TIMEOUT_MS` (default 300000 / five minutes),
the waiting state shows command names and elapsed time plus Restart anyway and
Cancel. The cap never silently releases calls or forces a restart; a second
confirmation warns that running commands may be interrupted and unsafe to retry.
New admission is blocked only during the final switch.
No URL, shell argument or service name comes from a client.

`kemiri start` is a persistent supervisor, both in a terminal and as the service's
main process. It owns its child, stops it before activation, starts the selected
release and probes the owner-only health socket for up to 30 seconds. Failed
activation/startup/health restores both the selected release and its original
rollback target from the journal, then starts the selected release again. Only a
healthy switch advances `previous` and collects older releases. A failed candidate
is never the rollback target, even on an installation without a prior release.
Outside a self-update switch, the
supervisor detects both exited and signal-killed children (`signalCode` as well
as `exitCode`) and probes `auth.sock` every 10 s with a 5 s timeout. Seven
consecutive missed probes trigger a restart, allowing at least a minute for a
busy server to recover. Dead or unresponsive children restart with exponential
backoff (1 s–30 s, resetting after a stable healthy run).

Before takeover, `kemiri start` requires the exact installed launcher, binary or
Bun lifecycle script with `start`. Linux checks the installation and child role
from `/proc` when inspecting argv. The `ps -ww` fallback matches the whole command.
Errors name the PID and lock without printing another process’s arguments.
An active self-update blocks takeover. Only after the full startup grace window
(`healthGraceMs`, default 30 s) does it replace a wedged supervisor. Even when the
old supervisor died on its own, the replacement claims `supervisor.pid` atomically
before stopping a verified orphan server. It yields without touching `server.pid` if `launchd` or `systemd`
respawns a new supervisor (whether already healthy or still starting); when the
existing server is healthy it still refuses as already running. `kemiri status`
also reports a missing supervisor even when its server still responds. systemd and launchd keep supervising the
same parent: no service-manager command or detached cgroup escape is needed.
The small supervisor remains resident until a full stop/start; later releases must
keep its transaction/health contract backward-compatible. `self-update-recovery.json`
is written atomically before activation. If `SIGINT` or `SIGTERM` arrives while an
update is stopping or health-checking its candidate, the supervisor exits cleanly
without rolling back, starting another server during shutdown, deleting the recovery
journal, or falsely publishing `failed`, and marks the journal to resume once on the
next start (passing a healthy candidate or rolling back a broken one); an abrupt kill
or a second consecutive interruption restores the previous release as `rolled_back`.
If shutdown arrives after a genuine candidate failure during rollback, the supervisor
finishes without starting a server and publishes `rolled_back` rather than `failed`.

On `SIGINT` or `SIGTERM`, the server closes its HTTP/WebSocket listener,
active client connections, and all periodic timers synchronously first so it
stops answering and stops starting new work immediately. Independent teardown
phases (`AgentApps`, notifications flush, release updates, terminals, folder
search, background sweeps and board maintenance) run concurrently rather than
serially so no single slow phase can starve later phases. Dependent chains
(`memoryMaintenance` → `memory.close`, `manager.closeAll` → `officialAgents`
and `mcp`, and `manager.closeAll` + `requestLogBackfill` → `requestLog.close`)
bound their predecessors inside the shared deadline
(`KEMIRI_SHUTDOWN_TIMEOUT_MS`, default 10 s) so resource-releasing steps always
run; if any phase still exceeds the deadline, forced teardown kills remaining
official-agent, MCP stdio, and terminal child processes, terminates active
board-storage worker threads, closes app forwarders and SQLite handles
(`memory`, `requestLog`, `auth`), releases `auth.sock`, and exits non-zero.
Clients reconnect normally and read the persisted outcome. Code rollback cannot
undo data migrations; release authors must retain backward-compatible storage.

Pilot.3 and older releases lack this supervisor/API and require one manual `kemiri update` while
stopped before one-click updates are available. Android updates the backend, not
its APK. Native macOS service behavior requires native rehearsal.

## Version in navigation (T155)

The desktop projects sidebar and phone drawer keep a quiet version link in the
footer toolbar beside Usage and Settings for the connected backend's identity
(T655). It opens Settings → About, where update notices remain available with
release notes, the exact manual `kemiri update` instructions and per-version
dismissal. The toolbar displays the short web or backend version (such as
`v0.1.0-pilot.8`); its title and accessible name keep the full identity. An
enabled, undismissed update changes the footer to the full
`Kemiri v… → v… available` announcement plus an accent dot; dismissal removes
that announcement, not the running version or About's details. Eligible installed backends also expose T139's Update now control here
and beside this navigation footer. The former chat update banner is removed on both clients to avoid a
duplicate notice. Existing Android updates also use notes/manual backend update
instructions; no APK installer path is introduced. The collapsed rail uses `v` with
the full label as its accessible name and tooltip. Both clients follow the open
project's backend; outside a project they prefer the first ready backend, then
the first configured one. A reconnect retains its last known identity.

Version precedence is installed release (`server.status.updates.installedVersion`),
release tag or short commit (`server.status.release`), then `dev` for a known
source checkout. Before status arrives, or on older backends without status,
hello's server version is the fallback. Installed metadata is the identity used
by `kemiri version`; packaged `release.name` is also used by standalone
`aiki --version`. Hello's package constant alone cannot identify a source deploy.
No answer means unknown, not the client's version presented as the backend's.

**Update controls stay quiet (T161).** The footer spot, About and the update dialogs use the app's shared `Button`
variant and size tokens instead of hand-made tall buttons. Only the one action that starts an update keeps the primary
emphasis (`Update now` in the footer spot and in About, `Confirm update` in the dialog); Cancel, Restart anyway,
Release notes and the About Dismiss are ghost/text controls at text or icon size. Restart anyway keeps its warning
colour and explains itself in a title; every icon-only control carries an `aria-label` and a tooltip. Nothing here is
`min-h-11` any more: the footer spot must not look like a form submit in the sidebar.
Web adds its bundled package version only
when it differs; Android uses the same backend text and keeps its own build in
About. Labels normalize a release's optional `v` prefix. About also shows the
backend identity for source checkouts; no protocol or polling change is needed.

## Chat file attachments (T140 / D66)

Chat accepts arbitrary files without unpacking archives. Uploads go to private,
per-conversation `attachments` directories beneath backend project data, never
into the project checkout. Each file is capped at 50 MiB; server-generated IDs
and sanitized, ID-prefixed basenames prevent traversal and collisions. Original
safe names stay in chip metadata. Downloads
use authenticated backend HTTP requests, force attachment disposition and disable
sniffing. `ChatFileStore.removeConversation` removes the entire conversation folder;
project-open reconciliation removes folders for absent durable conversations.
Kemiri currently archives conversations rather than deleting them; archives retain
files because their transcripts and download links still exist.

The additive `chat-files-v1` feature leaves protocol version 1 and existing image
blocks intact. New clients upload bytes over HTTP (not the 32 MiB WebSocket), then
submit opaque file IDs. The server resolves only files belonging to that
conversation and adds a short name/size/MIME/absolute-path line to ordinary message
text, so old clients and workers can read it too. Small UTF-8 text-like files
(under 100 KiB) are additionally fenced with their name. Binary and large files
remain path-only; archives stay zipped. PDF native input is capability-gated by
both pi-ai's content types/provider adapters and model modalities, not by model
name. Where the installed pi-ai cannot represent documents, PDFs use bounded text
extraction rather than invented provider blocks. `unpdf` 2.1.0 (MIT; bundled PDF.js
Apache-2.0) is pure JS with no required native dependencies. It is lazy-loaded on
first PDF use and remains embedded in Bun-compiled executables. Extraction walks
at most 200 pages and inlines at most 100 KiB UTF-8, with page count, truncation
notice and original tool path. Image-only, encrypted or malformed PDFs keep their
original path without extracted text; no OCR, rendering or archive expansion.
Installed pi-ai 1.10.0's `UserMessage.content` is text/image only and its
`MODEL_INPUT_MODALITIES` is `["text", "image"]`. Its Anthropic, OpenAI and Codex
adapters expose no document/file content block. Therefore **no current model gets
native PDFs**. Upstream would need document/file user-content types, catalog PDF
modality/limits and Anthropic Messages document / OpenAI Responses input_file
conversion (including the Codex adapter), plus replay/serialization support.

Web and Android main/background chat composers show removable name/size/type
chips before send and downloadable chips in history. Their pickers, web drop/paste
and Android share intents accept any MIME. Task-sheet reply pickers use the same
file upload path to main's conversation, carrying the task ID on submission.
Existing image behavior stays compatible. All uploaded content is untrusted
user input, never harness instructions. HTTP upload is `POST /attachments/<projectId>`
with raw bytes, Content-Type, `name` and optional `threadId` query parameters;
response metadata is versioned by the advertised capability. `fileIds` on submit
are resolved within that conversation only. The transcript's text suffix
`[aiki-files-v1]` carries JSON metadata lines followed by optional fenced text;
clients hide this suffix behind chips while old clients read it as ordinary text.
HTTP download is the metadata's backend-relative `/attachments/<project>/<conversation>/<id>`;
both operations require device authentication except in explicitly off mode.
Files omitted from a composer are retained until conversation cleanup, so another
queued message or client can still reference them. Raw binary files use HTTP,
not oversized WebSocket submissions. Only metadata enters Android saved state.

Legacy native images retain their existing transport; small inline file text also
travels in ordinary transcript updates.

### Private dictation HTTP contract

This is a backend service, not a chat action or a WebSocket protocol extension.
The browser and Android device each remember one optional speech computer by
normalized backend URL (not display name, project ID or a URL supplied by a
project). Settings → This device → Computers → Dictation selects it. Without
a choice the existing per-project route remains. The choice resolves only to a
configured client. Both capability and WAV use that client's own device sign-in,
independently of the project connection. Removal or failure disables the mic,
never fails over. Changing the client tears down the current recording. The
editable text stays in the project composer and follows normal draft sync.
Direct routing avoids audio on intermediate backends and peer credentials.

The selected backend accepts authenticated `POST /transcription/settings` with
the local engine JSON below, validates it with the startup parser, atomically
writes `<configDir>/transcription.json` (0600, actual resolved config directory)
and uses it immediately. Same bearer, origin checks and no-store as audio.
The setting applies to all devices using this engine. Existing files still load
at startup. See [local setup](OPERATIONS.md#private-dictation). Example:
`{"url":"http://127.0.0.1:8080/v1/audio/transcriptions","model":"local-whisper"}`.
Use one trusted local OpenAI-compatible engine (or a strictly local router),
configured not to retain audio or forward it off-host. Only plain HTTP on
127.0.0.1 is accepted. No cloud adapter, proxy, redirects, automatic downloads,
retries or CPU fallback. A CPU server can use the same setting. Kemiri cannot
verify the processing or retention policy inside an operator-provided engine.

**Starting a local engine.** Run the model and speech server separately on
the backend host, in the foreground or under a service supervisor. See the
[whisper.cpp example](OPERATIONS.md#run-whispercpp) for a CPU setup. For an
engine that only returns JSON and ignores language overrides, configure:

```json
{"url":"http://127.0.0.1:8080/v1/audio/transcriptions","model":"local-whisper","responseFormat":"json","autoOnly":true}
```

`autoOnly` advertises only `auto` and rejects overrides rather than silently
ignoring them. Check how the engine handles temporary multipart uploads.
Some servers spool larger uploads to disk; use memory-backed temporary storage.

All speech routes use the selected backend's device access bearer in required and optional
mode, exact browser origins and no-store responses. With `auth.mode` off they need no token,
like `/attachments/` (the origin check still applies). `GET /transcription` is the
settings and capability read. Hide the microphone unless `available` is true.
Disabled reasons: `not_configured`, `invalid_configuration`, `engine_offline`.
Configured settings expose `engine: {url, model, responseFormat, autoOnly, autoLanguages?, tidy, tidyProvider, tidyModel, tidySecondsPer100Words}`, `format`, `maxBytes` (4 MiB),
`maxSeconds` (120), `languages` and `timeoutMs` (120000). A TCP listener check
does not load or verify the model. After a failed upload the next discovery
also reports `lastError` (not found, failed or timed out) until success,
settings replacement or restart. This is a code, not engine output or audio.
Old servers may have no route.

**Android client.** The app offers every language code the backend lists in `languages` (named from the code with the
device's own language names, so `de` shows as German) and only checks that a code is `auto` or a two or three letter
language tag with optional subtags, so it is safe in the upload URL. The capability read and settings save have a 30 second
call limit (the upload keeps 150 seconds). A capability read that times out or loses the connection is retried
after 2 and 8 seconds, and again each time the screen resumes, so one slow moment does not hide the microphone for the
rest of the connection. An answer from the server, such as 404 or 401, is not retried. The engine form starts with
Tidy off, no cleanup model and the `verbose_json` format until the server's settings arrive, and leaves `tidyModel` out
of a save when it is empty so the server's own default applies.

`POST /transcription?requestId=<opaque-take-id>&language=auto` takes raw
`audio/wav` (canonical RIFF, 44-byte header, PCM signed 16-bit little-endian,
mono 16 kHz, no extra chunks). Clients normalize once before upload. The server
counts bytes and checks sample length rather than trusting a duration claim.
Each new take starts on `auto`, which omits the upstream language
field. The shipped default offers `auto` only (`autoOnly` defaults to true
unless `autoLanguages` is set). Optional `autoLanguages` sets two distinct
lowercase engine language codes (two or three letters) for the picker and the
Auto comparison. The picker is available only with such a pair. Choose a
language while recording. The selection applies to the first upload and any
explicit Retry of that recording. Retry does not open a language picker.
Saving other settings preserves this pair.

**Neutral defaults and older files.** A new engine has `tidy` off, an empty
`tidyModel` (required only while `tidy` is on), `verbose_json` and no language pair.
The web form starts blank with placeholders, so no URL or model is preset.
The built-in cleanup prompt is language-neutral: it keeps the speaker's
language, or a mix of languages, and never translates.
A `transcription.json` with neither `autoOnly` nor `autoLanguages` was written
before these defaults, when an unset value meant cleanup on, `gemma4-e4b` and a
`ro`/`en` pair. At startup the server writes those old values into such a file
once, leaving every value already in it unchanged, so an upgrade keeps behaviour.
A new hand-written file should set `autoOnly` (or `autoLanguages`) and `tidy`.

For verbose engines supporting overrides, compare a weak Auto transcript
(token-weighted mean segment `avg_logprob` below −0.18) with one forced
decode in the other language. Recognize codes and English language names.
Speech detected outside the configured pair, or with no pair, keeps the first
decode: nothing is forced to the first configured language. Keep the original
unless the alternate has text and improves by more than 0.04. These are heuristic cutoffs, not language probabilities.
Missing labels or scores, JSON and auto-only engines skip the comparison.
Both decodes share the original cancellation and timeout. A failed comparison
otherwise keeps the first result. Never retry a failed initial decode.

Only the WAV file, configured model, `response_format` (`verbose_json` by default,
or `json` via `responseFormat`) and optional
language go to the engine. A disconnect or timeout aborts the upstream request.
Request-scoped memory only: no temp files, attachment records or transcript writes.

**Dictation cleanup.** `tidy` defaults to false (see neutral defaults above).
When on, an empty `tidyProvider` means a local OpenAI-compatible chat call
on the speech engine's exact loopback origin at `/v1/chat/completions`, with
the `tidyModel` the operator names (no default). This also supports local models that
are not registered with Kemiri. A standalone speech engine can reject that
route without disabling dictation. Never auto-select a cloud provider from
available credentials. An explicit provider and model ID select that speech
computer's ordinary non-worker-only model catalog and account. The edit prompt
is language-neutral (one language or mixed) and contains the quoted transcript, not the recording, draft, tools or project context.
No cross-provider fallback. Local HTTP shares transcription's direct connection,
response limit and redirect policy. The provider path uses a fresh model session.

On web and Android the speech computer's **Cleanup seconds per 100 words**
sets `tidySecondsPer100Words` (integer 1–10, default 4). Allow 2 seconds for
startup plus the proportional allowance per whitespace-delimited word, capped
at 30 seconds and the remaining upload deadline (300 words get 14 seconds by
default). Provider output budgets grow from 512 tokens with character count,
up to the model's limit, so longer edits need not truncate at 512 tokens.
When cleanup starts the server flushes `X-Kemiri-Tidying: 1` with leading JSON
whitespace. Both clients show **Tidying…** while awaiting the same JSON body.
Abort,
error, incomplete output, changed digits or negations, and substantial rewrites
keep the raw transcript. These checks are heuristics, not semantic verification.
Never send automatically. On a changed edit both clients expose **Show original**
for the latest insertion while the draft remains open. This read-only comparison
avoids reverting subsequent typing. Clearing the draft, inserting another take or
leaving the composer drops the comparison. Only draft text follows normal sync.

Success returns `{requestId, text, original?, language, durationMs, elapsedMs}`.
`original` is the unedited transcript, included only when cleanup changed `text`. Language is
the engine's label or null if absent. Elapsed time includes upload handling.
Clients map each fresh ID (1–128 ASCII letters, digits, `_` or `-`) to the
original backend, draft, revision and selection. Offer text for editing, never
send it automatically. Errors return `{error:{code}}` (including 413 for limits,
502 for engine failure and 504 for timeout). Keep the failed take in client
memory for explicit Retry or Discard.

**Web composer.** Chat and task replies probe discovery on connection. When
available, **Dictate message** requests microphone access in a secure context.
MediaRecorder collects a take in memory. The recording row shows elapsed time,
**Stop**, **Discard**, and a spoken language selector only for engines with
overrides. Stop (also automatic just before the limit) releases the microphone.
OfflineAudioContext decodes and resamples, then the client mixes down channels
and writes PCM WAV. Only then does the authenticated upload begin.

Each attempt gets a fresh ID. The keyed composer aborts and drops audio on
teardown, page hide or Discard. If the draft changed during capture or upload,
**Insert** requires confirmation at the current cursor. Otherwise the transcript
replaces the original selection in the editable draft. Only ordinary Send
submits it. Retry reuses the recording in memory; leaving the chat loses it.

Name: Kemiri (command and fresh data directory: `kemiri`; legacy aliases remain supported).

**Android composer.** Chat and task replies share **Dictate message**, shown
only after a successful authenticated capability probe. The microphone action
requests `RECORD_AUDIO` at runtime. While the app is resumed, AudioRecord
captures mono 16 kHz PCM16 on an IO coroutine. A recording row shows elapsed
time, supported language choices, Discard and Stop. Pausing, a call, system
silencing or screen-off interrupts capture without submitting a partial take.
Stop or the duration limit releases the microphone and wraps only captured
samples in WAV. An asynchronous device-authenticated HTTP call checks the
returned take ID, with no redirects or automatic connection retries.

The controller belongs to one backend and text field. Disposing it cancels
work. No audio enters files, attachment storage, saved state or synced drafts.
Retry reuses in-memory audio with a fresh ID. Success edits the original
selection, or offers Insert at the current cursor if the draft changed.
Only the regular Send action submits text.

## Pilot release identity and notices

Pilot.9 uses `0.1.0-pilot.9` for the four workspace packages, protocol greeting
and default Android version name (code 1000009). The installed CLI reads the
selected installation version. The standalone probe reads the release tag
embedded by the builder. Both report `Kemiri v0.1.0-pilot.9` for this release.
The website bootstrap, download links and installation guides pin the verified
public pilot.9 release separately from the tagged source tree.

agent-browser 0.43.0 is Apache-2.0, downloaded at runtime from its pinned npm native packages, not redistributed
inside Kemiri source/binary/Android release assets. The existing bundled third-party notices therefore need no new
redistribution entry for it. The managed-browser design above records its upstream, licence, pin and fetch boundary;
review notices again if a future release bundles the executable or archive instead.

Release CI has an explicit `check-public.ts --public-ci` mode: generic source checks
and mandatory Gitleaks still run; only the unavailable private-term scan is skipped.
Local/default checks remain fail-closed without the ignored private denylist, and the
owner must run them on the exact proposed public refs before a tag push. Tag automation
stages a draft, not a public release, so the owner can attach/review local signed assets.
No signing key or password is stored in the repository or GitHub. Release CI installs
hash-pinned jj before root tests: workspace/schedule/storage integration tests require
the real tool, not an optional skip. Toolchain versions are reported. Deploy fixture
ordering uses a shared request/restart trace rather than comparing external date
output with JavaScript wall-clock values; production deployment behavior is unchanged.
See `docs/research/pilot-release-ci.md` for runner failure evidence and reproduction.
The same read-only checks job runs for manual dispatches and the temporary release-
check branch; only successful push-tag events enter the separate write-permission
release/draft job. CI pins and hashes the dedicated CFT headless shell, not the
runner's rolling desktop Chromium. Browser tests share bounded process-group
ownership, concurrent output collection and explicit CI sandbox/resource settings;
real DOMPurify coverage remains required. See that research note for the pin and
local developer override.

The neutral Android signing script uses an empty external properties file, `env -i`
and explicit public build overrides; package ID is `io.github.mitzacoder.aiki` and
Firebase/relay/backend suggestions are empty. Version inputs are `kemiri.version`, then
`AIKI_RELEASE_VERSION`, then the CI tag. Android names omit `v`; numeric codes allocate
major/minor/patch slots and order pilot N below stable (formula in Android README).
Dev builds default to `0.0.0-dev` / 1. Keep package, signing certificate and storage
prefixes stable across upgrades. Local owner signing, backup and manual APK attachment
are the pilot path; no deployment or main move is part of releasing.

Android Settings has an offline About and licences section. Explicit LGPL-2.1 Sora
0.24.6 notices/source/relinking instructions and bundled font/Termux notices supplement
the Google OSS plugin's generated release dependency catalogue. A separate notices-and-
source asset includes pinned upstream source and the matching Aiki commit snapshot.
Java/AAR inputs become combined DEX; an already signed APK cannot simply load a replaced
JAR. The documented rebuild path permits modified-library debugging, with a separately
signed/identified APK. These are technical materials, not legal certification; the
publisher still reviews the final distribution. See `docs/RELEASE.md`.

## Standalone executable builds

`build-binary.ts` compiles a clean neutral source/web release with pinned Bun 1.4.4. A single
`packaged-resources.ts` boundary is replaced at build time: exact web URL/file imports, explicit
bundled worker files, QuickJS/Photon WASM and release metadata. Dependencies are not rewritten.
Static assets stay inside Bun's executable filesystem, with no extraction/cache race. Codemode
keeps upstream's off-thread timeout/cancellation; Photon uses serialized disposable image workers,
not the spike's blocking host-thread fallback. Binary entry registration covers variable OAuth
and Bedrock loaders; source installs keep their published dependency layout.

The binary's standalone CLI starts the same server/private-settings dispatcher and provides
owner-socket status/health, auth/pair, version and print-config. Static SPA serving reuses the
installed server's fixed loopback host/origin, path, MIME and cache rules. Implicit Bun dotenv,
bunfig, tsconfig and package autoloading is disabled; explicit Aiki server.env loading is retained.
Fresh state still requires device sign-in. Generic release metadata never discovers a deploy root.
Embedded version metadata alone does not mark a standalone run as installed: release-update checks
remain off until explicitly enabled or supplied an installed-release identity.

Native standard-runner CI builds Linux x64 baseline, Linux arm64 and macOS arm64, runs isolated
no-Bun-on-PATH production/faux acceptance and generates checksums. The existing tag-only draft
job rechecks/downloads these beside its source/installer assets; no auto-publication is added.
Canonical `kemiri-TAG-PLATFORM` binaries print `Kemiri TAG`. Explicit `--legacy-version-probe` builds
`aiki-TAG-PLATFORM` binaries printing exactly `Aiki TAG` for pilot.3’s old installer. Both expose
`--kemiri-version`; installed wrappers use it for user version requests and fall back for old releases.
Source assets are published under both names, with identical `aiki/` top-level layout. All assets get
independent checksum entries. Activation creates both launchers even when invoked by the old installer,
honors recorded launchers and refuses unrelated files before switching links. Existing `.service-path`
selects the service; update does not rename or duplicate it.

Binary releases also embed the shared installed CLI and installer script. The installed launcher selects the
current release's executable, or its source CLI with private Bun; bare standalone runs still have no installation
identity. Binary updates unpack only the installer script into an owned 0700 temporary directory for the host
shell, then remove it. Host tools remain external. See [build measurements and limits](research/single-binary-build.md).


## Installed-release update notices

The installed CLI passes its recorded version/channel in the private settings snapshot; `--ref` and source/deploy
entry points do not. Installation metadata remembers pilot/stable, inferred from the first tag for old installs;
`kemiri update --channel` changes it only after successful activation. Explicit `--version` wins; rollback swaps code
without changing channel or data. Both CLI selection and notices use SemVer ordering, including numeric prereleases.
The CLI queries the public releases list then uses the existing checksum-verifying installer, with no auto-restart.

`release-updates.json` in backend data holds the opt-in/out, per-version dismissal, ETag, channel candidates and
next-check budget. Default checks require an installed release; an explicit About switch enables source checkouts.
A 60-second startup delay and persisted 24-hour request floor include errors/restarts. Conditional unauthenticated
GitHub requests have a 15-second timeout, no retries/pagination; 403/429 extend the floor with Retry-After/reset.
Offline/invalid responses keep the last cache quietly. Corrupt settings fail closed without stopping the backend.
`release-updates` advertises `server.updates.set`; optional `server.status.updates` has `schemaVersion: 1`, so old
clients keep working. Settings/dismissal are backend-wide, across projects and devices. Web/Android About retain
the row after dismissal; the navigation version footer announces undismissed updates (T155), replacing the original
chat banner. Notices alone never download or install; an owner-confirmed self-update
uses the separate T139 transaction above.

## Local installer and first run

The public installer prefers a versioned executable for Linux glibc x64/arm64 and macOS arm64. It validates
both the exact-name `.sha256` sidecar and `SHA256SUMS` entry before chmod/execution. Only a missing asset (404),
an unsupported binary platform, or explicit `--runtime bun` chooses the source/web archive and private,
checksum-pinned Bun runtime; network or checksum errors fail closed. Source/ref/local-archive installs retain
that Bun path. macOS x64 and Linux musl use pinned Bun; Windows uses WSL. Release CI includes the aggregate
manifest alongside the existing checksums and still creates drafts only. `~/.local/bin/kemiri` and its
`aiki` alias select the same immutable release under `${XDG_DATA_HOME:-~/.local/share}/kemiri`
for fresh installs, with separate `data/` and XDG config. Legacy recorded/default roots are retained. `--dir` puts configuration there too,
for isolated installs. The installer normalizes repeated and trailing separators
before checking the root and writing metadata. Both activation paths compare
release paths under the physical `releases` directory so symlinked parents are safe.
Updating prepares dependencies before switching `current`; `previous` retains one rollback
candidate. Manual CLI updating/rollback never restarts a running process or reverses storage migrations: stop first and
back up before upgrades. Uninstall removes update state and stale installer staging
directories but preserves data/config unless explicitly purged. The owner's `deploy/` remains
independent; no installer action uses its units, roots or watcher.

Both runtime types use T137's `.aiki-install.json` version/channel, explicit data/config targeting and installed
private settings. When started directly without `KEMIRI_DATA_DIR`, the launcher and server check the installation
record (`.kemiri-install.json` or legacy `.aiki-install.json`, from `KEMIRI_INSTALL_DIR`, an enclosing install
binary path, or `${XDG_DATA_HOME:-~/.local/share}/{kemiri,aiki}` under the same canonical/legacy compatibility
and ambiguity rules; never auto-discovered under `KEMIRI_CHILD_PROCESS=1`) before falling back to bare default
directories, and log the resolved data folder and its source at startup. Direct binary
`auth`, `pair` and `tailscale` commands use the same recorded data/config paths.
Executable presence selects runtime, not identity. Explicit same-tag runtime changes use
`TAG-bun`/`TAG-binary` release directories, with an optional directory name in that same metadata; normal releases
keep the legacy version-only layout. Each current/previous link, metadata file and launcher is replaced
atomically; they are not one filesystem transaction.
A retained binary lifecycle driver activates historical Bun releases so their older CLIs cannot strand rollback
behind a Bun-only launcher. Rollback preserves channel and mutable data, including across runtime types.

The installed CLI and standalone binary opt into `AIKI_WEB_DIR`. The server then serves the static SPA after API routes, with
GET/HEAD, safe path resolution, no-store HTML/service-worker responses and immutable hashed assets. Its fixed
loopback origins are accepted for WebSockets; no reflected Host/Origin allow-list. `/aiki-local.json` advertises
same-origin discovery; hosted builds without this endpoint retain their existing multi-backend setup. Fresh local
installs bind loopback only and retain required device authentication. The public shell and discovery do not grant
API access. `kemiri pair` delegates `pair --local` to the existing owner-only socket, printing its ten-minute one-time
URL and the code already included in that URL. Existing `/pair` confirmation signs this browser in; no auth protocol,
mode downgrade, automatic grant issuance or remote exposure is added. Pairing output is sensitive, never a server log.

Before authentication, local Welcome explains `kemiri pair`; provider/project data is not requested or displayed.
After pairing, a fresh local backend with no provider/project shows Welcome, reusing account settings and the folder picker.
Credentials stay on the backend and providers remain direct pi-ai integrations; paid API keys are a clear option,
and subscription sign-in remains subject to the provider's terms. After adding a folder, existing project settings
choose the coordinator model. Generic release builds never include personal backend suggestions or local config.

The installed CLI builds an explicit private snapshot with T82’s `childEnvironment` and `loadServerEnv`, naming its
owned env file/data/config plus loopback and static assets. It passes that snapshot to the same `runServerEntry`
used by the source executable; it never populates `process.env` with server settings. File-selected port settings
therefore work too; explicit `AIKI_PORT` remains the one supported calling-shell server override. Every CLI-spawned
helper uses `childEnvironment`. `kemiri auth ...` delegates the existing owner commands with that explicit target;
`kemiri pair` addresses its recorded owner socket and uses the actual owner-provided URL, independent of shell port
settings. Normal, SSH and `AIKI_CHILD_PROCESS=1` shells use the same target. PID bookkeeping is update safety only;
the shared T82 socket preflight decides whether backend data already has a live owner.

## Installation identity and private compatibility

Server settings accept canonical `KEMIRI_*` and legacy `AIKI_*` inputs. Fresh installations use XDG `kemiri`
data/config folders; existing defaults are reused in place. Independent populated old/new defaults require an
explicit selection. Recorded installation paths win and no service is renamed. The entry point loads one optional
`server.env` from the selected config root (`KEMIRI_ENV_FILE` beats `AIKI_ENV_FILE`) before identity imports.
Precedence is process KEMIRI → process AIKI → file KEMIRI → file AIKI → default. Empty values retain each
setting’s semantics. A missing default file is fine, but an explicit missing file is an error. Conflicting aliases
produce one stderr warning with names only, never values or machine-readable stdout.
`--print-config` resolves paths, binding and origins without opening data or starting a listener.

### Server settings and child commands

The executable reads process settings plus the private env file into an immutable internal `serverSettings` object
before importing identity-bearing modules. File values never enter `process.env`; after capturing the real environment,
the executable removes both `AIKI_*` and `KEMIRI_*` settings there too. Existing resolvers read the private object, so deploy/unit
settings, precedence, owner CLI lookup and import-time storage identities remain unchanged. Programmatic server users
retain process-environment defaults unless they explicitly configure that object.

Every host process uses the shared `childEnvironment` helper: pi's execution environment (coordinator, worker,
background thread, scheduled worker/thread, direct bash/powershell and codemode calls), terminal PTYs and zellij/scope
commands, workspace `jj`, memory `git`, host `git`/`jj`/`gh`/`acli`, and artifact `ffprobe`. Both private prefixes
are removed, including unknown future settings and per-exec overrides. No internal command needs the server's settings.
Only **`AIKI_CHILD_PROCESS=1` and `KEMIRI_CHILD_PROCESS=1`** are generated, never copied. Either marker tells
a nested entry point not to rediscover the parent's `server.env` through inherited HOME/XDG directories. An explicit
`KEMIRI_ENV_FILE` (or legacy alias) still opts in; explicit new data/config settings still work. Intentional
owner CLI invocations from an agent therefore require an explicit installation env file or data-directory setting;
marker-only `auth` refuses before connecting, even if the user's default data directory has a live owner. For example:

```sh
AIKI_CHILD_PROCESS=1 AIKI_ENV_FILE=/path/to/private/server.env bun packages/server/src/main.ts auth status
AIKI_CHILD_PROCESS=1 AIKI_DATA_DIR=/path/to/backend-data bun packages/server/src/main.ts auth status
```

These explicit routes also support pair/devices/mode/migration commands. Server-start ownership checks are never run
by the `auth` branch: the owner CLI connects to the running owner's socket instead of opening backend state.

PATH, HOME, XDG directories, locale, SSH agent, provider and other tooling variables remain inherited, including
worker-selected `HARNESS_ANDROID_DEVICE` and Android SDK variables. Terminals additionally retain their existing
service-manager/zellij scrub and terminal defaults. This prevents accidental installation reuse, not deliberate access:
agents still run as the backend's OS user. Same-user default data paths may coincide. Always use explicit temporary
data/config directories for source-server experiments; do not rely on changing only HOME or the port.

Every spawn must pass its environment explicitly. In this Bun version an implicit `Bun.spawn` can use the native
startup environment even after `process.env` was changed. Likewise pi merges `process.env` back into `shellEnv`, so
`AgentExecutionEnv` forces `inheritEnv: false` with a fully constructed child environment. A spawn-inventory regression
requires review of new direct spawn sites; do not bypass the shared environment for new helpers. Deployment remains
outside this path: the watcher installs private env files and systemd starts the server itself, not an agent command.

Before touching any data directory, startup probes its owner Unix socket. A live listener refuses startup with a clear
message after retrying a live listener every 100 ms for up to 3 seconds; timeout/unknown errors fail closed rather
than unlinking the socket. A missing/refused socket allows startup immediately, and stale socket cleanup remains
supported. Shutdown retains the owner socket through all asynchronous writes and releases it last. Tests cover an
immediate restart, a stale socket and a new start while the old stop is still flushing (150 ms overlap). Systemd
already waits for the old process to exit before starting its replacement; the extra grace period is below deploy's
20-second health budget. This is a small second defence, **not an exclusive lifetime lock**: simultaneous first
starts and existing servers with owner control disabled are not covered. A full race-proof directory lock is follow-up.

All backend legacy `AIKI_*` inputs are listed below; every row also accepts the same suffix with `KEMIRI_`. Consumers use the private snapshot (explicit process settings beat env
file values; explicit programmatic options still win). Only the loader captures the raw incoming environment. An
exact-statement regression guards the capture/child-environment boundaries against new direct `process.env` or
`Bun.env` reads, including aliases and computed keys.

| Settings | Consumer |
| --- | --- |
| `AIKI_DATA_DIR`, `AIKI_CONFIG_DIR`, `AIKI_AGENT_DIR`, `AIKI_CLAUDE_DIR`, `AIKI_HOST`, `AIKI_PORT` | `data-dir.ts` resolvers; entry point/server/runtime/owner CLI |
| `AIKI_ALLOWED_ORIGINS` | `origins.ts` |
| `AIKI_STATE_NAMESPACE` | `state-identity.ts` |
| `AIKI_PROJECT_CONTEXT_DIR`, `AIKI_CONTEXT_EXTENSION` | `context.ts` |
| `AIKI_AUTH_MODE`, `AIKI_BACKEND_ORIGINS`, `AIKI_PUBLIC_URL` | `device-auth.ts`; public URL is the backend-origin fallback |
| `AIKI_PUBLIC_URL` | `artifacts.ts` legacy optional/off origin |
| `AIKI_TRUSTED_PROXIES` | `server.ts` HTTP forwarding/local-bootstrap decisions |
| `AIKI_WEB_APP` | `device-auth-cli.ts` owner pairing URL |
| `AIKI_ARTIFACT_MAX_BYTES` | `artifacts.ts` |
| `AIKI_FCM_KEY_FILE` | `fcm.ts` |
| `AIKI_PUSH_RELAY_ENDPOINT` | `push-relay/settings.ts` |
| `AIKI_VAPID_KEY_FILE`, `AIKI_VAPID_SUBJECT` | `notifications.ts` |
| `AIKI_DISK_LOW_PERCENT`, `AIKI_DISK_LOW_BYTES` | `disks.ts` |
| `KEMIRI_COMMAND_PRIORITY` | `command-meter.ts`; `off`, `normal`, `0` or `false` turns lower CPU priority off |
| `AIKI_WORK_FINISHED_MINUTES` | `work-finished.ts` |
| `AIKI_TOOL_CALL_CAP_MINUTES` | `tool-caps.ts` |
| `AIKI_DEPLOY_STATUS_FILE` | `server-status.ts` |
| `AIKI_TERMINALS`, `AIKI_ZELLIJ` | `terminals.ts` (explicit terminal env/options may override) |
| `AIKI_TIMEZONE` | `schedules.ts` |
| `AIKI_INSTALLED_VERSION`, `AIKI_UPDATE_CHANNEL` | Installed CLI identity for the read-only release notice; absent for source/ref entry points |
| `AIKI_WEB_DIR` | `main.ts` private-snapshot opt-in to serving public local SPA assets |
| `AIKI_ENV_FILE` | `server-env.ts` raw startup file selector; private owner-CLI explicit-target guard |
| `AIKI_CHILD_PROCESS` | Generated child marker; `server-env.ts` discovery suppression and private owner-CLI guard |

Deployment's standalone `health-check.ts` deliberately keeps its own read-only env-file/path resolution. It runs in
the watcher/service-user environment, not the backend's command environment. On-host checks derive the address from
the selected server env, substituting loopback for wildcard binds. Required-auth discovery dials the local listener
with the built-in loopback HTTP Host. Private requests still use the owner Unix socket and validate the discovered
backend ID and port. Tests cover bound-address checks, drain and persisted-mode rollback refusal.

Durable document/task kinds use `AIKI_STATE_NAMESPACE` (default `aiki`); the context extension and project context
folder can also be configured. These are storage identities, not display names. Set them before the first restart of
an existing installation and keep them stable. This avoids rewriting session identities for a source-name change.
Dependency upgrades can still migrate their own formats; consult the version-upgrade notes before rolling back.

Deployment receives per-target env files from private `deploy/local/server-<target>.env` (`host` for this machine),
installs them atomically in the target's XDG config directory before restart, and never includes them in release
archives. Roots, service identities, user-unit sources and VAPID destinations can be set per target. In the absence
of a VAPID destination override, deploy reads the target's server env before falling back to the global data
override or the fresh-install data directory. User units use the pinned Bun installed before the first start.
Health/drain negotiate protocol features, never the server's display name. The watcher unit and state directory
need not change. A deploy-only change updates tools without restarting otherwise unchanged, healthy backends
or swapping the published web release when the backend suggestions are unchanged.

The private watcher also accepts a remote `launchd` target. A system KeepAlive job runs as the SSH
account and execs the server directly. The watcher only reads that label's PID and sends SIGTERM
after an ownership check. It waits for the old PID to leave before checking the new release, including
on automatic or manual rollback. Neither the plist nor logs nor service environment travel back.
Every SSH payload (including VAPID and journal reads) selects the Nix toolchain before Bash starts.
The same incoming, current-link, drain, owner-health and status paths serve all three modes. See
`docs/OPERATIONS.md` for tool and service requirements.

Hosted builds can supply `deploy/local/web.env` with `AIKI_LEGACY_STORAGE_PREFIX`: before stores load, browser state
is copied to empty `aiki.*` keys without removing the source. Service-worker registration state is copied too; old
shell caches are not reused. Public builds configure no legacy prefix. Native builds can override application ID,
preference prefix and notification intent prefix from private Android properties. DataStore and channel names stay
stable, as do the existing `harness://connect` links; `aiki://connect` is also accepted. Signing identity must stay
unchanged to update an installed app. None of this grants backend access or changes the authentication contract.

Decisions so far. Why each was made is noted where it isn't obvious.


## Device sign-in

The backend is the authority; every admitted device is a full owner (shell/file/provider access), not a scoped user.
There is no account service or push relay. TLS and network ACLs are still necessary. Auth does not stop host jobs.

### Discovery, modes and credentials

`GET /auth/status` returns only `{backendId,mode,authVersion:1}`. The random stable backend ID survives address changes
and restart. Pin auth support and the exact backend origin: never fall back to legacy auth after advertisement, follow
redirects with credentials, or send credentials to edited/discovered addresses without authenticated confirmation.
Mode is `off|optional|required`, persisted in `auth.sqlite`. A directory containing pre-existing data without an auth
setting starts **optional**, an empty/new directory **required**. `off` is explicit development only. Owner CLI changes
mode; `AIKI_AUTH_MODE` / `startServer({auth:{mode}})` override for development/tests. Optional retains all old
ordinary RPCs and legacy signed URLs, but anonymous callers cannot manage devices or grants. Required authenticates
before constructing the ordinary connection. Switching required closes all legacy connections, authenticated sockets whose legacy artifact origin is not approved,
and migration enrollment.

Tokens: retained `aiki_s1.<32 lowercase hex session ID>.<43 unpadded base64url characters, 32 random bytes>`;
access `aiki_a1.<32 lowercase hex access ID>.<same random format>`. Retained idle expiry 180 days, absolute 365 days;
access 15 minutes. Only hashes are retained (constant-time secret comparisons), plus encrypted 60-second claim delivery
copies. Storage directory 0700, files 0600. Access held only in client memory; retained web credentials belong in IndexedDB,
Android in Keystore-encrypted separate storage, never address exports, backup, logs or localStorage backend lists.

Refresh every access lifetime. Every 30 days durably stage a fresh retained successor with the **same session ID** before
rotation. POST rotate using the old bearer. Atomically commit old→new; retries with that old token accept only the identical
successor for 60 seconds (including after restart). Coordinate browser tabs. The response never returns a retained token.
Active sockets count as session use, last-used disk writes throttled to one/minute. Revocation/expiry is checked on requests.

### HTTP contract

All bodies/replies JSON, `Cache-Control: no-store`, never cookies or redirects. Errors `{error:{code}}`, with HTTP 400
malformed, 401 invalid/expired credential, 403 revoked/closed migration, 409 used grant or conflicting claim/batch, 429
rate limit (`Retry-After` seconds; RPC errors use `error.data.retryAfter`). Host/Origin rejection uses
`forbidden_host` / `forbidden_origin` with 403 on required/new-auth routes. Unknown resources expose no private content.
Exact allowed Origin CORS on new auth HTTP and required-mode routes;
OPTIONS allows `Authorization, Content-Type` and `GET, POST, OPTIONS`. No wildcard credential CORS. Missing Origin does not
supply authority. Public exchanges below carry their own proofs. Other private HTTP requires access bearer in required.
Body cap 8 KiB. IDs/secrets/labels must be strings, labels <=120, platform <=40, claim IDs 1–80 ASCII alphanumeric/underscore/
hyphen. A client generates random claim ID and `aiki_c1.<32 random bytes base64url>` claim secret **before** redemption and
persists them for lost-response recovery. Pair secrets are `aiki_p1.<32 bytes base64url>`; local bootstrap `aiki_b1.<32 bytes>`.

- `GET /auth/status`: response above; no auth.
- `POST /auth/bootstrap/redeem`: `{requestId,code,claimId,claimSecret,label,platform}` for headless; local URL uses
  `{requestId:"local",code:<aiki_b1 secret>,claimId,claimSecret,label,platform}`. Same claim delivery as pairing, no owner approval.
  Local redemption requires an actual loopback peer, loopback Host, and no proxy forwarding. Ten-minute one-use grant,
  one active bootstrap; five wrong codes invalidate. Only owner CLI creates these (no network “empty server” race).
- `POST /auth/pairings/redeem`: `{grantId,secret,claimId,claimSecret,label,platform}`. Atomic unused→claimed, bad secret
  does not consume. Return **ClaimResult** `{claimId,state,comparisonCode,credentials}`. States `pending|approved|denied|
  acknowledged|expired`. `credentials` null unless approved/delivery still live. Claim-result schema same on every exchange.
- `POST /auth/claims/poll`: `{claimId,claimSecret}` → ClaimResult. Max one/sec/claim. Approvals deliver only to the bound
  claim proof; retryable 60 seconds after issue. Pairing/bootstrap expiry requires re-pairing. Migration delivery follows
  the longer approval/retry rules below; a poll never creates authority without an explicit owner approval.
- `POST /auth/claims/ack`: `{claimId,claimSecret}` → `{ok:true}`; idempotently deletes encrypted delivery. Persist session first.
- **Credentials**: `{backendId,sessionId,sessionToken,accessToken,accessExpiresAt,sessionExpiresAt,rotateAfter}`; timestamps
  ISO8601 UTC. `sessionExpiresAt` is min(idle,absolute); refresh returns updated expiry.
- `POST /auth/session/refresh`: `Authorization: Bearer <retained>`, empty JSON `{}` →
  `{backendId,sessionId,accessToken,accessExpiresAt,sessionExpiresAt,rotateAfter}`.
- `POST /auth/session/rotate`: retained bearer, `{successorToken}` → `{sessionId,rotateAfter}`.
- `POST /auth/migration/claims`: optional only, `{claimId,claimSecret,label,platform}` → ClaimResult. Re-registration with
  same proof updates last-seen without creating a new claim. Pending migration expires after 14 idle days since last seen,
  with a 30-day absolute cap since creation. Poll and re-registration refresh last-seen (disk writes at most once/minute).
  Re-registering an idle-expired proof revives the same claim ID and comparison code within the absolute cap. Denial and
  expired approval never revive. No auto enrollment.

Migration approval is valid for 14 days, independent of pending-claim idle/absolute expiry. Approval records permission,
not a session: the first proof-holder poll mints the session and starts the existing encrypted 60-second delivery window.
An offline device can collect days later, including after required-mode cutover. If delivery lapses without acknowledgement,
the next poll revokes the unacknowledged session before minting a replacement; there is never more than one live session
per claim. Explicit session revocation blocks replacement. Approval expiry revokes any unacknowledged session. Pairing and
bootstrap retain their stricter grant lifetimes and do not remint. ClaimResult fields and authVersion are unchanged.

The migration inventory includes pending, approved (including not yet collected), acknowledged, expired and denied states
and first/last-seen times; `auth migration list --pending --json` filters pending only. All retained migration rows share a
100-claim cap. Terminal rows are purged 30 days after their latest creation, last-seen or approval-expiry timestamp, so
churn cannot exhaust that cap permanently. Owner batch approval remains exact and idempotent.

Clients keep one durable proof per backend, re-register at launch/reconnect, and poll with backoff while open (normally
30 seconds). Expiry and network errors preserve the proof and retry registration; only explicit denial stops migration.
Anonymous optional-mode work continues. The old web build kept its expired proof, so reload/re-registration recovers it.
Android recovers the stage-one ambiguous `migrationStopped` expiry/denial message once when optional with no session or
explicit sign-out; it durably creates a replacement proof before sending. New explicit denials retain the proof and a
separate terminal message. An old ambiguous denial cannot be distinguished from expiry, but recovery never grants access:
the owner must explicitly approve the replacement ID.

Enrollment limits: 5/min/grant+source and 30/min/backend; 10 grants/hour/session, 5 pending/session; 500 global pending
claims (all retained migration rows additionally capped 100); refresh source/global/session limits. Required-mode handshakes additionally
limit source/backend/session attempts (30/120/60 per minute), 100 outstanding pre-auth sockets, five seconds and 8 KiB
for hello. Optional/off legacy handshakes have none of these new quotas/timeouts/caps (the existing 32 MiB frame cap
remains); a post-deploy reconnect storm must not lock out old tabs behind one proxy. Use backoff on 429.

### WebSocket contract

`hello` adds optional `auth:{accessToken}`. Response adds `backendId` and
`auth:{mode,sessionId,accessExpiresAt}` (last two null for anonymous). Optional response fields allow older-server decode.
Features `device-auth-v1`, `device-pairing-v1`, `device-management-v1` are explicit, not baseline fallback inference.
Shared `LEGACY_HARNESS_FEATURES` excludes all three; transport and generated Android defaults use that list.
Required-mode pre-auth first frame must be textual hello <=8 KiB within five seconds. Optional/off retains old
JSON/binary-JSON hello handling without the new timeout or hello-size cap. No binary/ordinary activity before required auth.
Identity is immutable per socket. `auth.renew {accessToken}` → `{accessExpiresAt}`; same session only, 60-second renewal
grace after access expiry (ordinary dispatch remains blocked after expiry). Error envelope `auth_required|auth_invalid|
auth_expired` and close 4401; `auth_revoked` and 4403. Reasons contain only the code.
Android treats access rejection (including 4401) as reconnectable: preserve the retained credential, back off, refresh it
once before opening the next socket, and retry transient refresh failures with backoff. Only a structured
`auth_invalid`/`auth_expired` 401 or `auth_revoked` 403 from a retained-session refresh/rotation exchange clears the
retained credential and stops reconnecting (an explicit session-revocation event or user sign-out also clears it).
Bare HTTP status, Host rejection, network failures and 5xx never revoke local credentials. Unreadable encrypted storage
or unavailable Keystore keys remain untouched and surface a storage error, not expiry; retries must not replace keys
or overwrite unreadable records. Only an explicit new pairing may recover a key definitively reported permanently
invalidated/unrecoverable. Before replacing that shared key, durably mark its existing ciphertext records unreadable;
replace only the explicitly paired origin's record. Other origins keep their ciphertext/pins until separately paired.
Temporary key/storage failures and ordinary ciphertext corruption never authorize replacement, even during pairing. Proactive renewal normally refreshes one minute before access expiry; delayed renewal
must not turn the 15-minute access lifetime into a device sign-out. Web follows the same retained-endpoint distinction:
a 4401/access rejection reconnects through discovery and one retained refresh per backoff attempt. HTTP access rejection
must not clear retained credentials. Bare HTTP errors (including 401/403), Host rejection, timeouts, restart windows and
5xx preserve them; only the structured retained-endpoint codes above clear the session and enrollment proofs.
Short-lived successful web hellos do not reset backoff; a connection must remain ready for one minute before resetting.
Clients without a credential preparation callback still stop on auth rejection rather than retrying anonymously.

Every RPC includes normal `type,id`, response echoes both. Management requires authenticated session even optional/off:

- `auth.devices.list {}` → `{devices:[Device]}`. Device `{id,label,platform,createdAt,lastSeenAt,connectedCount,expiresAt,current}`.
- `auth.devices.rename {sessionId,label}` → `{}`; `auth.devices.revoke {sessionId}` → `{}`. Self revoke signs out.
- `auth.pairings.create {confirm?}` (default true) → `{pairing:Pairing,secret}`; expires five minutes. Secret returned once.
- `auth.pairings.list {}` → `{pairings:[Pairing]}` (caller-created unexpired grants).
- `auth.pairings.cancel {grantId}` → `{}`; `auth.pairings.approve {grantId,claimId}` / `.deny` same → `{}`.
  Only the creating session approves, exact claim bound, before original expiry. Claimed grants never admit another device.
- Pairing `{id,expiresAt,confirm,state,claimId,comparisonCode,label,platform}`; nullable last four until claimed;
  state `unused|claimed|approved|denied|cancelled`. No hashes anywhere on wire. No mode-changing network RPC.
- Events `auth.devicesChanged {}` (reload list), `auth.pairingRequested {pairing}` to creator,
  `auth.sessionRevoked {sessionId}` before closing affected sockets.

### Byte-exact pairing link and comparison

Old v1 address links are import-only. New link `<webApp>/pair#pair=v2.<payload>`.
`payload` is unpadded RFC4648 base64url of UTF-8 of compact JSON array
`[backendId,backendOrigin,grantId,secret]` in exactly that order (no spaces). JSON strings use JSON.stringify escaping;
all generated IDs and secrets ASCII. Origin canonical `https://host[:port]` (HTTP only loopback), no slash/path/userinfo.
Helpers `encodePairingFragment`/`decodePairingFragment` exported by protocol enforce format and canonical encoding.
Client removes fragment with history.replaceState before network activity, disables analytics/referrers, confirms full access.

Comparison input UTF-8 bytes of `aiki-device-claim-v1\n` + backendId + `\n` + grantId + `\n` + claimId + `\n` +
**full prefixed claimSecret**, no trailing newline. SHA-256; take first five bytes; encode those 40 bits as eight RFC4648
uppercase base32 characters (`ABCDEFGHIJKLMNOPQRSTUVWXYZ234567`, MSB first, no padding), display `XXXX-XXXX`.
`deviceComparisonCode` shared async helper implements this. Fixture: backend `backend-example`, grant `grant-example`,
claim `claim-example`, secret `aiki_c1.` followed by 43 `A` characters produces `VE2X-TWTS`. Migration uses literal grantId `migration`. Never approve by
label, source address or code alone: owner approval names exact claim ID(s). Labels/platform/source are untrusted hints.

### Revocation, artifacts, notifications and routing

Durable revoke precedes acknowledgement; invalidate all generations and unused grants created by that session, close its
sockets 4403 (detach watches/terminals), remove push/FCM registrations and held presence/deliveries, abort its artifact
streams. Host PTYs, agent turns and jobs keep running. Already sent bytes/push cannot be retracted.
`artifacts.url` retains `{url,expiresAt}`, default TTL ten minutes. Session-bound token query:
`token=v2.<unix expiry seconds>.<i|a>.<sessionId>.<base64url HMAC-SHA256>`; HMAC input UTF-8
`artifact-v2\n<projectId>\n<artifactId>\n<expiry>\n<i|a>\n<sessionId>` (no trailing newline).
Validate session on GET/HEAD; required rejects unbound old URLs. Optional anonymous minting retains legacy signature
format. Clients remint on expiry without reloading sessions. Responses private/no-store, nosniff, no-referrer, restrictive
sandbox CSP; hostile HTML/SVG attachment. URLs narrow bearer grants, not public share links.
Authenticated notification registration binds stored subscription/FCM token to session, not caller deviceId. Authenticated
re-registration rebinds existing legacy subscription. Anonymous registrations remain optional/off only. Legacy notification RPCs retain their old full authority during
that compatibility window, including updates/reads/test/unregister after another tab has bound the same notification
ID. An unauthenticated legacy re-registration preserves an existing auth-session binding (it never removes it), so
revocation still removes the subscription. Required mode and authenticated callers enforce session ownership. No relay here.

Backend origins configured through CLI hosts or `AIKI_BACKEND_ORIGINS` comma-separated canonical origins /
`auth.backendOrigins` (the existing explicit `AIKI_PUBLIC_URL` is also a fallback configured origin).
Stage 1 needs no new origin/proxy configuration: optional/off artifact minting deliberately retains the old
`requestOrigin()` priority: `AIKI_PUBLIC_URL`, else X-Forwarded-Proto + X-Forwarded-Host (or Host), else the
request origin. Forwarded headers are included even from unconfigured proxy peers in these compatibility modes.
This is a temporary legacy exception, not an approved Host or proxy entry. Required rejects mismatched Host
(including scheme/port); optional records/logs once per host without auto-allowing it. Required artifact URLs use only
validated origins, never this legacy fallback. Configure approved backend origins/proxies before required cutover. Loopback exact host:listener-port accepted. Origin allowlist `AIKI_ALLOWED_ORIGINS` remains
separate. For required routing and source/security decisions, only X-Forwarded-Host/Proto/For headers are used,
and only for peers configured in `AIKI_TRUSTED_PROXIES` / `auth.trustedProxies`.
Required artifact origins come only from allowed backend origins, never an untrusted forwarded authority.
For legacy `/ws`, optional/off preserves normalized Origin matching: missing Origin is allowed, disallowed Origin
returns the original plain-text 403. Legacy signed `/artifacts/` GET/HEAD/OPTIONS remains accessible with missing or
disallowed Origin, merely omitting CORS headers; allowed preflight retains `Range`. Required mode rejects disallowed
Origins before any artifact access. New auth HTTP always uses exact Origin matching.

### Deploy checks and rollback safety

The deploy check archive is temporary. Its exit trap covers check and publish failures, and the script removes it
as soon as the web step no longer needs it. Deploy tests use isolated scratch trees and remove them after stopping
fixture services. Server integration tests register teardown when `createSetup` allocates a root, so each test stops
its server before deleting its files, even if the test fails. Standalone demos call the same cleanup explicitly.

`deploy/health-check.ts` stays standalone (Bun/OS imports only). It probes `GET /auth/status`: off/optional and older
servers without that route keep the anonymous WebSocket checks. Required uses `health-check <JSON request>` on the
owner-only `<data>/auth.sock`, not a network exemption or a stored deployment credential. Only hello, server status,
drain, project list and conversation page are allowed there; they use the same `ClientConnection` dispatch as ordinary
RPCs, with a fresh local-only connection per request. No device, pairing grant, retained/access token or session is
created. This is simpler than minting and expiring a second kind of bearer identity. The public HTTP router never
exposes this command, and anonymous network hello still fails required authentication. Checks match the socket's
backend ID and listener port to public discovery, so another local backend cannot satisfy them.

Deep checks still verify the expected commit and page the projects saved before restart; wait-idle still drains/polls.
The checker loads the same private env-file aliases or selected XDG default as the entry point (explicit process values
win), then resolves `AIKI_DATA_DIR` or `${XDG_DATA_HOME:-~/.local/share}/aiki`, including `~` expansion. The warning-only
remote tailnet check uses `--alive-only`: a valid required auth status counts as alive without trying a local socket.
Discovery alone never replaces the on-target release/project checks.

User units run the checks as the deploying/service account. For system units, `backend.sh` reads the unit's `User` and
uses `sudo -n -H -u <service-user>` when it differs from the deploy account (an empty system `User` means root).
`DEPLOY_HEALTH_USER` can override this choice; `DEPLOY_HEALTH_ENV_FILE` selects a non-default service env file. Remote
overrides are `DEPLOY_<TARGET>_HEALTH_USER` / `DEPLOY_<TARGET>_HEALTH_ENV_FILE` in private deploy config. Before required
cutover, ensure the service account can execute Bun and read the copied checker, release and saved-open-project file;
configure noninteractive sudo for the checker command if accounts differ, or run deployment as the service account.
Match any service-specific data-dir/XDG overrides through its private env file. Do not chmod the socket or data directory
for deployment: they stay 0600/0700. Saved project IDs are captured on stdout (`--record-open-projects=-`) and written by
the deploy account, so the service account needs no write access to the deploy root. Existing same-account setups need
no permission change. Approved backend origins/proxies and client migration are still prerequisites for required mode.

New `RELEASE.json` files record `supportsDeviceAuth`, detected from the archived server's auth implementation, not the
deploy tool's version. Before any backend release switch (including automatic rollback and restoration after a failed
manual rollback), the checker reads `auth.sqlite` **read-only**, even if the server is down. Persisted required mode
refuses targets without `supportsDeviceAuth: true`; corrupt/unreadable auth state also refuses the switch. The deploy
status says the rollback was refused and retains the failed auth-capable release instead of exposing an old anonymous
server. Releases without that metadata are conservatively ineligible in required mode: deploy at least one known-good
release with this tooling while still optional before cutting over. Keep the current deploy tooling for rollback; do
not invoke old rollback scripts, manually repoint releases, change auth mode during a deploy, or delete auth state to
force a downgrade. No script can protect a manual bypass by the host owner.

### Cutting an existing installation over to required

The order an operator follows on each backend, all through the owner CLI (`auth …`) or private deploy config:

1. Deploy auth-capable releases while existing data starts `optional`; update every client in place.
2. Let updated clients register migration claims; `auth migration list --json` is the inventory. The owner checks each
   device's code (web: Settings → backend → Devices; Android: the same screen) and approves exactly those claim IDs with
   `auth migration approve --batch <id> <claimId…>`. `auth devices list` then shows each one connected.
3. Allow every address clients use: `auth hosts list` shows hosts seen while optional; `auth hosts allow <origin>` for
   each real one (the scheme clients see, e.g. `https://` behind a TLS proxy). Set `AIKI_TRUSTED_PROXIES` in the private
   server env file to the reverse proxy's source address (loopback for a local proxy, its tailnet address for a remote
   one), so forwarded Host/Proto count only from it. Deploy once more so the env file is installed and a release with
   `supportsDeviceAuth` exists as a rollback target.
4. Confirm no unknown hosts appear in `auth hosts list` and every inventory device still connects; then
   `auth mode required`. Anonymous sockets close, migration enrollment closes, and new devices use pairing links.
5. Rollback to optional is `auth mode optional` (never deleting auth state); deploy rollbacks refuse pre-auth releases.

### Android device sign-in

Android keeps each origin's retained token, staged rotation successor, auth-advertisement pin and pending claim proof in
`aiki-device-auth.preferences_pb`, a separate DataStore encrypted using an Android Keystore AES-256-GCM key. The exact
origin is authenticated additional data. Backup and device-transfer rules exclude that file. Missing/invalid keys discard
credentials but keep the downgrade pin: show Pair, never fall back anonymously. In-place APK upgrades preserve auth;
access tokens and generated outgoing grant links remain memory-only. Neither address exports nor saved UI state contain
session tokens. Never follow redirects for auth HTTP or authenticated WebSocket upgrades.

Each backend discovers status before hello, pins identity/origin, refreshes its retained credential and authenticates hello.
It renews on the live socket one minute before access expiry. Rotation stages the same-session successor durably before
sending it; crash recovery retries that successor and can prove a committed rotation with the successor after the old-token
retry window. Auth failures/4401/4403/revocation stop reconnect loops and show per-backend sign-in state. Legacy servers
without advertised auth retain their existing handshake. A successful reconnect re-registers enabled FCM subscriptions.

Settings → Backends offers Paste pairing link; HTTPS `/pair` is an unverified, user-choice intent handler like `/connect`.
The receiver confirms the exact address/backend ID and Full access to this computer before storing a claim, redeeming,
adding the address and connecting. Headless bootstrap also asks for the separate 12-character code. Incoming-link state
survives configuration changes in memory, not a secret-bearing Bundle. A staged claim resumes after process death;
approved credentials are durable before acknowledgement. Polling waits at least one second and honors Retry-After.
Old address-link exports explicitly say they do not grant access.

A backend's Devices page lists this-device identity, labels/platforms, creation/last-seen/expiry, connected counts, rename
and confirmed revoke/sign-out (including last-device recovery warning). Add a device defaults to matching-code approval,
warns if disabled, and shows a one-time QR/share link, countdown and Cancel. Pending grants can be cancelled independently.
Approval dialogs appear anywhere in the app and bind the exact backend/grant/claim, not labels. Device-change events reload
lists. An optional anonymous connection stages a migration claim without interrupting ordinary use, displays its comparison
code in Backends and Devices, and polls with backoff. Denial/expiry leaves optional anonymous use intact. Approval stores,
acknowledges and reconnects authenticated. Each backend migrates separately.

Existing image/video URL renewal remains in use: renew before expiry and on bounded load failures; Media3 retains playback
position/play state when changing URLs. Downloads mint after destination confirmation and re-mint once on failure, reopening
the new destination in truncate mode. No signed URLs are persisted. Emulator verification does not establish physical camera,
Keystore invalidation hardware behavior or live FCM delivery; crypto failure paths use an injectable cipher in JVM tests.

### Owner CLI and migration

`bun packages/server/src/main.ts auth ...` reaches the **running** backend over `<data>/auth.sock` (0600, directory 0700).
Select directory with `AIKI_DATA_DIR`; never delete auth data to recover. Commands:
`status`; `mode off|optional|required`; `pair [--local] [--backend <origin>] [--web-app <origin>]`;
`devices list|revoke <id>`; `revoke-all`; `hosts list|allow <origin>|remove <origin>`;
`migration list [--json]`; `migration approve --batch <batchId> <claimId...>`.
Remote `pair` is explicit network enable via `--backend` (must already be allowed); web app from `--web-app`,
`AIKI_WEB_APP` or first allowed browser origin. Output `<webApp>/pair#bootstrap=v1.<base64url UTF8 compact JSON
[backendId,backendOrigin,requestId]>` and a **separate** 12-character uppercase base32 code. Local prints
`<loopbackOrigin>/pair#bootstrap=<aiki_b1 secret>` (bundled UI not shipped; trusted hosted UI can use explicit route).
Only CLI displays secrets, never service journal. Local channel commands never expose hashes/session tokens.

`kemiri tailscale status [--json]` is a read-only preflight for the owner, run as the backend's OS account
with the same private settings. It skips env-file migration and opens any auth database read-only. It shares
readiness and exact mapping ownership checks with agent apps. It shows HTTPS mappings and foreign Serve ports
in the app port range, and whether the reserved app routes are ready, not host listener availability. The allowlist check shows the standard HTTPS
origin, the backend's configured port and existing root HTTPS routes to its loopback target. Only the chosen
backend origin needs to be allowed. The command also checks IPv4 loopback trust for Serve and notes that issued
certificates put machine names in public transparency logs. JSON has `version: 1` and the same checks and fixes.
A completed diagnostic exits 0 even when it finds missing items; it never enables Serve or issues a certificate.

With the backend running and device sign-in required, `kemiri tailscale enable [--port <P>]` uses the owner socket
and takes effect without a restart. The owner uses port 443 only if it has no local listener or Serve mapping;
Kemiri also excludes its own port, app assignments and the agent-app range. Serve points at the verified IPv4
loopback backend. A private `backend-serve.json` records the public origin, exact mapping and whether Kemiri
added the host or needed to add proxy trust. It neither edits `server.env` nor grants broad new proxy trust:
added trust covers only the recorded HTTPS origin from loopback. A bundled shell serves that exact origin too.
`kemiri pair --tailscale` prints the remote bootstrap link and QR plus a separate code. Forwarded requests, even
from a trusted peer, cannot redeem a local first-device grant. API-only backends use a separately configured,
allowed web app. `kemiri tailscale disable` revokes the managed additions and clears only a still-matching Serve
port. A changed or unrelated mapping and preexisting host/proxy entries are left alone. Neither command changes
sign-in mode, modifies firewall or Caddy settings, or enables Funnel.

`kemiri tailscale enable --apps [--ports START-END]` is separate from backend access and pairing. The owner runs
it as the backend OS account so it uses that installation’s data directory and configuration. If the account is
not a Tailscale operator, the command runs only its Serve writes through `sudo`; do not run the whole CLI as root
for a non-root installation. MagicDNS and HTTPS Certificates must already be enabled. Start Kemiri once before
setup. The range allows 1–100 ports, all from 1024 to 55535, excluding 8443 and the backend’s port. Each proxy uses
the HTTPS port plus 10000, and must also avoid the backend’s port. Setup refuses occupied Serve ports (including
identical unowned routes), backend Serve claims and conflicting local listeners. It records intent in the private
app reservation journal before writes and marks it active only after checking every route. Rerunning the command
retains the selected range and repairs missing routes. To change the range, run `kemiri tailscale disable --apps`
first. Disable removes only exact matching Kemiri app routes, not the backend’s mapping, foreign handlers or Funnel.
Tailscale has no ownership field or compare-and-swap; do not manually recreate identical routes or edit Serve
concurrently with setup. The Settings App addresses row shows whether the ports are reserved and the setup command.

Updated legacy clients persist pending claim proofs, register via HTTP, display comparison codes and poll. Owner reviews
fixed `migration list` inventory (ID/code/label/platform/first/last-seen/coarse source), approves **exact IDs** under durable
batch ID. Same batch+ordered IDs retry is idempotent; altered set rejected. Poll/ack is identical to pairing. Each backend
has separate authority; no global atomicity. Keep optional until every known client has acknowledged and re-registered
push, including offline phones. Required closes migration; do not silently grandfather reachable peers. No deployment
bundle generator or cross-backend approval UI is included in this server contract.


### Web client storage and device screens

The web client keeps retained session tokens, staged rotation successors, migration/claim proofs and the auth-support
pin in IndexedDB `aiki-device-auth`, keyed by stable backend ID plus the exact canonical origin. Address-list persistence
whitelists ID/name/URL; exports and v1 connect links remain address-only imports, never sign-in. Access tokens stay in
private memory and are not included in reactive connection/debug state. Failed storage falls back to memory with a
visible warning that reopening requires pairing. An edited origin never inherits another origin's credentials.

Discovery precedes each socket. Only an unpinned explicit 404 permits legacy discovery; network errors, a changed backend
ID and a pinned 404 cannot downgrade authentication. An explicit auth hello also pins support. Optional/off anonymous
hello is deliberate mode negotiation, not a fallback after refresh failure. Access rejection reconnects independently per
backend, preserving the open project, drafts and watch state. Only missing credentials, explicit sign-out/revocation or
definitive retained-session rejection stop reconnects and show Pair this backend / This device was signed out / Session
expired. Network and rate-limit failures back off. Access refresh and `auth.renew` run one minute before expiry without
replacing healthy sockets. A proactive refresh/renewal failure joins the same reconnect/backoff path instead of running
a second refresh loop; definitive retained rejection stops it. Artifact HTTP uses signed URLs (expired URLs are reminted
through socket RPC); uploads are socket RPC, not bearer HTTP fetches.
Web Locks serialize retained read-stage-rotate-refresh-commit, including definitive rejection cleanup, across tabs. Read
the latest stored session inside the lock, never an old in-memory token: a different tab may already have rotated it.
The staged identical successor is resumed after a crash. Browsers without Web Locks may refresh but refuse unsafe
rotation rather than race another tab.

`/pair` clears its fragment before startup/discovery, has no referrer or analytics, and supports v2 invitation links,
headless v1 bootstrap links and same-backend-origin local bootstrap secrets. The static hosted app does not itself
serve the backend's loopback UI. The page confirms the address/ID and full-owner access, persists the claim proof before
redemption, shows the comparison code and polls no faster than once per second with Retry-After/backoff. It stores
credentials before ack; interrupted delivery can resume from IndexedDB on `/pair` without retaining the invitation
secret. Interrupted ack is retried on connection. Adding an address happens only after the receiving user's Pair choice.

Backend settings embed Devices: this-device labels, rename, platform, connected count, creation/last-seen/expiry,
revoke/sign-out with last-active-device recovery warning, pending grants and cancellation. Add a device defaults to
confirmation and displays a QR, private copyable link and countdown. Disabling confirmation warns about full access.
The app-wide approval dialog traps focus, compares the code and approves/denies the exact claim. Requests queue per
backend; claimed grants can also be reviewed from Settings after a reload.

Optional-mode migration never waits on or interrupts ordinary work. Persisted proofs are registered once per page
lifetime (idempotently after reload), then polled every 20 seconds, or 10 seconds with Devices open. Errors back off;
429 prevents page-driven polling before Retry-After. A quiet per-backend notice and Devices show the comparison code;
expired/denied enrollment offers a fresh explicit request. Approval stores/acks and reconnects authenticated. Push sync
includes the authenticated session ID in its signature, re-registering an existing subscription under that session.
Keep the backend optional until known browsers and offline clients have been approved and have re-registered push.

Existing shared artifact URL leases already remint before expiry and on image/video errors, and preserve video position
when swapping sources. Failed remints retry without refreshing the rest of the page; downloads mint at click time.
This works with ten-minute session-bound URLs without sending device tokens into media/download URLs.

## Projects sidebar: Needs you

Feature `project-repository` adds optional `ProjectSummary.repository`: true if the project folder or an ancestor
contains `.git` (file or directory) or `.jj`. The server caches detection by path and refreshes it on project list;
clients treat the absent field as a repository so older backends keep showing code-related settings.

Feature `sidebar-attention` adds optional `ProjectSummary.attention`: separate open question/warning counts,
Your steps, review and waiting counts with the next return instant, failed workers/threads and all running workers.
The steps count and first task ID are optional for compatibility. Review and Your steps each count requests, not
parts. A request counts once in its most urgent state. Question and warning counts still count each open item
waiting on the owner, and the first question, warning and steps links open the actual item, even on a part.
The existing activity supplies coordinator
state and unread replies. Summaries are computed by the existing server board/worker/thread watches, persisted
beside activity and pushed through `project.state`; clients never watch every project's board. Missing summaries
retain the older activity-only behaviour. On upgrade, missing summaries and caches from before request-level
counts are rebuilt once from durable documents, without opening Harnesses or starting agents.
A closed project's next waiting deadline has a small server timer: only when due does it open that project and let
the board's existing return-to-review transaction run. Archived projects never arm this timer.

The sidebar gathers questions, warnings, failures, Your steps and reviews across backends in a warm, borderless
**Needs you** tint (T655), with a count pill for outstanding actions (not just rows). Each item is one line: its kind
icon, its words (for example “1 question” or “2 with your steps”), the project name in muted text, and the always
visible Later clock at the right; the warm tint replaces the old border, shadow and jump arrow. Three rows show, with a
keyboard-accessible “N more” disclosure; empty means no panel. Questions and failures lead, then steps, then reviews.
A steps or review row opens the first matching task when known; otherwise it opens the project. Waiting tasks are not
urgent until the server returns them to review. Later rows stay one line with their return date.

Below are one-line 32 px rows on desktop and 44 px in the phone drawer (T655): each project and each coordinator is a
picture or colour mark, its name, and a trailing indicator aligned at the right edge. The indicator is one count pill
(amber for questions, warnings and steps; red for a failure; grey for a review-only project), or for a working project
a spinner with the worker count, or for a quiet project its compact age (`38d`); an unread dot sits beside it. Tooltips
spell out the full status; the row itself no longer names the ask kind, because the mascot badge, tooltip and Needs you
list carry it. The open project and its coordinators share one soft card; the coordinator the page is in is the raised
row, and New coordinator is a quiet row without a dashed box. The Later clock hides until row hover or keyboard focus
on desktop (120 ms fade) and opens on a 500 ms touch long press; Needs you rows keep it visible. A number fades when it
changes, the coordinator list slides and fades over 160 ms, and reduced motion turns all of it off. An open background
job stays in the row's tooltip and accessible name. Older backends without coordinator totals keep their background-jobs
note when no count or age shows and in the tooltip. Project order stays fixed.

Backend headings are one line at 28 px (32 px on phones). A backend that is not ready shows one quiet status beside its
name — “Reconnecting…” with an amber pulse while it retries — and no separate waiting line; the retry counter stays in
the tooltip and Settings. Add stays a small icon. Archived is a quiet “Archived” and count row at the same smaller
height, with indented archived rows, their open link and Unarchive control. The collapsed 56 px rail keeps its stacked
icons and per-project counts; the phone drawer uses the same expanded panel with the taller touch sizes.

The footer is one toolbar (T655): Usage and Settings chips with icons, and the short version link at the right; the
former descriptions “Subscription limits”, “Project, computer, device” and the full identity stay as tooltips and
accessible names, and an active self-update control still sits above the toolbar. The 56 px rail keeps its stacked
footer buttons. Backend groups and Add remain; the Needs you count and rail counts use the same summary.

**Android drawer and tablet sidebar (T656).** The 304 dp drawer and expanded 264 dp sidebar use the same one-line
layout with 44–48 dp touch rows. The open project lists its coordinators and New coordinator. Full status and retry
counts stay in accessibility descriptions. On supported backends, hold a project, coordinator or eligible Needs you
row for Later, or tap the separate clock in Needs you. Board choices come from a fresh board, scoped to the row;
multiple matches open a chooser first. Pull requests keep their own Later and Bring back actions. The collapsed
56 dp tablet rail keeps the project tiles and stacked footer controls.

**Actionable failures (T473).** The coordinator Tasks badge and project sidebar use the same server failure
selection. Failed workers and jobs with a task count only while that task is open and unarchived. Taskless failed
workers count until released or acknowledged; taskless failed jobs count until archived or acknowledged. Multiple
failed runs represented by the same failed task row count once. Web and Android show outstanding failures without
a visible failed task row in the Tasks list's **Needs you**, even when a search or filter hides their task.
The row opens the worker transcript or thread. **Dismiss** acknowledges that exact run across devices without
changing the task, releasing a worker, or deleting its transcript. A later failure can surface again. Closed projects'
old attention caches are rebuilt once using the same rule without opening a Harness. Transcript status and history
still show past failures even when those failures no longer count toward attention.

## Topology

- A static web app connects to multiple independent backends over HTTPS/WebSocket. Each backend owns its local
  projects, conversations, credentials and tools; clients never open backend databases directly.
- Default server binding is loopback. Browser origins must be explicitly allowed; the Origin check is not user
  authentication. Keep current installations on a trusted private network, not the public Internet.
- Deployment targets, suggested backends and private service/build values live in ignored `deploy/local/` files.
  The watcher runs from the stable checkout. It archives the selected commit, checks it, publishes the web app,
  drains and updates each backend independently, health-checks and rolls back failures. Intermittent targets remain
  pending and catch up when reachable. Deployment state and installed watcher identity may be overridden locally.
- The archived web build receives the stable absolute local backend-list path via environment, never private config
  copied into the source archive. Missing config publishes no suggestions. Legacy in-tree targets remain a read-only
  transition fallback. Public examples are never automatically deployed.
- User-mode backend units may be supplied locally; system units remain managed by the host's configuration.
  `README.md` documents setup and the local files. New installations must configure browser origins explicitly.
- Protocol features are additive; a client hides unsupported capabilities rather than assuming every backend updates
  at the same time. `coordinator-overview` opts into `overview.get`; it is not part of the legacy feature fallback.
  Native build origins and app-link hosts are generated from private build properties.

## Tools

- Tools run on the backend's machine, against repos checked out there.

## Command MCP servers and reviewed import (T142 / D72)

Any paired device may add a backend command server after explicit confirmation
of the exact executable, argument array, working directory and environment names
(values masked). Changing the executable or arguments requires confirmation again.
Commands run directly, never through a shell, with the backend user's PATH via
`childEnvironment`. Environment overrides live only in `mcp:<id>` credentials,
not definitions, diagnostics or prompts. The installed pi-mcp 1.10.0
`StdioTransport` provides process-group shutdown, bounded framing and stderr capture.
Connections start lazily on discovery/use or explicit refresh; idle children stop
after five minutes. Crashes reconnect with 500 ms–30 s exponential backoff, never
replaying an in-flight tool call. Disconnect/remove/backend shutdown cancel restarts.
Settings show status and a bounded, secret-redacted stderr tail. Cached tools retain
the existing deferred discovery, project/role restrictions and Off/Ask/Allow policy.

JSON import accepts `mcpServers` or a bare server map. Clients review valid and
invalid rows before any save, select entries, and rename collisions. Command rows
require the same command confirmation. HTTP aliases are accepted; only Bearer
Authorization headers map to write-only tokens; unsupported headers are explained
rather than silently lost. Explicit SSE imports use a small bounded HTTP+SSE
adapter with same-origin endpoint enforcement, bearer credentials and no replay;
stdio and Streamable HTTP use pi-mcp directly. Import text/secrets remain
transient client state and are never exported to project files. Android clears
secret forms on activity/theme recreation rather than saving them. Omitting
command env overrides on an edit retains existing values; remove/re-add to clear
them all.

## MCP servers

T154: Web and Android offer Copy sign-in link next to Sign in. Copy starts
consent without opening a browser, or reuses the current in-memory pending URL;
the hint tells the owner to open it in their signed-in browser and come back.
The pending Paste callback URL field remains visible. Authorization URLs are
never persisted. A callback browser without the initiating local state/session
shows “Sign-in almost done” and a full callback Copy button, without submitting
the code. It strips the address-bar query and keeps the copy value only in memory.
Automatic completion requires a locally saved backend/flow pair and that flow
still pending on the authenticated backend. Callback query parameters never
select a backend. On web, clipboard failures leave a selectable URL for manual
copy; Android reports a failed copy instead of claiming success.

Keep the existing binding: authenticated device session ID, not socket ID and
not backend-wide. The same paired session can reconnect/reload and paste; a
different paired session cannot complete or cancel it. Access/session-token
renewal retains that identity; revocation, re-pairing or backend restart requires
starting over. Auth-off connections remain socket-bound
because they have no authenticated device identity. PKCE, issuer validation,
ten-minute expiry and consume-before-exchange remain unchanged.

Web settings (stage 3) are gated by `mcp-servers`. Backend settings → MCP
servers lists status and tool count, adds backend-provided presets or a named
URL, and opens server details. Details offer write-only pasted-token connection,
refresh, disconnect, confirmed removal, and a filterable plain-text tool catalogue
with Off / Ask / Allow. Catalogue rows are compact: name and server hint share
one line, a one-line plain-text description expands on click/tap to its full text,
and a smaller policy control sits inline on desktop (below on phone). Normal
desktop rows target 56–72px. Annotations are labelled as server hints, not
guarantees. OAuth-capable presets (including Notion) and saved OAuth grants show
Sign in using `startMcpOAuth`. Live flow events and `mcp.list` restore waiting,
failed, cancelled, expired and connected states. Pending sign-ins offer Cancel
and a write-only Paste callback URL field for completion on the initiating device.
Project settings → MCP starts every server and role disabled; coordinator, workers
and background threads are independent choices saved on change. Existing board
questions carry exact-argument approvals, including long JSON on phone screens.

**The MCP dialogs are one scroll region (T161).** Add/edit, Import JSON and Confirm command keep the ordinary narrow
dialog width (32rem, 36rem for the JSON and command reviews) and may use the height the screen has: at most
`min(90dvh, 52rem)`, with a header and footer that stay put and one scroll region between them
(`lib/dialog-layout.ts`). The preset catalogue from T157 then scrolls with the fields and is never a box with its own
scrollbar inside the dialog: nested scroll areas were the bug (the catalogue was a 254px window in a 512px dialog, and
the footer buttons scrolled away from the fields). The width is deliberately unchanged: what was wrong was text that
could not wrap. A preset's description used `truncate` (nowrap), so its min-content width became the grid column's and
the content spilled past the dialog's edge on a phone; descriptions and preset prose now wrap (`break-words`), the
scroll region, the form column and the inputs may shrink below their content (`min-w-0`, `width: 100%`), and no part of
the dialog scrolls sideways. Only the shared primary submit keeps the primary emphasis; Cancel and Back are ghost
buttons. The server details view keeps the ordinary page scroll for its tool list.

Android Project settings → Skills sits beside MCP and requires `project-skills`. With `skills-marketplace`, it also exposes marketplace attach/detach, GitHub registration, sync and pinning, a daily-check switch, plugin source commits and unsupported-source reasons, and approved history with rollback confirmation. A scrollable review dialog shows the exact candidate, including each plugin's repository and commit. Synced skill labels identify their marketplace, plugin, version, removal and replaced local copy.
It shows found/offered counts, All/Offered/Off/New filters, project/built-in/global
source groups, New decisions and shadowed-folder notes. Read-only details show
the winning SKILL.md path and hidden paths. A switch is on for any non-empty
role list (subsets say “Some roles”); switching on writes all three roles and
off writes none. Session-owned optimistic edits batch after one second of quiet,
keep saving when the screen closes, and revert with a snackbar on failure.
Project-scoped changed pushes refresh the catalogue without replacing pending
edits. The footer explains backend/project scope, next-turn application and
continued file readability. Conversation Info shows positive `skillsHeldBack`.

Android exposes capability-gated Backend settings → MCP servers and Project
settings → MCP. Backend screens list status/tool counts, presets or URL setup,
write-only token entry, OAuth, refresh/disconnect/removal, and compact searchable
plain-text tool rows with Off/Ask/Allow. Project enablement and role choices
start off. Server descriptions are untrusted text, never Markdown or links.
Android starts OAuth against BuildConfig.APP_ORIGIN (the configured web origin);
the backend still validates its allowlist. There is no per-backend web-origin
field in discovery/hello: an origin mismatch is explained, not guessed from the
socket URL. The exact /mcp/oauth/callback HTTPS app link uses the existing
configured app-link host. State maps only to the initiating in-memory backend
session; callback completion reuses its client. Custom Tabs return through that
link when the OS permits, with Paste callback URL as recovery. Pending flows and
callback URLs are never saved in Android state or storage; process death requires
starting sign-in again. OAuth status broadcasts update progress and cancellation.

Stage 2 adds server-owned OAuth flows through the allowlisted web origin at
`/mcp/oauth/callback`, with a pasted redirect fallback for unpaired browsers.
Pending flows are one-use, ten-minute, URL/device-bound state and PKCE; grants
and dynamic registrations remain in URL-bound `mcp:<id>` credentials. pi-mcp
owns discovery, issuer checks, PKCE and serialized refresh; Kemiri owns routing,
expiry, cancellation, status broadcasts and secret-safe errors. Invalid grants
require sign-in, not automatic browser launches. Notion supports OAuth or an MCP
token. Web and Android settings and Android app-link interception are described above.

Ask requests remain answerable for seven days. The exact-call approve-once
window lasts fifteen minutes from the answer, not from the question. Expired or
removed-tool/server requests withdraw their open board questions. Invalidated
receipts for closed projects survive until the next project bind can withdraw
the board question; a list or removal without a binding cannot forget it.

The core is backend-global remote Streamable HTTP with pasted bearer tokens or
OAuth. T142 adds command and explicit legacy SSE transports plus reviewed imports
as described above. Definitions and
cached catalogues live in `mcp/servers.json`; project/role enablement defaults off.
Credentials use a separate MCP namespace in the harness credentials file, with a
versioned token/OAuth record supporting stage-2 refresh grants.

Use standalone pi-mcp transport/client primitives if the Bun compatibility probe
passes; never its CLI extension. Require HTTPS except loopback development HTTP,
reject URL credentials, and reject redirects rather than forwarding authorization.
Never expose transport errors verbatim. Tool descriptions and results are untrusted.

Tools register before scripts as deferred, tools-only durable tools under
`mcp__<server>__<tool>`. Discovery is namespaced; no schemas enter the 3,000-token
inline catalogue. A short, harness-written server summary names connected servers
only. Registration filters project and role; execution rechecks live policy.
With pi-durable 1.6.0, extensions declare their own code-mode namespaces. Code
mode sees one discovery-only extension per active MCP server in the selected
role. The role extensions and live permission checks still control execution.
The namespace heading stays stable when deferred tools appear. pi-mcp's new
`mcpServerSummary` is not used because it can surface remote instructions.

Off refuses, Allow executes once, and Ask returns immediately with a board question.
The owner confirmed this nonblocking flow (Q147). Options are Approve once, Always
allow this tool, Deny. Once binds the project, conversation, server, tool and exact
argument hash, expires, and is consumed before dispatch. Workers route questions
to their coordinator. Answers wake through the existing board route; writes are
never automatically retried after an ambiguous failure. Approval storage and board
routing sit behind a small interface. D72 permits command provisioning from any
paired device after confirmation.

Compatibility: standalone `@earendil-works/pi-mcp` 1.10.0 runs under Bun with
pi-ai/pi-durable/pi-codemode 1.10.0. It tightens schemas, OAuth callbacks and
transport close deadlines. Its client follows catalogue pagination and the
Streamable HTTP transport accepts an injected `AuthProvider`.
The fake peer proves initialization, bearer auth, GET-stream list notifications,
search/describe/call and restart. No CLI extension or fallback SDK is installed.
Transport headers are time-bounded, catalogues limited to 1,000 tools/2 MiB per
message, and redirects rejected. Known bearer/access/refresh values are redacted
from cached metadata and call results as defense against reflected credentials.

Storage: `mcp/servers.json` holds definitions, tool policies, cached catalogues,
connection intent, per-project role choices, and exact-call approval receipts
(seven-day questions, fifteen-minute approve-once windows from the answer). `credentials.json` holds `mcp:<server-id>` entries, hidden from provider
credential RPCs. The normal pi credential union supports token (`api_key`) and
OAuth (`access`, `refresh`, `expires` plus grant metadata); MCP adds
`mcp: {version: 1, serverUrl, oauth?, env?}` and refuses a URL-mismatched credential.
`oauth` holds pi-mcp discovery, registration and token state; the top-level
access/refresh/expires mirror it for redaction and diagnostics. PKCE verifier
and pending OAuth state exist only in memory, not the credential file. Both files
are 0600 atomic JSON. No secrets are stored in project files. Disconnect disables
registration/calls until refresh; restart preserves intent and cached metadata,
but reports disconnected until a lazy call or explicit refresh reconnects.
Scheduled worker runs follow coordinator scope; scheduled background threads
keep background scope. Old conversation role upgrades preserve other filters.

Settings RPCs: `mcp.list` (including presets), `mcp.add`, `mcp.token.set` (null
clears), `mcp.refresh`, `mcp.policy.set`, `mcp.remove`, `mcp.disconnect`,
`mcp.project.get`, `mcp.project.set`. Capability: `mcp-servers` (not assumed for
legacy hello). Server responses contain only auth kind/hasCredential, never
credentials. Tokens are write-only; generated Android token DTO diagnostics are
redacted. `mcp.oauth.start {serverId,redirectUri}` returns flowId,
authorizationUrl and numeric expiresAt; an empty authorizationUrl means the grant
was refreshed without browser consent. `mcp.oauth.complete` accepts flowId/state/
code/iss or a full redirectUrl, consumes before exchange, then connects and returns
the server. `mcp.oauth.cancel {flowId}` aborts. `mcp.oauth.changed {flow}` broadcasts
pending/succeeded/failed/cancelled/expired; `mcp.list` includes optional oauthFlow
and signing_in/needs_sign_in server statuses. Completion/cancel bind to the
initiating device session (or the original socket without device authentication).
Authenticated tabs can reload/rejoin; backend restart discards pending flows but
preserves completed grants. Cancellation never drops an already-rotated refresh.

The web helper `startMcpOAuth(backend,serverId)` saves only backend/flow IDs under
`aiki.mcpOAuth.<state>` and opens consent (or leaves settings open for copy-only
start); the callback strips its query before async completion. Old backend-only
routes safely fall back to copy-back. No routing authority comes from callback parameters. An
unpaired browser shows Copy URL for pasting into the initiating device. Android
must intercept the same stable callback path and submit its full URL to the
originating backend using its existing device session; never store MCP tokens
on the phone. Stage 3 owns settings screens. DCR is supported; missing DCR reports
that a registered client is required. Hosted client metadata documents and
pre-registered-client configuration are not implemented (fixed callback path).
Installed shells add only their two fixed HTTP loopback callback origins
(`localhost` and `127.0.0.1` at the actual bound port), matching the shell's
existing auth/WebSocket rule. Source backends still require explicit origins;
no Host header or arbitrary redirect address can extend the allowlist. OAuth
start errors reach the web UI as the backend's safe reason rather than a generic
message. Registration failures report HTTP status and recognized OAuth error
codes, never remote descriptions/bodies that could reflect secrets.

Real published pilot.2 reproduces the missing callback-origin failure on both
hostnames before discovery. A patched standalone build and an explicitly configured
dev backend both complete Notion discovery/DCR and open authorization, which leads
to Notion's account login. No real Notion account or grant was used. Fake peers
continue to prove completion, session binding, PKCE and secret-safe error mapping.

Measured by `packages/server/test/mcp.test.ts`, using a synthetic createSetup
project and chars/4 (ceiling), replaying the effective system sections and model
tool definitions, with the inline catalogue included exactly once:

| Case | Estimated tokens |
| --- | ---: |
| No MCP enabled | 16,512 |
| One connected 71-tool synthetic Notion-sized server | 16,574 |
| Increment (summary, framing and namespace heading) | 62 |
| Summary text alone | 45 |
| Full synthetic catalogue (234,473 characters, never inlined) | 58,619 |
| Actual `searchTools("page search", {namespace:"notion", limit:3})` result (8,985 characters) | 2,247 |

Fixture descriptions plus schemas are 2–4 KB/tool. The inline codemode section
adds only a heading when the server is enabled and stays byte-identical when its
catalogue fills. Deferred tools consume none of its 3,000-token declaration budget.
Baseline is the full Kemiri prompt, not the
inline budget. Search cost is incurred only if the script returns/prints those
three results; scripts may instead retain them privately and return filtered data.
These are heuristic context costs, not provider billing/tokenizer measurements.

## Code mode

- pi-durable's `codemode` extension, installed for the coordinator and every worker alike: always on (no setting),
  offered alongside the tools themselves, not instead of them — the model may call a tool directly or write a
  script that calls `await tools.<name>(args)` in one round trip. One `CodemodeSandbox` (a worker-thread pool, 256 MB
  per script) is shared by every project a backend opens. Pi 1.10 lists namespaces in a compact prompt; scripts
  can use `api("namespace")`, `api("tool_name")` or `api({query, namespace})` to discover their actual callable
  tools. Deferred MCP declarations are still absent from the model prompt. Kemiri uses the role-filtered cached
  MCP catalogue and keeps existing connection, approval and dispatch checks; it does not wait on pending namespaces.
- `callers` on a tool (pi-durable's own mechanism) decides what a script may do versus what only the model may do
  directly: starting, messaging, stopping or forgetting a worker, and saving, deleting or running a schedule, stay
  model-only; reading them (`worker_list`, `worker_peek`, `schedule_list`), and all of memory (`memory_*`), are open
  to scripts. A script can never start another script (pi-durable's own `codemode` tool is `callers: ["model"]`).
  Pi-durable's `models.*` APIs (catalog, classifiers, image generation) are off. Kemiri's read-only `model_list`
  tool is callable from scripts and exposes ready model names and IDs, not model execution.
- The coordinator's tool-call cap (`tool-caps.ts`) wraps `codemode` like `bash`/`powershell`, so a whole script is
  capped the same way a long `bash` call is; a nested `bash` call a script makes is capped too, for free, since the
  cap wraps the tool by name in the registry and a nested call resolves the same wrapped tool a model call would.
  Workers keep neither cap.
- The extension must be installed last in the registry: pi-durable orders prompt sections by each one's first
  install, not anything structural, so installing `codemode` before the extension that renders the SYSTEM.md
  preamble put its section ahead of the preamble pi-durable always expects first.
- Web: a `codemode` call is its own card (not a coding tool, so it breaks a coding group): a one-line summary, the
  script collapsed on its own toggle and shiki-highlighted, the nested calls as slim lines (live from
  `pi.live.nestedTools` while running, from the result's `details.calls` once settled), and the script's own output.
  A nested `bash`/`powershell` call that exited non-zero reads amber, like a plain `bash` card; any other nested
  failure, or the call itself, reads red and collapsed like any other failed tool.

## Conversations

- A project is a directory on a backend's machine, picked with the app's folder browser.
- One root coordinator conversation per project. The user talks only to
  it. It only plans, delegates and reviews; workers do the edits.
- The coordinator decides per worker whether it needs isolation (its own
  jj workspace) or works in the shared checkout. Nothing is fixed in code.
- Project storage lives in the data directory, not in the repo.

### Web and Android chat views

General, area coordinators and background jobs start in **Clean**. More actions → Chat view and
Settings → Appearance → Chat view set the same browser preference (`kemiri.chat-view`). Worker pages share it too
(T694), so they start in Clean and offer the same Chat view switch. **Advanced** renders the full list from `buildTranscript`. The view preference does not change model input, storage, Usage or the wire.

`apps/web/src/lib/chat/clean-transcript.ts` projects those same rows without changing them. Between visible messages,
one line names the highest-priority event (worker report, incoming coordinator message, board echo, check-in;
newest breaks ties) and spans the inputs' times. The line and each merged run use the newest input's key so
prepending history preserves the disclosure. Opening a disclosure suspends bottom-follow except for Android’s live steps at the bottom. Work-log and peer links
open their enclosing disclosures before the normal anchor scroll. Browser find searches mounted content only.

At admission the server sets `entry.data.harnessInput` (`checkin`, worker `report` or `failure`, `board`,
`reports`, thread `message`, `finished` or `failed`) and the worker or thread `sourceId` when applicable.
The existing opaque entry data survives passive writes, history and live delivery without changing model content.
Owner chat projects as `owner`; `brief`, `usage`, `alert` and `approval` also stay visible. A held batch keeps
ordered `heldInputs` labels, not just its first prefix. Mixed batches stay visible; peer IDs still resolve cards.
Web and Android use the label to choose a parser, the old wrapper for display details and prefixes alone for
unlabelled entries. Coordinator notes already have a distinct entry kind.

When any harness input (including board notes and approvals) needs no answer, the coordinator instruction asks
for exactly `[quiet]`, never for owner messages, warnings or questions.
A normal final text works across providers without a tool round trip or interpreting an empty response as success.
Models still add words after it ("[quiet] unison next."). A reply that starts with the marker counts as quiet when the
rest is one line of at most 80 characters with no question, warning or follow-up sentence; otherwise the marker is
dropped and the rest shows as a normal reply. The marker is never rendered, not even a streaming start such as
"[qui" (`fixtures/clean-chat.json` has the shared cases, including a `shown` list of the reply texts).
Clean folds a quiet reply into adjacent activity regardless of the previous input. Without activity, it
omits the marker but retains thinking and calls in work details. Saved answers, questions, error parts and failed
calls stay visible. Advanced and expanded details show “No reply needed” instead of a reply with a mascot. Only unlabelled check-ins use the old
single-line, 80-character heuristic with question, action, failure and tool guards. Failed workers, job outcomes, errors, stops and notices remain rows;
blocking questions keep their own controls. In Clean on web and Android a live run takes precedence over an outstanding board question.
Until the reply or terminal notice appears, the working mascot and shimmering label describe the current tool
(including nested calls), or say “Thinking…” between calls. Reduced motion keeps the label and mascot still.
The row counts tools and outgoing messages and opens the pending steps in place.
Tool-only turns and outgoing cards join the next reply's steps; without a reply, completed work gets a standalone
disclosure. Thoughts and usage are details, not counted steps. Clean omits keep-warm, cache warnings and coordinator notes.

Shared web/Android vectors: `fixtures/clean-chat.json` is an array of synthetic conversations. Each has a `name`,
`items` (chronological transcript rows with only relevant fields), optional `viewing` (default `main`) and `running`
(default false), and an ordered `expected` array. A string is a visible original row key. `{fold, groups, more, start?, end?}`
uses the headline input key, ordered arrays of original keys (one per event or merged check run, including quiet
answers), count of other non-check events and optional epoch milliseconds. `{reply, before, steps}` gives a visible
turn key, keys of earlier work under its disclosure and the total step count. `{work: [...]}` holds standalone work keys;
`{working: n}` gives the live count. Web runs them in `apps/web/test/clean-transcript.test.ts`. Android runs the same vectors in `CleanTranscriptTest`.

On Android, More actions → Chat view and Settings → Appearance → Chat view share `DeviceSettings.cleanChat`.
`CleanTranscript.kt` reconstructs turns from the original lazy rows. `CleanTranscriptList` inserts disclosure headers
and exposes the original children as keyed lazy items only when open. Entry and peer links expand the enclosing
rows before scrolling. Opening a disclosure uses the transcript's position keeper, including the blank space above
short conversations. Advanced and worker chats bypass the projection.

### Your messages

In a coordinator or job chat, leaving the latest reply shows a one-line chapter bar beside the existing
return-to-latest control. The nearest delivered owner entry at or above the landing line under the bar
is current (within two pixels). Up goes to the last stop strictly above it, Down to the first strictly below.
Web also handles Alt+↑, Alt+↓ and Alt+Y. The bar text and More actions → Your messages open the same
chronological day-grouped list at the current chapter, in a desktop panel or a phone sheet. Workers have no stops.

With `chat-chapters`, `conversation.page` with `chaptersOnly: true` and optional exclusive `before` scans
that coordinator's durable conversation newest first. It returns `entries: []`, up to 50 `chapters` oldest first
and `hasEarlierChapters`. The first entry ID is the next boundary. Previews use owner provenance (including task
feedback and saved-answer questions), with the compaction input exclusion for legacy `pi.user`. They omit
leading quotes and image bytes. Without this feature only loaded stops are available and the list is hidden.

Both clients resolve entry IDs to original user rows in Clean and Advanced, not to the activity around them.
A jump pauses following and extends the existing contiguous history in pages of up to 500 before scrolling and
outlining the row. Retry continues from the oldest successful page. Web suspends live-window trimming while
reading history so new output cannot discard the anchor. List paging is independent of transcript paging.

### Messages waiting in the queue

The web sends every message with `whenBusy: "steer"`. While a run is busy, pi-durable keeps the input in the
conversation's `pi.inbox` and places it as a `pi.user` entry at a boundary: a steer at the run's next tool boundary
(one at a time, in submission order), a follow-up when the turn ends. The text used to leave the composer and show
nowhere until then. Feature `queued-inputs` shows it (design decisions in order):

- **What the server adds** (`packages/server/src/queued-inputs.ts`; a `QueuedInputs` per watch, the window tracker in
  `window.ts` applies it): `ConversationView.queued` lists the inputs waiting (`id` = submission ID, `requestId`, `mode`,
  `text` without the `[task T7] ` prefix, `taskId`, `images`, `at`); absent when none wait, so the ops stay empty-free.
  `pi.inbox` was already in `docs` but has no request ID, no time and, once placed, nothing linking an item to its
  entry. When an item leaves the queue the watch reads the durable submission record (`placed`/`done` carry the entry) and
  tags the `pi.user` entry with `submissionId`, in the same view update that emptied the queue. `at` is the time the
  server first saw it (the submit, or the first watch), in memory only. Every sender queues here, the harness's own
  notes too (worker reports, check-ins, thread notes); the app tells them apart by text and draws only typed ones.
  Worker conversations (read-only) get no `queued`.
- `conversation.submit` answers with `status: "queued" | "placed"`. A re-sent `requestId` finds the original admission, so
  Resend cannot admit it twice.
- **Withdrawing one** (`conversation.withdraw { projectId, threadId?, submissionId }`, pi-durable's
  `abortSubmission`): `withdrawn`, `already_placed` (the run took it first) or `gone` (settled unanswered earlier, or not
  this conversation's). Abort still withdraws all of them; the app keeps the text of what Stop took (below).
- **What is left over is not lost.** A follow-up or steer still queued when a run ends is placed at the final boundary and
  continues the run; after a failed run `afterFailedRun: "continue"` (`runtime.ts`) starts the next run with it. Tests:
  `packages/server/test/queued-inputs.test.ts` (steer, withdraw, follow-up left over, duplicate request ID).

Web (`lib/waiting.ts` pure, `lib/waiting.svelte.ts` state, `UserMessage.svelte`, wired in `ProjectChat.svelte`; threads use
the same code through `threadId`):

- A waiting message is the user's own bubble at the end of the transcript, below the running turn: a quieter bubble
  (translucent, outlined, dimmed), a status line with three pulsing dots ("Waiting · reaches the coordinator at its next
  step", "… the thread …", or "sent when the current turn ends" for a follow-up) and **Edit** / **Cancel**. Several stack in
  order; a task chip shows above, as on a sent message. Pulse, rise, slide and ring are off under reduced motion.
- **Hand-off**: the waiting bubble and the entry the run places it as are one element. The key is `msg-<requestId>` for
  what this screen sent (`WaitingMessages.inputKeys`: submission -> key, handed to `buildTranscript`) and
  `input-<submissionId>` for anything else, so a message sent from another device or before a reload hands over too.
  Matching is by submission ID, never text; only an entry the server could not tag falls back to "a new untagged user
  entry with the same text, once each". On hand-off the status line slides away, the bubble fills in and one soft ring
  settles; the time and copy button take its place.
- **Edit** withdraws it and puts its text (and task) back in the composer in front of what is being written
  (`Composer.restore`); **Cancel** withdraws it. If the run took it first, a note says so and nothing changes.
- **Stop** withdraws every waiting message. A message that leaves the queue with no entry and not by this screen's own
  Cancel/Edit stays as a "Not sent · taken out of the queue before it was read" bubble with Resend, Edit and Dismiss, so the
  text is never lost (kept in memory; a reload forgets it).
- **A send that fails** stays as a bubble with its text and the error, with **Resend** (same request ID), **Edit** and
  **Dismiss**; the composer clears either way. On a backend without `queued-inputs` the old behaviour stays: the text goes
  back in the composer and the error shows above it.
- **Resend** on web and Android submits without touching the composer (`keepDraft`). An ambiguous admission keeps its
  original request ID (Android keeps it with the draft). For a withdrawn input use `resend-queue-<submissionId>`; for
  a terminal model error use `resend-entry-<entryId>`. Both clients derive the same conversation-scoped key and disable
  the action in flight. The original failed question reads **Resent** when admitted; a withdrawn bubble disappears.
  The replacement is an ordinary new message. A successful answer supersedes intermediate errors; automatic retries,
  stopped runs and tool errors do not enable Resend. Android also tracks withdrawals between consecutive live views.
- The backend projects `resend` on owner chat entries and queued inputs, not harness notes. It carries the original text,
  task, code anchors, file IDs and ordered pasted image IDs, not generated prompts or extracted file text. Submit resolves
  `imageIds` in the destination conversation with image type and size checks. The entry's `requestId` reconciles the
  action across devices and reconnects even when a fresh watch has no queue placement tags.
- A send while idle shows nothing extra (the entry arrives at once); only sends made while a run was busy, or that failed,
  get a bubble.
- Reconnects: the comparison of two views restarts after the watch was away, so entries placed meanwhile are not taken
  for withdrawals. A queued answer the view never lists (the run took it first) is dropped after 4 s.

**Android** (`features/chat/Resend.kt`, `CoordinatorChatState.kt`, `ChatScreen.kt`): each retained chat watches for
withdrawals and reconciles resends by request ID. Not sent has **Resend** and **Dismiss**. A failed initial submit stays
in the composer with **Resend** on its send button. Web's in-queue Edit and Cancel controls are not on Android.

## Adding a project: the folder picker

- The browser cannot see host paths, so the picker (`FolderPicker.svelte`, "Choose a folder") asks the backend:
  `filesystem.list` (one directory's subfolders), `filesystem.complete` (folder names for a typed path) and, to change
  folders, `filesystem.create`, `filesystem.rename` and `filesystem.delete`. Server side: `directory-listing.ts`
  (list, complete) and `directory-edit.ts` (create, rename, delete, name rules, safety checks).
- Features: `filesystem` (list), `filesystem-complete` and `filesystem-edit` (create/rename/delete). The app hides
  what the backend does not advertise: no completion means a typed path is only followed on Enter, no edit means no
  "New folder" and no ⋯ menu on rows. New entry fields (`repoKind`, `modifiedAt`) are optional;
  an older backend simply shows no time and a plain "repo" badge.
- Backend-wide fuzzy search is available as `filesystem.search` behind `filesystem-search`. The folder listing and
  completion requests are unchanged. The web picker warms search on open with `{ query: "", refresh: true }`, then
  sends plain-text queries immediately with the absolute browsed path (ranking only). It repeats the current query
  every 150 ms while building, discarding cancelled or superseded answers. A missing feature means local filtering
  as before, with a note about the scope. Empty queries return no ranked entries; path
  input beginning with `/` or `~` continues to use completion. Each response carries up to 100 ranked entries with
  `isProject`, the existing `DirectoryEntry` fields and `ranges` (half-open UTF-16 indexes into the absolute `path`).
  `indexedCount` counts indexed folders, `matchCount` counts matches before checking existence, `building` means
  repeat the query after a short wait, and `truncated` means the index reached its folder count limit. A superseded
  request settles with `cancelled: true` and no entries; apps must also ignore late answers to older queries.
- Android uses a full-screen `ProjectDirectoryBrowser` from Projects Home and the projects drawer/sidebar. It opens
  with a focused search field and warms the index, cancels the previous coroutine on query changes, and polls partial
  answers while building. A lazy ranked list shows the name and home-relative parent with UTF-16 matches marked,
  repo/project markers, tap to Use/Open, and a separate browse-into arrow. Empty input lists the current folder with
  parent, Home, hidden-folder and Use/Open-this-folder actions. Absolute and `~` paths use completion if supported and
  can be browsed or used directly. A backend without search filters the current listing only. Loading, index/result
  limits, empty matches and retryable errors stay in the picker, not in the underlying drawer.
- `folder-search.ts` owns one lazy worker thread per backend (`folder-search-worker.ts`, bundled in binary installs).
  It stores folder names and metadata only in memory, uses partial results on first build, keeps the old index during
  age-based refresh, and drops the worker after ten idle minutes. Opening after 30 seconds refreshes the tree; project
  changes and picker edits invalidate it. The next query rebuilds an invalidated index. The worker checks cancellation
  at regular checkpoints; neither traversal nor ranking blocks the server event loop.
- `folder-search-index.ts` walks visible folders under the backend home plus parents of projects outside home,
  breadth-first to eight levels and 100,000 directories. It lists repos (`.git` or `.jj`) but does not enter them,
  skips dot folders and common heavy directories, and lists directory symlinks without entering them. It skips nested
  Linux mounts and does not descend across devices. Reads use at most 24 concurrent directory operations with a
  two-second deadline per operation; a timed-out read retains its slot until it settles. Unreadable folders are
  skipped, and returned paths are rechecked for existence and canonical target. No index or query is written to disk.
- `path-search.ts` provides the reusable TypeScript scorer for later file quick open. It matches case-insensitive
  ordered letters, with spaces separating ordered words. Plain queries retain their original scorer and highlights.
  Queries containing `/` after cleaning use a segment table: every part must stay inside one segment, a slash moves
  to a strictly later segment (gaps allowed), and a space can continue in the same or a later segment. The final
  part must match inside the entry name using the original name scorer. Folder letters earn 6 each, with 16 for
  a whole segment, 6 for a prefix, 3 for a boundary run and -2 for scattered letters. Skipped segments at slashes
  cost 2 each (up to four), and leading segments cost 1 each (up to eight). Query cleaning turns backslashes into
  slashes, collapses repeats and removes leading `./`, `~/`, `/` and trailing `/` from words. Slash highlights cover
  only the matched letters. A cheap ordered subsequence check rejects candidates before the segment table. It favors prefixes, word boundaries, contiguous runs and whole
  names, lowers the weight of parent and context letters, and yields highlight ranges. Folder ranking adds 12 for a
  repo, 10 beside an existing project, 5 in the browsed folder, subtracts 4 for an existing project and 2 per depth
  below the second. Ties prefer newer modification time, shallower depth, shorter name and then path. A bounded
  ranked heap selects the first results; stale paths are skipped in favor of the next matches. Scores are computed
  without allocating highlight ranges for rejected candidates; ranges are materialized only for returned entries.
- Reading: entries are sorted repos first, then by name; a repo has `.git` or `.jj` (`repoKind` "jj" wins when both,
  as in a colocated checkout). Each row shows its last-modified time, short and relative. The server caps a listing at
  500 folders; sorting and the filter run in the app (`lib/folder-picker.ts`).
- One text field does three jobs on the web: empty browses, plain text searches the index, and text that starts with
  `/` or `~` is a path, except a pasted absolute path under home is searched as `~/…` on search-capable backends.
  Browse typed path still reaches unindexed folders; explicit `~/` paths and paths outside home navigate directly. Search hides browse controls and shows the ranked list, with matched letters marked on the
  basename and shortened parent path, repo and project badges, counts, a building indicator, limit and empty notices,
  and a retry on error. Use adds a folder; Open navigates to an existing project. On phone widths the full-screen rows
  have two lines, at least 48px height, and no modification time. A path asks `filesystem.complete` (debounced) and
  the list shows the matching folders; Enter opens the typed
  folder (or its only match), Tab completes the common prefix and, when that adds nothing, steps into the matches. `~` is the backend user's home, expanded by the
  server (and by the app from the listing's `home`, so an older backend works too). Completion never errors on a
  missing folder; it just returns nothing.
- Keyboard: in web search, ArrowDown/Up select a result while focus stays in the field, Enter uses or opens it, and
  Tab or Right Arrow browses into it. In browse and path modes ArrowDown/Up move real focus between rows, Enter opens
  a folder, and Backspace in an empty field or on a row goes up. Escape clears the field and only then closes the dialog.
- Quick places (a "Places" popover): Home, the parent folders of the backend's added projects (deduped) and recent
  picks. Recent picks and the last folder opened are kept per backend in `localStorage`
  (`aiki.folder-picker.v1`); the picker starts at the last folder and falls back to Home when it is gone.
- Each row has a visible "Use" button (pick without opening) and a ⋯ menu with Rename and Delete, reachable by touch;
  the footer's "Use this folder" picks the current one.
- Changing folders, safety rules (the server enforces all of them; the app only mirrors what it can for a clear
  message):
  - Names: not empty, not `.` or `..`, no `/` or NUL, at most 255 bytes, and never an existing name in that folder
    (rename uses `rename(2)`, which would replace an empty folder, so the server checks first). Shared check:
    `validateFolderName` in the protocol package.
  - A folder that is an added project, or contains one, is never renamed or deleted. Neither is the filesystem root,
    the server user's home or one of its ancestors, or the data directory (and its ancestors). A symlink is never
    renamed or deleted through the picker (it is not the folder).
  - Rename and Delete ask for confirmation in the UI (a small dialog; Rename's is its name field).
  - **Delete is for empty folders only (decided).** `filesystem.delete` is `rmdir` after a check: a folder with anything
    in it, hidden files included, is refused with "This folder is not empty" and nothing is touched. There is no
    recursive delete, no typed-name confirmation and no trash. The app asks for a plain confirmation first.
  - Errors come back as readable messages: `permission_denied` for EACCES/EPERM, `invalid_path` with the reason for
    everything else (exists, not empty, a project, bad name). The dialog shows them and stays open.

## Backend user name (T220)

Settings → Backends → one backend → About you has **Your name** on web and Android.
It is optional, shared across projects and devices on that backend, and separate from the
device-local backend label. Blur/Enter (Android Done) saves; clearing restores unnamed behaviour.
The web local first-run Welcome offers the same field before provider setup, with Skip for now;
neither naming nor skipping blocks provider/folder setup. Android has no equivalent welcome wizard.

The `user-settings` feature advertises `user.settings.get`, `user.settings.set` and the
`user.settings.changed` push. The name is trimmed, limited to 80 UTF-16 code units and rejects
control/format characters. Empty means unset. The backend stores it beside its other settings in
private, atomically written `user-settings.json`; writes are serialized and pushed after persistence.
Clients reload on reconnect and listen for other devices' edits. Old backends hide the field.

The same file holds `lowerCommandPriority` and `commandMemoryAlerts` for the Commands settings described under the
command meter; older backends omit them and new clients hide those rows.

A content-only `user_identity` system section follows the preamble for every coordinator,
background thread and worker. The common context extension reads the setting at each prompt build,
like instruction files: an edit applies on the next turn, not midway through a running request.
Unchanged names produce byte-identical text; empty adds no section. The name is JSON-quoted as data.
Its instruction is: address the person by name and use that name instead of “you”, “the user” or
“the owner” when saying what they must do, especially task Next, questions, task text, reports and
handoffs. It explicitly applies to wording suggested by other harness prompts and tool descriptions;
agent-directed “you” still means the agent. This shared rule covers coordinator/worker report rules,
thread summaries, board descriptions and questions, schedule handoffs and artifact instructions,
without substituting names into tool schemas or changing their cache keys. Generated UI Now/nudge
lines remain second person; stored task/report text is never rewritten for a name change.

## Reader's local time (T644)

Agents write to the owner in the owner's time zone, even when the backend's clock is set to UTC (for example on a VM).
Before this, agents knew only what the backend clock and ISO timestamps in tool results said: no prompt section gave
a time zone, and board and log times are ISO UTC. Clients already knew their zone (`Intl` in the browser, `ZoneId` on
Android).

Every `hello` may carry the client's current IANA zone as optional `hello.client.timezone` (web and Android send it on
each handshake, so moving a device updates it on reconnect). The server accepts a valid zone from an owner or local
connection, ignores invalid or missing values, and keeps the last one privately as `readerTimezone` in
`user-settings.json`; it is not part of the public `user.settings` shape and needs no feature flag (older servers ignore
the optional field and older clients leave the stored zone alone).

The common context extension adds a content-only `local_time` system section after `user_identity` for every
coordinator, background thread and worker (official-agent worker instructions include the same system prompt). It
names the stored zone and its current UTC offset (for example "America/New_York (UTC−5 right now)") and instructs the
agent to convert UTC or ISO timestamps from logs, tools and the board before giving the owner a time in chat, task
reports or answers, while keeping stored values and tool arguments in ISO 8601 with an explicit offset or Z, or the
zone a tool names. The section depends only on the zone and the offset at the current instant: unchanged turns render
byte-identical text and write no `pi.system` entry, so the provider's prompt cache stays hit. It changes only when the
owner reports another zone or a daylight-saving switch moves the offset. Without a known zone the section is omitted.

Stored data and tool parameters do not change: board and protocol timestamps stay ISO UTC, date-only `waitUntil`
stays midnight UTC, and schedules stay in the backend's timezone. Rejected alternatives: putting the current clock in
the prompt (it changes every turn and breaks the prompt cache); rewriting agent prose in each client (unreliable for
arbitrary text and stored reports, and different clients would disagree); hardcoding or reading the owner's zone from
the backend's own clock or environment (wrong for a UTC VM and not generic for any user).

## Context

What a conversation's model is given besides the transcript. Clients read it with `conversation.context` (the `context`
feature) and get it pushed as `conversation.context.changed` while they watch the conversation.

- **AGENTS.md**: the user's agent directory first (`~/.pi/agent`, or `AIKI_AGENT_DIR` when the server's `HOME`
  is not the user's, as under a system service), then every `AGENTS.md` — or `CLAUDE.md` when a directory has no
  `AGENTS.md` — from the filesystem root down to the conversation's cwd, so the nearest file is last and wins. In the
  prompt each file is a `<project_instructions path="…">` block; the response lists the files with their scope
  (`global` for the agent directory, `project` otherwise) and content.
- **System prompt files**: the harness's own `SYSTEM.md` and `APPEND_SYSTEM.md`, not pi's, so the user's pi files are
  never sent to the harness's models. They come from the harness's config directory (`AIKI_CONFIG_DIR`, else
  `${XDG_CONFIG_HOME:-~/.config}/aiki`) and from the project's `<cwd>/.aiki/`, one file per name — the
  project's wins over the config directory's and the two are never combined (pi's precedence, its placement). `SYSTEM.md`
  is the prompt's preamble (pi's section name and position: the leading text, not wrapped in a tag) and
  `APPEND_SYSTEM.md` the addendum right after it, both ahead of the AGENTS.md files and the skills, in the coordinator and
  in every worker (a worker in a jj workspace reads its checkout's `.aiki/`). pi's SYSTEM.md replaces its default
  base prompt — role, tool list, rules, docs — while context files and skills stay; this harness writes no base
  instructions of its own, so SYSTEM.md only fills that preamble slot and never replaces the harness's coordinator or
  worker sections, the AGENTS.md files or the skills. Symlinks are followed, and an empty file counts as none.
- **Skills**: four sources, in this order. The harness's own: `<configDir>/skills/*/SKILL.md` and
  `<cwd>/.aiki/skills/*/SKILL.md`. pi's: `<agentDir>/skills/*/SKILL.md` and `<cwd>/.pi/skills/*/SKILL.md`.
  Claude Code's: `<claudeDir>/skills/*/SKILL.md` (its home — `AIKI_CLAUDE_DIR`, else `~/.claude`) and
  `<cwd>/.claude/skills/*/SKILL.md`, plus the skills of the plugins Claude Code records as installed and enabled in
  `<claudeDir>/plugins/installed_plugins.json` and the `enabledPlugins` maps of `~/.claude/settings.json`,
  `.claude/settings.json` and `.claude/settings.local.json`; a plugin's skills are namespaced `plugin:skill` as
  Claude Code namespaces them, a user or managed install is global and a project or local one belongs to its project.
  Claude Code's `skills/synced/` (skills downloaded from claude.ai) and its `.trash/` are deliberately not read.
  Shared agents skills follow Claude: `<homeDir>/.agents/skills/*/SKILL.md`, then
  `<cwd>/.agents/skills/*/SKILL.md` (home is injectable through the server/loader options).
  Built-in harness skills are last, as fallbacks; they have `origin: "builtin"` in the project catalogue.
  `html-artifacts` is always offered; bundled `agent-browser` is offered only when the backend has verified browser
  and CLI availability (see HTML artifact design above). This applies to both the prompt and project skills catalogue.
  Name and description come from the YAML frontmatter (the directory name when it has none). They are offered in the
  prompt like pi's `<available_skills>` — name, description, absolute path — and the model reads the file with its
  `read` tool when a task matches; `read` in the response says whether this conversation's transcript already did.
  A name clash keeps the first: harness over pi over Claude over agents over built-ins, and within a source global over project. A skill whose
  `SKILL.md` real path was already loaded is dropped too, so one symlinked into two places is offered once.
  Bundled skills are last-resort harness skills, after all of these sources; source and binary installs both offer
  stable, content-addressed paths under `<configDir>/builtin-skills/<content-hash>/` (see HTML artifact design above).
- **GitHub skill marketplaces** (`skills-marketplace` capability): one private backend registry at
  `marketplaces/registry.json`, with explicit project attachments and an optional tracking ref. `skills.marketplace`
  lists, adds, attaches, detaches, syncs, changes ref, approves an exact candidate, switches daily checks on or off,
  and restores a previously approved snapshot. Git fetches objects noninteractively over HTTPS, with the backend's gh
  credential helper scoped to GitHub, no redirects, checkout, submodules or hooks. A sync shares a two-minute deadline
  across all repositories; pack transfers are monitored against 32 MiB, trees/snapshots are limited to 4,000 files,
  2 MiB per blob and 8 MiB combined contents. Relative plugins, `github`, GitHub HTTPS `url`, and `git-subdir`
  sources resolve to separate pinned commits, with a full `sha` taking precedence over `ref`. Paths restrict discovery
  to the plugin directory; root explicit skill directories restrict discovery. Remote files occupy separate per-plugin
  directories inside the snapshot. Unsupported source kinds and non-GitHub URLs are listed with reasons. Commands,
  agents, hooks, MCP and other plugin components are not activated. A daily check (hourly retry after failure) stages
  a content-addressed private snapshot; it defaults on per marketplace, and manual sync works when off. Git trees
  and assembled snapshots reject case or Unicode normalization collisions, including in directory names. Staging
  creates files exclusively. Sync checks each file against the SHA-256 manifest even when reusing a snapshot
  directory, and approval and rollback repeat this check before activation. Review displays
  the candidate plugin repositories and exact commits, old/new file contents and binary digests, including manifests.
  Until approval, the previous snapshot stays in use, including after a failed sync. Identical content advances local
  catalogue provenance without moving skill files, but remote commit changes require review even with identical files.
  The registry retains five preceding approved snapshots with exact per-plugin provenance. Rollback restores one without
  fetching or reviewing again, clears pending changes, affects all attached projects, and leaves the tracking ref and
  daily-check setting unchanged. A subsequent sync can stage an update for review. Retained snapshot files preserve
  paths from earlier turns even when an entry ages out of the rollback history.
  Approved skills use `plugin@marketplace:skill` choice keys, independent of version; exact installed Claude plugin
  identities are shadowed and existing choices migrate to the synced key. Removed skills retain their choices and
  old file paths in settings but are excluded from the offered catalogue. The same catalogue supplies every role.
  Approval does not grant tools or isolate agent file access; skill instructions and supporting files remain untrusted
  until reviewed, and even an approved skill is not a sandbox.
- **Project skill choices (D82)**: `skills.project.get {projectId}` lists the winning skills with name, description,
  absolute path, origin (`project`, `global`, `builtin`), source (`harness`, `pi`, `claude`, `agents`), shadowed paths
  in `hides`, effective `roles` and `decided`. `skills.project.set {projectId, changes: [{name, roles}]}` returns the
  same catalogue; roles are `coordinator`, `workers`, `background`, `[]` is off, and `null` removes the decision.
  Undecided skills stay offered to all roles, preserving upgrades. Atomic private `skills/projects.json` under the
  backend data directory stores project ID → skill name → roles, never a repository file. Invalid entries are ignored;
  unknown names remain harmless decisions for a future installed skill. `skills.project.changed {projectId}` broadcasts
  after a save. Capability `project-skills` is not assumed for legacy hello.
  The skills prompt section applies saved choices after shadowing, so disabling the winner never reveals a loser.
  Each project extension captures project ID, even for workers in jj workspaces, and shares MCP's conversation-role
  lookup (scheduled workers use coordinator, background threads use background). `conversation.context.skillsHeldBack`
  optionally counts withheld winners; its skills list matches that conversation's offered catalogue.
- Both are sections of one extension installed for the project, so the coordinator and every worker have them: a worker's
  cwd is its jj workspace when isolated, and it reads that checkout's files. Workers get no worker tools, and the worker
  tools themselves refuse to run outside the coordinator conversation.
- Files are re-read before every turn, so an edit applies to the next turn without a restart. The rendered text depends
  only on file content, absolute paths and saved project/role choices, in a fixed order: an unchanged turn renders the same sections, pi-durable
  writes no `pi.system` entry, and the provider's prompt cache keeps hitting. Nothing per-turn (timestamps, sizes,
  counters) and no conversation state such as a skill's `read` flag belongs in a section.
- The response also carries the full system prompt the next request would use, the tools with the extension that
  registered each, where the tools run (`cwd`), and the server's home directory (`homeDir`), so a client can show paths
  as `~` without guessing where home is. Every file folded into the prompt is listed in prompt order with its kind
  (`system`, `append` or `agents`), scope, path and content.
- `usage` reports how full the context is and when it compacts: the tokens the next request would send and the model's
  window, the background and blocking thresholds in tokens, how many compaction summaries the conversation has and when
  the last one was, and whether a compaction runs now. A backend from before this field omits it, and the app then
  hides the usage block rather than showing zeros.
- Prompt cache misses: a request that re-billed, at the full input price, prompt tokens the previous request had and
  the provider should still have cached. The rules are the pi coding agent's (`cache-stats.js`), in one pure
  `CacheMissTracker` in `packages/protocol/src/cache-misses.ts` that the server and the app share: missed = the smaller
  of the two prompts minus this request's cache read, ignored up to 1024 tokens, priced at what this request paid for
  its uncached tokens minus the cache-read rate; a `pi.compaction` or `pi.reset` starts over; a provider that never
  reported cache use counts nothing. Each miss gets a reason: a model switch, changed instructions (a `pi.system` entry
  since the previous request: an edited AGENTS.md or a new skill), idle past the cache's lifetime, or unexplained. The
  lifetime is the previous request's, read from its usage: an hour when it wrote to Anthropic's one-hour cache
  (`usage.cacheWrite1h > 0`, what the "long" retention below asks for), five minutes when it wrote to the other, and
  the one before it when it wrote nothing; so a 20-minute gap under the one-hour cache is unexplained, not idle, in the
  transcript, the Info tab and the request log alike (`CacheMiss.cacheTtlMs` says which lifetime applied). Compaction
  summaries and memory-agent rounds are not conversation transcript entries, so they never count there.
- `usage.cacheMisses` (optional; a backend from before it omits it) totals them over every entry of the conversation,
  read incrementally with the compaction count, and counts the unexplained ones apart: those mean the start of the
  prompt changed between two requests, which the stable sections above are meant to prevent. The Info tab's usage block
  shows one line for them (a warning when some are unexplained). The transcript derives the per-request misses itself
  from the entries it already has: a miss of at least 20k tokens or $0.10 gets a muted line under its reply ("Cache
  miss after 12m idle: 84k tokens re-billed (~$0.42)"), the same for main, threads and workers; the reply's footer
  shows the cached tokens next to ↑/↓. The first request of the loaded window has nothing to compare with until
  earlier entries are paged in.

### Request log and cache statistics

Every backend keeps one row per model request of its conversations (main, threads, workers) in
`<data dir>/request-log-v3.sqlite` (bun:sqlite, `request-log-store.ts`), for 90 days (pruned at start and daily), so cache
misses can be analysed with real numbers rather than per-conversation totals.
Releases before schema 3 kept it in `request-log.sqlite` and refuse a newer schema. On first start a newer release copies
that file into the new one (`VACUUM INTO`) and migrates the copy, leaving the old file unchanged. A deploy rollback to an
older release therefore keeps working with its own log. Requests logged during a rollback stay in the old file only.

- A row: project, conversation and its kind (`main`, `thread`, `worker`, `other`) with thread, worker, board task and
  schedule IDs; provider and model; the response's timestamp; input, cache read, cache write (and the 1-hour part when
  Anthropic reports it), output, each cost and the total; prompt tokens; the idle gap since the conversation's previous
  request; the miss (tokens, cost, reason, every miss, no threshold) by the protocol's `CacheMissTracker`; what woke the
  agent; pi-ai's cache retention; what changed in the prompt; `live` or `backfill`; the response's duration.
- Schema 3 adds billing, binding-window period and catalog price status. Live rows record the provider's credential
  type at write time: OAuth is `subscription`, plan keys are `plan_key`, and other API keys are `api_key`. `agent`
  is reserved for later. Unknown and historical billing stays null. `priced = 0` means there is no catalog price,
  not that the response was free. Existing rows keep unknown price status rather than guessing from zero cost.
- `usage_rollup` keeps request, token, catalog-cost and unpriced-request totals by UTC minute, project, task, worker,
  thread, usage role, provider, model, billing and period. Inserts and their roll-ups commit together, including
  transcript read-back. Schema 4 upgrades retained rows from daily to minute precision. Older pruned rows keep
  their daily totals, assigned to the local month containing UTC noon. The response flags an approximate month
  if those rows straddle its boundary. The 90-day prune leaves roll-ups intact. When a previously unpriced official-agent
  model gains catalog rates, opening the log prices retained zero-cost requests from their recorded token counts and
  adjusts their roll-ups in the same transaction. Binding-period totals and open measurements are updated; closed
  measurements and already-pruned requests are left alone. There is no project-deletion hook.
- Live capture (`request-log.ts`), off the request's path: the `aiki.request-log` extension (hooks only, no section or
  tool, so no prompt changes; workers and threads keep it) has a `beforeRequest` hook on pi-durable's generation task
  that tags the last message object with the project and conversation. The server's `Models` is wrapped (after the
  subscription usage wrapper): `streamSimple` finds the tag, copies the message list, chains an `onPayload` that keeps
  the provider payload pi-ai built, and once the response ends queues the row. For Anthropic, fingerprinting uses
  the full payload before message-thread preparation, not the shortened HTTP continuation. It treats an unmarked
  string and the same text in a cache-marked block as the same prefix. Requests without a conversation tag are not
  logged as conversation turns. Internal requests can use separate purpose rows. Rows are worked out one at a time
  after a `setTimeout(0)`;
  any failure is logged (the first five, then every hundredth) and dropped, and a log that will not open leaves the
  server without it and without the `cache-stats` feature.
- Mid-conversation tool updates record `update:tools` and the added, removed or replaced names (`tool+:`, `tool-:`,
  `tool:`). The log keeps names and token usage, not tool declarations. These markers separate a tool replacement
  from a pure addition when checking Claude cache reads.
- Conversations are told apart by `identify` in `ProjectManager.#openRuntime` (coordinators, the thread records, every
  coordinator's worker list), cached once known. Each model request captures its identity before it runs, so a queued
  log write keeps its original task. `worker_send` drops the identity when it reassigns the worker, before the next
  request can run. Thread task links are set at creation and are not reassigned by `thread_send`.
- `task-usage` advertises `usage.task { projectId, taskId }`. It reads lifetime request counts and catalog value from
  `usage_rollup`. `own` is the task alone and `total` follows the current board's `parent` links, including archived
  subtasks but not `ledTo` work. `parts` lists each descendant with its parent ID and total, depth first in board order.
  Coordinator requests stay at project level. The reply separates pay-as-you-go cost, subscription value and worker
  or thread totals by model. A subscription's estimated share adds the task value in each binding period divided by
  that period's API value per point. Below five Kemiri points it uses the pooled rate for that window and login where
  available. Missing share and unpriced requests are noted rather than guessed.
- What woke the agent (`wakeOf`) comes from what arrived since the previous answer: tool results are the turn going on
  (`continue`); nothing new, or the same messages again, is a `retry`; otherwise the last user message's prefix
  (`[check-in]`, `[worker `, `[thread `, `[from `, `[board]`), a worker's or thread's first message (`brief`, or
  `schedule` when a schedule started it), a later message to a worker (`coordinator`), else the user's message.
- Prompt fingerprints (`prompt-fingerprint.ts`): hashes of the leading system message's text, each named section and
  each tool definition, of every later message (timestamps and usage left out), and of the provider payload's top-level
  parts, per element for lists, with `cache_control` left out because it moves to the newest message by design. Each
  request is compared with the conversation's previous one (kept per conversation in `prompt_state`, so a restart still
  compares) and the differences are stored as codes that `describePromptChange` (protocol) words: `restart` (the first
  transcript message changed: a summary or a reset; the tracker starts over), `base`, `section[+-]:key`,
  `tool[+-]:name`, `tools-order`, `update:keys` (instruction updates sent mid-conversation; these also make the miss
  `instructions_changed`), `history:i/n` (an earlier message differs), `wire:part[i]`. An empty list means nothing sent
  differed, so a miss then was the provider's own. Not seen: request headers (beta flags), the provider's cache state
  and routing, and the frames of a WebSocket transport (the payload is the body pi-ai built).
- Read-back (`request-backfill.ts`): requests made before the log existed (`liveSince`, stamped when the file is
  created) are read once per project from its `session.sqlite`, through pi-durable's own `SqliteStorage` over a
  read-only connection (`ReadOnlySqlite` skips the migration's two no-op statements and refuses any other write), in
  the background after start, yielding between pages. Identities come from the thread and worker documents, else the
  conversation's owning task. Wakes come from the inputs in the transcript; fingerprints and retention cannot, so those
  rows have `changes` and `retention` null and `source: "backfill"`. A project's live rows wait for its read-back so the
  tracker goes on from its last row. The rows and the `backfills` mark are one transaction; a failure leaves the
  project unmarked for the next start.
- `cache.stats` (feature `cache-stats`; `days` 1–120, default 30; optional `projectId`; `utcOffsetMinutes` for the
  days) answers `CacheStats` (`cache-stats.ts`): totals; wasted cost by reason, project, conversation kind and model;
  per wake the wakes, the turns' cost (every request until the next wake) and the misses; per day; the 20 conversations
  that lost the most; the 100 costliest misses with what changed; and what a one-hour cache would have done: idle
  misses under an hour saved, every other cache write priced as a 1-hour write by pi-ai's `calculateCost` (twice the
  input price), Anthropic Messages models only (Codex has no write price or retention option). Requests that had it
  already (retention `long`, or a one-hour write for rows read back) are left out and counted in `alreadyLong`, so the
  Usage screen says it was on for them and proposes it only for the rest.
- Usage → Worth a look → Prompt-cache diagnosis shows details per backend with the feature (`CacheSection.svelte`,
  wording in `lib/cache-stats.ts`): spend, reuse and what was billed again, a cost-per-day bar, why, what woke the agents, what
  would help (the one-hour cache, and halving the wakes the harness causes: check-ins, reports, board changes,
  thread posts, retries), by project/conversation/model, the conversations that lost the most, and each miss with what
  changed. `bun run cache-report` in `packages/server` prints the same in a terminal (`--conversation P:ID` lists one
  conversation's requests; `--backfill` reads a data directory's transcripts in first, for a copy of another backend's).

### Usage Glance (T405)

The web Usage modal is full-screen on phones and compact below the `2xl` breakpoint. On larger screens it
shares the text artifact viewer’s size (80vw up to 100rem, 90dvh tall).

Web Usage has a horizontally scrollable computer tab row under the title, with All first and one tab per backend
by display name. The tabs support arrow keys, Home and End and keep the previous Computer filter preference. Each
view contains the same scrollable overview with jump links for Limits, Spend and Worth a look. A computer tab
scopes limits and spend to that backend. All is the default, uses connected backends, names the contributing
computers on the rows, and sums recorded work. Projects and tasks retain their backend identity; provider + model
and caller identities can aggregate. A known shared provider account and plan is shown once with both computers.
The newest reading for each window wins, not a sum of percentages. When a provider does not identify the account,
separate logins stay separate rather than merging by provider alone.

The attention sentence uses live readings. Limits rank by percent used, then earliest reset. The four closest and
any other non-quiet limits stay visible; remaining room-to-spare limits below 45% fold. By subscription shows all
limits under their subscriptions. Each limit is a card, in two columns when the overview has room and one on phones.
The round gauge shows percent used; its inner arc and notch show time elapsed. The card keeps the pace badge, pace
sentence, reset countdown and time, and a chart showing used, even pace, projected average pace and a now marker.
The chart stays visible when the details are collapsed. Recent drain forecasts and pause controls remain separate
from the window-average pace. Expand the card heading for account details and a link to the subscription sheet.
The sheet uses the same cards. Unmeasured and stale readings are distinct from limits with room to spare.

Spend has one period control. Today starts at local midnight, 7 and 30 days roll, and This month uses the UTC offset
at the start of the browser's local month. The catalog total is “work at API prices.” Only the month view compares
subscription-covered work and plan prices. A shared plan is counted once in the price, but work is still summed.
An owner price takes precedence over a default on a shared account; the highest price of that kind wins a conflict.
Missing coverage or prices make the comparison partial. Account settings remain the place to edit the price.

On web and Android, Spend, Worth a look and the monthly comparison retain each selected computer's last successful
report for the same query while refreshing, reconnecting or after a failed read. Disconnected computers are labelled.
Their last limit cards stay in place above Spend, but only connected computers drive the attention summary.
Changing the period or its calendar boundary discards reports for the old query. A computer tab uses only reports
from that selection. Opening the view, changing the query or source, reconnecting, and Refresh usage trigger reads;
on Android, returning to the foreground also does. A reconnect rereads only that computer. Countdown ticks (10 seconds
on web and 15 on Android) do not poll recorded usage. Live limit pushes are independent of spend: they follow changed
provider readings. The server polls provider limits every five minutes by default and can also learn from responses
or read after a turn goes quiet.

What cost most ranks tasks, projects, models or callers. Rows open a side sheet (bottom sheet on phones), with the
same period, source computers, other splits and tokens. Task details link back to the task. A project includes work
not tied to a task. The subscription sheet shows limits and observed resets, this month's work and price, models,
and the top tasks and task-less coordinator work from the existing Value projection. Worth a look keeps cache miss,
failed or stopped, keep-warm and check-in/retry signals, and the existing prompt-cache diagnosis. An info disclosure
explains time, pricing and retention caveats rather than repeating them between sections.

`recorded-usage` advertises the optional `cache.stats` `recorded: true` read and `month: "YYYY-MM"` (which implies
recorded groups and takes precedence over day options). `stats.recorded` sums the existing minute roll-up by task,
project, model, caller and provider/billing, including tokens and unpriced requests. Old daily-only rows use UTC
noon and flag ambiguous edge days. A rolling range includes the roll-up minute that crosses its start. The cache
miss diagnosis and legacy `stats.usage` still use retained raw rows; unmodified reads keep their old shape and
rank limits. `usage.detail` accepts the same period and a selector: task (project + task), project, provider + model,
caller role, or provider + billing. It returns the same recorded groups narrowed to that row, for example task by
model and project by task, without reconstructing data from pruned request logs. No storage migration is needed.
Generated Android models expose the new optional fields and query.

For local proof, `packages/server/scripts/subscription-value-demo.ts` starts two disposable backends. Set
`DEMO_ORIGINS` to the web dev origin and `DEMO_OUTPUT` to a temporary file. Its `backends` array seeds the web
app's `aiki.backends.v1` local storage before opening `/usage`. It uses four synthetic plans and one shared login.

**Android Glance (T406).** Usage replaces the Limits and Value tabs with one native Compose overview, using the same
attention statuses, live window rankings, periods and spend dimensions as web. A native scrollable computer tab row
sits above the overview and section links. It defaults to All and uses the existing device setting for the selected
backend. Live limits use `subscription-usage`; spend and breakdown requests require
`recorded-usage`, and older or disconnected computers are marked as missing from spend. The overview and each drill-down
use the same period fields. The prompt-cache diagnosis is folded under Worth a look and uses the selected period.
Android limit cards use the same gauge, pace badge, reset time, and always-visible chart in one column on phones
and two on wider layouts. Expanding a heading reveals account details and the subscription link.
Subscription and spend details open in bottom sheets. The subscription sheet retains confirmed free resets and uses the
current calendar month for plan comparison. Plan prices can be edited in AI accounts. Project breakdowns include work
without a task; task rows can open the original task on its computer.

**Cache health (T488).** A computer with a request log advertises `cache-health`. The optional `cache.stats`
`cacheHealth: true` read returns the prompt-token read share, keep-warm success and attempt counts, and two
warning flags. Older clients do not request or receive these fields. The share divides cached reads by uncached
input, cache writes and cache reads combined, excluding pings. Pings only succeed when they read cache without a
write or provider error/abort. An empty log has no share; zero attempts display as no pings, not a failure rate.

Web and Android add these signals to Worth a look → Prompt billed again without a second miss-cost estimate.
Both reuse the request log's incremental API-priced miss cost. The All tab pools tokens and counts, notes partial
ping coverage, and names individual computers with warnings instead of letting their signals wash out in the total.
A warning marks a share below 80% once at least 100,000 prompt tokens are recorded, or inferred miss cost at least
twice the previous period and at least $1 higher. Rolling periods compare the immediately preceding interval.
Today and This month compare the same elapsed time from the previous local calendar boundary using the supplied
offset. The comparison is skipped when that interval cannot fit, is outside retention or has no prompt activity.

Existing request rows already identify coordinator/worker/thread, schedule, board task and keep-warm. New recording
adds an optional internal purpose for coordinator compaction, memory extraction and backend memory maintenance,
observing their `completeSimple` calls without logging prompt content or affecting the call. Internal requests are
not cache-miss comparisons; they cannot be backfilled from transcripts. Internal conversation ID 0 means no linked
conversation (not the coordinator). Readers can still open legacy logs read-only, and writers refuse a newer schema
rather than silently dropping attribution. Ordinary calls continue deriving role from their identity, so historic
attribution works without guessing new internal purposes.

Subscription windows continue displaying provider reset times. Claude OAuth usage/profile and rate-limit headers,
Codex wham usage and rate-limit events/headers, and OpenCode Go usage expose automatic reset timestamps.
`subscription-resets` adds optional saved-reset discovery and `subscriptions.reset`: Claude's read-only
`cedar_ember=1&skip_spend=1` / `at_wall=1&skip_spend=1` probes and Codex's reset-credit list. Public provider-client
code documents these undocumented contracts; discovery failure means unknown, not zero. OpenCode Go has no known
manual reset contract. Each grant shows remaining count, expiry, covered limits and current usability.
Claude usage/discovery/reset requests share a versioned CLI User-Agent, never model calls. Anthropic reset discovery has
its own hourly cache, independent of window/header samples, invalidated after a confirmed spend. Discovery
runs even when the normal usage response omits program markers. Optional givesBackWeekly and unavailableReason
preserve narrower Fable grants (even when type is full) and provider reasons without inferring broad coverage.
Web subscription-sheet reset rows group only matching label/program/scopes/expiry/usability, retain one grant ID per spend,
and explain weekly give-back separately from a full weekly refill. The provider's seven_day_overage_included
scope is the Fable allowance; launch/tenure grant labels normalize to Fable reset only with matching narrow
coverage and weekly give-back. Android places the same groups after its window grid, uses 48dp labelled
buttons and a Material confirmation, and announces results through a dismissible snackbar.
Reset for free opens a keyboard/focus-managed
confirmation naming the number available and irreversible effect; Cancel never sends a mutation. Result status
is announced, and uncertain outcomes block further spending in that view.
Consumption requires an explicit confirmation, a fresh availability check, one grant and one request UUID; the server
coalesces duplicates and rejects concurrent provider resets. No automatic redemption or mutation retry. Claude posts
to its profile organization's `reset_rate_limits`; Codex posts to `wham/rate-limit-reset-credits/consume` with its
account header/body. Only a positive `reset` result is success; transport uncertainty is shown as unknown and must be
checked at the provider before trying again. These APIs can change or reject the OAuth surface. Tests use fake HTTP
only; no real reset is triggered. Research details are in `research/usage-analysis.md`.

### One-hour prompt cache

Coordinators can wait longer than a provider's short cache lifetime. A later wake can rebill an otherwise reusable
prompt. Projects therefore choose long retention for coordinators (the default), all conversations, or none.
The setting is a policy choice, not a guarantee of savings; provider behavior and workload both matter.

- What "long" does is pi-ai's, per API: Anthropic Messages (and Bedrock) send `cache_control` with `ttl: "1h"` (a write
  costs twice the input price instead of 1.25 times; reads are the same); OpenAI's own Responses/Completions APIs ask
  for a longer `prompt_cache_retention` where the model's compat allows; Codex reads `cacheRetention` only for "none",
  so "long" changes nothing there.
- Workers keep short retention by default to avoid paying a larger write premium for short-lived conversations.
  `all` remains available for workloads with long-running tool calls.
- How (`cache-retention.ts`): pi-durable's stream options are the Harness's, the same for every conversation, so the
  `aiki.cache-retention` extension (a `beforeRequest` hook only: no section, no tool, so prompts stay byte-stable;
  workers and threads keep it) tags each turn's last message with its conversation's retention, read from the project
  at every request, and `PromptCacheRetention.applyTo` wraps `Models` outside the request log's wrapper, adding the
  retention to that request's options so the log records it (`retention`). A request that sets its own keeps it
  (compaction summaries ask for "none" and memory-agent rounds ask for "short"); untagged requests are left alone.
- `ProjectSummary.longPromptCache` (absent on older servers, and the web app then hides the setting) and
  `projects.configure`'s `longPromptCache` (null restores the default); `project.json` files without it read as the
  default. Project settings has a "Prompt cache" card with one select, saved when picked; a change applies from the next
  request. Web and Android show it alongside the coordinator keep-warm controls below.

### Coordinator cache keep-warm (T46 / D30)

Anthropic Messages coordinator conversations (main and background threads, never workers) can refresh their last
real request out of band. Project settings `keepPromptCacheWarm` and `promptCacheWarmHours` are optional on the wire;
old files default to true and 8 hours (choices 1/2/4/8). This is separate from `longPromptCache`. Unsupported providers
remain inactive. The hint is “Uses cached-input tokens while idle. Claude only.”

The request log captures Anthropic header/auth fingerprints only when keep-warm is enabled for that project and
conversation role (`main` or `thread`, never `worker` or archived projects), and omits `betas` shallowly without
deep-copying the request body (`pi-ai`'s thread preparation does not mutate the payload in place). The isolated
transport replays that body without `thread`, setting `stream: false` and `max_tokens: 0` shallowly without
`structuredClone`, letting `pi-ai` build only auth/headers while `adaptedFetch` sends the serialized body directly.
System, tools, the complete message prefix, thinking, tool choice and cache breakpoints stay unchanged. No synthetic
user message or transcript entry is made. Unsupported zero-output shapes and old snapshots containing only a
continuation are not replayed. Each attempted ping has a `keepWarm` request-log row with its outcome, cache read and
write tokens and equivalent cost. Pings do not count as ordinary requests or misses.
Timers use the previous actual cache-write TTL (50 minutes for 1 hour, 4 minutes for 5 minutes), stop at the selected
idle cap measured from the last real request, and never catch up an expired cache. Turns, compaction/reset, model or
committed prompt changes, disable, close, errors and cold reads invalidate maintenance. While armed, `CoordinatorCacheWarm`
watches the conversation with a minimal tail window (`{ min: 1, max: 4 }`) rather than the default 50–100 entry window,
preflights request-log writability without rewriting the snapshot blob, and keeps the armed payload in memory instead of
rewriting multi-MB snapshot rows to SQLite on every turn or ping. Finishing a background job cancels its timer and
deletes any stored snapshot. Finished, stopped, failed, held or archived threads cannot arm or restore. Graceful shutdown
(`unregister(..., true)` / `close()`) persists currently armed private snapshots once to `cache_warm_snapshots`; startup
restores them for opened coordinator conversations only (checking offline tail entries if any landed after the anchor)
and clears the consumed row once re-armed in memory. Credentials and callbacks are never persisted. The current agent,
committed context head, account/header fingerprint, actual TTL and idle cap must still match. A change to rendered
instructions or tools alone does not invalidate the retained prefix: the next real turn appends the update and takes
over. Overdue-but-live schedules wait a staggered 30–60 seconds. Expired snapshots are dropped, never replayed to
rebuild a cold cache. Closed historic projects are not awakened.

Clients derive one quiet UI-only summary per idle stretch from request-log records, anchored to a real response.
No pings means no line. Refresh updates do not scroll, notify, or mark a conversation busy. Detail includes time span,
cached tokens, equivalent spend and stop reason. History has the request log’s 90-day retention, independent of
transcript paging; it is never part of model context.

### Show UI changes (`uiProof`)

Agents prove UI work (web pages, app screens) with screenshots and videos. That habit used to live only in the
coordinator's own worker briefs; now the harness makes it the default for every project, and only for user interfaces
(no backend or terminal recordings). A saved HTML artifact is viewable proof on its own, so neither screenshot nor
record the artifact. Changes to the real web or app UI still need the configured proof.

- Setting: `Project.uiProof` is `off`, `screenshots` or `screenshots-and-videos` (default; a `project.json` without it,
  or with a value the server does not know, reads as the default). Stored with the coordinator config, set with
  `projects.configure`'s `uiProof` (null restores the default), shown as `ProjectSummary.uiProof`. Feature `ui-proof`
  (clients hide the setting without it).
- Prompt: `uiProofParagraph(project, role)` in `workers.ts` adds one paragraph to the coordinator section (main and threads) and
  to the worker instructions; `off` adds nothing. The text depends only on the setting, so the prompt stays byte-stable
  while the setting does not change. A changed setting reaches a coordinator's prompt the way the check-in
  paragraph does (the next prompt build); a worker keeps the instructions it was created with. The HTML exemption
  (T408) changes the prompt once, costing one cache miss per coordinator.
- The coordinator's version also tells it to put the rule in worker briefs, including the HTML exemption, and to work
  out the demo recipe the first time a project needs one (how to start the app, test data, how to drive the UI, where
  artifacts may live) and keep it in project memory. Workers' version leaves that out.
- Web: Project settings → Coordinator, group "Show UI changes", one select with the three values. Android: the same row
  in the same section.

## Workers

Status: backend, protocol, client and web UI done (milestone 2).

- A worker is a child conversation of the project's coordinator, built on pi-durable's
  background-subagent pattern. A background anchor task owns the conversation, so it outlives the coordinator's turns;
  a background reporter task delivers one message, waits for the answer and posts the report back. Both are background,
  so the coordinator's abort and idle waits never reach a worker; only `conversation.abort({ background: true })` does.
- Worker amendments use `worker_send` with `interrupt: true` (steer into the current run); queue only a separate next
  task. Several submissions can share one final answer. That answer is delivered once, keyed by the worker conversation
  and final assistant entry (`worker-answer:<conversation>:<entry>`), not by each submission's sending call. Report
  admission, worker/board changes, the single timeline event and reporter completion share one transaction. A second
  reporter for the same answer exits without a passive transcript copy, timeline entry, push or turn. Admission and
  forgetting stay serialized. Older checkpoints recover their answer from the original submission; already-decided
  legacy notify checkpoints retain their delivery choice and do not repeat their board changes. Failures without an
  answer retain the sending-call key. Distinct answers equal to that worker's previous report, and the exact
  one-line worker answer `Nothing new.`, are passive writes: kept in the coordinator transcript without a turn or push.
  Workers use that line only for an already-covered queued request with no new result, warning or question. Coordinators
  reply with exactly `[quiet]` for already-handled or unchanged reports, just as for uneventful check-ins.
- `worker_forget` aborts the worker's running answer and tools and withdraws its queued inputs before marking it done.
  Workspace attribution and removal run outside the coordinator turn, so that turn can finish and take waiting inputs.
  Conversation Stop can cancel the coordinator's pending workspace cleanups. Canceling kills the active cleanup command
  and keeps the workspace busy until that command exits. Stop still deliberately withdraws that conversation's waiting
  messages as described under Queued inputs; cleanup alone does not withdraw them.
  Reporter admission is serialized with abort and release, so pending reporters cannot deliver another run in between.
  Passive writes stay for history. `worker_stop` also aborts any work left running on a worker released by an older
  backend, without reviving it. Late output from old runs is recorded only, keeps done status, and cannot change the
  board task or notify devices. Missing/pruned records count as forgotten; conversation identity prevents an old
  reporter affecting a reused worker ID.
- A coordinator answer with no content produces no web turn or Android row; tool/thinking steps remain when present.
  No UI change is needed for silent turns.
- Only the worker's final answer enters the coordinator's context, as a message starting with
  `[worker <id> reported]` (or `[worker <id> failed: <reason>]`); a check-in starts with `[check-in]`. Both prefixes are
  exported by the protocol (`WORKER_REPORT_PREFIX`, `CHECK_IN_PREFIX`) and the client has helpers to recognise them
  (`isWorkerReport`, `parseWorkerReport`, `isCheckInMessage`), so the app can render them differently from the user's
  messages. The worker's transcript stays in its own conversation, which clients can watch and page read-only.
- After report admission commits, the backend captures the final `Worth remembering:` field, including following lines,
  without waiting for filesystem work. Empty fields and punctuation/case variants of `none` are ignored. Capture failures
  are logged and never fail report delivery. `worker-lessons.ts` owns the per-project queue at
  `projects/<id>/worker-lessons.json`: a private (0600) JSON array, serialized atomic replacements, with UUID, worker ID,
  optional task/thread IDs, report time and lesson text. Text is clipped to 1,500 characters after filtering; identical
  text from the same worker/thread is deduplicated while queued. Bounds are 300 entries and 256 KiB of serialized UTF-8,
  dropping the oldest entries first. The named `filterWorkerLessonSecrets` conservatively removes credential-looking
  lines (bearer tokens, common prefixed keys, password/API-key assignments, long hex/base64 blobs) and whole PEM private-key
  blocks before anything is queued. It is a heuristic, not a guarantee: maintenance also must never save secrets.
- The coordinator keeps every tool and gains six: `worker_spawn` (`id`, `task`, `title`, `isolation`, `model`,
  `thinkingLevel`, `taskId`), `worker_send` (`id`, `message`, `interrupt`, `taskId`, `title`), `worker_stop` (`id`), `worker_peek` (`id`,
  `entries?`), `worker_list`, `worker_forget` (`id`, `removeWorkspace`). Workers get the coding tools and none of these,
  so they cannot start workers. A system prompt section tells the coordinator to plan, delegate, review reports and
  merge.
- For board work, the coordinator passes `taskId` to `worker_spawn` or `thread_start`. A linked start
  moves review or waiting back to `in_progress`; a worker report does not move it to review.
  An omitted worker `taskId` uses the single explicit task marker in the current run's owner inputs,
  or, with no markers, the background thread's assigned task. The candidate must be open and owned
  by the caller. General chat, past turns and worker brief text do not imply a link. `taskId: null`
  opts out. The resolved link is saved before any outside-model approval so it cannot drift to the
  approval turn's task.
- `workerInstructions` includes a short project brief from the active global and project `worker-brief` memory topics
  (see "What is always in context" below). `WorkerService.createWorkerIn` reads and renders it once, for main's workers,
  background threads' workers and scheduled workers alike. The complete instructions are persisted by `configure` in
  the worker conversation's `pi.agent` (`AgentDoc`), not regenerated on restart or `worker_send`; memory edits affect
  only workers created later, preserving each worker's prompt cache. No duplicate worker-record snapshot is needed.
- `worker_peek` describes one worker without waiting for its report: status, how long since it last produced anything,
  its recent tools and text, its model and thinking level, and its logged requests and API value. The usage read is
  scoped by project and worker conversation, so reusing a name or changing tasks does not mix totals. It covers
  retained request-log rows, not an in-flight request. API value is an estimate, not a bill.
- Check-ins: while at least one worker runs, the harness wakes the coordinator every `checkIns.intervalMinutes` minutes
  (default 10, on by default; per project, in `project.json` and the project summary) with an input starting with
  `[check-in]` that asks it to judge whether a worker is stuck or on a wrong path. One model, thinking and usage line
  per running worker comes before the recent activity, so the 4,000-character budget cuts activity first. The
  input is submitted as a follow-up, so it never interrupts a run: the coordinator handles it at its next turn
  boundary. Nothing is sent while no worker runs, and at most one check-in waits in the inbox at a time. The wait is a
  durable sleep in a background task (`aiki.worker-checkin`), and the input's request ID derives from the task and the
  deadline, so a restart neither loses a check-in nor repeats one; the next deadline is computed from the current time,
  so a paused process cannot burst a backlog. While commands run, the closing lines also carry one line about their
  load (processes, memory, recent CPU, longest elapsed and machine memory pressure).
- The list is a durable document on the coordinator conversation (`aiki.workers`), so it and the statuses survive a
  restart. Statuses: `running`, `idle` (answered, waiting), `failed`, `stopped`, `done` (forgotten; the last 20 stay as
  history).
- Isolation is the coordinator's choice per worker: `shared` (the project directory) or `workspace`, a `jj workspace`
  the server creates under `<data>/projects/<id>/workspaces/<worker>`, never inside the repo, branching off the
  coordinator's `@` so it sees the current checkout. Workspace isolation needs a jj repository; without one the tool
  fails with a message that says to use `shared`. Managed workspace creation, reuse and removal serialize
  the full list/check/mutate sequence per repository to avoid concurrent jj packed-ref exports. Different
  repositories have independent queues; a failed operation releases later work. Storage and workspace creation cannot
  take the same path while a release is cleaning it. The worker's path is cleared only after removal succeeds.
- Workspace facts (T198 / D85): isolated workers' instructions name the resolved starting revision and explain that
  VCS-ignored files (dependencies, build outputs, local config) are not copied. The worker decides what setup its project
  needs; there is no technology detection or automatic setup command. Shared workers get none of these new claims.
- Workspace freshness: a hooks-only extension, kept even by workers without a board task, probes with a small `jj log`
  read at the start of each generation (one model step, after the preceding tools are terminal). This also snapshots
  ordinary edits before a later rewrite. This boundary avoids
  updating a checkout while its parallel tools are writing files; it is not a lock against the coordinator or external
  processes rewriting history between that check and the tools. On the specific stale-working-copy error, resolve the old change ID
  at the operation named in that error, then run `jj workspace update-stale` once, serialized with harness workspace
  mutations. Ordinary reads without changes produce no worker note. Missing old operations, unrelated errors and
  unsupported diagnostics fail honestly rather than guessing or running a recovery loop.
- Edit safety: real jj 0.47.1 tests show that `update-stale` snapshots unsnapshotted edits against the old operation,
  reconciles history, and can check out the fresh version WITHOUT those edits: the snapshot survives in a divergent
  version (or the old change after abandonment). After updating, list every visible version of the OLD change other
  than `@` and tell the worker the full commit IDs, explicitly that edits may be there rather than in the working copy,
  and to inspect/restore them before continuing. Never choose or abandon a version automatically. Tests preserve
  modifications, additions, deletion, binary bytes and executable mode in those snapshots. Forward jj warnings too:
  an oversized untracked file can be refused by snapshotting and left in place instead of a colliding fresh file.
  If verification fails after
  updating, report the old change/operation and jj's diagnostic instead of claiming the edits are in the checkout.
- The freshness attempt and its worker note are generation memos, so request retries do not repeat it. Persist recovery
  coordinates before mutation: a restart in the gap before the final memo reports an interrupted update with those
  coordinates, without retrying. Failures are logged and included in the worker's next model request; notes are request
  context, not fabricated user transcript entries. A later generation may try again. Shared workers and coordinators
  are not probed. No UI/protocol changes or project-specific setup are involved.
- Merge: the worker commits in its workspace and puts the change ID in its report; the coordinator rebases or squashes
  that change into the project's working copy and hands conflicts to a new worker. Once the work is merged,
  `worker_forget` releases the worker after it stops and requests workspace removal. Cleanup has a ten-second budget
  including queue waits. Stop, shutdown, or that deadline cancels pending work and child processes. Failed or
  interrupted explicit cleanup is logged; a remaining directory can be inspected through Storage. Forgetting a workspace
  does not abandon its jj commits. Explicit `worker_forget` removal remains the coordinator's deliberate discard operation.
  With `removeWorkspace: false`, release retains the directory for the same conservative cleanup used by Settings → Storage.
  The server sweeps on task closure, worker completion/release, startup and hourly. It opens projects with worker workspace
  directories on the startup/hourly pass. The automatic pass skips the size walk. Each candidate gets a separate
  60-second deadline for proof, provenance, recheck and removal; a timeout keeps that workspace and the next gets
  its own budget. Shutdown still cancels the pass. Concurrent lifecycle notifications coalesce.
  Both the owner action and sweep require a released taskless worker or an inactive
  worker of a done/dropped task. An idle taskless worker is still available, so release it first. A running/queued worker,
  an open or missing task, and unknown workspace history are kept. Thread and coordinator checkouts never participate
  in this sweep; explicit thread archive keeps its existing checkout-removal behavior. Worker creation reserves its path
  until admission, and cleanup rechecks worker/task state transactionally before retiring the worker and forgetting jj.
  Older releases pruned forgotten records regardless of their retained paths. On open, recover the last released record
  for an absent name from surviving SQLite worker-document revisions, read-only in bounded pages; require the exact path
  and a workspace marker older than the release. Restore these records into the worker list so task identity remains known.
  If history is missing, incomplete or a directory was replaced, keep it. New releases retain forgotten records while
  their workspace paths remain, and prune only the cleared ones.
  Landing proof for deletion is deliberately stricter than advisory source-picker facts. It verifies the canonical
  managed path, repository and jj workspace name, reads the project's integration tip, compares both registered and on-disk
  (possibly stale) working-copy revisions without snapshots, and refuses any nonempty working copy or tracked/unignored
  disk edits using a private scratch index. Ancestry, identical trees, exact final content at every workspace-touched
  path (including squashes with unrelated main changes), or verbatim Git patch equivalence establish landed work.
  The integration tip is the project's `integrationRef` (`auto`: the `main` then `master` bookmark, then jj's `trunk()`;
  a full ref names exactly that bookmark, remote bookmark or tag; `null` proves nothing). It is read through jj, never
  as a Git ref, because a non-colocated repository does not export bookmarks. An unresolved, conflicted or missing tip
  keeps the workspace. Build-folder review uses the same tip when it compares ignore rules.
  Ignored files are local data until proven otherwise. After landing is proven, a second private-index pass lists
  everything Git ignores in the checkout (collapsed to directories, empty ones skipped). Only a folder that
  `buildRoots` proves regenerated (known dependency or build output beside a tracked manifest, matched by a tracked
  `.gitignore` rule that is identical in both checkouts and the integration tip) may exist. Any other ignored entry
  (an `.env`, a local database, notes, a nested repository, an unproven `node_modules`), an unreadable or over-large
  listing, or a `.git` directory keeps the workspace with a controlled reason (`LOCAL_FILES_KEPT`). The sweep, bulk
  cleanup and explicit single-item cleanup all refuse it. It remains in Settings → Storage with that reason and its path
  for the owner to inspect and delete by hand; unlanded work is still reported first, so its proven build folders
  stay reviewable. A directory no worker record claims (not mid-spawn: older than ten minutes, no pending
  operation) is an orphan. No sweep or bulk request touches it. A `projects.storage.clean` that names exactly that item
  is the owner's deliberate "remove anyway": it forgets the jj workspace and deletes the directory without proof.
  Storage and web/Android still gate their Remove button on `removable`, so this path is reachable only by a client
  that sends the ID.
  Whole-workspace sweeps skip archived projects, so a restart does not open them.
  Both commit patches and the aggregate squash diff stream from Git into `git patch-id --verbatim` (Git 2.38 or newer;
  a one-time probe remembers a definite "unsupported" answer). `kemiri doctor` runs the same probe and explains
  the cleanup limit if it fails. Older Git, such as 2.34 on Ubuntu 22.04, skips that proof
  rather than falling back to whitespace-insensitive patch IDs, so only ancestry, tree and touched-path proofs apply
  and the reason says that comparing rewritten changes needs a newer Git. When used, the patches stream without buffering
  a patch or accepting a prefix. Both processes and the full UTF-8 stream must succeed. The command deadline and
  output limit on the small identities still apply. Empty commits do not count; ambiguous merges, history beyond
  the proof budget or failed reads are kept. Before removal the server records task provenance. If a batch exceeds
  the jj evolution read limit it splits the input commits, not their histories, preserving order and writing the ledger
  only when all reads succeed. A single over-limit history still blocks removal. Cleanup repeats the content proof
  inside the repository mutation queue, forgets the workspace and removes its directory using the same jj removal code,
  then clears the worker's path and logs the reason.
  Each completed automatic sweep atomically replaces `workspace-cleanup.json` in the project data directory with
  its timestamp and kept IDs and reasons. Refusals are logged. This diagnostic is never read for removal decisions.
  `projects.storage` returns `reason` (null when removable) for web and Android. The field is optional on the wire:
  a backend from before it leaves it out, and the clients read a missing reason as null (Android: `reason: String? = null`).
  Listing rechecks worker and task state
  and can reuse a refusal for the same worker conversation during the three-minute size cache window. Manual cleanup
  and thread archive never use cached refusals or a previous positive proof.
- Model: the one named in `worker_spawn` or on the schedule, else the first available entry in the project's
  ordered `workerModels`. A composer pick changes the first entry, not a separate override. With no available
  model, the tool explains what to set. There are no built-in worker defaults.
- **Agent-named models (T641).** `worker_spawn`, `thread_start`, `coordinator_start` and `schedule_save` take a
  model name, a `provider/modelId` string, or the existing object with `modelId` and optional `provider`.
  They share one resolver against the backend's chat catalog. An exact qualified ID wins. Otherwise it compares
  the complete words of IDs and display names without regard to case, separators or word order. It uses a matching
  provider ID or display label to disambiguate. A wrong provider can be corrected only if the name has a single
  match. Dotted versions stay intact. Partial names and misspellings get suggestions rather than a guessed model.
  Equally good matches return exact IDs and names, never a choice based on catalog order or which account is signed in.
- `model_list` filters ready models by name, ID, provider and use, returning a page of exact IDs and display names.
  It is an on-demand, read-only tool, not a catalog in every prompt. The resolver checks the credential separately
  from the name match and blocks worker-only models for jobs, coordinators and thread schedules. Actual provider
  requests still validate the credential. Antigravity's legacy `-high` alias still means high thinking on its base
  model, unless the call names a thinking level separately.
- Tool results show the chosen model ID. Schedules and outside-model approvals save the canonical ref and never
  reinterpret a loose name later. They recheck the named model and provider credential when the run starts. App
  settings, including memory jobs, and stored model refs still use exact IDs. Leaving the tool's model unset leaves
  the existing project defaults and off-list rules in charge.
- Thinking level: the named level wins, else the level stored for that model in `workerModels`; a null or absent
  level uses the model's default. The coordinator prompts say to plan with the model the owner named and build with
  the project's worker model. The `worker_spawn` and `thread_start` tool schemas say to leave model and thinking
  level out unless the owner asked for them on this task, and not to carry that request forward.
- An explicit model outside `workerModels` earns a notice from both tools. It lists the project models and counts
  running agent-named overrides across the project's workers and jobs, including record-only jobs. The count matches
  provider and model ID against the current list. It excludes schedules and owner-set defaults. An optional record
  field distinguishes an agent-named model from a default without changing document versions; older records with
  no explicit-choice marker do not count.
- Project settings → Workers has an outside-model run limit (`outside-model-limit`). The default is two at once;
  an empty field saves `null` for no limit, and zero asks before every agent-named run outside the list. The same
  count applies across the project. Owner picks and schedules are exempt, as are models on the project list.
- At the limit, an agent's `worker_spawn` or `thread_start` returns with a board question ID and no run. It can
  use a project worker model meanwhile. The question asks the owner instead of refusing work the owner might
  want, and the tool does not wait for a human and hold up the deploy drain. The board stores the validated start
  and its caller beside the question. Only the owner can approve it, bypassing the limit for that one start.
  A decline leaves it unstarted. A withdrawal discards the start, and a stale request (such as a replaced worker
  or a closed task) cannot replace existing work. Approval or decline commits to the board before dispatch. The
  normal start path records success in the same transaction that creates the run. A separate, deduplicated message
  tells the caller what happened. A restart preserves both open questions and undelivered outcomes.
- Worker input request IDs derive from the sending tool call; report IDs derive from the final answer. A rerun after
  a crash neither sends a message nor posts a report twice. T85 reproduced duplicate transcript/timeline entries when
  spawn and steer reporters shared an answer: the old per-call report key treated each as different, and the unchanged
  guard still wrote passive copies and timeline events. This predates pi 1.5.1: the earlier quiet-report test explicitly
  expected two transcript entries for that one answer. The 1.5.1 compatibility change adapted watch envelopes and
  session/report callbacks, not report delivery. The user confirmed all observed repeats followed interrupting sends
  and appeared at the next coordinator step, not as fresh wakes. No live data was needed. Busy-coordinator tests
  explicitly assert one final answer and one transcript/timeline report after an initial task plus two interrupts,
  alongside a user steer and
  restart before its next turn (reports themselves intentionally use `followUp`, not `steer`). Schedule worker reports
  share the same answer-keyed admission for both `review` and `record`.
- Protocol: with `worker-picker-project-default`, `workers.defaults.set` and a model sent with `conversation.submit`
  move that model to the front of `ProjectSummary.workerModels`, deduplicating by model and saving its thinking level.
  A null pick leaves the list as is. On opening a project, a legacy pick is promoted before letting the Harness
  resume, then cleared from the main conversation's worker document. The two writes are safe to retry in that order.
  `workers.list`, `workers.state` and the set response report the first entry or nulls if the list is empty.
  `projects.configure` still replaces the whole list, and every connection receives the updated project and worker
  defaults. Older backends keep the separate composer override. `conversation.watch` and `conversation.page` take a
  `workerId`; `spawnedByCallId` links a worker to the coordinator's tool call in the transcript.
  `ProjectSummary.checkIns` and `projects.configure`'s
  `checkIns` (null resets to the defaults) carry the check-in settings, `longPromptCache` the one-hour prompt cache
  (Context → One-hour prompt cache).
- Web app: Tasks (or Board), Answers, Background, Info, Artifacts and Memory are feature-gated views of the project
  sidebar. They share one panel top bar with Close and desktop Expand, with the active view marked by `aria-pressed`.
  A hidden heading still names the panel without repeating the active tab on screen. The chat top bar has one Panel
  button, which reopens the last available view and shows the Tasks attention count and unread Answers when closed.
  Below 72rem the sidebar is a full-screen sheet with focus containment and Escape dismissal. Main and thread chats
  share this shell; worker transcripts still offer Info, Artifacts and Memory from the worker header. Info shows the
  conversation's context (`conversation.context`, live from
  `conversation.context.changed`) for scanning: a Context usage block above the overview (a bar of the tokens the next
  request would send against the model's window with tick marks at the background and blocking thresholds, the numbers
  in k tokens, the compaction count and when the last one was, "Compacting…" while one runs, and a "Compact now" action
  for the coordinator only, whose small dialog takes optional instructions and sends `conversation.compact`), hidden
  when the backend sends no `usage`; an overview of four counts (AGENTS.md files, skills read/offered, tools,
  prompt size and token estimate) that jumps to its section; human paths (`~` for the server's home, project-relative
  inside the project, absolute on hover/copy); the system prompt files (`SYSTEM.md` as "System prompt override",
  `APPEND_SYSTEM.md` as "Appended instructions"); AGENTS.md files labelled global, project or parent folder, with size and
  collapsed rendered markdown; the skills this conversation read in their own group and the rest folded, each
  grouped by source (Harness, pi, Claude) and then by scope (global, project), with a filter;
  tools grouped by extension, one line each and filtered; and the system prompt with its size, token estimate, a
  monospace viewer and copy. On web and Android, Info contains no Artifacts section; artifacts remain in the dedicated
  Artifacts panel, task sheets and transcript previews. Workers
  is the panel per project (status, title, model, isolation/workspace, last report or failure) that used to have its own
  sidebar. Memory is the read-only browser for what the backend remembers (`memory.list`/`read`/`search`/`history`, live
  from `memory.changed` and re-read on reconnect): a global/project switch (the project's scope first, remembered per
  browser) for the files and the history, a search box over both scopes whose hits are labelled Global or Project and show
  the section and a snippet with the matches highlighted, the topic files by title, summary, tags and updated time with archived ones
  behind a toggle, an opened file's front matter (tags, links to other memories, source conversation) above its rendered
  body, and the scope's commits. Nothing edits or pins memory in the app. The sidebar resizes from its left edge (360px default, 280px to 60% of the window, double-click resets,
  keyboard-accessible), remembers width, open state and panel per browser, expands to fill the chat area below the header,
  and becomes a full-screen sheet below 72rem. A read-only worker transcript page shares its turns and tool cards with
  the chat but has no composer, because the user talks only to the coordinator. A compact worker card in the
  coordinator's transcript links each `worker_*` call through `spawnedByCallId`; report, failure and `[check-in]`
  messages render as their own cards instead of user bubbles. The composer carries a worker model and thinking picker
  that saves the choice at once (`workers.defaults.set`) and, on a backend that predates it, still travels with each
  message (`workerModel`/`workerThinkingLevel`). Project settings has a Worker models section for the project's ordered
  default list: models are added from the shared catalog search, reordered, removed or cleared, and every change is
  saved at once (`projects.configure`). Each row also carries a thinking-level picker (`ThinkingSelect`)
  showing the levels the model supports, and choosing one saves the list at once.
- **Worker default disclosure (T218).** Opening the coordinator composer's worker picker on web (desktop, keyboard or
  touch) or Android shows a compact Project worker models card above the model choices. It preserves project order,
  names each provider and effective thinking level, and marks the first catalog model Default, later ones Fallback,
  and missing catalog entries Unavailable. Change goes directly to Project settings → Workers. Web hover text also
  lists the defaults. The coordinator can name another model, and the picker stays usable with an empty catalog so
  its settings link remains reachable. With `worker-picker-project-default`, the composer changes the list itself;
  the separate composer override below that feature boundary is for older backends only.
- Candidate, not decided (`docs/research/dsh.md`): named worker presets, a bundle of tools, prompt sections and
  skills that `worker_spawn` selects, instead of only replacing a worker's instructions as text.

## Official-agent workers (T304 / D106)

Antigravity is a worker-only pi-ai provider. The coordinator delegates the same task, title, workspace and brief as for
any worker. A generation hook tags its request with the worker's resolved cwd and durable generation task ID. The
adapter owns one native process and session per pi-durable conversation session ID. The first ACP prompt carries the
persisted worker instructions and brief as separately delimited text; later prompts carry only user input after the
last assistant answer. `worker_spawn(includeImages: true)` explicitly forwards the latest owner-message images
from the current coordinator run by `TranscriptImageRef` (externalizing any legacy inline owner image into the
coordinator's attachment store rather than duplicating base64 or files), freezing their source entry for a deferred
model approval. The reporter keeps text and image references in durable input, and `transcript-images`'s `beforeRequest`
hook hydrates them back into inline image blocks before the model or ACP prompt sees them. ACP sends image content only
when the agent advertised image prompts. A shared worker uses its coordinator's checkout; an isolated worker uses its own jj workspace.

The agent owns its history, tools and tool loop. It gets no Kemiri browser launcher or project-configured MCP servers.
Agent text streams into the worker transcript. Thoughts and permission decisions still appear as thinking. Announced
ACP subagent states and child tool calls feed Live with subagent activity labels, without mixing child text or usage
into the parent report. The 1.5.x flattened UUID-prefixed subagent tool IDs also get a subagent label. Without an
assigned task or Live enabled, plans and fixed tool status labels appear as thinking too. The usual reporter takes the
final text to the coordinator and associates it with the board task. Explicit agent failures block a linked task with a
readable reason. No account, model or native-provider fallback is performed.

**Official-agent Live (T323):** for a task worker, `tool_call` and `tool_call_update` append display-only transcript
entries, not model-facing tool calls or results. Kemiri never executes them. This lets Live and the task watcher use
the same committed entry IDs for progress, evidence links and the run-end fold, without a second work log. A
one-entry conversation watch wakes the existing incremental scan when entries land, and the same two-second
window batches the Live projection. The current turn keeps a durable index of call IDs and their last snapshots in
the same transaction as each entry. Repeated updates are no-ops, including a retry of the same durable turn;
`session/load` history is not recorded again. The pulse uses fixed ACP kind labels and the observed start of the
in-flight call. Raw titles, arguments, command text, output and diff bodies are not recorded as tool evidence.

Completed edit, delete and move calls with ACP file locations, and completed calls with ACP diff paths, count
normalized, distinct paths and produce Recorded facts. A failed or pathless call still counts as a step but does not
prove a file changed. ACP by itself does not establish tests passed or a commit landed. The watcher follows its
usual thresholds and can describe work backed by a safe filename. An ACP `plan` replaces the running task's plan
without changing report freshness, mapping `pending` to `todo`, `in_progress` to `doing`, and `completed` to `done`.
It shows up to seven 80-character steps and can contain fewer than the native progress tool's minimum of three.
An empty plan clears it.

**Scoped Kemiri tools (T308):** `session/new` and `session/load` each supply one stdio MCP server named `kemiri`.
The backend executable starts a bridge subcommand (under Bun in development) with a loopback URL and a random bearer
in its MCP environment, not in arguments or on disk. The backend-owned listener is bound only to loopback, even
when the public backend listens elsewhere. It admits only this bridge's capabilities, never a device or owner session.
Each bearer is kept in memory and bound to one agent process, project, worker conversation and job.
A live link changes the job’s assigned task without interrupting the process. The bridge looks up the current
assignment on each call and checks it again in the report transaction.
Process exit, stop, forget, idle teardown and shutdown revoke it. Reassigning a finished worker closes the old process and
reloads its native session with a fresh bearer for the new task.

The scoped tools are `task_progress` (requires a current assignment), `artifact_save` and the app tools
when enabled. Progress uses the native worker schema and report writer, including the same activity trail and,
with `task-live`, `plan` and `tick`. Antigravity compiles advertised regex patterns with Go's RE2 at startup.
The shared report block schema uses patterns that work in both RE2 and JavaScript, retaining nonblank,
single-line validation without a bridge-only rewrite. The stdio bridge test walks patterns in every advertised
input schema and checks for incompatible syntax such as lookarounds, backreferences and `\u` escapes.
Saves infer the task from the capability (or keep conversation scope when unassigned), reuse native tags and versioning, and only copy regular files whose
resolved paths stay within the worker's workspace or its own proof folder. No IDs for selecting another scope and
no board-wide actions, memory, codemode, shell or credentials are exposed by this bridge.

The earlier agy 1.5.17 probe started an ACP-supplied stdio MCP server under `--sandbox`. In an isolated profile with a synthetic
key, both `session/new` and `session/load` reached `tools/list` through the scoped loopback bridge. A completely
signed-out session returns `Authentication required` before loading MCP. The profile `config/mcp_config.json` also
works, but Kemiri keeps the per-session ACP grant rather than placing task capabilities in a shared profile. The
older real-run logs show that agy received one ACP server to preload, but not whether the model saw or chose the tool.
Worker instructions now name the `kemiri` server explicitly and ask for a report if the tool is missing; Live evidence
does not depend on a call to it. Since 1.5.26, [Google documents lazy MCP discovery](https://antigravity.google/docs/mcp/):
the agent lists tool names and loads their schemas on demand. The fake ACP worker discovers `kemiri` only during the
prompt and calls task progress and artifact retention. The task-bound grant remains available throughout the session;
no shared-profile MCP config or eager override is needed for this tested path. A signed-in 1.5.29 model invocation
has not been verified.

**Native approvals and questions (T615, T623):** Antigravity uses the worker workspace as its cwd and runs terminal
commands with the backend account's filesystem and network access, like pi workers. The managed profile uses Default
mode (`agentMode: ""`), `enableTerminalSandbox: false` and `toolPermission: "always-proceed"`, and launches without
`--sandbox`. [Google's CLI reference](https://antigravity.google/docs/cli/reference/) and
[sandbox guide](https://antigravity.google/docs/sandbox/) distinguish permission prompts from OS containment.
Removing the sandbox alone would leave the default review preset. Auto mode enables the sandbox and can still prompt.
The managed settings let routine tools proceed natively without the blanket `--dangerously-skip-permissions` flag.
Workspace separation guards against accidental edits but a jj workspace is not a security sandbox. Use a trusted
executable and project. The Kemiri MCP bridge still enforces its own task-bound grant.

If agy still sends `session/request_permission` during an active turn, Kemiri responds immediately without opening a
board question, even for requests marked `BypassSandbox`, outside-workspace paths and MCP calls. It prefers the
[ACP option](https://agentclientprotocol.com/protocol/tool-calls#permission-options) `allow_once` and selects
`allow_always` only if that is the only approval offered. If no valid approval is offered, it selects `reject_once`
if available or cancels. It cancels requests from unrelated sessions or outside an active turn.

Form-mode `elicitation/create` still uses the board question surface, one question per flat field, with explicit
decline and cancel choices. Labels map back to native typed values. Unsupported schemas, credential requests and
URL mode are declined or rejected. Multi-select fields accept choice labels or a JSON array of labels. Announced
child sessions and questions forwarded through the parent follow the same policy. See the [ACP elicitation](https://agentclientprotocol.com/rfds/elicitation) and
[subagents](https://agentclientprotocol.com/rfds/subagents) specs and [Google's ACP guide](https://antigravity.google/docs/ide/extensions/acp/).
The board stores a native request fingerprint, worker conversation and durable turn ID. A matching replay after
backend restart finds the same unanswered question and consumes its answer once. On stop or normal turn completion,
unanswered forms are withdrawn. During backend shutdown an open question survives the interrupted turn. The resumed
agent must reissue the matching request.
The process gets an explicit PATH, locale, private temporary directory and tool-owned HOME, with only the selected
credential added. Raw stderr is never logged; only a capped byte count is kept. Prompt content travels by stdio, not argv.

**Interrupts and recovery:** a private atomic journal ties the ACP session and its workspace/model to the durable
conversation session ID. A generation task ID identifies the same turn across retries, even if pi-durable preserves an
aborted partial. Record `sent` before prompting, `done` with final text and usage after success, and `failed` after an
observed post-send error. Replay `done` and `failed` locally. If the backend stopped with a turn still `sent`, load the
session (only when advertised), ask the agent to inspect its work and finish rather than repeat the original brief,
and annotate the final report. A crashed pi-durable request uses its normal retry budget; no remaining retry means no
continuation. A pre-prompt failure can be retried because no prompt ran. This is not exactly-once execution of native
tools: an abrupt host crash may not stop every descendant before the next process opens the session. Stop sends
`session/cancel`, rejects new permission requests, waits up to ten seconds, then kills the process group. Forget
closes the official agent before removing the workspace. Server shutdown budgets a shorter cancel grace inside
`KEMIRI_SHUTDOWN_TIMEOUT_MS` (tightening any already-running cancel wait), prevents new spawns once shutdown
begins, and force-kills every live official-agent process group (worker sessions with their MCP bridges, native
logins, logout clients and quota reads) before `server.stop()` returns even when another teardown step times out.
Ten minutes of idle time also closes the process; the next turn uses `session/load`. Amendments reach the official
agent at a prompt boundary, not mid-turn.

**Models and accounting:** bootstrap model IDs have no effort suffix. A successfully opened signed-in ACP session
replaces the bootstrap catalog with its offered models, rather than merging it. Cached account choices are discarded
when sign-in changes. The signed-out fallback remains available before discovery. Old stored project worker defaults
ending in `-high` are read as the plain model with High effort. Saved workers on a `-high` alias (their record and
conversation model) are moved to the plain model with High effort when a project opens and again on `worker_send`.
Select the ACP model option (or the advertised older
model setter) first, then its separate `thought_level` config option. Kemiri Low, Medium, High, Extra high and Max map
to Google's Low, Medium, High, Extra and Max; an absent level leaves the agent's default. The selected model's
reported choices replace the provisional picker levels. An unoffered model or effort fails rather than silently
falling back. Bootstrap choices are not promises of account entitlement; see [Google's model
matrix](https://antigravity.google/docs/models/) and [ACP guide](https://antigravity.google/docs/ide/extensions/acp/).
ACP prompt results or token usage updates supply per-turn counters.
For Antigravity, separately reported thoughts are counted with output, and cached reads are priced separately.
Confirmed single-model Gemini 4 choices use Google's published standard API rates at the request timestamp, not
the subscription charge. A discovered or renamed choice keeps its price by ID. Multi-model orchestrators have no
single catalog rate. Missing input or output counters set `tokenCountsReported: false` in the turn and request log (an additive nullable
column); they do not acquire a catalog cost. The chat footer says "Token counts not reported" instead of showing
zero; reported zero remains zero. Older rows without the marker are not reclassified. Model metadata is marked worker-only. Coordinator selection (including background threads), report
audits and memory jobs refuse it. Cache keep-warm already admits only native Anthropic coordinator requests.
Disable pi-durable compaction for these workers: the ACP agent manages its own context and must never receive a
Kemiri summary prompt. Ungated calls, including internal model jobs without a worker generation tag, are rejected.

**Install and sign-in:** install Antigravity 1.5.29 on first use (quota refresh, worker start or sign-in) from the
Google platform pin. Check SHA-512 before extracting just the regular executable and require the candidate to
report the pinned version in a disposable HOME before publishing the staging directory by atomic rename.
Previous version directories stay in place. Concurrent callers share the installation; quota publishes an
installing status while it waits, and workers show installation progress in their turn. The verified
Antigravity tar has a 384 MiB unpacked limit. The Linux x64 tar for 1.5.12 exceeded the shared extractor's 256 MiB
agent-browser limit and failed before agy could print a link (T332). Use
`bun scripts/pin-antigravity.ts <version>` against Google's release manifests to advance the pin.
`KEMIRI_ANTIGRAVITY_COMMAND` substitutes a trusted executable. The profile lives under the backend's data directory.
The Google AI subscription and Gemini API key are both supported login choices. The [Google Antigravity
Additional Terms](https://antigravity.google/terms/) now say that "running the unmodified Antigravity harness through
its supported interfaces—such as wrapping it with a third-party user interface (e.g., via agent client protocol),
calling it as a tool or subagent from another harness" is permitted (checked 11 December 2026). The delegation
warning is removed (the existing warning field is empty, which renders no card in the updated clients). The terms still prohibit credential reuse outside the official runtime, modification or raw model
proxying, and sharing, pooling or reselling individual entitlements. See [the research](research/official-cli-harnesses.md).

Subscription sign-in starts the pinned `agy acp --login` in a private profile with no browser or terminal. The signed-out
CLI prints a Google sign-in link and waits on standard input. Kemiri shows the link and a manual-code prompt. Open
the link in a local browser, copy the authorization code from Google's callback page, and paste the code (not its URL)
into Kemiri. There is no loopback listener or callback replay. Kemiri sends the code and a newline on stdin to the
same agy process that generated the link and holds the PKCE verifier. Only agy performs the exchange and stores and
refreshes its tokens, using forced file storage in the private profile. The credential store holds only a non-secret
profile marker. A login is limited to five minutes, and cancel or timeout kills the process group. Install and launch
failures name the failing stage. On exit, Kemiri checks bounded stdout and stderr for recognized agy or OAuth failures
and reports fixed descriptions, never the raw output, authorization link, answers, or OAuth response body in diagnostics.

Saving a login replaces the previous one. An API key is stored by Kemiri and goes only into agy's environment, with
`gemini-api-key` selected in its settings. Changing or removing a login cancels and closes running agent processes.
The next turn uses the new login and creates a fresh native session when switching profiles. An interrupted turn is
not replayed against a different profile. If agy reports expired or failed refresh credentials, the turn says to sign
in again; a worker never starts an interactive login or switches accounts automatically. Sign-out and API-key
replacement try ACP `logout` (including the advertised empty-object capability) and remove the old subscription
profile without opening its files. Sign-out also deletes
the Kemiri credential. The signed-out probe verifies the code prompt, not persistence or refresh after Google consent.

**Subscription quota (T341):** read the pinned `agy usage --json` with no prompt turn, not `session/prompt` or a
Cloud Code API request. [Google documents](https://antigravity.google/docs/cli/commands/usage/) that the standalone
command introduced in 1.5.22 produces the same output as `agy -p "/usage"`. A detached, bounded subprocess gets an empty cwd and disposable HOME.
Only after the version check, alias its `.gemini/antigravity-cli` directory to the selected Kemiri profile's
`antigravity-acp` directory. This lets agy use and refresh its own native login in place, including atomic writes;
Kemiri checks the token file's type but never opens, copies or sends it. The read cannot launch browser sign-in, auto-update agy, or use a Gemini API key. The same managed installer
used for worker launch and sign-in now supplies the pinned command before the quota subprocess starts. Switching accounts cancels and drains the read
before profile removal. Request failures retain the last reading and show only a fixed diagnostic, not output
from agy.

Read the enabled, measured buckets in a successful zero-turn `usage` command report. Convert the CLI's
`remaining_fraction` into used percent once, keep the provider's bucket ID and shared model group, and use the
reported UTC reset if it is in the future. ACP usage counters are tokens, not a second quota source.
[An upstream report](https://github.com/google-antigravity/antigravity-cli/issues/2479) documents approximately
one percentage point of scatter between quota replicas in the same reset window. Hold a decrease of at most
one point for an unchanged future reset until another reading agrees that usage is lower. The held reading does
not enter the graph, value ledger or limit warnings. Increases, larger decreases and changed resets apply at
once so genuine rolling-window releases are not pinned to a high-water mark.
The pinned CLI can return success before quota loads. A bare 100%-remaining bucket with a moving
full-window reset carries neither a measured balance nor a schedule. Omit these buckets from partial reports;
when none are measured, report usage unavailable rather than adding zero samples. The usage cache is versioned so
unverified zero-without-reset windows saved by older backends are not presented as measurements after upgrading.
This does not rewrite the historical limit ledger. Usage on web and Android shows the failure reason and marks
any retained readings as last readings, not live quota. The report carries no verified plan label, account identity
or catalog price. The Value ledger records scoped pools without treating one as a plan-wide binding window. This is
quota visibility, not a model inference endpoint. See [source and policy evidence](research/antigravity-quota.md).

**Web presentation:** `apps/web/src/lib/official-agents.ts` holds the pure rules, tested in `official-agents.test.ts`.
Accounts and API keys marks a provider with `officialAgent` with an "Official agent" chip (also in Add a provider) and
drops the backend's "(official agent)" name suffix. Its panel shows the login in use from `authType` ("Google
subscription", "Gemini API key" or "Not signed in"), the agent version ("agy 1.5.29", or "Installs agy 1.5.29 on first
use" while `installedVersion` is null). The sign-in flow itself is the generic one. Every picker that chooses a model for
Kemiri's own loop hides `workerOnly` models: the composer's coordinator model, Coordinator settings, memory
maintenance, report audit and a background-job schedule (a schedule that runs a worker still lists them). The worker
pickers (composer worker picker and its project rows, Workers settings) keep them with an "Official agent" hint.

**Signed-out Linux x64 probe (1.5.12):** the archive verified against Google's manifest. `agy acp` negotiated ACP 1.
It advertised `loadSession`, session load/resume/list/close and additional directories, logout, image prompts and
embedded context but not audio. It did not advertise `mcpCapabilities` (neither HTTP nor SSE). It listed personal
Google OAuth, Gemini Enterprise OAuth, Gemini API key and Gemini Enterprise Agent Platform as auth methods.
`session/new` returned JSON-RPC error `-32000` with an authentication-required message and no data field. No model
list appeared in the handshake, and `agy models` exited 1 while signed out. No account, consent flow or real prompt
was used. Stdio is the ACP baseline; do not infer HTTP or SSE support from the CLI documentation alone. A signed-in
trial must confirm that agy accepts the ACP server entry on new and loaded sessions and can run both tools under its
sandbox. If agy rejects the ACP entry, the fallback is to write the same stdio definition into a private per-process
agent profile at launch and remove it at teardown, without putting the bearer in the shared sign-in profile. This
fallback is not enabled speculatively; it needs the trial to confirm the native config and sandbox behavior.

**Signed-out Linux x64 probe (1.5.29):** the archive verified against Google’s manifest and negotiated ACP 1
with agent version 1.5.29, `loadSession: true`, `auth.logout: {}` and `mcpCapabilities.http: true`. No login or
model request was made.

**Android (T310):** Accounts and API keys marks an official agent in Ready to use and Add a provider. Its panel names the
login in use (Google subscription, Gemini API key, Not signed in) and the agent version ("agy 1.5.29", or "Installs agy
1.5.29 on first use"). The sign-in flow is unchanged.
`ModelInfo.workerOnly` models are left out of every non-worker picker: the composer's Main chat model chip, Project →
Coordinator, memory maintenance, the report-audit model and a schedule that starts a background job. Worker pickers (the
composer's worker chip, Project → Workers, a worker schedule) keep them with an "Official agent" hint. Pure logic and
tests: `OfficialAgents.kt`, `OfficialAgentsTest`. `packages/server/scripts/official-agent-android-demo.ts` serves the
three login states over the fake agent fixture for emulator proof.

The provider boundary is separate from board and worker lifecycle logic. Codex app-server or the Claude Agent SDK can
add a sibling transport behind the same kind of definition: adapt its native session identity, model selection,
progress, usage and cancellation, while keeping the same journal, worker gate and reporter. Neither transport is
implemented here.

## Job and worker chats: One bar (T694)

A background job's chat uses the main chat's bar (48 dp on a phone), Clean view and message box. The back arrow goes
to the parent coordinator. Under the title is one small state line: "Working · for General", "Needs you · for
General" or "Finished · report is in General" (also Paused, Failed, Stopped). On a narrow title it drops the parent's name.
The two project-wide job counts are not on the job's bar; the conversation list shows them. The line comes from
`jobStateLine` (`apps/web/src/lib/background-job-page.ts`, `features/chat/JobBar.kt`). On web the switcher draws it under
the title on a phone (`jobLine` prop) and ProjectChat draws it beside the title elsewhere. The bar keeps the model where
the main chat has its model picker.

There is no banner. More actions starts with a **This job · state** group: who started it and when, its model, the outcome
line for Finished, Stopped and Failed, **Open <parent>**, **Keep as coordinator**, **Stop job** (red; hidden when
finished or stopped; the existing confirmation) and the note "<parent> sees only this job's report, not what you write
here." That note also appears above the message box, but only while the box has focus. A job's waiting question is one
amber line above the message box ("Waiting for your answer · <question>", "+N more"); tapping it opens the existing
answer card in place (`JobQuestionLine`).

Worker pages (read-only) get the same bar with a "This worker" group in More actions (status, model, thinking,
workspace, updated, Open <parent>, who steers it), the shared Clean view and Chat view switch, and a footer line
"Read-only. Steer it from <parent>." beside the model. The facts row under the header is gone.

`packages/server/scripts/job-chat-demo.ts` seeds a synthetic project for proof: a working job with a running worker, a job
waiting for the owner, a finished job, a low data disk and replies that start with `[quiet]`.

## Threads

D89 / T222 (legacy clients): user-facing names are **Main chat** and **background job**;
code, tools and stored records keep `thread`. Web phase 1 shares one pure
presentation helper for Needs you (amber, the open question), Failed (danger, retry),
Working (accent, server current text), Paused (muted, message to continue), Finished
(success, first summary line), and Stopped (subtle, relative finish time). The panel
sorts in that order and folds Finished/Stopped older than 24 hours into a collapsed
Finished group; archive remains separate. It is available inside jobs too, marking
You are here. Header and project sidebar use needs-you (including failures) and
working counts, never a count of merely unfinished jobs. Older servers derive states
and header counts locally; the project sidebar falls back to “N background jobs”.
Start cards always break folded transcript steps; completion/failure cards show the
same title/badge/Open shape and keep completion artifacts. Web phase 2 (T223) adds
the title switcher described below; phase 3 (T224) adds the job page band. `packages/server/scripts/background-jobs-demo.ts` starts an isolated
synthetic backend with all six states and an old finished job; JOBS_WEB_ORIGIN and
JOBS_DEMO_OUTPUT select the frontend origin and connection JSON output. Feature `thread-state`
advertises optional `ThreadSummary.state`, derived on emission, never stored, for main too.
First match wins (D86 failure precedes questions): done → finished; stopped → stopped;
failed → failed; openQuestions > 0 → needs_you; running or runningWorkers > 0 → working;
otherwise → paused. Older servers omit state; clients can use the pure `threadState` fallback.
`ProjectActivity.backgroundJobs` optionally carries `{ needsYou, working }` nonnegative
integer counts over non-main, non-archived threads. Needs you includes failed and needs_you;
working includes only working, never paused/finished/stopped. `backgroundJobCounts` uses
emitted state or the fallback. Status, question and worker changes republish these counts;
legacy `backgroundThreads` keeps its old meaning. New task activity uses job titles when
known, IDs otherwise; main stays Coordinator. Historical actor names are not migrated.

**Android phase 1 (T222 / D89).** Main chat and background jobs are the visible
names; routes and protocol identifiers retain thread. Use emitted state when present,
otherwise the precedence above. Needs you is amber and shows the open board question;
Working shows current work; Paused explains how to continue; Failed keeps the error
and retry hint; Finished shows the summary's first line; Stopped shows its end age.
The panel sorts Needs you, Failed, Working, Paused, then newest Finished/Stopped.
Non-archived terminal jobs older than 24 hours fold under a collapsed Finished (N).
It is reachable from a job as well, with You are here on that row. The header shows
amber needs-you and quiet working counts, preferring backgroundJobs and deriving
from threads only when absent. Drawer notes omit zero counts and use N background
jobs on older servers. Started cards stay outside N steps; finished/failed notices
use the same card shape, preserving Open and artifact strips.

**Android title switcher (T223 / D89).** On thread-capable backends the title is a
48 dp button with a caret: project name over Main chat, or job title with its state.
Amber needs-you and quiet working counts sit with the title, not in overflow.
Switch conversation opens the same live Material modal sheet from either chat:
Main chat and its explanation first, then Background jobs in phase-1 order, with
state chips, status lines and You are here on the current row. Old terminal jobs
fold under Finished (N), expanding in place; All background jobs opens the existing
panel (T691 restyles this switcher as the Calm list below). Choosing another conversation pushes real BackStack history; choosing the
current one only dismisses. Back dismisses the sheet before popping chat history.
Returning preserves the originating chat's panels and scroll (T219). Worker titles
and backends without threads stay plain. No Background jobs header action remains.
Header height follows system font scaling; the open sheet and Finished fold survive
theme recreation.

**Android job pages (T224 / D89 phase 3, replaced by One bar in T694).** The accent-wash band is gone. See
"Job and worker chats: One bar" for what a job page has now.

Decided with the user on 2026-11-04; contracts in `packages/protocol/src/threads.ts` and `artifacts.ts`.

T393 stage 1: a thread is a `coordinator` (long-lived area of work) or a `job` (the
existing background job). The default coordinator is **General**: its name and area are
editable, its ID stays `main`, it cannot be archived, and it keeps the project checkout.
The `aiki.threads` document stays at version 1 for rollback safety. At read time,
threads without a kind or parent default to jobs parented to `main`, and a missing
`main` record uses General's defaults. These defaults do not rewrite the document.
New writes add optional fields the previous release can ignore and preserve when
editing existing rows. Transcripts, workspaces, board rows and memory stay in place.

- **Roles.** The owner talks directly to each coordinator. Other coordinators and jobs
  use their own workspaces. A coordinator keeps the job tools except `thread_finish`.
  General alone can create coordinators through `coordinator_start`. Every coordinator can
  start jobs and manage its own schedules; General can manage every schedule. Each coordinator lands its own work under the shared landing-turn rules below.
- **Lifecycle.** `threads.create` creates an idle thread unless open tasks move into it.
  `threads.update` edits coordinator metadata and saves model settings for an area or job.
  Model and thinking changes update the same durable conversation, for the next turn.
  An archived thread must be restored before changing its model. Worker-only models
  are available for delegation but not for the coordinator or job itself.
  `threads.hold` stashes incoming work without interrupting the running turn or workers.
  Explicit resume or owner input drains the saved inputs in one submission. Held coordinators
  stop keep-warm; all other coordinators keep the normal project settings. Archive requires idle
  work, refuses running jobs, moves open tasks to `moveTasksTo` (default `main`) in the same commit, and retains
  closed-task owners and chat history. `threads.archive` with `archived: false` restores the
  workspace without moving tasks back. Lifecycle mutations accept an optional stable `operationId`
  across retries. The response `id` remains a correlation ID and is not a durable operation ID.
- **Wire compatibility.** Feature `coordinators` advertises the mutations and optional
  roster metadata: kind, parent, area, paths, color, order, held, attention, reply marks and
  open task count. `thread-model-settings` enables the web composer controls for areas and jobs.
  It adds optional `workerModel` to `threads.update` and thread summaries. Older clients ignore
  the field and keep using the same requests. The existing `main: true` list row is General; old clients see additional
  coordinators as jobs using the existing statuses. Coordinator push payloads carry
  `coordinatorId` and optionally `entryId` as the chat and reply target.
- **General is not a relay.** Its check-ins and finish and failure cards cover only its
  own jobs. All coordinators get the same static peer rules. General and area coordinators
  also share the direct-chat rules for the board, delegation, verification, and owner input.
  Their tool definitions and shared prompt sections are byte-identical; identity and workspace
  instructions come after the shared sections. The live roster is a tool result, not part
  of the prompt; renaming or re-scoping one coordinator changes only its own instructions.
  Roster changes reach peers at their next real input through the shared notes channel below.
- **Jobs and promotion (stage 7).** Each job is one level below its parent coordinator. The
  parent’s job check-ins, finish and failure inputs go to that parent. Open job tasks return
  to it on finish, failure or stop. The owner can use **Keep as coordinator** on the job page:
  `threads.update` with `promote: true` and an area keeps the chat, workspace and its task
  assignments, removes the parent and `thread_finish`, and makes it a permanent coordinator.
- **Shared state.** The board and memory are still shared. Tasks retain `ownerThreadId`
  and emit a derived `coordinatorId`. See Tasks board below for assignment and delivery.
- **Messages.** `thread_send` keeps the `[from <thread>] …` input for the model. Requests
  wake an idle receiver; `awaitReply` marks the asker as waiting. `kind: "reply"` (or legacy
  `reply: true`) answers the newest outstanding awaited request from that peer, narrowed by
  `taskId` when supplied. A matched reply wakes the asker; a plain reply steers a busy turn
  or is written silently. A `note` never wakes. Held coordinators stay held. The static peer
  prompt asks for `awaitReply` when ending a turn to wait, and `kind: "reply"` in answer.
  Peer-only coordinator turns do not set the unread reply mark. See reply notices below.
  There is no back-and-forth counter or warning.
- **Finishing.** A background thread ends with `thread_finish` and a summary, which reaches the thread that started
  it (main for schedules) as `[thread <id> finished] …`, reviewed or recorded (`onFinish`). Threads started by a
  schedule archive 7 days after finishing; others stay until archived. Unlike worker submissions, summaries come from
  one explicit finish call, keyed `thread-finished:<thread>:<call>`, with no per-submission reporter fan-out. Replaying
  that call before and after restart leaves one summary in both review and record modes (T85 regression tests).
  To wait (for a report, an answer, a message)
  a thread ends its turn; its prompt says so, and `thread_finish` is refused while its workers run or a board
  question it asked is open, since weaker models read "wait for the answer" as "finish".
- **Schedules.** A schedule of kind `thread` starts a background thread with the user's own prompt (nothing
  prefabricated), with its model and thinking level per schedule.
- **Legacy app presentation.** General’s own jobs show in its chat as compact cards. An answer
  goes to the thread that asked. On web, the title is a menu button:
  project name · Main chat, or the job title and state badge. Needs-you and working chips stay visible on phones
  (wrapping below the title when narrow). Alt+J opens it; arrows/Home/End move, Enter opens, Escape closes and
  returns focus. Desktop/tablet uses an anchored popover; below 640 px it is a bottom sheet. Both conversations
  show the same live list: Main chat first with its explanation, Background jobs in state order with their shared
  line/badge and You are here, then old Finished/Stopped behind Finished (N). All background jobs opens the
  existing right-sidebar panel; there is no separate Background jobs header action or overflow row. Choosing
  another conversation pushes normal history; choosing the current row only closes. T219 snapshots restore
  the Main chat's panels and sensible scroll on Back; cold links still work. Without the threads feature the
  title stays plain. A job page has no band: see "Job and worker chats: One bar". The left sidebar keeps one project row with
  needs-you/working counts when available and adds Open: <job title> only inside a job (rail: in its tooltip).
  On Android the chat title opens the same list in a modal bottom sheet (system Back closes it first; a
  chosen row pushes onto the back stack) and its All background jobs row opens the panel.

**Web coordinator roster (T395).** On `coordinators` backends, General stays at the
project address. New coordinator chats use the existing thread route and draft key.
Project entry links use the last coordinator on that device, without redirecting the
General route or overriding Back/Forward. The title menu (Alt+J) and direct
shortcuts (Alt+1–9) use roster order; jobs nest under their coordinator. Colour and letter marks
identify owners across the sidebar, roster and tasks. An amber badge counts attention,
while working, explicit pause and unread replies have independent marks. Reply stamps
are local to the device. The open project's sidebar roster ends with New coordinator,
even when General is the only coordinator. The desktop sidebar, phone drawer and
chat title menu share the same creation dialog. The phone drawer stays open behind
the form, so cancel returns to the roster. New and Manage use `operationId` again for a
retry of the same mutation; no keep-warm control is exposed here.

**Calm list coordinator switcher (T691).** The web title menu and the Android sheet draw one quiet row per
coordinator, from the chosen "Calm list" design. A row is a colour avatar, the name, one muted line and at most one
amber count. The line starts with "N open": open requests where the backend reports them (the overview's `counts.open`),
otherwise `ThreadSummary.openTasks`. The current activity follows only while the coordinator works, "Paused" while it
is held, "Failed" after a failed turn and "Archived" for the archived open row. Idle shows nothing. State is drawn,
not written: a slow orbiting ring on the avatar while it works, a pause icon while held, and one amber "waits on you"
count that is the badge's own source (the `attention` sum, as the Tasks count). The overview's "N wait on you" line
is gone from the row, as is Android's "N on other models". The state word stays for screen readers. Only the open
coordinator shows its description, with a pencil that edits it in place with one tap (Enter or Done or leaving the
field saves through `threads.update`; Escape drops it); the others keep theirs in Manage. Jobs are one line each: glyph,
title and age. Only Failed and Needs you jobs add a coloured word and a second line, one plain sentence. A failed job's
sentence is `ThreadSummary.failureLine`, which the server derives from the raw failure in `failure-line.ts`
(spend limit, rate limit, auth, overloaded, network, otherwise a generic line); web and Android show that, and fall back
to the generic sentence on older servers. The raw text stays on the job page. Finished and stopped jobs fold under
"N finished" under each coordinator, opened by itself when the page you are on is inside it. The footer has four
borderless icon-and-label actions on both platforms: New, All tasks, All jobs, Manage. Web gained All jobs, which opens
the Background panel. Alt+J, Alt+1–9, arrows, Home, End, Escape, real links with hover prefetch, the archived open
coordinator row and the older-backend "Main chat + Background jobs" branch (same styling, footer All jobs only) are
kept. Rows rise in turn, the finished fold and chevron animate, and reduced motion (the `prefers-reduced-motion`
media query on web, animations off on Android) removes all of it. `packages/server/scripts/switcher-demo.ts` seeds the
coordinators demo plus a working coordinator, a failed job (a spend limit), a job needing the owner and finished jobs.

**Web task scope.** On `task-coordinator` backends, the Tasks panel defaults to the
open coordinator. Its per-coordinator device preference also supports All coordinators,
with the same ownership filter for list, board and graph. Task and part rows keep
state at the leading edge, board cards keep their state mark, and graph outlines
and glyphs keep their state colour. In All coordinators, a roster with more than
one active coordinator adds a small owner mark beside the row ID, in the card
footer, or inside the graph node. The list keeps external parts as dashed links
with leading state and a secondary owner mark. Cross-coordinator blocker links
still identify the other task.
The task sheet and board menu write `ownerThreadId` (`null` for General) with the
row revision; moving a parent and its parts is a sequence of checked saves, not a
batch. Replies keep the task-specific draft and submit `taskId` without fixing a
recipient, so the backend resolves the latest owner at admission. Older backends keep
the existing switcher, board and composer behavior. `coordinators-demo.ts` seeds an
isolated bakery fixture for before/after web proof.

**Android coordinator roster and tasks (T398).** The chat title opens a native roster
sheet with nested jobs. Projects with several coordinators have horizontally scrollable
switch chips, and coordinator chats show their area. The
last chat and reply marks are device-local. Task scope is also keyed by coordinator.
The scope filters list, board and graph with the server's derived `coordinatorId`;
external parts and blockers are links in the list. The task sheet moves a task and
optionally its parts with their individual revisions. Task replies submit `taskId`,
so the backend resolves the current owner. New and Manage reuse operation IDs on retries.
Android joins the live peer-message log into chat and reads it in Tasks and Manage.
Memory and roster notes render as one muted line; Memory shows the writer when known.
Coordinator push titles come from the backend; Android groups by backend and project
and opens the coordinator chat at the reply entry when supplied. These surfaces are
feature-gated and require no server document version changes.

**Switching between coordinators (T403).** The project layout on web owns the chat
surface across the General and thread URLs. The title menu, sidebar and
Back/Forward still use those URLs. The four most recent coordinators keep
mounted, inert when hidden, so transcript nodes, scroll containers, composers
and task filters do not reset. Mouse hover can open a watch in an unused slot
without evicting a visited chat. Board, roster and peer messages are read once
per project, not on each switch. Only the visible chat handles route anchors,
shortcuts, dialogs and seen marks.

Android keeps one project chat screen and up to four coordinator states. Each slot
holds a live watch, cached transcript rows, draft and LazyList position and follow
mode. The board remains project-wide. Hidden chats keep receiving updates on both
clients. A first visit or return after eviction still opens a normal watch, which
handles reconnects using the existing protocol. Use `coordinators-demo.ts` for
isolated web and emulator comparisons.
`chat-header-demo.ts` seeds a smaller fixture for chat-header proof: three coordinators
with areas, four waiting questions, one published app, a terminal with
`DEMO_TERMINALS=1` and a turn that stays working with `DEMO_WORKING=1`.

**Optimised private Android build (T492).** The non-debuggable `privateOptimized`
build type inherits the release relay implementation, keeps the private application
ID and signs with the same local configuration as debug. R8 and resource shrinking
apply only to this variant. Its startup, task and chat Baseline Profile ships with
ProfileInstaller. The public signing path and debug emulator workflow are unchanged.
See the private phone installation recipe in the Android README.

Android's relative-time labels share one foreground clock with per-label cadence.
Status, task and working animations read their changing values in drawing or layer
updates rather than composition. Chat attachments decode Base64 off the UI thread.
Coil keeps image thumbnails in memory by backend, project and artifact version,
never by expiring URL. Disk caching remains disabled for signed thumbnails.

**Phone web chat header (T687).** Below 40 rem a single 48 px row (plus safe
area) replaces Panel with Chat, Tasks and Answers. Icons have long-press
labels and switch to words from 600 px. Tasks carries the attention count and
Answers the unread dot. Both show the existing panel body below the row,
keeping the transcript mounted but inert. More opens the remaining sections
as sheets. The project sits under the coordinator name. Running apps folds
into More below 400 px. Inbox stays by Projects unless below 336 px, when
it moves into More to preserve 48 px targets. Job and worker pages put Back
in place of Projects. Swiping from the left edge opens the drawer.

Only wheel or touch scrolling toward older messages hides the bar. Scrolling
back, reaching the end, tapping near the top or keyboard focus restores it.
Pending attention and connection issues prevent hiding. The chapter controls
stay in the transcript. Reduced motion skips the transition.

**Wider web chat header (T478).** The 56 px bar is the only navigation row
above a coordinator transcript. The title opens the roster (a bottom sheet
on phones) with coordinator state, counts, area text, Edit on the open
coordinator, and New. The same area appears in Info and as a title tooltip.
The title shows a working or paused mark and the number of *other* coordinators
that need attention, separate from the attention count on Panel. Peer chats
have no back arrow. Background jobs keep their back link, and older backends
without coordinators keep the Main chat status line.

Files, Changes and Terminal keep short labels while they fit, then fold to
icons, then into More. Width follows the measured chat pane so it also responds
to the docked panel. Changes opens the project root in General and the thread
root in a thread. More always holds project settings and notification mute
when supported, plus the connection and release line. Only connection problems
and active mutes put a status mark in the bar. Running apps is always reachable
in More on apps-capable backends; its shortcut shows for live or pending apps
when there is room. The transcript fades over 12 px at its top edge.

**Android Coordinators sheet (T498 / D145).** The chat title opens a compact
roster. The open coordinator is tinted and marked “You are here”, with Edit
beside its area. Area text takes at most two lines. Edit opens the existing
area editor and returns to the roster. The sheet keeps each coordinator's
live jobs in state order. A job shows
its title and state on one line and a short preview on the next. If it has a
report, the preview uses its first sentence instead of printing the whole report.
Finished and stopped jobs of any age stay behind a separate, initially closed
“Finished N” row under each coordinator. Failures stay visible.

The roster scrolls independently of its New, All tasks, All jobs and Manage
footer. All jobs opens the existing Background jobs panel across coordinators,
where full reports remain available. Other entries keep the panel scoped to the
originating coordinator. The sheet keeps its existing maximum width on wider
screens. Older backends still use the Main chat and background jobs switcher.

**Android phone project bar (T687).** Below 600 dp, Chat, Tasks and Answers
share the 48 dp title row. Each icon has a 48 dp target, a long-press name
and selected tab semantics. Tasks counts the open coordinator's attention.
The project line under the name carries other coordinators' attention and
drops above 150% text size. The full project is in Coordinators. The row
grows with the text. Under 400 dp the live app count moves to More, where
a connection warning takes precedence. Jobs and worker transcripts replace
Projects with Back, keeping the drawer gesture. Tablets retain the 56 dp
header and separate labelled tabs.

Dragging toward older messages hides the phone bar. Reversing, reaching
the latest reply or tapping the top 48 dp reveals it. The status inset stays
in place and Your messages moves with the transcript. Accessibility services,
pending attention and connection problems keep the bar visible. Compose
animations follow the system animator scale.

There is no coordinator chip row or area row on
phones or tablets. New, Manage and Edit area live in the Coordinators sheet.
The full area is also in conversation Info. The roster's facts line shows any
workers on non-project models. More holds Changes for the current checkout and
Running apps on an apps-capable backend, even when none run. A green shortcut
shares that apps sheet from 400 dp while an app is live or waiting for Allow. Wide
screens keep their labelled actions as space permits.

**Android compact composer and disk strip (T501 / D145).** Chat uses the task
reply box's inline layout: Attach, the message and Send sit in one 48 dp row
when empty. The same multiline editor grows up to five lines without swapping
out its input session. Focusing the editor or adding text unfolds the controls over 220 ms; the
height opens first, then the chips fade and settle 6 dp into place. The row
folds over 180 ms as the IME target starts hiding, not after the keyboard has
finished. Animations-off switches directly between states. The input row and
24 dp frame radius do not resize, and the transcript anchors its last row
before measuring each changed viewport while following. A draft keeps its
controls. The borderless main chat chip names its model and thinking level;
the worker chip names the default worker model (robot only when space is
short), and the task attachment stays at the end. Full tooltips and TalkBack
labels accompany the 48 dp targets. One sheet selects a model and supported
thinking level together. The common first word of a provider's multi-model
catalog is dropped only on the chip, with shared Kotlin/TypeScript test
vectors. Settings loads and saves stay composed outside the animated row. Draft sync,
attachments, quotes, voice input and paste keep their existing paths. While a
turn runs, Stop replaces empty Send. A draft with sendable content shows Stop
and Steer together, and retry stays reachable.

The low-disk warning no longer takes room in the chat (T694). More actions gets an amber dot, and a row inside
("Data disk is low · 7.3 GB free") opens the project's Storage cleanup when supported. This holds in the main chat, job
chats and worker pages, on web and Android. There is no dismissal and the dot clears only when the backend no longer
reports a low disk. Settings and the row's accessibility description retain the detailed warning.

**Android Tasks tab and toolbar (T502 / D145).** On phones, Tasks takes the place
of the chat body under the same project bar and tabs. The title still opens the
coordinator picker, and switching coordinators there keeps Tasks selected. Chat
or system Back returns to that coordinator's conversation. Report-capable phones
without Answers show just Chat and Tasks. Wider screens keep their existing
panel placement, with Board and Graph given room to expand.

List, Board and Graph share a fixed toolbar: the scope chip, the scoped open
count, Search, the current view icon, and Add task. The scope menu chooses
This coordinator or All coordinators and, in All, can include or hide individual
coordinators. The landing-turn line still shows below the toolbar when relevant.
Search replaces the toolbar in place; its query is shared by all three views and
saved per project. Closing Search clears it. After the keyboard closes, Back
collapses an empty search or returns to Chat with the nonempty query retained.
List keeps separate scroll positions for grouped tasks and search results. The
panel saves view state across tab switches and task details, and each view keeps
its own state when another view is selected. Board and Graph retain their
view-specific controls below the shared toolbar.

**Landing turn (T399 / D85).** General and area coordinators use `project_turn` to
inspect, take or release one project-wide token. `take` grants a free turn or joins
one FIFO queue entry per coordinator. A queued coordinator ends its turn and waits
for `[turn] The landing turn is yours`, which wakes it. The new holder and that
input commit together. The separate `kemiri.landing-turn` document retains the
holder, queue and call receipts across restarts without changing existing versions.
Pause, stop, archive and conversation failure drop the coordinator from the turn;
the next eligible waiter gets it. After 30 minutes the holder gets one non-waking
pending note at its next step. The peers share one static prompt: take the turn
when project rules require it, release it immediately after work, and never hold
it while waiting. The harness only arbitrates access and never lands or deploys.

The `landing-turn` feature adds an optional snapshot to `threads.list` and
`threads.state`. Web shows it in All coordinators, in the rail when wide and above
the list when narrow. Android shows it above All tasks. Open question cards show
other waiters when the asking coordinator holds or is waiting for the turn.
The board tool's `add_task` names similar open tasks and their coordinators across
the project. It always adds the task instead of refusing or merging it.

Backend (`packages/server/src/threads.ts`, `coordinators.ts`), as built on 2026-11-04:

- **Shape.** A background thread is a child conversation of main's, owned by a background anchor task like a worker;
  a kickoff task delivers its brief once (request ID from the starting call or schedule slot). The list is a durable
  document on main (`aiki.threads`). `Coordinators` registers main and every thread (inside the creating commit,
  and on open before anything resumes), so the worker, board, memory, history and compaction tools answer any
  coordinator and refuse workers.
- **Extensions.** Threads keep every coordinator extension except `thread-start-tools` (`thread_start`,
  `thread_stop`, `thread_archive`, main's "threads" prompt section) and the schedule tools, which stay main's; main
  removes `thread-finish-tools` (`thread_finish`); workers remove all thread tools. `thread_list`, `thread_peek`
  and `thread_send` are for every coordinator. A thread's coordinator section is its own variant
  (`threadCoordinatorSection`); its identity and workspace are its instructions; main's section stays byte-identical
  and the threads paragraph is a separate static section.
- **Workers per thread.** Each coordinator's worker list lives on its own conversation, and reports go back to it; the
  board stays shared. An area or job can save its own worker model and thinking level in `aiki.threads`.
  Workers it starts use that pick unless the coordinator or worker schedule names another model.
  Clearing the pick (or removing that model from the catalog) falls back to the project defaults.
  This does not change General's composer or the project's ordered worker models.
  `workers.list`/`workers.state` carry every thread's workers with
  `threadId`; worker IDs are unique per thread only.
- **Workspaces.** `<data>/projects/<id>/threads/<thread>/checkout`: a jj workspace (`harness-thread-<id>`) when the
  project is jj, else a plain directory the prompt says to make git worktrees in. A thread's `shared` workers run
  there; its `workspace` workers get jj workspaces under `threads/<thread>/workers/` (`harness-<thread>-<worker>`).
  Nothing removes a thread's workspace yet.
- **Status.** `done` and `stopped` are written by the tools; `running`/`idle`/`failed` follow a watch on the
  thread's transcript (a run in progress or running workers is `running`, a run ending in an error is `failed` and
  posted once per error entry). Writing to a done or stopped thread (the user in the app, a non-reply message, a
  board answer to its question, a task handed to it, an unblocked task it owns) revives it. Stopping or finishing
  releases the open board tasks it held; a settled task keeps its owner.
- **Message history (T397).** `thread_send` atomically admits the delivery, updates any answered
  request, and adds task history when linked by `taskId`. The request ID is derived from the
  tool call; replay does not deliver or log twice. A new `thread-messages` document keeps
  the newest 300 rows, with no version change to existing documents. The `coordinator-messages`
  feature adds `threads.messages` (newest first, exclusive `before` cursor, optional `taskId`)
  and the opt-in `threads.message` event (new `message`, optional updated `answeredRequest`).
  On the wire the receiver still gets `pi.user` and the sender still gets the tool result;
  their optional `threadMessageId` metadata pairs the entries with the log. Web renders the
  linked cards, the All coordinators feed (rail or tab), the Manage feed, and task messages.
  An older client keeps the ordinary tool card and `[from …]` bubble.
- **Job model.** `thread_start` uses the first available project worker model that can run a job when no model is
  named, taking its configured thinking level. Official-agent models can only run workers. Scheduled threads and
  persistent coordinator creation keep their own model selection rules.
- **Schedules.** `kind: "thread"` runs as `<scheduleId>-<yyyy-mm-dd-hhmm>`; the next run is skipped while the
  previous thread is `running` or `idle` (a failed or stopped one does not block). `onReport` is `onFinish`, and a
  `record` thread does not keep main's check-ins going.
- **Archive.** Schedule-started threads archive 7 days after `finishedAt` (applied by the clock in every view,
  persisted on writes); bringing one back (`archived: false`) also turns its auto-archive off. Only done, stopped or
  failed threads can be archived.
- **Memory.** Extraction from compactions runs for every coordinator: one `MemoryExtractionService` per background
  thread (started for the threads that exist on open and for each one registered later), its progress kept apart
  from main's in `memory-extraction.json` (`threads: { <conversationId>: <entryId> }`; entry IDs are unique across the
  project's conversations, so the app finds an extraction by its compaction entry alone).

## Artifacts

Files a thread or worker keeps (demo videos, screenshots, logs, reports): `artifact_save` copies selected files
from its working directory into the project's artifact store on that backend (`<data>/projects/<id>/artifacts/`).
The app lists them per thread, worker and task, and plays videos, shows images and reads text inline, from a signed
URL with byte ranges. They stay on the backend; publishing them elsewhere is up to the user's instructions.

Status: backend done (`packages/server/src/artifacts.ts`, `artifact-tools.ts`); the app is not built yet.

- **Request proof (T458).** If both peers advertise `request-digest`, `artifacts.list` for a root request
  includes artifacts from all required parts, tagged with `partIds`. The home task and later task links
  still decide attribution. Each stable artifact is listed once. The same catalogue read adds `partProof`,
  per-part counts of images, videos, HTML and other files before filters and limits. Versions are not
  separate files. The board does not read this catalogue; the request's media read supplies these counts.
  An unopened project resolves its part links in a read-only latest-board job without resuming the harness.

- Store: `<data>/projects/<id>/artifacts/<artifactId>/<name>` plus `index.json` (the `Artifact` rows, newest last). A
  save copies into `<artifactId>.partial/` and renames it into place before the index names it. MIME from the
  extension and the first bytes (the bytes win, except a media extension on a container that holds video or audio:
  `.mkv`, `.weba`, `.ogv`); kind from the MIME; `durationSeconds` from `ffprobe` when it is on PATH. One file may
  have `AIKI_ARTIFACT_MAX_BYTES` (default 2 GiB); a project's total is unbounded.
- `artifact_save { path?, paths?, artifactId?, title?, note?, taskId?, tags? }` (T249): every conversation, including workers and
  code mode. Exactly one of `path` or `paths` is required; `paths` holds 1–50 nonempty file paths. List only the files
  meant to be kept, never whole frame folders. `taskId`, `note` and explicit `tags` apply to every file; `title` applies
  only when the call contains one file (including one-element `paths`). Multiple files are untitled; no derived title
  exposes a file-name tag suffix. Each path is relative to the conversation's cwd or absolute (`~/` expands);
  after symlinks it must be a regular readable
  file under that cwd, the project directory or the system temp directory, and nothing in the data directory except
  the project's worker workspaces and the background threads' directories (`threads/<thread>/`: checkouts and their
  workers' workspaces). `threadId` is the coordinator's thread, or for a worker the thread whose workers list holds
  it; `workerId` comes from that list. Each file's ID is memoized before copying. A failed file does not stop later
  saves; the result text lists each requested path, saved artifact ID/version or error. Batch result details contain
  `files: [{ path, artifactId, version } | { path, error }]` plus the first saved `artifactId` for existing chat cards;
  any failure marks the call as an error, including partial
  success. One-file success retains `{ artifactId }` details and the short legacy text; single-`path` failures retain
  the legacy absence of details. Without `artifactId`, filename-and-scope versioning applies per file. Existing web/Android chat cards still render a single artifact preview on success
  (the first for a batch); task/project artifact lists receive every saved file through the existing pushes. Partial
  failures expose the complete saved/failed text in the card's error disclosure; no protocol change is needed.
- `artifact_read { artifactId, version? }` (T215): every conversation, including code mode, can open a retained
  snapshot within its project. Bare ID reads latest; `id~N` and `version` must agree when both are supplied.
  Returns snapshot metadata, retained/latest numbers, and an editable exact-byte copy in a private system-temp
  directory (0700; file 0600), never the store path. Copies are keyed by store/project/artifact/version and replaced
  on repeat reads. Unknown/foreign IDs and unretained versions return clear errors. The output gives the stable `artifactId` to
  pass to `artifact_save` with the edited file and the caller's own taskId, if any.
- Protocol: `artifacts.list` / `artifacts.url` / `artifacts.delete` in `connection.ts`; `artifacts.changed` to every
  connection on each save and delete.
- HTTP: signed `GET|HEAD|OPTIONS /artifacts/<projectId>/<artifactId>?token=…`; session-bound v2 capabilities and
  legacy optional-mode format are specified under **Device sign-in**. HMAC-SHA256 with `<data>/artifacts-secret`,
  valid ten minutes, constant-time verification; 403 without a valid token/active issuing session. One byte range
  (206/416), inline or attachment (`download`), `private, no-store`, `nosniff`, no-referrer and sandbox CSP.
  HTML/SVG force attachment. Required mode uses exact Origin CORS and validated backend origins (or loopback);
  optional/off preserves legacy CORS and forwarded/Host origin derivation during migration, as specified above. Revocation aborts the issuing session's tracked streams.
  Installed-shell artifact CORS also accepts the two fixed loopback origins at the actual bound port,
  matching pairing/WebSockets. Same-origin browser URLs are relative. Small text uses GET; larger reads
  remain bounded even if Range is ignored. Text failures offer retry, including when token recovery
  remints the same URL. Small server text reads finish before headers, with CORS-bearing read errors
  and a final capability recheck.

### Unsaved worker proof (T249 / D95)

Every worker's managed browser has a private `proof/` folder, kept until forget. Successful `artifact_save` calls
record source real paths in that worker's browser directory; aliases resolve to the same receipt. Failed saves do not
record a receipt. Receipts mean **ever saved**, not "current bytes match": a file changed at the same path is still
considered saved. Artifact pruning, deletion, or another worker updating the same artifact cannot undo the receipt.

After the worker first answers, the durable worker reporter scans regular files recursively, without following
symlinks, ignoring dotfiles/dot-directories and scratch directories named `tmp`, `temp` or `scratch`. If unsaved files
remain, it checkpoints a short notice, submits one follow-up with a request ID keyed by worker conversation and the
original answer ID, then waits for that answer. The notice lists up to **20** quoted relative names, "and N more"
when capped, and the proof directory; it asks the worker to save only selected files with `artifact_save paths` or say
why not. Multiple reporters sharing an answer and backend restarts reuse that submission rather than posting another
notice. The reminder's answer goes straight to report delivery, never another proof-reminder loop. A later separate
worker request can receive its own single reminder. Browser cleanup hooks still run at each model-run boundary.

Before coordinator delivery, a fresh scan appends `Unsaved proof files: …` to the final report if files still remain;
the same capped names are included on failure reports. Empty/missing folders, workers without a browser record, and
backends without a browser service produce nothing. Scans are best-effort with a **one-second** budget; scan/receipt
errors are logged, reminder delivery errors fall back to the original answer, and none may fail report delivery.
Explicitly stopped/forgotten workers are not restarted for a reminder. The harness never saves or deletes proof on
this path, and the coordinator receives only the final answer plus remaining names, not the intervening transcript.

### Artifact tags and the task media carousel

Decided with the user on 2026-11-08. Contract in `packages/protocol/src/artifacts.ts` (`Artifact.tags`,
`artifacts.update`, the tag helpers), feature `artifact-tags`. Web code: `apps/web/src/lib/media-gallery.ts` (pure logic,
tests in `apps/web/test/media-gallery.test.ts`) and `apps/web/src/lib/components/artifacts/Media*.svelte`. Android ports it
later from this section.

- **Tags are free-form short words.** `Artifact.tags` is optional (a row saved before tags, or by an older server, reads as
  none; a row with no tags has no key). The server normalises with `normalizeTags` from the protocol package, so every
  client can run the same function before it sends: trim, lowercase (NFKC), runs of whitespace, `,`, `;`, `/` and `\`
  become one `-`, characters other than letters, digits, `-`, `_`, `.`, `+`, `:` are dropped, separators trimmed from the
  ends, **at most 24 characters** per tag, duplicates dropped (the first wins), **at most 12 tags** per artifact (the rest
  are dropped). `SUGGESTED_ARTIFACT_TAGS`: web, android, phone, desktop, tablet, dark, light, before, after.
- **Saving.** `artifact_save` accepts explicit `tags` and file-name tags for both `path` and `paths` (T249).
  Convention: `<subject>--<tag>-<tag>.<ext>`, e.g. `task-board--web-phone-dark-after.png`. Only the suffix after the
  **last** `--` in the basename, before its final extension, counts; extension-less names use the entire suffix.
  No `--` means no inferred tags. Split on `-`, lowercase, discard empty/invalid words: each must be 1–24 ASCII letters
  or digits (no punctuation, spaces or repaired characters). Explicit tags come first, then inferred tags; the store's
  existing normalisation deduplicates and enforces the 12-tag limit on the combined list. Invalid explicit tags still
  follow the ordinary store rules above. Continuations by ID with omitted `tags` inherit the existing tags instead.
  The exported `artifactTagsFromFileName` in `artifact-file-tags.ts` is reusable
  independently of tool execution. Its fixed description text (`ARTIFACT_TAG_GUIDANCE`) explains the naming convention,
  `paths`, explicit-first order and matching before/after pairs, keeping prompts byte-stable.
- **Changing tags from the app.** `artifacts.update { projectId, artifactId, tags }` replaces the tags with the normalised
  list (an empty list clears them) and answers `artifacts.update { artifact }` with the stored row; the server also pushes
  `artifacts.changed` (`deleted: false`) to every connection, which the live lists already take in as a replacement.
  Errors: `unknown_artifact`. The app offers tag editing only when the hello's features hold
  `artifact-tags`; on older backends it still shows no tags (there are none).
- **Gallery titles and pages (T234).** Titles sit above each grid tile/preview and above each image/video carousel
  slide, including peeking neighbours. Long grid/slide titles wrap to two lines; page rows show the full title.
  HTML is recognised by MIME or extension with the viewer's existing predicate. Project/conversation lists stably
  put pages first, labelled **Page**, with a scaled 800×450, non-interactive render instead of a text-file icon.
  Their kind filters place **Page** immediately after All (Pages for more than one); **Text** counts only non-HTML
  text. The UI category reuses the same HTML predicate for counts and filtering, without changing the stored kind.
  Task Files puts page cards before the media carousel and ordinary file rows; page groups initially show four.
  Opening a page still uses the ordinary artifact dialog/Android route, preserving Page/Source and review actions.
  **Static HTML previews (F112).** The project tab, library shelves, chat cards and task lists share one static
  thumbnail component on each platform. Only cells near the viewport ask for an image. A missing preview shows the
  artifact's title. Signed URLs stay out of saved state, and no iframe or WebView is started by a listing.
  The `artifact-thumbnails` capability adds `preview=1` to signed immutable artifact URLs for 400×225 WebPs. The original token authorizes
  only the bytes or preview of the same artifact version. The first visible request renders and backfills a missing
  snapshot, including versions saved before previews existed. Concurrent requests deduplicate and use a bounded,
  single-render queue. No board update or catalogue read triggers rendering. Each cached image lives alongside its
  version, so deleting or pruning the version also removes the preview. HTML over 1 MiB or an unavailable renderer
  leaves a titled placeholder rather than a partial image.
  Chromium runs outside the server process with a disposable profile and debugger pipes, without backend credentials.
  The page loads in a sandboxed `srcdoc` frame, with no script execution, offline networking and a CSP that only
  permits inline CSS and embedded images and fonts. This intentionally omits external assets and script-driven
  rendering. The full viewer still renders pages under its own policy.
- **The Files section of a task** shows pages first, **Media** (images and videos) as a carousel, and **other files**
  (text, audio, anything else) as the simple row list under it, opening `ArtifactDialog` as before. Media
  is ordered **oldest first** (save order), so a before/after sequence reads in order and "3 of 8" is stable while new
  ones arrive at the end.
- **The viewer's size follows the kind (T161).** `ArtifactDialog` sizes itself with `artifactDialogSizing`
  (`lib/dialog-layout.ts`): a Markdown page may reach `min(90dvh, 64rem)` tall and `min(60rem, 92vw)` wide, an HTML page
  the same height and `min(75rem, 92vw)` wide, and images, audio and files keep exactly the size they had.
  The text body of a roomy viewer no longer caps itself at 60dvh with its own scrollbar
  (`ArtifactText`'s `roomy`): the dialog's one scroll region scrolls the document, so a long report reads as one page.
  Chat cards and lists keep their compact caps.
- **An HTML artifact is shown as a page (T161, owner feedback F52).** An HTML report is a page a worker wrote to be
  seen, so the viewer defaults to rendering it, not quoting it. `ArtifactText` puts its bytes in an `<iframe>` that fills
  the roomy dialog's body (a viewport-based height, `clamp(16rem, calc(90dvh - 14rem), 46rem)`), and a small segmented
  control in the bar switches **Page** / **Source**; the choice is kept for the session (a module-scoped variable, like
  the video details panel), and Copy always copies the source. Chat cards and lists show static thumbnails. The external-link button still opens the same page in a tab of its own.
- **The sandbox is the same in both places.** `ARTIFACT_FRAME_SANDBOX` (`lib/artifact-preview.ts`) is
  `allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals` and both frames carry it. Scripts, charts and print dialogs work, and the
  document is still in an **opaque origin**: without `allow-same-origin` its `localStorage` throws, its cookies are its
  own and gone with it, and it cannot read this page's DOM or the app's storage. Its requests to the backend are
  cross-origin, without credentials, and answered only with CORS for the app's own origin, so it cannot act as the
  reader. The dialog's frame carries the document as `srcdoc`, never as a `blob:` URL made by the page (which inherits
  the app's origin), and both frames send no referrer. The new tab's wrapper page is written by the app
  (`sandboxedArtifactDocument`), names the artifact with escaped text and clears `opener`. No CSP is added inside the
  frame: `default-src`/`connect-src` lists would break the external scripts, fonts and images a report may load, while
  the opaque origin already denies it the backend's answers and the app's session. The backend's own `attachment` +
  `Content-Security-Policy: sandbox` for HTML/SVG over HTTP stays as it is.
- **Android renders the same page (T162).** The artifact screen (`features/chat/ArtifactScreen.kt`, which is also the route
  a chat card opens) shows an HTML artifact in a `WebView` the way the web shows it in its frame: the page by default,
  with the same Page/Source segmented control in the preview's bar. The choice is kept while the process lives
  (`ArtifactPageChoice`, the web's module variable) and never written to storage; Copy still copies the source, and the
  Wrap toggle disappears while the page is drawn. The screen is the only place an HTML artifact is read on Android:
  chat cards keep their compact presentation; galleries now show cheap page thumbnails (T234), not a second reader. The page
  fills all remaining height below a compact Page/Source bar, edge to edge horizontally, respecting the navigation
  scaffold's system insets. HTML uses a non-scrolling column with a weighted viewport: WebView owns page scrolling,
  while Source has its own full-height text scroller. The info button holds the title, facts, note, source path and
  Save/Delete actions instead of taking document space. Other media keep the scrolling details sheet. WebView
  enables pinch zoom with hidden zoom buttons and disallows ancestor touch interception so both vertical scrolling
  and horizontal panning stay inside the page (including against the phone navigation drawer). The app bar stays
  visible; there is no separate immersive mode.
- **The WebView's policy is the sandbox (T162).** A WebView has no `sandbox` attribute, so the missing pieces are removed
  one by one in `features/chat/ArtifactPage.kt`: `artifactPagePolicy()` turns JavaScript **on** (charts, counters) and
  everything else off — `domStorageEnabled`, `allowFileAccess`, `allowContentAccess`, both file-URL grants,
  `setGeolocationEnabled`, `saveFormData`, `savePassword`, multiple windows and script-opened windows
  (`javascriptCanOpenWindowsAutomatically`), with `MIXED_CONTENT_NEVER_ALLOW` and media only after a gesture. **No
  JavaScript bridge is ever installed**: `addJavascriptInterface` appears nowhere in the app, so the page can compute in
  its own document and call nothing of ours. The document is loaded with `loadDataWithBaseURL(null, html, "text/html",
  "utf-8", null)`: no base URL means no origin for cookies, storage or same-origin requests, the WebView counterpart of
  an opaque origin. The app has no WebView cookies to share (`CookieManager` is never used) and the WebView's own jar is
  never read back. A link tapped inside the page never navigates the frame: `shouldOverrideUrlLoading` takes `http` and
  `https` (`isExternalBrowserLink`) and hands those to the external browser with an `ACTION_VIEW` intent;
  `mailto:` uses `ACTION_SENDTO`, `tel:` uses `ACTION_DIAL`, and fragments scroll in the prelude. Every other scheme —
  `intent:`, `content:`, `file:`, `javascript:`, `data:`, an app deep link — is dropped.
- **A page over the preview limit opens as source on Android too.** `ARTIFACT_HTML_PAGE_LIMIT` (256 KiB, the web's
  `TEXT_PREVIEW_BYTES`) caps what an HTML preview keeps, so a longer page starts in Source with the web's note ("The
  first 256 KB of 3 MB; a page cannot be shown whole, so this is its source; download it for the rest"); Page still
  draws the part that loaded and the note says the page is partial. Other text kinds keep Android's 1 MiB preview.
- **A page over the preview limit opens as source.** `TEXT_PREVIEW_BYTES` (256 KiB) cuts a long artifact, and half a
  document does not render as the worker wrote it. The viewer then starts in Source with the usual note
  ("the first 256 KiB of 3 MB … a page cannot be shown whole, so this is its source; download it for the rest"), and
  Page still draws what loaded, with the note saying the page is partial. Markdown and other kinds keep the source view
  they had.
- **Filter chips** above the carousel: `All` and one chip per tag with its count, most used first, then alphabetical;
  untagged media is only in All. A chip filters the carousel (and the viewer); a tag whose last item went away falls back to
  All. Shown only when some media has a tag.
- **The carousel.** One large slide at a time, the neighbours peeking (slide 84% of the available width, with no desktop
  width cap since D27's full-width Files section). The inline stage height follows the available width, with an 18rem
  minimum and a 60dvh ceiling; it stays fixed as slides change so the scroll pitch is constant. It is a native scroll-snap row
  (`scroll-snap-type: x mandatory`, `scroll-snap-stop: always`), so touch swipes get the platform's momentum and snapping;
  the neighbours are dimmed and scaled slightly, with the scale following the scroll position. Arrow buttons (hidden on
  touch-only devices), ←/→, Home and End when the carousel has focus, and a **thumbnail strip** below (the current one
  outlined and kept in view) move between slides. The active slide is the one nearest the centre; tapping a peeking
  neighbour scrolls to it. Moves are a 220 ms own ease-out animation (`MEDIA_MOTION`). Reduced motion: no animated scrolling and no scale animation.
- **The caption** under the slide: its tags as chips (the editor's entry point), the facts line, and the note as
  Markdown. The title is above each inline slide (T234); the full-screen viewer keeps its title bar and caption.
  The note is Markdown clamped to three lines with "more". It cross-fades when the slide changes. The slide's accessible name is
  "Screenshot 3 of 8: <title>" ("Video 3 of 8: …"; the position is among the filtered media).
- **Videos** play in the slide with the existing `ArtifactVideo` (resume place, speed, controls). Only the active slide and
  its neighbours mount a video player at all; the others show the first-frame thumbnail. A video **pauses when it stops
  being the active slide**, and the viewer starts the video if the slide's was playing. Full images load only for slides
  within one step of the active one; the strip and the far slides use the lazy thumbnail (`ArtifactThumb`), so 50 items cost
  50 small elements and a handful of loaded images.
- **The viewer** is the same carousel full screen (`MediaViewer.svelte`): one slide per screen width, image zoom and pan
  with the existing maths (`lib/artifacts.ts`: wheel, pinch, double tap/click, +/−/0), the title bar, the caption below,
  the thumbnail strip, and tag editing. It opens from a slide with a **shared-element zoom**: the image is animated from the
  slide's on-screen rectangle to its fitted rectangle (FLIP with the Web Animations API), the backdrop fading in. **Swipe
  down at fit** (or Escape, the close button, a click beside the image) closes it; the image follows the finger, the
  backdrop fades, and on release it flies back **into the slide the viewer ended on** (the carousel is scrolled to it first).
  Horizontal swipes at fit change slide natively (touch-action `pan-x`); zoomed, the image pans instead. A tap on an image slide
  opens the viewer; a video slide has an expand button (its own tap plays it). Reduced motion: a plain fade, no flight.
- **Before/after compare.** `comparePairs` pairs media by this rule: only **images**; a `before` item and an `after` item are
  a pair when their *other* tags are the same set (`web, phone, before` pairs with `web, phone, after`; `before` alone pairs
  with `after` alone). Several items with the same other tags pair in order: the first `before` with the first `after`, the
  second with the second, by save time. An item whose other tags have no partner, or an item carrying both `before` and
  `after`, is unpaired. Both items must be in the filtered set; filtering by `before` alone hides the offer, so with a tag
  filter the pair is found among what the filter shows. Each pair is **one slide**, at the position of its earliest member,
  showing the compare view by default: the *after* image over the *before*, a draggable divider (touch drag on the handle only, so a
  swipe elsewhere still changes slide), a `role="slider"` handle with ←/→ (Shift for a bigger step, Home/End to the ends),
  "Before" and "After" labels. The strip uses the after image with a split badge; slide positions and the strip count the
  pair once (filter chip counts still count source artifacts). A **Show singly / Compare pairs** toggle in the slide and
  viewer switches all pairs to ordinary individual pages, keeping access to either image, its tags and download. The choice
  is stored per device (`aiki.media-separate.v1` on web, `DeviceSettings.mediaSeparate` in Android DataStore);
  compare is the default. The after image supplies the pair caption; its accessible slide name is
  "Before and after: <caption>". Opening a pair by tap or expand opens compare in the viewer too. Compare retains its
  existing fit-only view (zoom/pan are available on the individual pages). Divider drags start only at the handle; swipes
  elsewhere still change slides. Its keyboard controls are unchanged.
- **Editing tags in the app.** In the caption (and the viewer) a pencil opens an inline editor: the current tags as removable
  chips and an input that completes from the task's tags, then the project's other tags (read from the project's newest
  artifacts), then the suggested set. Enter or comma adds, Backspace on an empty input removes the last, Escape closes.
  Each change is one `artifacts.update`; the live list brings the stored row back. The input runs `normalizeTag` first.
- **Accessibility.** The carousel is a labelled region (`aria-roledescription="carousel"`) with slides as groups
  (`aria-roledescription="slide"`, "Screenshot 3 of 8: …"), the active slide announced politely when it changes, visible
  focus rings on every control, all motion off under `prefers-reduced-motion`.
- **Android** (built, `apps/android/.../features/tasks/media/`): `HorizontalPager` with `contentPadding` peeking, a `LazyRow`
  strip, a viewer in its own `Dialog` with a hand-made shared-element flight (the slide's picture rectangle is read with
  `positionOnScreen`, the viewer animates a top-left-origin transform from it, `flightTransform`), zoom/pan/pull-down in
  `pointerInput`, and a compare slider whose divider drags only from its handle strip. Motion numbers are `MediaMotion`
  (`slideMs`, `captionMs`, `viewerOpenMs`, `viewerCloseMs`), the same names and values as the web's `MEDIA_MOTION`.

## Tasks as the place to read

Status: backend done in `packages/server` (2026-11-05); the web side is built in parallel.

Decided with the user on 2026-11-05; contract in `packages/protocol/src/board.ts` (report, snapshots, warnings,
`board.task.history`), `conversation.ts` (`submit.taskId`), `notifications.ts` (`task_review`, `taskId`), feature
`task-reports`.

The problem: with several subjects going at once, results, reports and worker check-ins from all of them mix in the
chat, and a question or warning about one subject gets buried. The answer: the task is what the user reads; the chat
is where they talk.

- **Work to review is a task.** With `answers` enabled, the coordinator replies in chat and files quick questions,
  status checks and small errands with `board answer`. Work with a result to review or that needs a worker for more
  than a few minutes gets a task. Questions about a task still go on that task. Without the feature, every subject
  still gets a task.
- **A report per task, rewritten in place.** Now is automatic. Prefer typed blocks for new reports, with one fact
  per block. A short Next or a long numbered procedure can still be plain Markdown. Lead with what changed for
  the reader. Write whole sentences with verbs and small words, about 20 words per prose line, without semicolon
  chains. Use names instead of bare IDs. Don't repeat status, decisions, questions or files. Leave hashes, change
  IDs, check counts, paths and worker names to the record: tie commits to the task with `Kemiri-Task` trailers
  and files with `artifact_save` and `taskId`.
- **Typed report blocks (T356).** `hello.features` includes `task-report-blocks`; the legacy feature set does
  not assume it. `board.write_report.blocks` replaces each named section's ordered list; omission preserves it
  and `[]` clears it. A string write removes blocks from just that section. Sending both forms for one section
  fails. Summary takes up to two outcomes; Results takes outcomes, findings, setup, proof, cleanup, risks and
  metrics; Not done takes risks; Next takes next actions; Your steps takes steps with optional exact copy text.
  Each section holds up to 64 blocks, each write submits at most 32 KiB of typed data, and setup has at most eight
  label/value pairs. Proof stores only a saved artifact ID and optional retained version for this project and task.
  The same transaction writes deterministic Markdown mirrors for older readers and history.
  Web and Android validate each section independently and render either its complete typed sequence or its Markdown mirror.
  Android keeps blocks as opaque JSON on the wire and decodes them at the presentation boundary, so an unknown kind
  or malformed section cannot break board/history decoding.
  `show_task` and worker reads use the readable mirrors without fetching artifact bytes. The compact list is unchanged.
- **Request rollup (T458).** The coordinator writes the request report for the whole result. The board reads
  each part's first Summary line (or first Results line), named check counts and Not done item count for the
  checklist. The request's `derivedNotDone` entries name dropped parts and their reasons alongside, not inside,
  the authored report. Older drops may have no recorded reason. `show_task` prints these Not done lines and a
  compact Parts digest from the live board, without reading any part history or proof files.
- **Pinned report section views (T356).** `task-report-section-views` advertises optional `report.sectionViews`
  for Results and Not done. A coordinator can attach one saved HTML artifact per section in `board.write_report`,
  by task-scoped ID, exact retained version and a short button label (up to 80 characters). The source limit is
  256 KiB and the section must have meaningful typed blocks. Keep required facts in the blocks. Null detaches;
  a section rewrite or a worker append detaches only the changed section unless a replacement is supplied.
  Workers cannot attach views. Files and normal retention are unchanged. `show_task` and worker reads show the
  label and pin without reading HTML. A missing pin stays stored and is reported unavailable; clients resolve the
  exact `id~version` with `artifacts.url` and never substitute latest. On web the native blocks come first, then
  a labeled button opens a bounded inline preview or a larger dialog. The preview takes only complete UTF-8 HTML,
  with allowlisted markup and CSS, bounded elements, depth and raster dimensions, and app theme defaults. Both
  sizes use an opaque-origin `srcdoc` frame with an empty sandbox, no referrer, and a first-in-head CSP that denies
  network access. The general Files viewer keeps its own policy. Android decodes the field as opaque JSON and offers
  a labeled file download for retained HTML pins, not a WebView. Unavailable views leave the native report intact.
- **Task fields (T295).** `add_task` and `update_task` set the optional `goal` sentence; omission preserves it,
  and null clears it. `write_report` sets `summary` (one or two sentences above Results), `notDone` (Markdown,
  one item per line) and `checks` (name, passed or failed, optional count and note, and a timestamp that defaults
  to write time). Empty strings clear the prose; `[]` clears the checks. `task_progress` merges checks by name
  instead of replacing the list. Like Your steps, these report fields have no freshness tracking and Results
  and Next rewrites leave them alone. `show_task` and snapshots include the new fields; the server advertises
  them with `task-fields` in `hello.features`. Old tasks need no migration.
- **Your steps (T278 / D102).** Optional `report.steps` is a full numbered Markdown list of manual actions. Each step
  starts with a verb and gives exact values and copyable commands. `write_report` replaces it whole; an empty string
  clears it once the steps are done. Results and Next rewrites leave it alone. `show_task` puts it above Results and
  Next; snapshots save the text. The live report carries `stepsWrittenAt` for the current text. Steps have no staleness
  tracking and writing them alone does not invalidate Results or Next. Clients gate the section on server
  `hello.features` containing `task-steps`. A new version of non-empty steps on an open task emits an important
  `task_steps` alert and defaults on for push. The report write queues the version in the board transaction.
  Writes from a coordinator turn wait for that turn to end, so a review notice in either order covers the
  same steps. An unchanged rewrite is silent. Clearing the steps or closing the task resolves the alert;
  Needs you already counts steps separately from reviews. The `task-step-alerts` capability keeps this push
  preference out of requests to servers that do not understand it.
- **Who writes.** Workers use `task_progress` on their current task. They can set a Now phase, add
  Results and record checks. `task_progress.addResultBlocks` appends one to eight Results blocks instead of
  `addResult`; native, code-mode and the scoped official-agent MCP bridge share one schema and writer.
  The first typed append preserves existing Markdown as a server-owned segment. A legacy append to typed
  Results becomes an outcome for a simple bullet or a preserved Markdown segment otherwise. Durable tool
  keys and adjacent repeat checks keep retries from adding the same evidence twice. The coordinator owns status,
  report rewrites, questions and decisions. Background threads report on the task they were started for. Report
  writes have their own revision and never conflict with the user's edits.
- **Questions and warnings are separate items**, board questions linked to the task (`kind: "warning"` for warnings),
  so a rewrite cannot drop them. They stay until answered or acknowledged. An `ask` with `choices` stores a label,
  optional effect and optional recommendation per choice, with at most one recommended. `options` mirrors the
  labels for older clients and the answer is still the label. An `ask` with only `options` works as before.
- **History.** A report write may name a milestone; that and every status change save a snapshot. The task page
  steps through snapshots and shows what changed between two.
- **Only the owner closes a request.** A task with no parent is a request. The coordinator moves the whole
  request to `review` once it is ready (a `task_review` notification goes out), but cannot close it. A task with
  a parent is a part. The coordinator checks it and marks it `done`, or drops it with a reason. A worker's
  report does not close a part or send a request to review.
- **Go live once per request.** When a project's rules ask the owner before going live, the coordinator prompts
  ask once per request, on the request, when its outcome is ready to show. Parts land on the request's line of
  work without a question each. The question offers "Deploy, and do not ask again for this request"; that answer
  is recorded with `decide` on the request, and later parts then land once their checks pass (T461).
- **Talking about a task.** A message can name a task (`submit.taskId`, shown as a chip; the input starts with
  `[task T12] `), from the chat's composer or from the reply box on the task page. Both go to main, which forwards to
  a background thread when that thread owns the task.
- **Quoting.** Selecting chat or task text on web offers a borderless Quote row outside the scroll area,
  with a preview instead of a button over the selection. Android uses the native long-press menu's Quote action. The toolbar shows about three items, and phones add
  "Read aloud", translate and search items ahead of Quote, which hid it behind the overflow button (T711). So chat
  text on Android keeps only Copy, Select all and Quote, in that order, and drops the added items (`keepInQuoteToolbar`).
  A worker's transcript has no composer to quote into and keeps the system toolbar unchanged.
  Each selection adds a scrollable composer row with an editable excerpt, optional comment and × to remove both.
  The typed message stays separate. Backspace in an empty message never drops a commented quote.
  A pair travels as one `DraftContent.quotes` string through sync, recovery and retry. A plain quote is unchanged.
  For a comment (or a quote starting with U+001E), both clients store U+001E, the decimal UTF-16 length of the
  excerpt, a colon, then the excerpt and comment. Both share the existing per-quote and total draft limits.
  On send, plain quotes remain leading Markdown blockquotes. If any comment is present, each blockquote has a
  `Quote N:` heading and any matching `Comment N:` follows, with every comment line prefixed `| ` so pasted
  headers cannot start another pair. `Message:` introduces the optional typed body. Task and discussion headers
  still wrap the whole message. Both clients render the pairs without labels above the message in the sent bubble.
- **The chat stays short.** Worker reports, check-ins, thread results and board changes show as one line each with a
  link to their task. Main and background coordinators put anything the user will need again on the task first.
  Manual actions go in Your steps: one numbered, verb-led step per action, with exact values and commands in
  `copyText` for typed steps. Agents' next actions stay separate in Next, in one or two sentences. Choices go
  in `ask` on the request: open with the question a choice can answer, then give at most three short lines needed to choose.
  Put the answer in each choice's label and what happens in its effect. Mark at most one choice as recommended
  and say why in the question context.
  Title each finding in Results and say what held or didn't. Put conditions in setup, caption proof with what
  it shows, and put gaps in Not done. Save a table or diagram as a task file, but keep the conclusions in the
  report. Put complete answers in the feedback note: short status answers stay there, longer answers also update
  the report. Keep steps and answers complete. The chat reply can briefly point to the task.
- **Across tasks.** With `task-state`, list groups are Needs you (Failed, Answer needed, Ready for review),
  In progress (Working, Paused), Waiting (task blockers or an outside wait), To do and Recently closed (folded).
  Kind then oldest `since` sorts attention/work; Waiting is oldest first, To do priority, Closed newest first.
  Rows use state labels/colours; Working keeps its activity detail without a second label. Paused age uses the
  shared minute ticker. Loose questions/warnings keep their place. Older backends retain the previous groups.
  Full width it can also be a board
  ("Tasks board" below). The chat stays the home screen; tasks open in a sheet over it (`?task=T12`), full screen on a
  phone.
- **Rows that scan.** Each group is one rounded card (iOS inset-grouped style), its rows split by hairlines; only
  "Needs you" rows are tinted. A row is a status dot (a soft pulse while working; ⚠ or ? when a warning or question
  waits), the title at medium weight in at most two lines with a one-line gist under it, and a narrow column with the
  time over the task ID. The group names the status, so a row says it only under "Needs you". Refs show as small chips
  under the gist (two, then "+N"); the sheet lists them all, links clickable. The chevron shows only on hover.
  On Android (T499), titles span the row beside its status glyph and can use up to three lines. The task number
  and refs sit beside the state as text. Open the task sheet to follow the links.
- **Short titles, refs apart.** A task's title is a short, plain outcome ("Complete the example change"); its tickets and
  pull requests go in its `refs`, as full links (the coordinator looks a link up with `gh` or `acli` when it only
  knows the number). The board tool's description and the coordinator prompt say so; nothing in the code limits a
  title's length.

### Web task view designs (T366)

Classic is the default and only registered design. The task header's More → Task view picker and the
Settings → This device → Appearance picker appear only when the registry has more than one design.
Both selectors use the same registry and store the choice in `localStorage` (`kemiri.task-view-design.v1`).
Missing or unrecognized IDs, including the retired `route` ID, resolve to Classic. Switching redraws an
open sheet without reloading, and other tabs on the same origin follow the stored choice. The backend does
not store either client's task view preference.

Add a web design component and register its ID, label, description, component and optional `sheetClass` in
`apps/web/src/lib/task-view/designs.ts`. The shell is full-window unless the design docks or narrows it with
`sheetClass`. It owns the dialog, loading and missing states, the editor snippet and selection quoting.
Designs own their header, body and reply layout. The shell passes task-linked coordinator messages as a counted
snippet; each design places it inside its scrollable record, never below the reply. Each gets the same reactive model from `model.svelte.ts`:
use its derived task fields, actions and shared timeline read rather than fetching them again. Put
`TaskViewDesignMenu` in the header, render the supplied `editor` snippet when `model.editing` is true, and
register the quotable region and reply focus target with the model.

### Task changes and integration refs (T124)

The backend observes repositories, not agent chat. `task-changes.json` beside `project.json` is an atomic,
private, versioned project ledger, further scoped by canonical Git common-directory. It holds task/change
attribution (`trailer`, `workspace`, `worker-declaration`, `manual`), optional thread/conversation/run,
optional stable jj change ID and latest concrete hashes. A rewrite replaces the latest hashes for legacy
Delivery, while the optional `versions` array retains observed hashes with first-seen time, workspace label
and worker run context. The ledger envelope remains version 1 for rollback compatibility. On read, missing
version arrays are normalised from the current hashes and matching historical landing facts; the next
serialized poll or write persists the migration. Older releases still read and write the latest `commits` field.
Conflicting task sets produce diagnostics, never an automatic union; an explicit trailer can correct workspace
fallback, and `declareChanges(..., "manual")`
corrects attribution after verifying objects and board IDs. Structured worker declarations have the same
verified internal API; no new prompt-heavy tool is added. No attribution is inferred from chat hashes.

Portable trailers occupy the final message paragraph: repeat `Kemiri-Task: T1` or use `Kemiri-Task: T1, T2`.
Keys/IDs are case-insensitive; IDs normalize to uppercase `T` plus a positive decimal number.
Other Git trailers may coexist. Unknown project-board IDs are ignored with a diagnostic, not guessed.
Squashes/merges must retain trailers. Task membership on a merge includes its newly reachable ancestors.

`projects.configure.integrationRef` (feature `task-changes`) accepts `"auto"` (default: local main,
then master), a full Git ref such as `refs/heads/integration`, or `null` to disable integration observation.
Old clients keep working and preserve this setting when omitted. Web Project settings → General has
a **Delivery** group. Its independently feature-gated Integration branch row offers Automatic (main
or master), Custom ref, and Off. Custom input accepts local `refs/heads/...` or maps a validated plain
branch name into that namespace; it never creates/moves the branch. Modes save immediately; custom
text saves on blur or Enter with the existing settings' saved/error feedback. Missing repositories/refs do nothing.
Attach and changing refs baseline without history backfill. Open projects poll every 10 seconds.
Projects remain lazy across server restarts: previously attached projects catch up from their persisted
tips when next opened, never by opening/resuming them solely for observation at startup.
Disabled observation pauses the cursor; enabling the same ref catches up. No-ref gaps
also retain the last tip. Ref deletion is not treated as a landing. Configured ref changes baseline anew.

Git refs/objects supply reachability differences in both directions. Git-backed non-colocated jj workspaces
also use their Git store. Stable jj IDs are optional metadata read only with `--ignore-working-copy`;
observation never snapshots/imports a working copy. Removed ancestry is separate from conventional
`This reverts commit <full hash>.` declarations, which retain ancestry and identify the undone change.
Neither is a claim about pushed or deployed code. Non-Git-backed jj adapters, publication/tag observation
remain later work; remote refs may be explicitly selected but are not labelled as pushes. Deployment feeds
are a separate opt-in observer described below.

An isolated workspace captures its initial parent before the worker runs. Before admitting a worker's final
report, after forget (even if the workspace is kept), and before deleting its directory, committed base→tip
membership is recorded, excluding the current working-copy commit. Report attribution is advisory and bounded;
an unavailable VCS read does not prevent report delivery. The report's call ID tags newly observed versions. Storage uses the same attribution read before deleting a worker's checkout. Single-task
workers get fallback provenance; retitled/reused, shared or multi-task work requires trailers. Missing historical
bases never guess. Explicit invalid IDs cannot fall back. A single Git log reads messages for up to 512 commits
and one jj revset reads their change IDs, without a subprocess per commit. Rebasing onto unrelated ancestry can
make this range large even if the worker wrote little. If the limit or deadline is exceeded during attribution,
no partial batch is recorded and deletion does not start. Bases live outside the checkout and have a private
`.jj` marker to handle directory reuse; cleanup removes the cursor, not attributed changes.

Each attributed ref move stores one structured fact: ID, repo/ref, previous/tip, task IDs, landed commits,
unreachable commits, declared reversions and timestamp. An outbox retries after crashes. The observer's
optional `onChangesLanded(fact: ChangesLanded): Promise<void> | void` defaults to no-op; consumers deduplicate
`fact.id` (at-least-once). Runtime projects these facts into one existing `milestone` timeline row per task
per advance, with hashes/subjects in detail, including archived/closed tasks without reopening. The
milestones don't include unlanded attributions and aren't the current ledger. The optional
`task-delivery` read described below leaves those milestone fields intact. In the same board transaction,
each attributed task receives one `noteTaskFact` commit fact marking Results and Next stale,
with counts and ref in the reason (landed, removed or reverted). The existing timeline `fact.id` guard
also deduplicates freshness and nudge admission: retries neither increment eventSeq nor re-nudge, even
after outbox admission. Unattributed changes do nothing. No push notifications, publication or deploy
outcomes are generated.

### Code view: project-changes

The `project-changes` hello capability adds read-only, authenticated `changes.list` and `changes.file`
requests scoped to a registered project. Task and commit sources read committed Git objects, including Git-backed jj stores,
without reading or snapshotting the checkout. Projects without a Git store get `not_found`. Commit sources
require an existing full SHA-1 or SHA-256 commit hash. `landed` means reachable from the configured local
integration ref, not published or deployed. Task sources use the same current attribution as Delivery.

A commit is compared with its first parent, or the empty tree for a root commit. A task gets a combined diff
only when all its attributed commits form one unbroken first-parent chain in the legacy request. The range runs
from the oldest commit's first parent to the newest commit. Otherwise the legacy list gives the commits and a
reason, but no combined files. Old clients can still request each commit with a commit source.

The `task-change-sets` capability adds an opt-in `changeSet: true` on task-source `changes.list` and
`changes.file`. This preserves existing client behaviour until their new task review surfaces are built.
The list returns `changes`: a stable key, subject, state (`on-main`, `waiting`, `abandoned`, `reverted`),
contributing request part IDs, shared attribution, versions in evolution order and the hash used for the net diff.
Versions include known observation context and mark pruned Git objects unavailable. jj's bounded `evolog`
reads predecessor links across change IDs, including copies. A squash shares its newest hash across its original
changes (`mergedInto`); that hash is applied only once. Named Git commits use stable patch identity where jj
history is absent. A same-subject match across landed and unlanded work is marked `probablySame` rather than
asserted as a rewrite. Live visibility and integration reachability determine the state on every read. Conventional
reverts are checked against the current integration tip, not merely historical facts. Empty changes remain in the
change list without contributing files.

New task diffs use the selected active versions in topological order. `diffMode` is `range` for one first-parent
chain, `replayed` for a replay, or `per-commit` when replay is unavailable. Replay applies each commit's
first-parent delta using `merge-tree --write-tree` against a private scratch Git object directory with the project
objects as alternates and isolated Git configuration. The scratch directory is removed even on failure. Clean
paths have one combined diff and conflicting paths, including both ends of a rename, have per-commit rows
with `perCommit: true` and `commitHash`. Files carry the union of contributing part IDs. Pass the row's hash
on a per-commit `changes.file`, or pass `versions: { before, after }` to compare two attributed versions of the
same change directly as Git trees. The version comparison does not rebase either tree.
The `task-review-files` capability (T524) adds `changes.tasks`, which finds task IDs from the ledger without
walking Git history. An opt-in task list also carries each file's `contentHash` (the after blob, or before blob
for a deletion), so Viewed marks do not require a file read per row. `changes.list` accepts the same `versions`
pair or a single attributed `commitHash` for file lists used in a review. Both sides of a version comparison
must belong to one change; the list and file reads compare only paths touched by either version, excluding
unrelated paths introduced by the rebase. A new change is listed relative to its first parent. The comparison
is still of the actual two trees, including any base edits on the change's own paths.
Metadata, reachability and per-commit file lists use bounded batch reads; replay steps are necessarily sequential
and share one 10-second task-read deadline. Requests admit at most 512 commits/versions and keep the existing
8 MiB subprocess output and 500-file response bounds. Immutable jj predecessor edges and task diff list summaries
have small in-memory caches. File reads recreate the scratch trees, without persisting replayed objects.

The file list returns at most 500 paths with status, rename source, line counts and Git's binary classification.
Read a rename by its destination path. Only changed, regular blobs serve text. Paths must use forward slashes,
fit within 4,096 UTF-8 bytes and exclude traversal and `.git`/`.jj` segments. Symlinks and submodules are not
followed. File sides carry their Git blob hash and up to 1 MiB of exact UTF-8 text. Binary and invalid UTF-8
omit text. Oversized text uses a unified patch capped at 256 KiB and marks a clipped prefix as truncated.
Git calls use argument arrays, no optional locks or external diff tools, a 10-second timeout and bounded output.
Git errors never include file contents or subprocess output in logs.

Backends advertising `project-changes-working` also accept `{ kind: "working", root }` for project, isolated-worker
and background-thread checkouts. This reads current disk bytes, not staged content or a jj snapshot. The base is Git
`HEAD` (or empty for an unborn checkout), or the first parent of jj's working-copy commit. Working lists return
`baseCommit` and the scan's `readAt`; list and file calls are separate live reads, not an atomic snapshot.
`KEMIRI_PROJECT_FILES=off` also disables working changes, without disabling commit or task review.

Git seeds a private index with `read-tree`, discovers tracked candidates with `diff-files --raw` and finds untracked,
non-ignored files with `ls-files`. A fresh index has no stat cache, so tracked candidates are checked against their
blob hashes through the same descriptor-checked file access as Files. No Git content conversion or clean filter runs
on live files. Git computes counts and detects renames from bounded, private scratch copies of readable text. A rename
that cannot be compared within those bounds may appear as an addition and a deletion. Scratch data is removed on
success and failure. The real index, refs, object store and jj operation log are not written.

The scan is bounded by path count, bytes and time. Unreadable entries do not serve content, and protected names need
`reveal: true` before either side or a patch is returned. Each side is limited to 1 MiB of UTF-8. For oversized files,
only bounded prefixes are compared for the patch preview; it is always marked truncated and may not contain later
changes. Binary, protected and oversized rows do not have line counts.

On web, Delivery → Changes reads commit subjects and counts when the fold opens, only on backends
advertising `project-changes`. Review changes opens a lazy full-screen view at `?changes=T12` or
`?changes=<full hash>`, preserving the underlying task. Back closes the view. On older backends the legacy task
view can select All commits only for a contiguous range; otherwise the picker shows individual commits and why
the combined view is absent. Its Viewed marks are device-local,
bounded and scoped by backend, project and commit range. Both viewers use the same read-only CodeMirror merge
surface, with split or unified diffs, a previous/next file bar on phones, a note for binaries and the plain patch
for oversized files. Alt+[ / Alt+] move between files; Alt+Up / Alt+Down move between changes.

On backends with `task-change-sets`, `task-code-review` and `task-review-files`, the web Changes tab opens
`?changes=tasks`: attributed requests and parts, with unreviewed requests in review first and a separate entry to
Uncommitted changes. Task and part pages have a **Review code** action; the Files and Changes tabs preserve the
underlying task and selected checkout. The legacy commit/working viewers and task viewer remain available when
a backend lacks any of these capabilities. The new task review groups the file rail by contributing part (shared
paths appear once), allows a whole request or individual part scope and shows the change state and versions.
The request's parts checklist shows approval at reviewed versions separately from task status.

The web changed-file list is shared across pull, commit, working and task reviews, including the phone sheet.
Each group (request part, shared parts, or ungrouped files) builds a compact folder tree: a directory with
one child directory and no files joins that child into a single row. Folder rows show descendant viewed
progress (a check when complete) and full addition/deletion totals, without a bulk Viewed checkbox or
automatic collapse. File rows middle-truncate their names to the available width, retaining the distinguishing
end and extension; full paths, comparison labels and counts are in row tooltips. Side lists below 280 px
omit file counts; counts remain in the file header. The filter uses the task search fuzzy scorer on full
paths, retaining matching ancestors and tree order. Hide viewed retains the selected file even when marked.
Next unviewed follows the complete order, wraps, and clears a filter if necessary to reveal the target.
Folder collapse and Hide viewed live in the open review, not on the server. The desktop file list
resizes with a pointer or keyboard separator from 208 to 480 px, capped at 48% of the viewport.
Its width is remembered in device-local storage and shared by both review surfaces. Arrow keys focus adjacent tree
rows; Left/Right collapse/expand or move to parent/child, Enter selects, / focuses the filter, v marks a
focused file and n goes to the next unviewed file.

File navigation uses the same pure order as the tree on web and Android: depth-first traversal, child
folders before files at each directory, each set sorted by case-sensitive UTF-16 code units (not locale
collation), with equal file paths retaining input order. Compact chains do not change this order, nor do
filtering, collapsing or hiding viewed files. Task reviews retain existing request-part group order first.
For example, `root.ts`, `src/a.ts`, `src/z/b.ts`, `src/Z/a.ts`, `a.txt`, `Other/x` display/navigate as
`Other/x`, `src/Z/a.ts`, `src/z/b.ts`, `src/a.ts`, `a.txt`, `root.ts`.


**Since my review** compares active hashes with the last sent review's change keys and versions: rewritten
changes get version-pair diffs and newly attributed changes get their first-parent diff. Inactive reviewed changes
are disclosed rather than presented as unchanged. Conflicting paths are explicitly labelled per commit. The
history column groups observed versions into runs, alongside reviews, part verdicts and landing/worker facts;
Compare versions opens a change's available previous/current pair. The phone uses a searchable file-list and timeline sheet
instead of the desktop rails. After sending, the review keeps the selected file visible so new replies can appear
in place.

Web **Uncommitted changes** opens the working diff from an isolated worker's transcript, a
background thread's header, or the selected checkout in Files. `?changes=working&root=<kind:id>`
links to the checkout without exposing a machine path. The desktop header and phone change-details sheet show the diff base and scan time,
including in the empty state. Refresh rereads the list and selected file; the view keeps the selection
if that path still changed. Viewed marks are in memory only and reset if the base changes. Review
messages identify the checkout and mark the quoted lines as uncommitted. Sensitive diffs stay hidden
until explicitly revealed and are hidden again on Refresh.

### Code view: project-files

The `project-files` hello capability adds read-only `files.list`, `files.search` and `files.read` to the authenticated
WebSocket. Set `KEMIRI_PROJECT_FILES=off` on a backend to leave the capability out of hello and refuse its requests
(`0`, `false` and `no` also work). The switch also disables working-copy changes. A client names a registered project, an isolated worker with an existing workspace,
or a background thread with an existing checkout. A shared worker or an ambiguous worker ID is not a file root.

The `code-sources` capability (also disabled with `project-files`) adds `code.sources.list`,
`code.sources.resolve` and `code.sources.changed`. Sources include managed jj workspace directories even when their
worker record has gone, registered background checkouts, the project folder and Git branches/jj bookmarks. Workspace
IDs are relative server-managed identifiers, not paths supplied by a client; live worker and task records supply the
label and current step. Distances count commits on either side of the configured integration ref. Metadata scans use
six concurrent rows, prioritize running workspaces, then project and coordinator checkouts, share distance counts for equal commits and coalesce in-flight
requests from multiple clients. The metadata scan has a 12-second deadline. Each `git rev-list --left-right --count`
comparison has a two-second timeout; successful raw counts cache by repository and both heads (4,096 entries).
The `code-source-distance` capability adds the optional `distance` object, with ahead and behind counts capped at
1,000 and separate `aheadCapped` / `behindCapped` markers. Legacy raw `ahead` and `behind` remain exact for old
clients and the landing calculation. The new object is omitted when the capability is disabled.
Unknown counts are absent rather than reported as clean. Workspace status is read against the jj parent commit using
private scratch indexes, without snapshotting or updating the checkout. Git status uses optional locks disabled.
The `code-sources-facts` capability adds optional `taskState` (the board's derived state kind),
`landedOnMain` (relative to the configured integration ref, not deployment), and `lastUsedAt` (ISO 8601).
The newest worker/thread activity, committed parent time, jj working-copy commit time and dirty-path modification
times determine recency; missing observations stay absent. Rows sort newest first within each existing group.
Ancestry, Git patch equivalence and the task change-set reader's jj predecessor links establish landing for every
workspace-exclusive commit. Older attributed versions can supply additional candidates, but a task's status or
trailer alone does not establish landing. Incomplete bounded history leaves landing unknown. Immutable results
cache by repository, integration tip and workspace parent; overlapping main-side evolution reads share batches.
Dirty paths remain independently measured on refresh. A clean landed workspace is leftover even when its raw
Git ahead count remains positive after a rewrite. The existing groups and raw distances remain on the wire.

`code.sources.resolve` accepts a single branch/bookmark name, Git commit ID or jj change ID and returns a full
commit ID. The `revision` code root pins that ID, while `workspace` addresses a managed jj workspace on disk.
Revision requests list and search Git trees and read blobs; they do not checkout a revision, follow tree symlinks or
write files. Tree inventories cache up to eight revision/hidden-mode pairs per repository for up to eight repositories. The same path,
size and sensitive-name rules apply to both kinds of root. The changed-path request returns a bounded inventory of
paths that differ from the integration tree and the integration commit used for the comparison.

Paths are checkout-relative, slash-separated and limited to 4,096 UTF-8 bytes. Absolute paths, backslashes, `..`, NUL
and `.git` or `.jj` segments are refused, including aliases into repository metadata. Files and directories are resolved
inside the real checkout root. Linux uses descriptor-relative access and verifies the opened inode and its real path;
other hosts recheck the canonical path and opened inode. Listings report symlinks as links without following them.
Reads follow only contained links, open regular files without following a replacement link at the final component,
and recheck the file descriptor before returning content. File contents are not logged.

Listings use an empty path for the root, sort directories first and return at most 1,000 entries, with a truncation flag.
Dotfiles and Git-ignored entries are hidden unless requested. `files-quick-open` adds `files.find` on the same
registered roots; it depends on `project-files`. Send the query without any `:line` suffix (the app parses that),
`showHidden`, and up to 50 recent source-relative paths, newest first. Empty text returns visible recent files only.
Each result has a source-relative `path`, `kind` (`file` or `dir`) and half-open UTF-16 `ranges` into `path`.
The reply includes `indexedCount`, `matchCount`, `truncated` (inventory or results cap), and `cancelled`.
Web and Android quick open use `files.find` when advertised and fall back to `files.search`. Older clients get the same file-only paths envelope
with the new rank order. Superseded searches settle with no entries (or paths for `files.search`); new clients also
ignore late answers. Cancellation checkpoints yield during ranking and do not stop another client's shared inventory.

Quick open uses the same path-aware scorer as the folder picker, with a +14 recent-file boost and +2 for files over
folders. A single basename query ranks exact names first, then prefixes, then other fuzzy matches, before
those bonuses. Ties favor shorter names and then paths. The inventory contains up to 100,000 files and 100,000 directories,
with at most 50 matches returned. Git sources use tracked and non-ignored untracked paths and their parent folders;
pinned revisions use Git tree entries, including directories. Git-ignored untracked files stay out even with Show
hidden on. Tracked files remain tracked despite ignore patterns. Repository metadata is always excluded, and links
are indexed as file names, never traversed. Git has no empty untracked directories in its inventory. Working-copy
inventories cache prepared paths for ten seconds per canonical checkout and hidden mode, and revision inventories
are keyed by full commit ID and hidden mode. Projects without Git use a depth- and entry-bounded directory walk,
including empty folders, skipping hidden names unless requested and never following links. No contents are searched.
For missing code links, `files.find` accepts `suffixPath` (with an empty query) and returns `suffixMatch: true`
with case-sensitive full trailing path segment matches within the selected source. This includes hidden names,
not ignored untracked files or VCS metadata. The client only opens automatically if a single match is returned
and the inventory is complete; multiple or incomplete matches require a choice. No matches keep the missing-file notice.
Large repositories can use more backend memory than in pilot.8. The file and directory caps each rose from
20,000 to 100,000, and a non-Git walk can examine 200,000 entries instead of 25,000. Git inventory output
can now reach 32 MiB instead of 8 MiB per query. This caps command output, not the memory used to cache
and rank the paths. Git inventory calls use argument arrays and bounded time. Non-colocated Git-backed jj workspaces use a private
scratch index based on their last snapshot; commands do not snapshot the workspace or alter its shared index.

Reads return size and modification time, plus exact UTF-8 text and its SHA-256 up to 1 MiB. A NUL in the first 8 KiB
or invalid UTF-8 gives a binary marker and MIME guess. Oversized reads return a marker without content. Sensitive
names require explicit `reveal: true`, even when a benign link name points to one. This is a display safeguard, not
an authorization boundary. The requests do not write files or serve downloads.

### Web code and chat layout (T588)

Files, Changes (including the task index and reviews) and pull request diffs are lazy inline code surfaces,
not focus-trapping dialogs over the conversation. The code layout fills the viewport but the same mounted
`ProjectChat` transcript and composer occupy the dock; collapsed chat is hidden rather than recreated.
Draft sync, transcript paging, live runs, stop and sending use the existing conversation state. Task review
URLs select the task's coordinator in `ProjectChats` and attach the selected task to the ordinary composer.
Closing the code URL restores the route's chat or worker transcript. A worker's code URL uses the parent
conversation while reading code. Task details and the project sidebar yield to code mode, and the existing
review tray and task timeline share the existing dock as Review and Timeline tabs (T591). Code views
opened from a task also offer Timeline in Files; a scoped task Changes timeline keeps its comparison controls.

Desktop starts open at 1280 px and remembers the dock choice and preferred width locally. The live code
view width sets the maximum at 50%; the minimum is 320 px or the maximum on narrower windows.
Narrow desktops overlay the dock but retain the resize handle. Split diffs keep their preference but render unified when
an open dock leaves less than 720 px for the diff. The phone uses a peek bar, half-height and full-height
sheet; the review footer has its own chat button next to the verdict controls. Focusing the message field
hides the transcript and banners and uses the visual viewport to stay above the keyboard. A tap or vertical
swipe changes sheet height. Alt+M opens and focuses chat; Escape returns focus to code before leaving it.
Alt+N, Alt+J, Alt+digit and the code shortcuts retain their existing meanings. The pill/bar displays one
status in priority order: attention, failure, work, then the latest reply, without opening the dock on updates.
Alert popups render above code and use the global alert host while the chat banner is hidden. A code URL
is not treated as the already-visible conversation for popup suppression. Device mute settings still apply.

### Web Files view

**Resume code on this device.** A small localStorage record is scoped by backend, project and coordinator/thread.
The Files header action resumes the last code surface, whether Files, a task/pull/working Changes review, or a tour.
The Changes action resumes a remembered review when it is the active surface. Explicit links still name their own
file or review. Closing code does not clear the record, and unrelated chat/task URL parameters are never saved in it.
A restored missing file or checkout stays open with an explanation and an action to open it in the project folder. The sensitive-file reveal
choice is never remembered. Source and diff selection, Markdown mode, wrap, Show hidden, review layout/mode, filters,
Hide viewed, expanded/collapsed folders, rail scroll and dock tab/width/height are separate preferences alongside the tabs.

The saved tab set has `activeGroup`, `groups[]`, each group with `id`, `activeTab`, ordered `tabs[]`, MRU order
and the last ten explicitly closed or evicted tabs. Today there is one primary group. Each remembered tab contains its
source and route, path, side, first visible line plus pixel/horizontal offset, selection endpoints (line and column),
linked range, kept/preview flag and last seen content hash. It stores no editor instance or file text. The identity is
kind, source and path, not the line range. The earlier single-tab record is read in place and its file key is canonicalized
on opening it. Opening an existing identity activates it; an explicit different linked range resets its place.
Only the active file is read. Scroll writes are coalesced and flushed before navigation and on page hide/exit;
a detached editor cannot overwrite a saved place. When content changed, the editor restores the line rather than an
obsolete selection. Records are bounded by 24 scopes, 64 preference slots per scope and an aggregate size limit,
with older entries pruned. Chat drafts, explicit code chips, Viewed marks and review comments retain their own durable
stores. An unfinished task review line editor is also saved locally; its remote review draft still uses revision-checked
saves and flushes on leaving.

Desktop Files and Changes share a 34 px code tab bar inside the editor column. Single-clicking a tree file, changed-file navigation (Next, Previous and Next unviewed), citations and tours reuse
one italic preview. A tour keeps one identity by artifact, updates its step in place and is kept when opening another place. Double-clicking a file or tab, middle-clicking or Ctrl-clicking a file, choosing a file with Go to file,
starting a comment or edit, or pressing Alt+K keeps it. A new tab goes next to the active one; a preview replacement
keeps its position. Non-project sources carry a badge, with the full source in the tooltip. Selecting another source
keeps the previous file for comparison; toggling uncommitted edits or repairing a suffix match replaces the identity
in place. The close button, middle-click, Alt+W, and a right-click menu close one tab, others, those to its right or all.
The next active tab after a close is the most recently used remaining tab. Alt+Z reopens the last closed tab with its
place. Dragging a tab keeps it and changes its order; Alt+Shift+PageUp/PageDown moves it too. On opening more than
30 tabs on desktop or 12 on phones, the least recently used kept tab closes. The pure rules in `apps/web/src/lib/code/code-tabs.ts` are exercised
against the portable JSON cases in `packages/protocol/test-vectors/code-tabs.json` for the later Android implementation.
The bar scrolls horizontally and the count button (Alt+O) opens a filterable list, initially selecting the previous tab.
Alt+Shift+[ or ] moves between tabs in bar order, while Alt+[ or ] retains its meaning within Changes. These keys use
physical key codes and do not claim shortcuts during composition or dialogs. The active tab alone supplies the URL,
with tab switches replacing history; closing the code view leaves the tab set saved. The existing source-keyed tree
and its per-source expansion and scroll preferences follow the active tab. The chat chip follows the active file, not
all open tabs. Unsaved direct edits retain the existing leave confirmation. The tab navigation context is shared by
Files, Changes and the phone header. The active tab supplies the editor and the active review's verdict controls.
Switching tabs also follows its source in the rail. The Files/Changes switch changes just the browsing rail; the other
rail reads listings but never creates an editor or updates the active file chip. On a phone the other rail opens in a
modal sheet. Clicking a file in that rail opens its tab. Task review tab switches persist the line editor and flush the
existing revision-checked draft before leaving. A missing diff stays open with a Close tab action.
Diff tabs carry a review badge, diff icon, deleted-name strike-through and a Viewed check projected from the loaded
review's marks, not from the saved tab record. The working scan exposes an already-read readable content hash in
its existing optional field, so working Viewed marks survive switches on the same base and content; hidden or
unhashed rows are not remembered as Viewed. Other review marks use their existing stores and are refreshed
when the review is loaded. Inactive review marks are not fetched just to paint a tab after reload.
At phone width the bar is replaced by a count button in the header, before Go to file. It opens an Open files modal
sheet sorted by recent use, with a close control on each row, Keep on the preview, Close all and Reopen closed.
The chat peek bar and sheet are unchanged and code has no tab swipe. In standalone or window-controls-overlay
display mode, the app also handles delivered Ctrl+W, Ctrl+Tab, Ctrl+PageUp/PageDown, Ctrl+1–9, Ctrl+Shift+T and
Ctrl+Shift+PageUp/PageDown while a code view is showing. Browser mode never claims these chords; Alt keys and
visible controls always work. Actual app-window key delivery could not be probed under the isolated launcher's
network-containment rules, so tooltips continue to name only the verified Alt shortcuts.

The project conversation header opens Files when the backend advertises `project-files`. The code surface can
switch back to Changes when a task or commit has changes. Files browses the project, isolated workers and
background checkouts. The desktop Looking at bar opens a centered two-column source picker; the phone title
opens the same picker as a bottom sheet. A shared source-presentation helper supplies the groups and plain state
sentences to both layouts and the bar. The current-source card holds the title, task chip and state mark, folder
crumbs, and, when there are edits, an **Include uncommitted edits** switch and **See the N edits** action. The switch
reads the workspace or its pinned parent while retaining the file path. Details folds the hash, scan time, behind count
and worker name. With `code-source-distance`, both distances appear in all source rows and headers, including running workspaces.
A workspace more than 50 commits behind shows “Code here may be older than main” in the quiet warning color,
including when an unpinned code link opens that checkout. A capped count says “over 1,000 commits”; zero on both
sides says “Up to date with main”. Landing remains distinct from raw ancestry: rewritten landed work can be ahead.
The project, running workers with steps, unfinished landing work and background jobs stay visible; branches and
old workspaces fold by default. Done, dropped, landed and orphaned non-running workspace copies go to Old workspaces.
Unlanded or dirty old copies are marked and ordered first. **Ask the coordinator to clean up** opens the project chat
with an unsent draft asking to keep unlanded or uncommitted work; the picker cannot delete a workspace.
One search includes every group and offers **Open commit** for an unmatched hash or change ID. Check again rereads
the catalog while retaining previous rows. Unknown facts stay distinct from clean or landed work. Without
`code-sources-facts`, the board supplies the task state and a positive raw ahead count does not prove unlanded work.
Without `code-sources`, worker and thread records furnish the same basic picker without revision resolution or checked facts.
Changed-here marks identify paths and, for a text file small enough to compare, added/changed lines relative to the
integration commit. A folder is listed when opened; Show hidden requests a
separate listing. The viewer's file location drives tree selection, including quick open, code links,
URL restoration and tour steps. A desktop reveal requests just the root and ancestor listings together,
sharing in-flight requests and cached entries with manual browsing. An obsolete reveal cannot expand
folders after a different file opens; completed listings can still be reused. New ancestors are merged
with existing expanded folders rather than closing them. Selection scrolls only the tree rail when the
row is outside its viewport and does not move focus. A hidden or missing path is not synthesized into
the tree; a quiet note explains the absent row. The sensitive-file preview policy still applies.
Source switches retain the file and line range. Tours show the file tree below their step list on desktop.
Changed-file reviews likewise reveal the selected path on navigation, without changing keyboard focus. Go to file is a centered palette on desktop and a full-height sheet on phones. The desktop rail
button, phone magnifier and Ctrl+P (Cmd+P on Mac) all open it. Files and Changes intercept the print
shortcut at window capture while either code view is open, including when the chat dock or composer has focus.
In Changes, it opens Files quick open in the working source or selected revision, or the project source for a
multi-commit task review. Outside code views the browser retains its normal print shortcut. During IME composition
print is suppressed without opening the palette. A query uses `files.find` immediately and ignores stale replies. Rows show
bold basenames, dimmed parents and server-provided match highlights; folders expand the tree on desktop and open
as a folder listing on the phone. Arrow keys wrap the selection, Enter opens it, Escape closes the palette and restores
focus. A trailing `:`, `:line`, `:line:` or `:line:column` is removed from the search. A positive line is passed to file navigation (the column is ignored); for Markdown it opens Source.
Recent files are recorded on successful reads, newest first, capped at 50 per backend/project/code root in local storage.
The empty palette asks the current source for these recent paths, with the same Show hidden setting as the tree.
Loading, no results, failure and truncation are distinct states; any truncation says results may be incomplete. Older backends keep the 145 ms debounced file-only
`files.search` without highlights; their empty palette displays locally remembered paths. Phone layouts drill into one
folder at a time. Files and CodeMirror stay out of the chat page’s static imports.

Code links use the shared `packages/protocol/src/code-links.ts` parser: `path:line`, `path:start-end`, and
`path:start-end@commit` (also valid for a single line). Lines are inclusive, positive, ordered and at most
999,999,999. A commit is a 4–64 character hexadecimal Git ID or unique prefix; the server resolves it in
this project's repository and the app replaces it with the full pinned ID. The last colon separates lines
from the filename. Windows paths, absolute paths, traversal, VCS metadata and backslashes are refused;
ordinary prose recognition does not span whitespace and requires a clear code path: a directory separator, or a
known source or text extension (`ts`, `md`, `json`, `sh`, …). Hosts and ports (`127.0.0.1:5173`,
`example.com:443`), versions (`v0.1.0-pilot.8:3`) and times are not references, in prose or inline code. A
trailing `:column` after the lines (`src/a.ts:10:5`) is accepted and dropped. Explicit links can
address filenames with spaces. The project file reader remains the authority on access and sensitive names.

The project-relative URL contract is `?file=<path>&line=<start>[-<end>]&root=<root>` (optional `at=<commit>`
resolves a pin). `root` defaults to `project`, or is `worker:<id>`, `thread:<id>`, `workspace:<id>` or
`revision:<full-commit>`. `fileRoot` disambiguates a Files link from an underlying working Changes view.
For the next diff-link stage, use the existing source routes (`changes=working&root=…`, `changes=<commit>`,
`changes=<task>&part=<part>`, or `pullReview=<ref>`) with `diffPath=<path>&diffLine=<start>[-<end>]&diffSide=before|after`.
These parameters now address a tab inside the review. `diffPath` is the destination path; `diffLine` is an optional
inclusive range and `diffSide` selects the linked side. The comparison identity includes the review scope (task and
part, working root, commit, or pull reference), path and optional `diffCommit` or `diffBefore`/`diffAfter` pair.
`diffMode=all|since|compare` restores the browse mode when navigating in a task or pull review. The identity does
not include the linked line or side. Explicit range links scroll to their selected side; a before link reveals its
source side in split view. The first changed file gets an address after the list loads, and each subsequent row replaces
the current history entry instead of building a history of diff walks. Switching to a source file removes the review
parameters; legacy combined file/review links still resolve their file root.
The shared typed `CodeAnchor` distinguishes a checkout, task part or pull request and the optional diff side.

Read cards and Markdown path references in chat, reports and answers open Files lazily; the browser does not
probe paths while rendering. The CodeMirror viewer scrolls to the first linked line and tints the inclusive
range; ranges beyond the file report the actual line count. For a missing linked path, Files uses exact suffix
lookup in the same source. A unique complete match opens with the original line range and a note naming the
opened path; multiple matches or incomplete lookup offer matching paths to choose from. Missing files with
no matches and unknown commits show notices.
Copy link uses the selected first and last source lines and adds the full commit ID for a pinned source.
The app-local explicit link form is `kemiri:code/<percent-encoded-relative-path>?at=<commit>#L<start>-L<end>`
(the query and end are optional). Markdown sanitizes this to an inert marker before the project renderer
attaches a local target. The HTML artifact link prelude posts a code-link click to the host. The host accepts it
only from that artifact's opaque-origin frame with active user interaction, validates the link again, and derives
the project and backend from the artifact, not from its message. The sandbox receives no new grants or file
contents; the standalone new-tab preview has no project navigation capability. Neither form is an OS scheme.
Agent-filed board answers, task report sections and typed blocks, steps, check and feedback notes, and worker
`task_progress` writes are checked before any durable change. The same shared code-link parser recognizes links
in rendered Markdown (including inline code, explicit code hrefs and entities); fenced code, existing non-code
links and bare line fragments are not citations. Unpinned citations must name an exact path in the writing
coordinator's checkout (General uses the project folder); pinned citations resolve a unique Git commit in the
project repository. No suffix repair counts as a valid citation. The file must be readable text within the
normal preview limit and the inclusive range must fit its actual line count. Duplicate reads are cached per
filing, with at most 100 distinct links, 512 KiB of submitted text, four concurrent reads and a five-second
validation budget. Only firm citations can refuse a filing: explicit code hrefs, inline code and prose references
whose path has a directory. A bare filename in prose (`index.ts:3`) may be a stack frame or a file elsewhere, so
it is never refused. Links the five-second budget did not reach are unchecked, not wrong, and do not refuse the
filing. Refusals list every failed link with the source and advice to re-read and pin the right source. Only newly submitted text is checked; historic reports remain readable. Chat is never refused;
if automatic answer filing would include broken links, the reply stays in chat rather than becoming a saved
answer. Both coordinator and worker prompts require project-root paths, commit pins for other sources, and
line numbers read in the same turn rather than from saved copies.

Sensitive names stay hidden until Show is pressed. Binary and oversized files show metadata, and Markdown can
switch between rendered text and Source. File review anchors include the checkout, path and file hash. The
browser never writes a checkout or includes file contents in a link.

### Code tours (T595)

A tour is a task artifact named `*.tour.json`. `CodeTourSchema` (`kemiri.tour/1`) has a title, summary,
`method: reading`, a full Git commit ID, optional named lanes and an ordered path. Steps name an ID, title,
Markdown body, optional lane and code anchor (`path`, inclusive `lines`, optional symbol and required first-line
`expect` text). A step without an anchor describes code outside the repository. `arrive` describes a start,
call, return, continuation, event, async hop, process crossing or exception, with optional literal `via` text.
One level of side paths describes detours, conditional branches and errors, with an explicit rejoin or end.
A loop points to an earlier step and is descriptive: Next never loops back automatically.

Both native and official agent `artifact_save` calls use the same store validation, after staging the source copy
and before publishing anything. A tour requires a task and the existing project Files feature. The validator
uses the shared code-reference parser and the commit-addressed Files reader, refuses inaccessible, sensitive,
binary and oversized anchors, and checks first-line text, ranges, unique IDs, lane transitions, returns,
continuations, loop and rejoin targets. It checks each given `via` against the immediately preceding range
(the parent step for the first step of a side path). An error names the step and failing check. No project code
is run and no checkout is changed. The stored copy adds `base` (project root, immutable commit, uncommitted
false), per-anchor `pin` (file SHA-256, range SHA-256 and original range text), and `arrive.found` for literal
via text found. These are computed again on every new save and are not claims of observed execution.
The original source file stays untouched; a refused save creates no artifact version. Generic tool guidance
explains the format and read-only method. No new tool rights, wire request or configuration is needed.

Task Files and project Artifacts group tours separately. Opening a tour artifact shows an overview and Follow tour.
The project URL carries `tour=<artifactId>~<version>&step=<id>` alongside the ordinary Files location pinned to
the written-against revision. The Files host reads the stored artifact using its normal signed URL and derives the
anchor from the selected step. A desktop steps rail and lane mini map jump to any main step; the step explanation
sits above the tinted source range. A phone has a compact map, step selector and explanation bottom sheet.
Previous/Next, J/K or left/right in the code pane follow the selected path, and a detour can be entered, rejoined
or left with Back to path. An error path can end rather than rejoin. The reading-chain breadcrumb is inferred,
not a debugger stack. The same code editor and chat dock remain available. Ordinary file navigation exits the
path. As written is the default and always opens the recorded commit; if the commit is gone, the saved quote is
shown instead.

### Comparing and repairing code tours (T596)

The `tour-reanchor` feature is available with project Files, code sources and artifacts. `tour.reanchor` reads a
retained tour artifact on the server and compares its saved fingerprints with a server-owned code root. No model
or project code runs. The file reader has the same path, sensitive-name and size rules as Files. A matching file
hash or exact original line range is unchanged. A single whole-line match anywhere in the original file or a file
Git reports as renamed is moved, including its new path and line range. The rename inventory comes from a
read-only Git diff at the chosen revision or checkout; jj uses a temporary index, never a working-copy snapshot.
Untracked renames which Git cannot identify, multiple exact matches, edited text, missing files and unavailable
text are stale rather than guessed. When the file is still readable, ordered boundary lines and matching interior
text give a nearby approximate preview; otherwise the original lines are clamped to the current file. A deleted
file has no current location. The result carries the current file hash so a changed read cannot silently retain an
old verified tint. Both the old quote and its fingerprint remain in the original artifact, unmodified.

Show on current code compares the project folder. Looking at can choose main, another revision or a checkout,
without leaving the tour. The `tourCurrent=1` URL flag keeps this explicit mode across step navigation, while the
usual `root`, `file` and `line` fields describe the selected code. As written restores the pinned range. Refresh
rechecks the chosen source. The steps rail, side path labels and map mark moved and stale ranges; the explanation
names the new location or why it is stale. Stale steps show the saved quote beside the current Files editor
(stacked on phones), labeling approximate code as unverified. No current editor is shown for a missing anchor.

Ask agent to repair is a single explicit action, available when any anchor moved or became stale. It sends a
normal task chat submission to the artifact's home task, routed by the server to that task's coordinator, without
clearing the reader's draft. It names the retained artifact version, affected steps, original pinned code links,
and current code links where available. The message directs the agent to read only, use the same artifact ID for
a new validated version and not commit changes just to repair a tour. Uncommitted relevant code must be reported
rather than assigned an invented commit. The old version remains readable, and the new version can be opened from
chat or the artifact list. There is no automatic repair or new repository write path.

At the existing 640 CSS pixel phone breakpoint, Files and the task, commit and working Changes viewers
use one compact header (T536). The title names the file or folder; the title opens a sheet. Files shows the
source and state sentence in the subtitle, and puts folder crumbs and the source card at the top of Looking at.
The magnifier opens Go to file, and the more menu holds Wrap lines, Review comments, Show hidden,
Find, Copy source, Edit when permitted, and the other code-view tab. Markdown keeps a separate
Preview/Source icon. The same live editor owns Find, selection, comment and wrap actions in both layouts;
no second editor or draft is created for the menu. Desktop toolbars and rails are unchanged.

Changes puts task, version, commit, scope and timeline controls in the title sheet and opens a searchable
changed-file list from the magnifier. A slim row holds previous/next, file position and Viewed. The phone
more menu holds Wrap lines, Review comments and the existing change navigation actions. The task review
footer keeps Request changes and Approve visible, and adds the draft count and Send review only when
there is review content or a verdict. Legacy and Files review bars occupy space only when there is a
comment, an open draft, or a submission status; an empty review is still reachable from the menu.
The phone menu, title and file navigation retain labelled keyboard-focusable controls and shortcuts.

### Code review comments and suggested edits

The web Changes and artifact Source editors use one review contract: source (task, full commit, or
pinned artifact version), path, side, a one-based inclusive line range, and the exact quote. The
line number opens a block widget on desktop and a bottom sheet on phones. Desktop shows a plus
only on the hovered or focused line, in the existing line-number gutter. Touch screens show only
numbered pins for saved comments. The Comment button uses the selection or first visible line;
Alt+C works from the selection or cursor. The Review tray collects saved comments and an
overall note. Device-local reviews keep up to 40 comments and 96 KiB of serialized draft text per
review. Near the old line, exact unambiguous matches follow the quote; missing matches are marked
Outdated and remain sendable with their original quote.

A suggestion makes only the quoted range editable in the card. It sends a fenced unified patch,
never writes a file. Code review Markdown is pinned in `packages/protocol/test-vectors/code-review.json`.
Existing artifact-page review Markdown remains byte-for-byte compatible. The device-local review path sends a
single idempotent `conversation.submit` with `whenBusy: steer` and `keepDraft: true`. Task feedback goes to the
coordinator; standalone commits stay in their opening chat. Add to chat draft uses the same handoff as artifact review.

The `task-code-review` capability adds a backend review record for task changes (T523). A scope is
`{ kind: "task", taskId }` or `{ kind: "part", taskId, partId }`, with the latter verified against the request's
parts. A part's review belongs to that part, not to its parent request. `code-review.get` returns the scope's
shared draft, its revision, content-hash Viewed marks and structured review feedback, newest first.
`code-review.saveDraft` replaces the draft at `expectedRevision` (null clears it); a stale different draft is a
conflict, while an unchanged retry is harmless. The revision survives clearing, so a late save cannot overwrite
a newer draft on another device. `code-review.setViewed` sets or removes an exact `{ path, contentHash }` mark.
A stale unmark does not remove a newer content hash. Drafts keep the existing 40-comment and 96 KiB limits;
Viewed marks keep the existing 500-mark and 256 KiB bounds. These private fields live in the task's existing
version-one history document, with missing fields read as an empty draft at revision zero and no marks.
Neither a draft nor a Viewed mark sends feedback or changes task status.

`code-review.submit` admits the saved `draftRevision` with a client-chosen `requestId`. In one durable transaction
it creates a feedback entry, clears that draft and admits an owner input to the task's coordinator, including a
paused coordinator's normal owner-resume path. A retry finds the existing review and leaves any newer draft alone.
The message has the usual task/feedback reference, verdict, supplied change keys and version hashes, explicit
`Comment N` numbers, quoted lines and fenced suggested patches. Its new Markdown is pinned in
`packages/protocol/test-vectors/task-code-review.json`; the old vector and submission path are unchanged.
The reviewed version refs record the submitted snapshot, not a guarantee that it is the current tip. The review
record keeps scope, verdict (`comment`, `approve`, `request-changes`), exact anchors and file hashes, and comments
with immutable numbers, `open` or `resolved` state and optional reply. It is an optional field on existing feedback.
Structured code reviews do not turn unrelated open board questions into question-clarification exchanges.

Approve records code approval on the selected task or part, never closes it and never gates landing. Request
changes goes through the coordinator, who routes it to a worker. Both leave task statuses alone. The latest
non-comment verdict, feedback ID, time and reviewed versions are carried on the task and its part digest; clients
can compare those versions with the current change set to distinguish an earlier approval from a current one.
The latest decisive review is retained when older ordinary feedback is trimmed. The board tool's `feedback`
action accepts `commentReplies: [{ number, reply }]`; each nonblank reply resolves its numbered comment. Partial
replies can be recorded while handling; marking the feedback addressed requires a note and replies for all its
comments. Bad or repeated numbers reject the entire update. Both board and history documents retain their old
version and optional fields, so an older release can still read and use ordinary feedback. The new web task
review adopts the backend records; non-task reviews, Android and older backends keep the legacy behavior.

Web saves the shared draft after adding/removing comments and a short debounce for verdict and overall note.
Closing or switching scope flushes the pending draft; conflicting device edits offer a reload instead of silently
replacing them. An earlier-version draft requires explicit confirmation of the current versions before sending.
The three verdict choices are recorded with the draft; Approve / Request changes open the review tray and
**Send review** is the only admission action. Viewed marks use the list's content hash and remain checked for
unchanged content across rebases and device reloads. Sent comments are rendered as numbered read-only line
widgets with state and the agent reply, using the original content hash or an unambiguous matching quote to
locate the line. Missing quotes remain under Earlier comments and in the history's review entries. The task
timeline revision refreshes the review so replies appear without reopening the editor.

### Code view: project-files-write

`project-files-write` adds authenticated `files.write` for an existing path in the project's own checkout. Clients
must check both the backend feature and `allowFileWrites` in the project summary. In `projects.configure`, `true`
opts in and `false` or `null` restores off. Records without the setting are off. `KEMIRI_PROJECT_FILES=off` also
removes the write capability. There is no worker or thread selector and no create, rename, or delete operation.

The backend checks project scope again before replacing the file. It refuses symlinks (including parents), sensitive
names, repository metadata, special files, invalid text and text over 1 MiB. `baseHash` is the SHA-256 of the bytes
from Files. A stale hash returns a typed `conflict` with the current text and hash, without writing. A `saved` reply
returns the new hash, byte size and modification time. The save preserves the submitted line endings and the original
mode and ownership. File contents are never logged.

On a single backend, saves to one path are serial. Each save writes an exclusive, same-directory temporary file,
syncs it, checks the target and base again, atomically replaces the target and syncs the directory. A failure before
replacement leaves the original file intact and cleans up the temporary file; its reserved name is not served by Files
or live Changes. Other local programs do not share the save queue, so the final recheck narrows but cannot eliminate the
race with a concurrent external edit. Direct saves suit documents and settings. For code that needs checks, use a
suggested edit so the agent can apply, test and commit it. A save itself does not commit or snapshot the checkout.

Web **Project settings → Advanced → Project files** exposes the opt-in switch only when the computer
advertises the write capability. In Files, **Edit** is available for editable text in the project root,
never for a revealed sensitive file, worker workspace or thread checkout. The lazy CodeMirror editor has
history, search and replace, indent, and Ctrl/Cmd+S. Save adopts the returned hash and never sends a chat
message. **Tell the agent** appends a one-line note to the chat draft. Cancel and navigation protect unsaved
text, including tab reload through the browser's native leave prompt.

A stale base shows the file on disk beside the draft (unified on phones). Using the disk version discards the
draft. Keeping the draft resubmits against the disk version’s hash, so a further edit still triggers a conflict.
In unified diffs, removed line numbers sit in the gutter without shifting the deleted text.

### Code view on Android: Changes and line comments

On older backends, the Android task sheet exposes **Delivery → Changes** when the backend
advertises `project-changes`. A commit row opens that commit; **Review changes** opens the task range.
Changes is a native destination on the existing back stack, so Back returns to the originating task.
The commit picker offers a combined diff only for contiguous ranges, and says why otherwise. The file
sheet stores up to 500 Viewed marks on the device, scoped to the backend, project and exact commit range.

With `task-change-sets`, `task-code-review` and `task-review-files`, Android's project Changes menu lists
attributed requests and parts alongside Uncommitted changes. **Review code** on a task or part opens the
scoped review directly. The changed-files bottom sheet groups files by contributing part with change states
and part verdicts. **Since my review** compares version pairs and new attributed commits. A timeline sheet
lists observed versions, earlier reviews and replies, worker and milestone entries; available old versions
can be compared with current ones. The unified diff shows sent threads inline when their quote can be located,
and earlier comments separately otherwise. Long-press a line (or tap its number) to write a short comment.
Viewed marks use the exact path and content hash. The bottom verdict controls and Send review sheet save
revision-checked drafts through the same backend record as the web, not the old device-local review store.
An overall note is saved explicitly; failed writes keep the local draft available for retry or explicit discard
and reload. Earlier drafts need current-version confirmation. Approval records the reviewed versions without
closing the task; the request checklist labels code approval separately. Legacy task/commit and working-copy
reviews keep their existing local draft and message behavior.

The same native Changed files bottom sheet serves pull request, task/part and legacy changes reviews.
It builds a tree from destination paths, compacts single-child folder chains (including the shared root
prefix), and shows foldable folder rows with full descendant Viewed progress and additions/deletions.
Completed folders show a tick without collapsing automatically; only files have Viewed checkboxes.
Task reviews retain their contributing-part groups, verdicts and change state headings above the trees.
Previous/Next and the sheet use depth-first tree order: subfolders before files at every level, both sorted
case-sensitively by UTF-16 code units with stable input order for equal paths, matching the web. Renames
are ordered by their destination path. Request-part groups follow request part order.
The phone sheet includes the task-search fuzzy filter on destination paths; matching branches
expand during filtering without discarding manual collapse state. Hide viewed removes marked files and empty
branches except for the open file. Next unviewed advances in the complete tree order and wraps, independently
of the filter and folds. Hide viewed and collapse state live only in the open review. File rows middle-cut names
using measured text width, retaining more of the distinguishing end, and report complete paths/status/counts
to accessibility services. Long-press a file for its full path, previous path and counts. Per-file counts are
omitted when the remaining name width is below 280 dp; folder totals and the diff header remain available.

The unified Compose diff uses compact 12 sp monospace lines with 19 sp line spacing. Long lines wrap
by default and unchanged runs fold. The header more menu's **Wrap lines** choice switches to single-line rows with
one shared sideways scroll position. Only the code moves; line numbers, change signs, row backgrounds,
and comment controls remain in the viewport. Lazy rows measure their text once and extend the shared
scroll range as wider lines appear. It shows plain text first, then colours each complete side with TextMate
in the background so folded and offscreen lines still carry syntax state. Word marks overlay the
syntax colours. Binary files have no text diff; oversized files show the server's plain patch.
The wide line-number gutter opens comments without increasing every row's height. Tap a number for
the comment sheet, or long-press to start a range and tap its endpoint. A review
can carry comments from the combined task diff and individual commits. Pins restore exact matched
lines; outdated quotes remain in the review. Android reads the same formatter fixture and uses the
artifact-review route to send one message or hand it to the chat draft. The saved request ID permits
retrying an unconfirmed send without creating a second task note.

### Code view on Android: Files and uncommitted changes

Android keeps the same device-scoped tab-set model in `DeviceStore`, with a serialized code destination (source,
review or tour identity and linked range) in each tab, the path, side, first visible line, offset, selection,
preview/kept flag and last seen hash. One primary group retains ordered tabs, MRU order and ten closed tabs.
The native reducer uses the shared portable fixture (`packages/protocol/test-vectors/code-tabs.json`), with
a phone limit of twelve open tabs; it evicts the least recently used kept tab, not the preview. Its separate preferences include the folder
list position, changed-file tree filter and collapsed folders, Hide viewed, Show hidden, wrap and chat sheet height. Each tab retains its source/Markdown mode, review selection, selected commit and comparison,
and a tour retains its step and comparison. The native diff remains unified and the mobile chat
sheet has no separate desktop dock width. Up to 24 project/coordinator records are retained, newest first.
The app repository keeps the current records in memory and writes through application scope, so leaving a screen
cannot cancel a device-store save. Opening Files from a coordinator resumes its last code destination; Back through
the marked containing folder and earlier browsing screens does not erase the last viewed file. A missing opened
file offers the project folder instead of a dead-end viewer. Comment editors keep unfinished text in the existing
review storage, separately from the bounded reading state; chat drafts and explicit chips already use draft storage.

On a backend advertising `project-files`, **Files** in the project header or the Changes screen opens
an Android back-stack destination. A successful chat read also links to its checkout-relative path and
starting line. A fixed 56 dp header names the file or folder and shows the source, checkout state dot and
parent folder. The count button before Go to file opens the modal **Open files** sheet, ordered most recent first.
The sheet shows each file name, folder, source or diff badge, an italic preview with **Keep**, and a close button.
**Close others**, **Close all**, and **Reopen closed** use the same group rules. A tree tap reuses the preview;
a long press offers **Open in a new tab**, and choosing a file in Go to file keeps it. Starting a line comment keeps
its tab. Previous/Next in a review reuse a preview diff; a tour holds one kept tab across its steps. Tab switches
replace the visible destination without adding to Back history. Only the visible file or diff is read, and returning
restores its saved line, range and selection. No horizontal tab gestures compete with code scrolling.
Tap the title to open the **You are looking at** card with the selected source's title,
compact task ID chip and task mascot (or state mark when mascots are off), plain comparison sentence and
a one-line Folder path with tappable crumbs starting at Top.
Only a source with known uncommitted edits shows their count, the **Include uncommitted edits** switch
(between disk and pinned commit) and **See the N edits** for supported working diffs. The edit count sits
with the switch and the actions share a compact row. Details folds away the commit hash, comparison time,
behind-main count and worker name; **Check again** rereads the catalog.
On `code-sources` backends the list groups Project, Working now (with its current step), Finished, not on
main yet, Background jobs, Branches and Old workspaces. Branches and Old workspaces start folded.
The latter includes done or dropped tasks, taskless copies and clean landed copies, prioritizes copies
with known unlanded work or edits, and warns rather than offering deletion. **Ask the coordinator to clean up**
opens the main chat with an unsent draft asking to preserve that work. The filled search field uses
the Tasks search style, filters every group and opens matching folded groups; an unmatched commit or change ID
can be resolved through the backend. With `code-source-distance`, rows and the header show both capped distances even for workspaces with unknown
landing. More than 50 behind adds the same quiet older-code hint, including for an unpinned code link.
Without the capability, row comparisons retain their legacy landing wording and report missing comparisons
as Not checked yet. On backends without `code-sources-facts`, the board supplies task state. Backends without
`code-sources` use the same card and rows with the available checkout choices. Folder listings mark changed
paths relative to integration and begin with an up-one-folder row except at the root. A file destination
also supplies the containing folder to the back stack, with the opened path marked. Back from a file
returns to this folder before returning to the original screen. When already in the containing folder,
opening a file updates the existing folder entry rather than adding another. Source changes retain the
file path; resolved revisions and corrected links update the folder in the same back-stack visit. The
selected row is brought into view only when outside the visible list, and absent entries have a quiet note.
The file and tour action menus offer Show in folder. The backend remains authoritative about whether a
checkout still exists. Each folder is loaded as it opens. The header magnifier replaces the code surface with full-screen **Go to file**,
with focus and the keyboard up. Searches use `files.find` as text changes; replacing the query cancels the
previous coroutine and discards its state. An empty query lists up to 50 recent files recorded in DeviceStore,
newest first and scoped by backend, project and source. The server validates their visibility. With older
backends the app shows local history and uses `files.search` after a short typing delay (files only, no ranges).
The result list is lazy, with bold names, muted folders and matched UTF-16 spans in the primary color. It
reports loading, truncation and no matches. Trailing `:`, `:line`, `:line:` and `:line:column` hints are parsed locally.
A positive line opens the source at that line, clamped to the file length; columns are ignored and folders open in the tree. **Show hidden** is a device-local project
preference in the more menu and applies to both listing and quick open. Neither requires loading the project
tree up front. Changes uses the same quick open for the working source or selected commit; a task review
without a single commit uses the project folder. The original **Changed files** review picker remains in
More change actions, including the viewed checkboxes.

Files are read-only on Android even when direct saves are enabled on the backend. Source uses the same
compact TextMate line rows as Changes and shares its **Wrap** choice. The choice is stored on the
phone independently of chat code blocks and defaults to wrapping, as in the web code viewer.
Markdown opens in native Preview with a Source icon in the header; **Wrap lines** in the more menu applies only to source.
The more menu opens **Review comments** even when empty. A 48 dp review bar appears only after the first saved comment. Binary
files show their MIME type; oversized files show their size. Sensitive names require **Show** on each
visit before the app asks for the text. File-line comments reuse the code review sheets and shared message
format, with exact quotes and device-local storage scoped to the backend, project, checkout and file.

Android uses the same code-reference grammar as the web: prose paths, inline Markdown code and explicit
`kemiri:code/…` Markdown links resolve in the surrounding project and checkout. The shared native Markdown
renderer enables them in chat, reports, answers and the code chat sheet, without adding links inside fenced
code or existing links. A Files app link accepts `file`, `line`, `root` (or `fileRoot`) and optional `at`;
Android diff-anchor parameters are reserved until its diff-tabs stage. The destination carries the inclusive range and a pending commit ID.
The backend resolves a unique hex prefix before reading the file, replacing the destination with its full
immutable revision, without inserting another Back step. The header names that revision; the source viewer
scrolls to and tints the linked lines. Missing linked files use the same exact suffix lookup as web: automatic opening requires a
complete unique match and keeps the original range. Ambiguous or incomplete results show a chooser, and the
opened path is named in a small note. Missing files with no matches and unknown commits show backend notices, and ranges past
the end show the actual line count. In Files, tap a line number or long-press then tap the last line to select
an inclusive range. **Copy link** in the line selection sheet copies `path:line` or `path:start-end`, with the
full `@commit` suffix for a pinned revision. The More menu also copies the linked range when one is open.

### Code tours on Android (T597)

Task Files and the project Artifacts panel group `*.tour.json` separately. The artifact reader shows the
validated tour's overview and **Follow tour**, retaining the selected artifact version. The Files destination
keeps that version address and reads through the usual signed artifact URL. As written opens the full pinned
revision; the same native source rows scroll to and tint its inclusive range. The compact header names the
file and source, and the lane map and Steps sheet jump to main or side steps. The non-modal explanation
sheet sits below code and above the existing code chat peek. Previous/Next and sideways swipes on the
explanation change steps, leaving source scrolling independent. Detours return to their parent, branches
rejoin their declared step, and ending error paths offer Back to path rather than continuing automatically.
The reading-only method and written-against commit are shown; loops and found via text describe reading,
not runtime execution.

**Show on current code** uses `tour.reanchor` for the project folder. The header opens the same code source
picker for another checkout or revision, Refresh rechecks, and As written restores the pin. Moved and stale
marks appear in the map, step list and explanation. Stale steps stack the saved quote above the current
source, clearly labelled as an approximate range; missing code shows just the quote and notice. A different
file hash after comparison suppresses the range tint and shows the quote as unverified. **Ask agent to repair**
sends the same versioned message as web through normal task chat, with `keepDraft` and a stable request ID
for retries. No repair modifies the repository from the app. The existing code review tools and chat peek
remain available; opening the file outside the tour uses the ordinary Files route.

The task Changes and legacy commit/working diff screens use the same fixed 56 dp header. The title names
the selected file and the subtitle identifies the task/comparison or working checkout. Tap the title for
change details: task title, change states, last verdict, **Since my review** / **All files**, timeline,
contributing part, per-commit facts and full paths. The legacy commit picker remains in that sheet. A
magnifier opens the grouped changed-file list; a 48 dp row holds previous/next, file counts and Viewed.
The more menu holds **Wrap lines**, **Review comments**, and context actions. The task review keeps
**Request changes** and **Approve** visible in a 48 dp footer even without comments, because either can
be a complete review; **Send review** and draft count join that row when there is content or a verdict.
Partial lists, inactive reviewed changes and unconfirmed draft errors remain visible instead of being
hidden in the sheet. Legacy reviews hide the footer until a saved comment or other draft content exists.

When `project-changes-working` is also advertised, **Uncommitted changes** opens the unified Changes
view for that root. Its title sheet shows `against <short hash> · as of <local time>`, using the device’s
12/24-hour preference. Refresh in the sheet or more menu rereads the checkout without writing or
snapshotting it. **Browse files** in the menu opens the checkout. Viewed marks for working changes reset
on refresh.

#### Chat over code (T589, stage 1)

Files, Changes (including the index and uncommitted diffs) and pull request review keep their code
screen mounted while a chat peek bar or sheet is visible. `CodeChatScreen` selects the originating
chat, or the task's coordinator from the live board for a task-scoped route. The worker's transcript
is read-only, so the sheet uses its owning conversation. The pull request uses the same sheet, with the private reader as its default recipient (T591).
The coordinator is an explicit alternative with a code-sharing note. The two recipients retain independent
questions and code chips. At 840 dp and wider, the open chat measures a right-hand dock beside code,
keeping the same composer identity and the collapsed peek.

`ChatConversation` contains the shared transcript and composer composables used by the ordinary chat
and the code sheet. The peek uses the same watch, draft cache, draft sync and submission logic; the
transcript UI is composed only when open. The admission IDs and unsent file references are saved
above the navigation destinations, keyed by chat, so an uncertain submission is still retryable from
ordinary chat after leaving a code screen. Opening task-scoped chat attaches its task to the draft
without changing an unresolved admission's payload. The attachment is visible and removable.

The bar shows one status: a question needing the owner, then an error, working (with the current tool
when known), then an unread reply. It never opens automatically; a collapsed or typing sheet does
not mark a reply read. Tap or swipe up for a roughly 55% sheet, then swipe up or use the expand button
for full height. Swiping down lowers it. No horizontal swipe or dimming competes with code scroll.
With the IME visible, only the recipient/status header, field and attachments take space above the
keyboard. Back hides the keyboard, then closes the sheet before leaving the code screen. Task reviews
keep the two verdict buttons and add a Chat button to their footer, with a slim live status line only
when there is something to show. Quote, review comments, and private PR chat retain their existing
navigation and message formats. There are no new server or protocol requirements.

### Project deployment feeds (T125, stage 5 of T120)

Feature `task-deploys` adds optional `projects.configure.deployFeed`: an absolute trusted local
file path, or `null`/absent (default: no deployment observation). Omitted settings preserve it.
Only file feeds are supported. A settings-configured command would give the settings API remote
code execution; the harness never executes one, invokes deployment, or moves an integration ref.
Web Project settings → General → Delivery exposes an independently `task-deploys`-gated Deploy
status feed row: Off or File path. The absolute backend-local path saves on blur or Enter; server
validation failures stay inline beside the field. ProjectSummary carries only the configured path,
not feed health/last-attempt status, so the UI does not invent an observer-status line. Existing
task-activity clients display the canonical Now line; legacy clients get its existing mirror and at
most one milestone per attempt.
Android Project settings → Advanced shows Code delivery for repository projects when either `task-changes`
or `task-deploys` is offered. Each control is independently feature-gated: Integration branch offers Automatic (main or master),
Custom ref (bare branch names become `refs/heads/<name>`), and Off; Deploy status feed offers Off or
an absolute file path. Picks save immediately and text saves on blur/Done, matching neighbouring settings,
with per-field server errors inline. The summary currently carries no feed-health status, so none is invented.
Existing task-activity clients display the canonical Now line; legacy clients get its existing mirror and at most one milestone per attempt.

The JSON envelope is `{ version: 1, repository, projectId?, events: [...] }`. `repository` must
equal the project's canonical Git common-directory (including Git-backed jj); optional projectId
must match too. Each event is a **complete attempt snapshot**, not a target delta:
`{ attemptId, sequence, intendedCommit, expectedTargets, targets, observedAt, taskIds?, changeIds? }`.
Sequence is a positive, strictly increasing safe integer across the journal. Attempt IDs and target
names are bounded ASCII identifiers. Targets are keyed by exactly the expected set; each holds
`{ state, previousCommit?, servingCommit?, backendUnchanged?, message? }`. States:
queued/running/ok/failed/rolled_back/pending. Full object hashes are required. Attribution hints
never grant membership: ledger corrections/portable trailers and verified repository ranges do.

The reader accepts only regular files, reads at most 2 MiB plus a sentinel byte, and rejects
malformed/oversized documents before any projection. JSON parsing is bounded by that byte limit;
at most 4096 snapshots, 64 targets/snapshot, 2000 message characters and 2048 commits/range are
accepted. Git reads have 10-second timeouts/output bounds. Snapshot replacement must use an atomic
rename. A bounded retained journal can recover only the attempts it still contains, not evicted history.
The writer must not reuse sequences after trimming. Regressing feeds, changed attempt identity,
unknown objects and wrong scopes are rejected, not interpreted as success.

On open, then directory watch plus a 10-second fallback, consume the feed. Closed projects have
no watch/poll and remain lazy across restart. Unreadable/invalid feeds mark known deployment sources
unknown without manufacturing a failure or nudge; a valid reread restores the last projection even
when its sequence has not advanced. Disabling hides, but retains, that projection and cursor.
Private `task-deploys.json` persists sequence,
attempt membership/order, per-target last verified success and a replayable outbox. Freeze the
union of each target's last verified success → intended commit at attempt admission, using supplied
previousCommit when there is no observed success, or when retention has advanced the oldest feed
sequence past the cursor: pre-gap success cursors cannot override the retained attempt's own baseline.
An old cursor resumes at the first retained unseen snapshot without an error or sequence reset;
attempt/sequence dedupe survives repeated polls and restart. Missing baselines do **not** backfill all
history: bootstrap the journal once before relying on task fan-out. Attempts cannot change target
sets or intended commit. Verified unchanged means the intended revision is covered, while the older
serving commit remains visible. Rollback restores the serving baseline, not the attempted revision.
Offline/pending never means ok. A late older attempt may update its own history but not newer Now
or target success cursors. The newest attempt's failure or rollback also emits one urgent `deploy_problem`
alert per attempt. It links to an attributed task when there is one, or the project otherwise. Snapshots
of the same attempt use one dedupe key. Only an all-target success at or after that attempt resolves the
project's deploy alerts. Project and backend-wide deploy alerts do not resolve each other.

One board transaction fans each snapshot to every attributed task, including done/dropped/archived,
without reopening. A persistent per-feed sequence guard deduplicates outbox replay independently of
timeline retention. One existing milestone per task/attempt evolves in place, retaining its initial
time, attempted commit, per-target state/serving commit and messages. The board also saves the latest
admitted attempt's outcome independently of timeline retention. For older attempts it reads the grouped
fact by attempt identity. Unattributed attempts produce no task rows/facts.
No new pushes are sent: existing global `Notifier.deployProblem` behavior is unchanged.

Now precedence uses unresolved deploy failure first (retained through retries until those targets
verify ok), active deploy third, and delivery seventh. Text is age-free: “Deploy failed on 1 of 3
targets”, “Deploy queued for 5ed27fe”, “Deploying 5ed27fe · 2 of 3 targets ready”, “Live on all
backends” only for verified all-target success, otherwise “Live on 2 of 3 targets · 1 pending”.
Clients own the local since time. Landing says “landed · not deployed yet” only while a feed is
configured. Delivery expires after 24 hours as before. Attempt outcomes call `noteTaskFact` with
actor harness for Results/Next; starts/progress invalidate Next only. Closed tasks never nudge.

**Release checks and publication.** The root `bun run test:release` gate uses Bun's parallel file
runner (up to 12 processes, 15-second default timeout). Each run gets a clean environment and each
worker gets a private Vite dependency cache. A failed batch must have a complete, attributable failure
count before any retry can clear it. Each failed file gets one fresh serial run and appears in the
unstable list. Deploy runs this gate on the archived commit, then typechecks and uses the web check's
build directly. The watcher prioritizes a new commit over pending catch-up. After the web and host steps, remote jobs run concurrently, including optional SSH
probes. Each job keeps its own target settings, pending file, health checks and rollback. The parent
retains the lock, assigns journal sequence numbers and collects every exit status before reporting.

**Candidate promotion:** The local watcher polls `refs/kemiri/candidate` after handling direct main moves.
Under the same deploy lock, a fast-forward candidate goes through the full clean-archive checks, public scan
and Android gate. Android builds compile Kotlin in a single-use Gradle JVM. `gradle.properties` caps its heap at 4 GiB
for ordinary laptops, and a machine with more memory sets `KEMIRI_GRADLE_HEAP` (this host uses 10 GiB).
Concurrent checkouts share Gradle's disk caches but not compiler daemons.

**Android build portability.** `apps/android/scripts/build.sh` needs only JDK 21 and the Android SDK
(`JAVA_HOME`, `ANDROID_HOME`), or Nix: with neither it runs `nix develop` from the app's flake. Nothing in the tracked
scripts names a host path. `sdk-env.sh` also sources the first existing optional local file of `$KEMIRI_ANDROID_ENV`,
`$DEPLOY_CONFIG_DIR/android-build.env` and `~/.config/kemiri-android-build.env`; it may export `JAVA_HOME`,
`ANDROID_HOME`, `KEMIRI_ANDROID_CACHE` and `KEMIRI_GRADLE_HEAP`. This host keeps its already-realized Nix toolchain,
its `~/scratch/android-cache` cache folder and the 10 GiB heap there, so its builds and the deploy watcher's candidate
build are unchanged. The Gradle, Android and temp caches default to `${XDG_CACHE_HOME:-~/.cache}/kemiri-android`
(`KEMIRI_ANDROID_CACHE` moves them). The one-build-per-checkout lock uses `flock`, falls back to a `perl` flock where
the command is missing (macOS), and otherwise warns and builds without it. `verification/device.sh` reads the same
settings through `sdk-env.sh`.
Android compares against the last successful candidate held in watcher memory, never a
caller-supplied receipt. Only docs, the root README, web source/static, server source and deploy tests are
excluded. Shared web test fixtures count as Android inputs. Unknown paths or missing evidence run everything.
Submitting both refs atomically pre-approves the candidate: the same process promotes immediately after
checks pass, or reports check failure through the normal deploy status and journal without moving main.
Otherwise the process holds the build for up to 15 minutes for approval. A Git ref transaction consumes the candidate
and matching `refs/kemiri/approve` and advances main against its original value. Successful candidates start deploy
observation on promotion. No on-disk success file authorizes promotion. The ordinary verified marker still only
accelerates partial deployments. Direct main moves still run their existing post-move checks. This protects
against stale approvals and forged receipts, not arbitrary code running with the service account's privileges.
Before readiness the watcher stages the private optimized APK in a private deploy-state directory,
records its SHA-256, build commit, package, version code/name and verified v2 certificate SHA-256.
On an Android skip it hard-links the previous candidate's APK and preserves its build metadata after
checking the checksum. A missing APK requires a build. Only after the ref transaction does a rename
publish `phone/<promoted commit>`; five promotions are retained. The cache never authorizes a skip
on watcher startup. The explicit `deploy/phone-install.sh` snapshots only the current main entry,
checks its integrity and the installed and retained signers against a private pin, and rechecks main
before updating via adb. No device action runs in the watcher.
Each entry also keeps `committed-at` (commit time of the build commit, epoch seconds), and promotion writes
`phone/latest` (the newest promoted commit) by atomic rename. The watcher builds with `KEMIRI_BUILD_COMMIT` and
`KEMIRI_BUILD_TIME` so the app knows which commit it is. `phone_signer` reads the certificate from the
`V2 Signer:` lines that `apksigner` prints for an APK without a v1 signature, as well as `Signer #n`, and requires
every scheme to name one certificate.
See OPERATIONS for submission, cancellation, timing and phone installation.

#### Phone self-update (T684)

The private phone app updates itself from the backend it is paired with, with no cable. Nothing here runs in the
public or Play build.

**Backend.** `packages/server/src/phone-updates.ts`. A backend whose private server environment sets
`KEMIRI_PHONE_UPDATES_DIR` (the deploy's `phone/` directory) advertises the `phone-updates` feature and serves two
authenticated GET routes: `/phone-update` returns `{ offer: null | { schemaVersion: 1, commit, builtAt, packageName,
versionCode, versionName, size, sha256, signerSha256, path } }` for the entry named by `latest`, and
`/phone-update/<commit>/app.apk` returns that kept commit's APK with `Accept-Ranges` (one `Range`, `If-Range` on the
checksum ETag, 206/416) so a download resumes. Authentication is the same rule as attachments: any mode except `off`
requires a valid device access token, so an unpaired or signed-out device gets 401 and nothing is signed or public.
Origin and Host checks run first, and a commit in the path must be 40 to 64 lowercase hex digits and name an existing
directory. An entry is offered only if its `build`, `checksum` and `committed-at` files are complete and consistent,
the APK's SHA-256 equals the recorded checksum (hashed once per file version), and, when
`KEMIRI_PHONE_UPDATES_SIGNER_SHA256` is set, the recorded signer equals that pin. A damaged entry offers nothing.
Old apps ignore the feature and old backends do not advertise it, so each side degrades to "no updates".
Only the deploying host has the cache, so only its backend offers updates: copying the APK to every remote backend
would need a second trust path and storage for little gain. A phone paired with several backends asks each one that
advertises the feature and follows the newest offer.

**App.** `apps/android/app/src/selfUpdate/` is compiled into the debug and `privateOptimized` builds only, with its
`REQUEST_INSTALL_PACKAGES` permission and install receiver in those builds' manifests. The release build compiles
`src/publicRelease/` (an empty `AppUpdateSeam`) instead, and `checkReleaseNoSelfUpdate` (part of
`checkNeutralRelease`) fails if the release manifest or dex contains the permission, receiver or updater. Shared code
calls only `AppUpdateSeam`: start, visible, a notice, and a Settings → About group.
- *Order.* Every private build has one version code, so builds are ordered by `(versionCode, builtAt)`. `BuildConfig`
  carries the build commit and its commit time (0 and empty for an unstamped manual build, which counts as oldest).
- *Checks.* On start and resume, when a backend socket reconnects (a finished deploy restarts the backend, so this
  is the deploy event), and every 30 minutes while the process lives. A running app also follows a manual **Check now**.
- *Verification (`UpdateRules.kt`, JVM-tested).* The offer must be well formed and name only the backend's own APK path.
  The package must equal the installed one, the offer's signer must equal the installed app's single signing
  certificate, the version code may not go down, and an equal code needs a later `builtAt`. After download (resumed
  from a `.part` file) the size and SHA-256 must match, and `getPackageArchiveInfo` must report the same package,
  the offered version code and the installed signer set. The same check runs again on the stored file just before
  installation. Any failure deletes the file and installs nothing. Android checks the signature a third time.
- *Install.* A `PackageInstaller` full-install session with the app's package name, the exact size and
  `USER_ACTION_NOT_REQUIRED`. The result arrives at a non-exported receiver. Android allows a silent update only when
  this app is the installer of record and the app was not updated recently, so a first update, or one soon after a
  cable install, returns `STATUS_PENDING_USER_ACTION`. The app then shows Android's own confirmation at once if the
  person asked for it, or a quiet "Kemiri update ready" notification and a "Confirm" button in the banner and row.
- *Not interrupting.* Automatic installs wait until the app has been out of sight for 20 seconds, because replacing
  the package restarts it. Downloads may run while it is open. The in-app banner takes no focus.
- *Permission.* Without "Install unknown apps" the update stops at "needs your permission" and a banner button opens a
  plain explanation, then Android's page for this app. Returning resumes the update.
- *Notices.* The build that was just installed shows "Updated to <version> · <commit>" once; the banner "Update
  ready" says when it will install. Settings → About → App updates has the automatic switch (on for
  `privateOptimized`, off for debug builds so a cable-installed developer build is not replaced), a status chip,
  **Check now** and **Install now**.
- *Recovery.* `deploy/phone-install.sh` and the manual build instructions are unchanged. To keep a cable-installed
  build, turn automatic installs off, or stamp it with a later `KEMIRI_BUILD_TIME`.

**This repository's observer instance:** `deploy/deploy.sh` sources `deploy/journal.sh` after
resolving the commit/holding the existing deploy lock. Disposable background observers close that
lock descriptor immediately; they read local/remote status only, then use a **separate** journal
lock (1-second acquisition, 3-second outer timeout) and atomic rename to write
`<deploy state directory>/deploy-journal.json`. The private deploy state directory remains selected
by `DEPLOY_STATE_DIR`/XDG state configuration. The owner sets this project's deployFeed to that
absolute path using projects.configure; no actual machine path belongs in committed config.
Starts, target outcomes, catch-up and unchanged verification become snapshots. Catch-up resumes
the latest matching intended commit's attempt. Reads of remote status are background-only with
a 2-second timeout, preserving rollback/serving details without adding waits to deployment.
Time-based monotonic journal sequences leave room for per-attempt events; concurrent writer arrival
is sorted and deduplicated. The existing per-backend deploy-status.json contract is untouched.

Observation is deliberately failure-tolerant: no waits/traps, no deployment decision or health-check
changes, no journal error propagated into deployment's exit status. Missing tooling, contention,
unreadable status or invalid output loses observation, never a deployment. The writer automatically
retains the newest **200 attempts or 1 MiB**, whichever fits fewer, with at most 4096 snapshots.
Each atomic replacement trims whole oldest attempts and their replay inputs/sequence reservations.
Frozen start baselines, stable attempt IDs/order, verified target checkpoints and a sequence high-water
mark survive trimming; even clock regression cannot reuse sequence intervals. A single unusually noisy
attempt compacts to its latest full snapshot instead of filling the file. No operator archival or feed
path changes are needed. Projects closed beyond retention resume from what remains without inventing
the evicted outcomes. The initial host baseline is
seeded from the existing local ok deploy status (including unchanged verification), falling back to
its serving release; targets with no prior verified journal baseline remain unattributed for that
initial attempt. Non-Git-backed jj deployment attribution remains deferred.

### Clarifying board questions (T237 / D92, stage 1)

Feature `question-clarify` adds exchanges under the existing question, not a chat jump or a
new question for the same decision. Web/Android interaction is staged separately (T238/T239).
Old questions and old apps keep working: all new fields are optional; absent `waitingOn`
means the owner. Stored status remains `open | answered | withdrawn`.

Protocol on `BoardQuestion`:
- `waitingOn?: "user" | "agent"`. Applies to open cards only. Agent-waiting cards stay on
  the board but leave project/sidebar Needs you, thread open-question counts and mascot cues.
- `exchanges?: { author: BoardWriter, text: string, at: ISO string,
  previousWording?: { revision: number, text: string, options: string[] },
  previousAnswer?: { text: string, at: ISO string } }[]`, oldest first. User exchanges use
  the user writer; replies identify the coordinator thread. A revision stores the earlier
  wording/options on its reply; reopening retains the original answer there too.
- `noReplyYet?: boolean`: returned to the owner without a reply. `reopened?: boolean`:
  the one permitted reopening has been used. `mcpApproval?: boolean`: no Ask back/reopen, and only the owner
  can answer it (one of its listed options, including “Always allow this tool”); an agent's `resolve_question`
  can only withdraw it.
  Legacy MCP cards are recognized by their fixed approval envelope during normalization.

`board.question.clarify { projectId, questionId, expectedRevision, text }` returns
`{ question }` with the usual request type/id. It appends a user exchange, bumps revision,
keeps status open and sets `waitingOn: "agent"`. Questions and warnings are allowed;
MCP tool approvals are refused (`bad_request`) without settling or changing their policy.
No push is sent. The input routes exactly like an answer: steer the asking conversation,
revive a finished thread, use main if the asking thread no longer exists. The stable prompt
explains the `[board] The user asked back on Qn (rN): ...` message.

Coordinator board actions `reply_question` and `reopen_question` require `id`,
`expectedRevision`, `text` (the reply), optional `revisedText` and `revisedOptions` (including
an empty list). Reply appends the exchange, optionally revises the question/options, bumps
revision, and sets `waitingOn: "user"`. Reopen does the same to an answered question once,
when the agent judges its answer was really a question; withdrawn questions and approvals
cannot reopen. Warnings still have no options. The owner may answer at any point with the
current revision: that settles the card, clears the waiting/reminder state and tells the
asking agent as today. Stale replies/answers conflict, so a late reply cannot undo an answer.
Any number of ask/reply rounds is allowed; reply may also clarify after the no-reply fallback.

No timer. The turn-end hook considers only clarification/revision messages actually placed
in that run, never an earlier round or an unrelated run. If no reply/settlement was recorded,
one durable, request-keyed follow-up reminds the agent. Ending that turn without replying
returns the card to Needs you with `noReplyYet: true`; a failed run does this immediately.
Retrying Ask back clears that mark and starts a new round. `thread_finish` remains refused
while any of that thread's questions is open, regardless of who it waits on.

Reply/reopen uses the existing `board_question` setting and the same replacement tag for
that question, with a revision-specific dedup key and title `Reply on Qn · Project`. No-reply
fallback also uses that setting, with `No reply yet on Qn`. Replies preview the explanation.
Ask/reply count a quiet clarification fact, not an answer: neither invalidates Results/Next.
An answer/withdrawal still invalidates Next under the existing dependency/actor rules;
reopening does not erase a stale mark already produced by the earlier answer. The timeline
shows asked-back, clarified and revised rows; `show_task`, board lists and compaction retain
the exchanges and earlier wording. Task state adds D86 rule 3b below; activity uses the
existing `working` kind with the canonical “<agent> is clarifying Qn” sentence, avoiding a
second activity-kind contract. The web's status adapter maps this new kind to in_progress;
its distinct label and Ask back UI are described in stage 2 below. Generated Android DTOs and request
overloads include the same fields and action, with no Android UI change in stage 1.

### Clarifying board questions on web (T238 / D92, stage 2)

Every web question surface uses `BoardQuestionCard`: task sheet, list/board question
sections, main/background chat pins, the job's question line and the expanded reader. After the explicit
`question-clarify` hello capability, `ProjectBoard.clarify` sends the revision-checked request
through the client's public request API (stage 1 has no convenience method). Conflicts
refresh the board; errors and drafts stay on the card. Late request responses cannot replace
a newer pushed question revision.

Ask back sits next to Send (or Acknowledge for warnings); MCP approvals never offer it.
Trailing `?` highlights Ask back and makes Ctrl/Cmd+Enter ask rather than answer, without
a confirmation dialog. Send and option chips remain deliberate final answers. A typed draft
remembers the revision it began on: a live revision cannot silently turn it into an answer
to new wording. A conflict keeps the draft and requires another deliberate send.

Exchanges appear under the current question with writer and time (the reader is labelled
You, matching other writer labels). More than two fold into
Earlier (N). Revised opens earlier wording/options and any retained answer from reopening.
Inline and expanded reader share the same draft, thread and actions; asking keeps the reader
open. Agent-waiting cards stay quiet and answerable, labelled Waiting for the agent.
No reply yet offers Ask again, resending the last clarification at the current revision.
No local timer is involved.

Clarifying has its own task label across list, board, sheet and graph, using in-progress
colour. Agent-waiting questions do not count toward Needs you, graph attention or the
mascot's waiting cue; question sections retain them with neutral waiting labels.
Light/dark tokens, wrapping controls, keyboard shortcuts, labelled actions, native history
disclosures and a scrollable expanded reader also apply at phone width.

### Android clarifying questions (T239 / D92, stage 3)

Android uses the shared `QuestionCard` / `QuestionAnswerForm` in task sheets, loose
Needs-you cards, board panels and chat question widgets, including the full reader.
Negotiated `question-clarify` enables Ask back beside Send answer (or Acknowledge on
warnings); MCP approvals and read-only cards never expose it. Trailing `?` makes Ask
back the filled primary action without confirmation. Answer chips still answer directly.

`ProjectBoard.clarify` sends the question ID and expected revision, updates the shared
board from the response without replacing a newer pushed revision, and reloads conflicts.
The card keeps the unsent draft on conflict/failure and clears it only on success; inline
and expanded forms share that draft and the in-flight guard.

`QuestionExchanges` renders author/time (the reader is labelled You) and the latest two
exchanges; Earlier unfolds the rest. Revised and Earlier share a compact wrapping action
row. Revised exposes prior wording/options and stays visible even when a later exchange
has no revision. Reopened answers remain available in history. Agent-waiting
cards keep their place and answer controls, with muted borders and “Waiting for the
agent”; “No reply yet” offers Ask again, reusing the last ask when the draft is empty.
New actions/choices have 48dp targets and question-specific accessibility labels, using
the existing light/dark theme tokens.

Attention counts, legacy waiting adapters, mascot cues and graph question reasons exclude
agent-waiting questions; loose cards remain in a separate quiet group. Task sheets and
job chats retain all open questions. The shared task-state label/tone and graph mapping
render `in_progress/clarifying` as Clarifying. Reply and fallback notifications already
use the existing `board_question` route, replacement tag and destination; Android needs
no new notification kind. The isolated synthetic walkthrough backend is
`apps/android/verification/clarifying-questions-demo.ts`.

### Task states (T208 / D86)

Stage 1 (T209) adds server rules and optional protocol fields. Stage 2 (T210) uses the derived
state throughout web list, board, sheet and graph; missing capability or field retains the old display.
The web board reads the backend's current `hello` capabilities before its first `board.get`,
including when it opens after the connection is ready, and refreshes them on reconnect.
The seven stored statuses stay. Feature `task-state` advertises optional `BoardTask.state`:
`{ group, kind, since: ISO string, refs: string[] }`. This is derived at emission, never
stored on a task. Groups are `needs_you`, `in_progress`, `waiting`, `todo`, `closed`.
First match wins, using the same blocking-question, run and deployment facts as activity:

1. Stored done/dropped → closed/done|dropped, even with lingering failures or work.
2. Activity failure (deployment or worker/thread), or stored blocked with a reason or
   without any open task blocker → needs_you/failed. Bare blocked with open blockers uses rule 7.
3. Open blocking question waiting on the owner → needs_you/answer_needed. Questions default blocking, warnings
   nonblocking; `blocksWork` overrides either. Refs are question IDs.
4. Live linked worker/thread/coordinator or deployment, here or on a required descendant →
   in_progress/working. `state.liveWorkSince` carries the earliest live work time independently of
   the attention kind. Descendant work propagates bottom-up, including through a part with an open
   question or failure. Working refs name the live runs or direct parts. Closed tasks, unknown
   sources and idle grace do not contribute live work. A question waiting for the agent stays
   `clarifying` beside live work; live work never replaces a blocking owner question.
5. Non-empty Your steps with no live work → needs_you/steps_needed. Work hides, but never clears,
   these steps and the old review actions. The wire uses `steps_needed` only if both hello feature
   lists include `task-steps`; otherwise the state and part-kind array use `review` instead.
6. Open question/warning waiting on the agent → in_progress/clarifying, refs question IDs.
7. Open task blocker (neither done nor dropped) → waiting/blocked_by_task, refs blocker IDs.
8. Stored review → needs_you/review. Stored waiting → waiting/waiting_outside.
9. Stored in_progress without live work → in_progress/working only during the 15 minutes after
   a run ended. The row says when that run ended; it does not show a running indicator. A task with
   no recent run is in_progress/paused, in the list and on the page. Neither rewrites the stored status.
10. Stored todo → todo/todo.

**Request attention (T457 / D135).** The server finds a part's request by following `parent` to the root,
including through archived ancestors. Missing parents and cycles have no root. An open request takes the highest
need from itself or its descendants: failure, blocking question or warning, Your steps, nonblocking question or
warning, then request review. Request-wide live work suppresses lifted steps and passive review, not questions,
warnings or failures. A review on a part does not rise. Equal needs prefer the request, then the oldest
need; parts retain their own states. A lifted need keeps the request’s independent live work time. Closed
requests keep their closed state. With `request-attention` in both hello feature lists, a part and its questions
carry optional `requestId`, and a request state raised by a part
has `fromPartId` and `fromPartTitle`. Only the projection changes; questions stay on the original task and no
board document changes shape. `show_task` on a part names its request. Older clients keep their previous task
rows and states while receiving request-level sidebar summaries and the quieter notice rules.

**Later (T517, server stage).** Later puts aside a whole request, including its required parts and ordinary new
asks, or one taskless question. Failures and warnings already on the request may be put aside only until the
next local work-day start. A new warning or failed source still appears and alerts without bringing old asks back.
Run approvals, sign-in and project mutes are unchanged. Only the authenticated owner can write Later via
`board.later.set`: `{ target: { taskId } | { questionId }, expectedRevision, until, whenLast?, workDay? }`.
Use an ISO instant, `null` to bring it back now, or `null` with `whenLast: true` for a request that should return
when no work on it or its parts is live, with a 30-day fallback. The reply returns `{ revision, later }`.
The server caps every delay at 30 days. For a warning or failure it validates the next local morning using the
existing per-device setting (`workDay: { start, timeZone }`, default 08:00 UTC when absent), including DST.

The optional durable `later` record has `{ until, since, times, by: "user", whenLast? }`. Read normalization
removes invalid records and records no longer on a root or open taskless question. Status, age, blocking and
live work are independent. On capable boards `state.group: "later"` keeps the underlying `kind` and the return
record; open covered questions carry `postponed: true`. Parts no longer contribute postponed needs to progress
counts. Project attention exposes `laterItems` and `nextLaterAt`, and the other attention counts omit Later.
Board, thread, project and coordinator overview summaries retain their former attention on clients that do not advertise
`attention-later` in hello. Those clients do not receive Later data or the new notification kind.

**Later on web (T518).** The web client advertises `attention-later` and only offers writes on a backend that
advertises it. The Needs you summary, project/coordinator rows, Tasks rows, task page and question cards share
one clock picker. Summary rows read a board only when the picker opens and ask for a specific request or
question when several match. The picker sends the device's work-day start and IANA time zone. Tomorrow and
next Monday use that start, tonight uses 18:00 local, and custom dates use local date and time. The server is
still authoritative on limits, eligibility and revision conflicts. Undo uses the revision from the write reply.

The home card links to Later in the project's Tasks panel. The list folds Later after Waiting; the board gives
it a separate fold, outside the draggable columns. Both show the return time, any dependent tasks and covered
questions with their usual answer forms. Bring back clears the same root or taskless-question record. Active
attention excludes projected postponed questions, while a new warning or failure can still appear separately.
Tab title and rail counts use the server's active summaries; alert settlement clears pop-ups
and leaves resolved rows in history without counting them as unread. Return notices remain quiet inbox updates
but can raise the tab news dot.

**Later on Android (T519).** Android advertises `attention-later` and keeps the previous screens with older
backends. Swipe a Needs you row left or long-press it to open the Later sheet; the task page and question cards
also offer Later explicitly. An attached question always targets its root request. The date picker and quick
choices send the local work-day start and zone, hide past choices, and stay within the server's limits. Urgent
items offer only the short choices. Undo uses the revision from the write, so it cannot unwind a newer change.

Tasks folds Later after Waiting. Rows show the underlying need, when it returns, and the required parts waiting
on postponed answers. Bring back clears the record; answering in the list or task page still works while it is
postponed. The drawer has a muted Later link per project. Counts, chat pins, Needs you sections and graph
attention ignore postponed questions. Android shows `later_back` silently in the existing Quiet updates channel
and opens Tasks when tapped. Alert settlement removes the original Android cards and their launcher dot if no
other notification remains.

**Later shortcuts (T520).** The same quiet clock stays on open question cards in web and Android. Android's single
in-app notification pop-up and detailed system cards offer Later for questions, steps and reviews. One tap chooses
local tomorrow morning. Warnings may use Later but not shade answers. Failures and warnings still have the server's
next-morning limit. Browser system notifications still open the app without changing the board.

Failure refs name deployment/failed source IDs; working refs name live sources. Fallback
states use the stored status start, waiting record or settlement timestamp. The coordinator
board tool shows stored status alongside live work and attention, e.g. `[in_progress · paused]` or
`[review · working · answer_needed]`.
The activity line remains available for extra detail, independent of this grouping contract.
**Status details (T493).** Both peers advertise `task-status-details` to send `state.runningWork`,
`state.checkingFeedbackId` and note references on question exchanges, plus derived state on new snapshots
and Artifacts task facts. `runningWork` carries a run or deploy sentence independent of the main state.
It follows required parts just like `liveWorkSince`, even when a part or request needs an answer.
Web shows a second working chip and a row line beside the main need and shows Live whenever work runs.
The reference preview, related tasks, snapshots, Artifacts and task editor read the same derived state.
The edit form and status menu still change the stored status, not the derived state. Old snapshots keep
what they recorded; they do not reconstruct a past state from present work facts.
A shared delivery/pause expiry timer republishes at the boundary; no polling writes or
per-second writes. One `[board]` follow-up nudges the owning coordinator (else main):
“T12 is in progress but nothing has run on it for 15 minutes.” It suggests moving a finished request
into review or marking a checked part done. Otherwise it suggests continuing the work or asking the owner.
The durable outbox and episode-derived request ID deduplicate crash replay. The admitted/nudged episode survives
restart; overdue pauses nudge once. The nudge still waits 15 minutes from the later of status start and
last run end. Editing prose does not start a new episode. A request with live required parts, including
nested parts, is not paused and receives no pause nudge. Delivery revalidates and consumes the outbox
against that same derived board in the transaction that admits the message.
Inherited work does not reset the parent's own quiet clock or nudge episode: when it ends,
its own quiet clock applies again. `BoardService.checkPaused()` supports injected clocks.

**Android (T211, stage 3).** List and board use the five derived groups when advertised;
missing capability/field retains the legacy display. Needs you sorts Failed, Answer needed,
Ready for review, oldest within each kind; the list shows Working before Paused, while the
board's In progress and Waiting sort oldest first. To do retains priority and Closed newest first.
Family nesting follows the parent across derived groups (T246), with one full row per task in Needs you and a direct-parts progress disclosure.
Rows, header status, toolbar/sidebar counts and Connected work use the derived state; Paused
has a quiet distinct tone and task blockers belong to Waiting. Graph mapping stays Android-only.
With `task-status-details` (T494), the full-screen task route keeps the derived status chip first,
adds a Working chip when another state wins, and uses `runningWork` for Live even without a trail.
List and board rows and the request's Parts list show running work beside the primary state.
A question returned by the latest note moves out of Needs you; its task page shows Question being
checked and the note from the question exchange. Ordinary ask-backs keep their previous section.
Related links, previews, artifact folders and new snapshots use the derived status where supplied.
The edit form separates Current status from Set status: saving still writes the stored status.
Without the capability, the page and editor keep their earlier presentation.

**One state sentence per row/card (T214, web and Android; T245 / D94).** The compact activity line carries
state. List rows have one leading theme-coloured glyph: warning triangle for Failed, question
for Answer needed (also Clarifying, in its active tone), eye for Ready for review, pulsing dot for Working, pause for Paused,
lock for task blockers, clock for outside waits, empty circle for Not started, check for Done
and ban for Dropped. Colour is never the only distinction. The activity sentence has no second
state dot or separate kind label. List titles are semibold. Web keeps the ID chip on the right;
Android puts the ID and refs on the activity line for list rows and Board cards (T499).
The server emits optional `state.sentence` (a typed activity) for both clients. Its text names
the first blocking question or task (plus “and N more”), says “Not started” (including a
found-while follow-up and its source status), “Ready for review”, “Failed: reason”, or an
outside wait without repeating “Waiting for”. Working names the actor and reported phase;
without a phase it says “name is working”, never the task title again. Question and blocker
sentences omit ages. Others use `ageFormat: duration`: “12 min”, “3 h”, “2 d”, not “ago” or
a calendar date. Paused uses the last quiet time and server `agePrefix` to say “Paused ·
nothing has run on it for 3 h”, not time since the pause threshold. The shared local minute
clock ticks these lengths without server reads; exact times remain in tooltips/task sheets.
Board cards consume the same sentence and age format. All fields are optional: old backends
retain the T214 fallback below, and old clients ignore the new sentence.
Keep the canonical activity sentence when its typed kind conveys the state: failure, question,
review, working/deploy, blocked, waiting, done or dropped. Otherwise use the derived kind label
and its since clock (including Paused instead of Idle, and Working during a short idle gap).
Failed retains a stored failure reason; blocker/waiting fallbacks name the tasks or outside wait.
To do has no activity age. Done and Dropped stay explicit under Closed. Search snippets and
relation controls remain separate context, not a replacement for state. Board cards omit the
additional textual Waits for fact when the state sentence already names task blockers; relation
links still work. Leading glyphs align to the title's first line; wrapped sentences add no indicator. Legacy backends
retain their existing activity/status display. Header status and group/count summaries do not
change; the task sheet still offers the full activity details.
**Parent parts (T244 / D94 stage 1).** Feature `task-part-states` advertises optional
`BoardTask.subtaskStates`, an array of direct parts' derived state kinds in task order,
excluding dropped (including archived done parts), next to the existing `subtaskCount`.
It is derived, never persisted as a new task fact. The done/total count and array cover the
same parts. Old clients ignore it; new clients without the capability or field keep the ring.
A parent's activity/state sentence is “N of M parts done”, appending nonzero “· K working”
and “· K needs you” counts (failed/answer_needed/steps_needed/review). The close rule in D135 changes who can
close a part but not this display contract; owners can still reopen a part. Its own Needs you or Waiting
sentence takes precedence; closed parents retain Done/Dropped. List metadata renders the
summary once inside the fold disclosure instead of repeating it as an activity line.
Ages share the existing local minute clock, with no additional reads. Board moves offer To do,
In progress (start now, including resuming Paused), Done and Dropped; Waiting needs its note form.
The shared save path asks about open direct parts for sheet/editor/board closures, also after an
`open_parts` response: Close them too / Keep as follow-ups / Cancel. Native Back cancels; choices
send `openParts`, with revision checks and 48dp native dialog actions.

**Required direct parts.** An agent can move a request to review or waiting only when every direct part is
`done`, `dropped` or `waiting`. A part still in review is unfinished for this check. An agent cannot add an
open part under a review/waiting/done/dropped parent. Add work needed to finish the request as a part even if
unplanned. Separate follow-up work uses `foundWhile`. Fix work the owner sends back on the same request.
Starting a part pulls a todo parent into in_progress, level by level. Closing a part does not reopen its
parent. Reopening a part pulls a review/waiting parent back to in_progress. Under a closed parent, a reopened
part becomes a follow-up instead. A part already waiting under a checked parent keeps its link until it resumes.
Repairs are harness moves with timeline snapshots. Owner writes that would leave a review/waiting parent ahead
of todo/in_progress/blocked parts are repaired back to in_progress too.

**Coordinator closes (T456 / D135).** The board tool marks a part done only if it has Results (text or typed
blocks), no failed check, no open question or warning, and no running worker. It lists each unmet condition.
An agent's attempt to send a part to review applies the same rules and explains that the part was marked done
instead. Only the owner can mark a request done or dropped. For a part, both `drop_task` and `update_task`
with status dropped accept `reason`. A nonblank reason is required. It is stored in `partDropReasons` on
`BoardDoc` by task ID while the part is dropped, and kept in its status history. The snapshot keeps the
coordinator as writer. Older apps read these as ordinary closes.

**Request digest (T458 / D135).** When both server and client advertise `request-digest`, a root task with
parts carries optional `partsDigest` in board views and task replies. Rows are in depth-first board order
with `parentId` for nesting. Dropped and archived parts stay in the checklist. The progress totals follow the
parts bar: direct parts only, excluding drops from the denominator. The board computes the digest from its
current state, with no per-part history, catalogue or other storage read on a board update. The existing close
clock supplies the date. An optional close-actor record on the same board document distinguishes owner,
coordinator and harness closes even after edits. Old boards use the then-current author only if the edit and
close timestamps agree. The document version and report contents do not change.

Task Changes and Delivery use the same live commit attribution ledger and gather commits from the request
and its nested parts. Changes tags each contributing commit with `partIds`; Delivery groups hashes in
`partCommits`. Shared hashes count once in request totals. Combined diffs still require one first-parent
chain. Deployment still describes the request's own observed attempt, never inferred from a part's commit.
Without the feature, the board, task artifacts, Changes and Delivery keep their prior shape and scope.

**Close choice.** User `board.task.save` has optional `openParts: "close" | "follow_up"`.
Closing a parent with any open direct part (including review/waiting) without it returns
error code `open_parts`, with `data: { taskId, parts: task IDs[] }`. Old clients display the
message. Web asks before any owner close, including card moves and drags: “Close them too”,
“Keep as follow-ups”, or “Cancel”. A stale `open_parts` refusal opens the same question after
refreshing the board. Escape cancels, focus returns, and closes with a parts choice have no Undo.
`close` applies the same done/dropped status to open parts recursively. `follow_up` detaches
only open direct parts, setting foundWhile to the parent; an existing different foundWhile
is preserved and related links the parent instead. Every link/move is recorded in history.
The coalesced `[board]` notice names closed parts and workers still running on them, so the
coordinator can stop them or explain why not. This owner choice is unchanged by coordinator part closes.

**Blockers.** Both done and dropped resolve a blocker and trigger `noticeUnblocked` once.
Agents cannot move to in_progress/review with an open blocker, unless that same write removes
it. Adding an open blocker while in_progress/review/waiting requires moving to todo in the
same call. Worker spawn/thread start perform the same check inside their transaction, before
persisting a worker/thread or moving the task. Agent blocked requires blockedReason; harness
failure moves already supply one. User start-now/review overrides turn open blockers into
symmetric related links and explain this in the `[board]` notice; resolved blockers stay.

Refusal templates (IDs/statuses and the list of direct parts vary; code is `bad_request`
except for the close-choice error):

- `T5 can't go to review: its parts T6 (to do) and T7 (in progress) are not finished. Finish them first. If one is a follow-up rather than a part of T5, make it one: update_task id=T6 parent=null foundWhile=T5.`
- `T6 can't become an open part of T5 (in review). Use foundWhile=T5 for follow-up work, or move T5 back to in_progress first.` For a done/dropped parent the last alternative is omitted.
- `T5 has 2 open parts (T6 to do, T7 in review). Choose: close them too, or keep them as follow-ups.` (`open_parts`)
- `T8 is blocked by T7 (in progress). Wait for T7 to close, or if T8 no longer needs it, remove the blocker in the same call: update_task id=T8 status=in_progress blockedBy=[]`
- `T8 can't add an open blocker while in progress. Move it to todo in the same call: update_task id=T8 status=todo blockedBy=[T7].`
- `Status blocked is for a failure or being stuck; give blockedReason. To wait for another task, keep status todo and set blockedBy.`

**One-time migration.** On board open, a durable `taskStateMigrated` marker guards a lossless
transaction over all tasks, including archived ones. Open parts of done/dropped parents,
and todo/in_progress/blocked parts of review/waiting parents, become follow-ups (or related
when another origin is occupied). Waiting descendants of a done part keep their links. A todo parent with a part in in_progress/review/waiting/done
moves to in_progress, climbing level by level. Open blockers on review/waiting tasks become
related links. Touched tasks get link events/status snapshots and a server log summarizes
the migration. Nothing is deleted, no title/description/report is rewritten, and questions
and decisions stay intact. Reopening the board does not repeat it.

The separate `partsReviewMigrated` marker guards the D135 upgrade. The harness marks parts in `review` as
`done` in the same transaction as their status history and the marker. History says the request is reviewed
instead. This step leaves other statuses, links and reports alone, including requests already in review.
If an older release loses the marker, a previously upgraded part is already done and gets no second snapshot.

### Waiting tasks (D29, T42)

- `waiting` means the work is finished but something outside the user's control, named by the user, remains
  (a review, release or reply). It is distinct from blocked work. The user or coordinator supplies a required short
  `waitingFor` note and optional ISO `waitUntil`; the task stores optional `waiting: { note, since, until?, by }`.
  Leaving waiting clears this record; status snapshots and the timeline retain it.
- Dated waits return to review on the server, including overdue waits after restart. A coordinator's dated wait
  on a part returns it to in progress instead. The server persists pending returns and sends the owning coordinator
  a deduplicated `[board]` follow-up. Only a request returning to review sends `task_review` through Notifier
  (with its 15-second hold). Undated waits do not wake up.
- The same timer clears due Later records and admits one `later_back` notice per project for each return batch.
  A durable batch can resume after restart, with a stable dedupe key and a persisted deadline for closed projects.
  If a dated wait ends within Later, its status still changes, but the ordinary review notice and coordinator
  wake are skipped. A manual bring-back or a resolved ask does not send a return notice.
- Lists place a collapsed `Waiting · N` group immediately after Review; rows show the note, elapsed waiting time
  and optional return date. The kanban has a Waiting column after Review, including the legacy board panel.
- The task header metadata includes “Waiting for … · since … · back on …” (T62; previously the Dashboard summary). Its header replaces Done/Drop/Reopen
  actions with a compact bordered status button: colour dot, status name and a chevron that rotates when open.
  It is the header's only status display. Web has hover/pressed surfaces, a keyboard focus ring and “Change status”
  tooltip; Android uses an outlined button with native pressed feedback and an accent focus border. Disabled/read-only
  states show a plain chip without a chevron. With `task-state`, the button names/colours the derived kind
  (Paused, Answer needed, Blocked by T7); the menu still writes stored statuses. The menu stays unchanged: To do, In progress, Blocked, Ready for review,
  Waiting, Done, Dropped, with colour dots and short hints. Waiting opens a required note and optional date form,
  quick date picks and Save/Cancel.
  Saves use the existing revision-checked user path. Web is keyboard accessible; Android uses a native menu.
- Feature `task-waiting` is appended to feature lists. New fields remain optional; old boards require no migration.
  Android protocol models are regenerated, not edited by hand.
- **Compatibility finding.** Android already decodes statuses as `String` with `ignoreUnknownKeys`: the unmodified main
  APK keeps waiting tasks visible in the default Tasks list and kanban, falling back to To do rather than crashing.
  Its legacy board panel has a fixed status list; new clients include Waiting and preserve future unknown statuses
  there as To do. Old web clients also decode JSON without enum rejection, but their old kanban can omit unknown
  statuses until refreshed; the new web falls back to To do. No wire downgrade or enum migration is needed.
- **Work-day start (T48).** General settings → Appearance → Waiting tasks has “Work day starts at”, default
  **08:00**, stored per device (web localStorage `aiki.work-day-start.v1`; Android DeviceSettings/DataStore).
  General preferences are not backend-synced; drafts have their own separate sync path. The device's current local
  zone interprets this wall time. Tomorrow, In 3 days and Next week retain **+1 / +3 / +7 calendar days**, not Monday.
  Quick picks and the date picker resolve to an exact UTC ISO timestamp on the client before saving. Past choices
  advance by calendar days until future; DST gaps shift forward and overlaps choose the earlier instant on both clients.
  The Waiting form previews “Back on …, HH:mm”; summaries and rows include local return date and time. Editing only
  the note preserves an existing exact deadline; changing the preference does not reschedule saved tasks.
- **Implementation details.** Dates are normalized to UTC ISO timestamps. The coordinator board tool has no user zone:
  its date-only `waitUntil` deliberately remains midnight UTC; a full timestamp preserves its instant.
  Editing a waiting note retains `since`; an unrelated save preserves its author and date. Saving the waiting form
  with no date removes a previous deadline. Repeated waiting edits save their own history snapshot and timeline
  detail. Undoing a kanban move out of Waiting restores its note and date through the normal save path.

### Automatic task activity (T122, stage 2 of T120)

`task-activity` advertises optional `task.activity`: `{ kind, text, since, refs, actor?, count? }`.
`text` is canonical, plain, and has no age or clock time. `since` is an ISO state/phase start,
not a heartbeat. Clients render elapsed time locally; waiting/review/done/dropped may say
“since” with a local time/date. Search text, not a rendered age. `refs` names Q/F/task/run/change
sources. `actor` is `{ id, kind, name, threadId, conversationId, runId }`; kind is worker,
coordinator or thread. IDs include thread, conversation and run: worker names are reusable.
`count` is the question count, live worker count or landed change count, depending on kind.
Missing flag or activity retains the old-backend display; never infer activity from old prose.
The web Report Now row renders canonical activity text with a quiet local age and a small kind dot:
failure is error-toned, questions/waits/feedback need attention, active work/deploys pulse gently,
review uses its review tone, and idle/closure are muted. The pulse respects reduced motion. List and
board gists share that line; graph task selection opens the same sheet (the bubble graph itself has
no report gist). One shared minute timer updates only activity-line components, never board state or
search indexes. Unknown/not-started omit an age; state/delivery text already containing “since” does
not get a duplicate suffix. Search indexes canonical activity text only. An explicit hello capability
and the optional field are both required; missing either preserves the existing prose UI.
Android displays this read-only line in the existing Report Now row, list rows, board cards and
Graph's report detail. A small kind-coloured dot distinguishes failure (error), questions/waits
(attention), work (active), review, and quiet states. List rows and board cards keep the age inline
with the canonical text in one naturally wrapping Text, with a muted age span; report details
retain the age below. Ages share one locally ticking minute clock and are included in TalkBack's description. Text already
containing “since” does not receive another age. Search indexes canonical text, never rendered
ages. Both the `task-activity` feature and the optional field are required; otherwise Android keeps
its existing report rendering. Historical report snapshots are unchanged.

A pure project-local reducer reads durable source records and board facts, first match wins:
1. Unresolved deploy failure, then worker/thread failure.
2. Blocking open question; questions default blocking, warnings nonblocking. `blocksWork`
   can override that. “Waiting for your answer to Q131 and 1 more · 2 workers still running”.
3. Attributed deploy in progress from an opt-in project deployment feed.
4. Live task-focused worker/coordinator/thread. Latest phase/state start wins; ties sort by
   actor ID. “fern is working on Card view” or “fern is testing the card view · +1 worker”.
5. Unhandled (open, not handling) feedback: “Feedback F8 is waiting for the coordinator”.
6. Unresolved task blockers, then blocked/waiting/review state. “Blocked by T42”,
   “Waiting for external review”, “Ready for your review”. The time is separate in `since`.
7. Latest attributed delivery for 24 hours unless newer work supersedes it. Without a feed:
   “3 changes landed on main”; configured feeds add “not deployed yet” or verified live/pending outcomes.
   Ref removals/reverts without a new landing clear that delivery fallback. One expiry timer
   republishes a changed view, without a storage write; there are no per-second writes.
8. Done/Dropped (settledAt), Not started (creation), or Idle (last linked run ended, else creation).
   An unreachable source gives “Status unknown” rather than an unsupported work claim.

Closed tasks ignore lingering work/focus, but retain failures and delivery. Retry of a source's
conversation clears its earlier failure; reusing its name in another conversation does not.
An optional warning `activitySourceId` links acknowledgement to exactly one failed source.
Answering/withdrawing a question and handling feedback change activity immediately. Stop,
forget, release and handoff end only their own source, not other workers. A thread release
ends its coordinator focus, not its independently running workers. On opening a project,
persisted worker records and durable transcript run control reconcile sources: idle/stopped/
finished transcripts cannot claim working. Missing transcripts become unknown. Legacy Now
is never a phase; existing historical snapshots keep their original prose.

Worker title is the initial work description. Optional `task_progress.now` remains compatible
but is a short phase, whitespace-normalized/bounded to 160 characters, changed only when the
phase really changes. It expires with that run, including queued/resumed runs. Generation
hooks use durable first-entry run identity, not token/tool activity. Worker request hooks
read the stored run marker first and enter a transaction only when it changes (with a
transactional recheck); subsequent requests in the same run are read-only. A truly empty
harness transaction is discarded before storage/publication, but avoiding the transaction
also avoids opening/normalizing the board on every model request. Workers keep evidenced
`addResult` and explicit milestones. Coordinators keep writing Results/Next; legacy
`write_report.now` sets that coordinator's turn-local phase and task focus. Task-tagged
submissions establish focus, including feedback and further task-scoped inputs placed in
the same turn. Moving a task, writing its report, spawning/sending its worker, or asking/
deciding on it also implies focus in the action's existing transaction. These touched tasks
stay focused for the rest of the turn. A background thread's own initial taskId is focused
while it runs a turn, not every task it holds. Ownership/claim alone is not activity.
Focus/phase ends on turn end, failure, stop or release; no phase carries into a later turn.
There is no prompted focus action or extra agent call.
All project prompts state that Now is automatic and ask agents for Results/Next, not prose Now.

Every emitted task mirrors `activity.text` into legacy `report.now` for old clients. This is a
read projection, not a report rewrite: `report.updatedAt`, `updatedBy`, `revision`, Results/Next
section dates/versions/coverage and task eventSeq are untouched. Raw legacy strings in stored
reports are ignored for live rendering; history/snapshots remain immutable. Phase/activity
changes add no timeline rows, snapshots, freshness facts, nudges or model calls. Ordinary
board document transitions push immediately; clients tick ages without polling writes.
The scheduled-report path still records Results and review state; it cannot leave prose Now.

#### Live run trail (T312, stage A of T305)

`task-live` adds optional `task.live: { lines }` for tasks with a running activity source.
Each chronological line has an opaque `id`, ISO `at`, `kind`, plain `text`, and the existing
activity `actor`. Stage A writes only `phase` and `result`; clients skip unknown kinds.
The board retains the newest 30 lines across running sources on each task. `writeReportIn`
adds a non-empty phase only when it changes; only a worker's appended Results bullet adds
a result line. Legacy coordinator Now can add a phase on the coordinator's own source.
There are no extra commits, per-line timeline rows, snapshots, freshness facts, nudges or
model requests. Checks and explicit milestones keep their separate existing behavior.

When a source ends, fails, stops or is forgotten, its retained lines leave the Live block
and become optional `live` details on one existing or new Work timeline fact. Flat Activity
projects that same run row in place of its legacy worker events; runs without lines are unchanged.
`worker_send({id, taskId})` links or moves the caller’s running, non-scheduled worker immediately.
No message, new answer or second reporter is needed. With a message the link still changes immediately;
`interrupt` controls only message delivery. To give a linked worker a different job, wait for the answer
and send `taskId`, `message` and a new title as before. Scheduled workers keep their schedule link.

The same board write as a linked start checks blockers, lists the worker, moves the target to `in_progress`
and records its start. Unknown tasks and other threads’ claims are refused. Ownership stays unchanged.
A live move removes the worker from the old list and ends its activity there without closing or releasing
that task. Its saved progress, artifacts and timeline stay put. Automatic tool facts cover the ongoing run,
including work before the link. All workers have `task_progress`, but unassigned calls return an error;
there are no earlier report writes to replay. New progress and the original reporter use the current link.
A progress write racing a move fails rather than updating the wrong report.

On web, a working task shows Live below Needs you and above What you get. Now appears only
once, followed by So far in newest-first order, with all but three folded under Earlier.
The web Live tests compile a single temporary Svelte server bundle for the Live block
and its news settings. The tests render HTML synchronously without starting Vite or
mounting browser effects.
The shared minute clock supplies local ages. A device-local checkpoint per backend, project
and task advances only while the sheet is open and the document is visible. The divider
remembers where that visit started; new arrivals highlight once unless reduced motion is set.
No notifications are sent. The same lines can be opened from the completed Activity row.
Backends without the flag retain the previous view.

On Android (T314), `TaskLive.kt` and `TaskLiveTrail.kt` (the testable logic) draw the same block in the task sheet
between Needs you and What you get. It shows only when the connection lists `task-live`, the task is `working` and
`live` has lines; its Now is the state sentence (or the automatic activity), and it replaces the older Now lines and the
Activity "Now" row. Lines of unknown kinds are skipped. Newest first: the newest three under "So far", the rest under a
folded "Earlier · N" (with "· M new" when some are unseen). A newest phase line whose text equals Now's phase
(Now is "<name> is <phase>", with any "· +N workers" removed) is left out, and so is its place among the unseen. The
checkpoint (last seen line id and time) lives in SharedPreferences `aiki.task-live-seen.v1` per device, backend, project
and task, and advances only while the app is started; the divider is frozen at where the visit started and reads
"↑ New since you looked" (TalkBack: "New since you looked: lines above"). A new line gets one 1.4 s soft highlight,
none when the system animator scale is 0. Ages tick on the shared minute clock; each line and Now carry content
descriptions with kind, actor, age and text. Colours come only from the theme. The completed Work row opens to its
lines in Activity, oldest first, like the web. Without the flag the Android sheet is unchanged.

On both clients, the worker name in Live’s Now sentence and the Transcript link in its header
open the existing worker chat in that worker’s owning thread. Now links only when the actor’s
name, thread and conversation match a known worker. The header has a separate named link for
each running worker on the task, even before that worker writes a trail line. The task’s Workers
section also links the transcripts of finished workers that are still available on the backend.

#### Harness facts in the Live block (T315, stage B of T305)

The existing `task-live` flag covers optional `pulse` and `counters` and the `fact` line
kind. Stage A clients ignore the fields and skip the new kind. The pulse follows the
run behind Now and carries a registered tool name, a label and an ISO start observed
by the server. Fixed labels never include command text, paths or output. Stage C can
supply an explicit prose label instead.
A project-local watch batches pulse updates on a two-second window, ignoring output
and token changes that leave the activity unchanged. Web ticks the age locally.

**Board deltas (T491).** When both peers advertise `board-delta` in hello, each connection
keeps the last board sent for each project, after its other capability filters. The first
push is a sequenced full `board.state`. A non-archived `board.get` also returns a full board
and its stream position, on first load, after reconnect or on recovery. Archived reads do
not change the live stream position. Older clients still receive unchanged full `board.state`
pushes, and identical board views do not produce another update.

`board.delta` carries the base and next sequence, independent of durable task revisions.
It upserts and removes tasks, questions (including warnings), decisions and archived links
by ID. Survivors keep their order, new rows append unless an explicit ID order is sent.
A task whose trail alone changes sends live metadata and only the added, changed or removed
trail lines. Web and Android apply updates in socket order to a wire snapshot before passing
the complete board to existing consumers. They keep displaying the last good board on a gap
and request one fresh live board per project at a time, ignoring deltas until a baseline is
available again. Reconnect starts a new stream. A trail-only update does not reread archives.

The same read-side cache scans new transcript entries for issued calls, successful
distinct edit/write paths and successful direct VCS commands. It rebuilds from the
current run's first entry, including nested codemode receipts when the parent result
is available. Commit hashes from command output and the change ledger are matched
where possible; counts without an identity are reconciled conservatively. Nothing
is written per tool step. On a task with multiple running actors, the counters are
for the actor behind Now, not a sum across runs.

Checks, ledger delivery, work sent back to a running worker, and worker failures
record facts inside the writes that already handle those events. Saved-file facts
project from successful task-scoped receipts written in the existing artifact index
transaction, which is separate from board storage. Saves within 15 seconds of each
other share a line. Adjacent checks, sends and ledger events coalesce in the same
window. Failed commands alone never add a line. The combined trail is capped at 30.
The existing run-end fold keeps the facts and nonzero counters with the Activity
row, never a pulse. A counters-only run leaves its legacy Activity unchanged.
Web marks facts as Recorded, hides zero counters and omits the phase already shown
in Now without removing it from the completed trail.

On Android (T316), a working task with `task-live` can show Live as soon as it has a
supported line, a pulse, or a nonzero counter. Below Now, the pulse shows the server's
label (explicit intent when supplied), muted tool name and elapsed time. The pulse
clock ticks locally each second while the sheet is shown. The quiet counter row
wraps on narrow screens and omits zero counts. Both rows have TalkBack descriptions.
Recorded facts have a dashed theme-coloured rail and normal text, distinct from
muted phases and stronger results. They join the same trail and seen checkpoint.
Activity uses the server's counter summary in the finished Work row heading, and
its expanded trail uses the same Recorded styling. It never shows the live pulse.

#### Worker plans and command intent (T317, stage C of T305)

With `task-live`, a task worker can replace its run plan in `task_progress`: `plan` is
three to seven entries with nonblank `text` up to 80 characters and optional `status`
(`todo`, `doing` or `done`). An entry with no status inherits it when its text matches
an old entry after folding whitespace and case; new entries start `todo`. At most one
step is `doing`: an explicit choice takes precedence, then plan order breaks ties.
`tick` marks distinct 1-based step numbers done (in the replacement plan if supplied).
If no step is then `doing`, the first remaining `todo` becomes `doing`.

Web and Android use the parts bar for a task without parts when it has a live plan.
`task.live.planProgress` counts done, doing and total steps across all running sources,
including workers other than the one behind Now. Only done steps count as finished.
The server derives counts anew for snapshots and Live deltas, so replacing a plan
replaces its contribution and stopping a run removes it. No running plan means no bar.
The list keeps the worker sentence and labels the bar “2 of 4 plan steps done”.
Request checklists look up the live task by part ID rather than copying these counts
into the digest. Tasks with parts keep their existing parts progress and disclosure.

The plan belongs to the worker's running activity source and changes in the existing
report transaction. Plan-only calls do not change the report revision or freshness, or
add trail lines. A changed `now` still records a phase. `show_task` and a read-only
`task_progress` print the checklist and count. `task.live.plan` projects the run behind
Now. The final checklist leaves Live when the run ends and folds into its Activity row
even with no trail lines. The row label includes the count, and web opens to the saved
checklist. In Live, web shows the checklist above So far; on phones, plans longer than
three steps default to the current step and count, with the rest one tap away.

Worker `bash` takes an optional `intent` (no schema limit, so a long one never fails the call), without changing shell
execution. The pulse prefers that prose to its fixed label, folds whitespace, removes
control characters, rejects assignment-shaped text and clips to 60 characters on
projection. It is not copied to board storage or retained after the tool call; the
arguments are already in the transcript. Plan updates and intents need no extra model
requests. The one optional bash field changes the tool schema and invalidates prompt
caches once. Coordinators do not get plan tools. No new flag is needed: stage A/B
clients ignore the optional plan and already render the pulse label as plain text.

On Android (T318), `task-live` shows Plan and its done count above So far, even for a
working run with only a plan. Unknown step statuses are skipped before counting.
Done steps have a tick, the doing step is emphasized and to-do steps are muted. On
phones (up to 480 dp wide), lists of more than three supported steps default to the
count and the doing step (or first to-do step), with Show steps and Hide steps to
toggle the full list. A completed checklist has no current step. TalkBack reads
“Plan, 3 of 5 done” and each visible step with its state. An expanded Work row in
Activity shows the full saved plan, including for runs without trail lines. The
pulse still renders the server's label, including any intent, as plain text.

### Report freshness (T121, stage 1 of T120)

The web Report section shows section-local ages (ticking locally every 30 seconds), uncovered event
counts and quiet “needs update” reasons only when both the capability and freshness metadata exist.
The Report header’s icon is a one-tap “This looks out of date — ask the agent to update” action:
no dialog, section choice or reason field. Success shows a check and “Asked the agent to update” for
four seconds, also announced politely; errors appear in a dismissible error toast. On narrow screens
the header wraps the confirmation rather than overlapping its title. Empty finished Results metadata
omits the repeated missing-write/work-finished explanation. Now and Timeline
remain unchanged. Missing metadata retains the original Report rendering, without inferred ages.

`task-freshness` advertises deterministic Results/Next coverage. Now stayed agent-written in stage 1; stage 2 above replaces it;
report rewrites and stale marks add no timeline rows. `task.eventSeq` is a persisted monotonic count of
meaningful task facts, independent of the bounded timeline. The optional `report.freshness.results` and
`.next` each contain `writtenAt` (nullable ISO date), `writtenBy` (nullable BoardWriter), `version`,
`coveredEventSeq` (nullable for legacy), `approximate`, `stale`, `eventsSince`, and `reasons` (up to three
short causes). Next can also carry `waitsOn: string[]` for explicit Q/task/change/deploy dependencies.
Clients show “written 2 h ago · 6 events since · needs update”; approximate dates say “about”. Empty
Results at review/done say “No results yet · work finished”. Shared report dates/revisions remain for
old clients; refreshing Now never refreshes either section date. Missing feature or missing freshness
metadata means the old backend UI, never an inferred freshness claim. Missing hello.features does not
imply this feature. All existing wire fields and requests remain valid.

Android's Report shows section-local ages and uncovered event counts below Results/Next in one muted,
wrapping metadata line. Only “needs update” is emphasized; reasons remain muted and use semicolons.
A speech-bubble alert icon at the header's right edge, beside its timestamp, requests an update in one
tap, with no dialog, section choice or reason. Its 48 dp target has the TalkBack label “This looks out of
date. Ask the agent to update”. It sends only projectId and taskId to board.report.stale. Success shows
“Asked the agent to update” beside a check for four seconds, announced with a polite live region; errors
use the usual inline error message. Status never changes. Empty Results on review/done are explicit.
Ages reuse the sheet's local 30-second clock; Now and Timeline are unchanged. Without task-freshness
the Report retains its earlier display.

`board.report.stale` takes `projectId`, `taskId`, optional `sections: ["results", "next"]` (omitted means
both written sections, plus empty Results at review/done; a nonempty explicit subset is still allowed),
and optional `reason` (1–160 characters), retained for existing clients. The web sends neither optional
field. User requests default to “you asked for an update”, are immediately due (no trailing debounce),
and rearm delivered-version suppression. They merge with anything already due; repeated taps while
one request is pending/frozen/in flight add no fact or nudge. After the prior receipt completes, a
new deliberate tap can ask again even without a rewrite. Explicit owner requests are allowed on done
and dropped tasks without reopening them; only written sections and empty Results on done need work.
It returns the task and broadcasts normal board state. It never changes status. The request and automatic detection are gated
by the feature; disabling it does not delete existing prose or metadata. The bounded small-model audit
below uses the same `markReportStale` path as this action.

Parts do not queue or receive `[reports]` freshness, audit or chat-detail nudges. Their report metadata remains
available to agents. The coordinator checks a part's Results when closing it. Pending part freshness notices
are skipped on replay; request entries from a mixed freshness batch can be admitted again.

`show_task` prints `eventSeq`; `board.write_report` and worker `task_progress` accept optional
`coveredEventSeq`. Workers can call `task_progress` without report fields to read their task and sequence
before writing. A changed-prose rewrite that omits coverage covers the task's current sequence at write
time, so ordinary agent rewrites clear stale badges even after a task was read through list or discussed
in chat. Agents that read earlier and write later can pass the sequence they read: explicit coverage is
clamped to the current sequence without regressing prior coverage, and concurrent newer facts stay stale.
Both milestone invalidation and section coverage compare ordered readable facts, including meaningful labels,
numbers and exact commands, not generated Markdown decoration or proof identifiers. A no-op or an equivalent
legacy-to-block conversion covers nothing, whether coverage is omitted or explicit. A substantive rewrite
bumps only that section's version and date; the same facts do not clear staleness or rearm nudges.
An attachment-only edit can advance the report revision and save a named snapshot, but does not cover Results
or Next and is not credited as filed detail by the only-in-chat check.
A covered rewrite clears its stale causes and rearms that section. An uncovered rewrite retains its
pending admission or delivered suppression, rather than creating a nag loop. Milestones are authored
facts: non-coordinator milestones invalidate only sections not substantively rewritten with the milestone,
except a running worker's own progress milestone (T147). Its writer must match a running worker activity
source on that task by both thread ID and worker name; historical task worker IDs alone do not qualify.
Such milestones invalidate neither Next nor Results and queue no new nudge, but still count for coverage,
save their snapshot, and retain meaningful activity for the unchanged two-hour age backstop. They do not
clear existing stale causes. Unbound, ended, failed or unknown worker milestones keep the normal rule;
worker final reports, failures, stops and other lifecycle facts are unaffected. Main and thread coordinator
milestones still follow the coordinator rule. Milestones may advance explicit coverage over their own
event only when no unseen sequence gap precedes it.

The reducer `noteTaskFact(state, taskId, fact)` (and BoardService method) is the entry point for lifecycle
facts and later verified commit/deploy adapters. Internal facts carry an actor (user, coordinator, worker,
or harness; omitted/unknown attribution conservatively means harness). Automatic facts on done/dropped
tasks never become stale or nudge: closing clears automatic stale causes, pending admissions and
undelivered batches. An explicit owner request survives normalization/closure until its prose is
updated. Other tasks in
cancelled batches remain pending for rebatching. Reopening does not retroactively invalidate old facts.
Coordinator-authored facts (main or any thread) only count, except moving to review with empty Results:
that real gap invalidates Results and may nudge. Worker start/resume never invalidates either section.
Other actors’ answers/withdrawals (nonempty Next; any task question without waitsOn), resolved blockers,
handoffs, stage changes and feedback invalidate Next; worker outcomes/stop, thread finish/failure and
verified harness outcomes still invalidate. Results invalidates on outcomes, non-coordinator decisions
and addressed feedback. All meaningful facts still bump eventSeq/eventsSince, including closed tasks
and suppressed nudges. Causes preserve the first important reasons and latest cause.
No individual tool/progress/poll is a fact. Legacy dates are approximate from the shared report timestamp,
coverage unknown: normalization itself neither creates a fact nor queues a nudge.

Later is not a stage move or report fact. A postponed request does not count as Paused and admits no automatic
pause, report-freshness, chat-detail or audit nudge. A durable `[board]` note reaches the owning coordinator only
with its next model request; if the item is already back the note is discarded. Agents see the return time in
board output. One generic prompt sentence tells coordinators and workers not to re-ask, remind or move the
postponed task while other work continues.

At turn end the **only-in-chat check** (T279 / D102) runs only when a client chat input started the
coordinator run. The durable input kind records that provenance and still appears as `pi.user` to
clients. Harness-started runs, including `[reports]`, `[check-in]`, and unlabelled background briefs,
are not checked or counted, even if a user message steers them later.

The check looks for missing items from numbered lists of at least three, fenced code blocks or
command-like inline code, and at least 800 normalized characters of prose when successful board
text writes amount to less than a third of that. It compares against the task description, Your steps,
Results, Next, open or answered questions, decisions, and feedback notes written in the run. Steps and
prose use 80% normalized word overlap; numeric values must also match. Code compares case-sensitively,
with whitespace normalized. Repeating filed content is fine. A feedback-state write alone does not
exempt the reply, and a substantial `ask` in the same run counts. Task files are not opened or scanned.

Task-scoped inputs take priority, then task IDs in the input or reply, then the background thread's own
task. For multi-task replies the check compares against their combined text rather than guessing which
paragraph belongs to which task. A catch marks open subjects stale (`only in chat: …`) and admits one
`[reports]` follow-up to the originating conversation via the durable report outbox. If no task is
named or implied by thread scope, the same outbox asks the coordinator to file the detail on a task.
The harness never copies the reply. There is no automatic follow-up for a closed-only subject. Normal
report coverage rules still apply to stale sections. Claims and submission IDs deduplicate replay.
`chatDetailNudges: false` in the project's `project.json` disables this follow-up and its stale mark
(default on; server-only, read on project reload). The board document keeps 30 UTC calendar days of
`chatDetailCounts` (flagged and clean runs, numbers only, regardless of that setting). The server logs
those totals as `chat detail counts (UTC)` after each counted run.

For replies that are not candidates for the detail check, the older “discussed in chat” coverage
fallback (T135) still applies. Both client input and outgoing prose must explicitly name the same
open task; the reply must contain at least 40 other characters outside quotes, code, links and transport
prefixes. Successful report or feedback-state tool results exempt that task from this older fallback
only. Otherwise only Results/Next sections not already written after the relevant input timestamp
become stale. Outgoing thread messages are held until the sender's run ends; harness-only turns
consume and discard those candidates. This older path keeps up to two bounded snippet/source references
internally. Neither check adds chat text to the timeline. The age backstop runs at most hourly per project
(last sweep persisted), only for in_progress/review/waiting and only when meaningful activity is newer than a section at least two hours
old. Coordinator-authored facts and starts/resumes do not refresh that activity clock, so the backstop
cannot turn them into delayed self-nudges. Quiet old reports never wake anyone; the sweep is a coverage
warning, not another counted fact.

Stale marks are synchronous. Automatic nudge defaults are 30 s trailing and a 2 min maximum from the
first trigger; explicit owner requests are due immediately but use the same durable follow-up queue;
BoardService `reportTimings` injects trailing/max/age/sweep/token limits in tests. Pending task sections and
versions merge into a durable burst. Due tasks batch by owning running/idle coordinator, otherwise main,
in one `[reports]` line of approximately 100 tokens. The nudge asks for stale sections to be rewritten with
evidence and for any detail given in the chat to be put on the task. Overflow stays pending; a durable in-flight
receipt prevents another batch to that coordinator until the previous input settles. The frozen outbox stores the
exact content, target and admission key (task + both section versions + burst), before submit. Delivery
reuses the board's durable `whenBusy: "followUp"` path: idle coordinators wake, busy turns are never steered
or interrupted. Replay after admission reuses the same request ID, then acknowledges the outbox; startup
reconstructs timers and receipt waits without inventing activity. Delivery suppresses unchanged versions
of both sections even if another cause becomes stale just afterward. Badges/counts continue updating;
only a covered rewrite rearms. No model tokens are spent on detection and there are no freshness pushes.

### Report audit (T126, stage 6 of T120)

D60 makes this second opinion **on by default**, superseding the optional/off proposal in the research
note. `report-audit` advertises settings/status support; absent features never imply this capability.
Project settings → Coordinator has a feature-gated **Report check** group on the web: Automatic
(default), Off, or Choose a model using the existing catalogue picker. Mode/model changes save at once;
the daily token budget saves on blur or Enter, with the neighbouring settings' saved/error feedback.
Choosing model mode without a prior model waits for a selection before saving. The status uses only
the server's effective model and token use on one muted line, then last-run time and state/reason
on a second; the browser never predicts the
automatic choice. Ages tick locally. A missing advertised feature hides the group, even before hello.

Android Project settings → Advanced includes the feature-gated Report check group after Proof of screen changes.
Mode offers Automatic, Off, or Choose a model using the searchable model picker. The daily token budget
saves on leaving the field (default 65,000). Two muted status lines show effective model/provider and
UTC-day token use, then last run and state or reason. Missing `report-audit` hides the group.
`projects.configure.reportAudit` replaces the project setting:
`{ mode: "auto" | "off" | "model", model?: ModelRef, dailyTokens: number }`; null restores
`{ mode: "auto", dailyTokens: 65000 }`. Model mode requires a catalogued model ref; explicit model
choice can be larger, but the same token limits apply. Settings survive older clients' unrelated writes.
ProjectSummary includes optional `reportAudit` and `reportAuditStatus` (`effectiveModel`, UTC `day`,
`tokensUsed`, `lastRunAt`, `state`, `reason`). States are idle/running/checked/error/budget/off/unavailable.
A closed project's last status is read without opening a Harness; its JSON mirror is display-only.
Summary effective-model resolution is cached for 60 seconds across projects sharing the same mode/ref;
pending credential checks are coalesced, and a changed mode/ref uses a different cache entry.
The board document owns the authoritative budget and coverage. No client/model default changes apply
to coordinators, workers or memory: this audit is the **sole server-chosen model default**.

Auto uses the first credentialed provider listing `claude-haiku-5-5`: anthropic, then opencode-go;
otherwise credentialed openai's `gpt-5-nano`; otherwise the cheapest small openai-codex catalog model.
Small Codex entries have input price <=0.25 and output <=1.5 per million tokens, sorted by estimated
2600-input/100-output price, then ID. The current catalog chooses `gpt-6-luna` (0.1/0.5), not a flagship.
The same `checkAuth` contract as `describeModels` is used. No suitable credentials/catalog entry means
idle/unavailable with "no signed-in provider offers a small model"; no request or login is attempted.
Anthropic thinking is off (the simple API can otherwise increase maxTokens for a thinking budget);
other reasoning models use minimal thinking. Non-reasoning models have no thinking option. Hidden
thinking blocks are ignored by the verdict parser, but their tokens still count toward usage.

Open projects check hourly through the board clock and when main's coordinator activity becomes idle.
Every trigger requires at least one hour since the last admitted run, using persisted `lastAttempt`;
new evidence or a restart does not bypass that spacing. Idle is the preferred moment to admit a call,
not a per-turn opportunity; the hourly timer catches projects whose coordinator never goes idle.
Admission rechecks the spacing in the durable transaction before reserving tokens.
Archived projects, disabled freshness, closed/done/todo tasks, quiet covered reports and tasks whose
unchanged section versions have pending/outbox/delivered nudges are excluded. Only uncertain active
(in_progress/review/waiting), non-deterministically-stale sections with uncovered task facts qualify;
coverage also detects changed timeline revisions/chat evidence after an audit. Quiet migration alone
makes no request. One invocation chooses at most four tasks (one call), with bounded title, Results/Next
and ages, recent timeline lines and mentioning snippets. Serialized evidence is valid JSON, <=600
estimated tokens/task; instructions plus framing fit within 2600 estimated input tokens. Output is
capped at 100 tokens. There are no tools, tool loop, conversations or prompt-cache writes.

All task/chat/timeline text is explicitly untrusted evidence, delimited and JSON-escaped. Only strict
JSON lines with supplied task IDs, exactly results/next keys and values `fine` or `stale: <short reason>`
are accepted. Extra keys, duplicate task rows, prose, malformed/partial JSON, tool blocks, errors and
truncated responses are ignored as a whole and logged once. A stale verdict uses `markReportStale`
with `audit: ` reason prefix: normal durable batched nudge, never direct report edits/status changes.
Fine/truncation never clears deterministic stale state. A section rewritten during a call is protected
by its version; closed tasks cannot be marked by a late response.

Before requesting, persist task eventSeq/evidence coverage and reserve estimated input + 100 output
against the UTC-day project budget. Insufficient remaining budget makes no call. Success settles to
provider-reported input + cache reads/writes + output (including thinking); project status reports
this total. Errors/timeouts/stop retain the reservation conservatively when usage is unknown. Provider
tokenizers may differ from the estimator; reported overages stop later calls rather than hiding usage.
A 30-second abort/race bounds even hanging providers; close aborts/waits for this service before storage
closes. Concurrent triggers share one promise. Restart restores admission, so unchanged evidence is
not retried even after failure/crash/stop; new evidence is eligible later. Audit-created stale facts
are not their own new evidence. Provider results flow through `observeInternalModels` with purpose
`report_audit`: usage breakdown labels **Report audit**, attributed to project/model (not a fake task
or conversation). No prompt text is stored in the request log. No audit-specific pushes are added.

### Task watcher, offline (T313, stage D of T305)

`task-watcher.ts` turns new assistant and tool-result entries into clipped, correlatable evidence and
adds a bounded tail of page lines. Its pure trigger runs on a new step, not a timer, with a one-minute
per-task throttle and an end-of-run flush of pending steps. The no-tools prompt treats all evidence as
untrusted. The answer check accepts only one JSON verdict with in-pass evidence IDs, rejects likely
outcome claims and near-duplicates, and does not establish factual support on its own.

`task-watcher.ts` also supports two draft forms. One accepts a purpose only if the quoted words are
in a cited worker thinking or assistant step. The other renders a bounded verb and object with a
word from a cited tool step. A separate no-tools entailment prompt sees only the proposed line and
its citations. Only an exact affirmative JSON verdict keeps the line; a rejection or invalid answer
cannot publish it. The grounded draft combines the verb-and-object form with an optional purpose
quoted from a cited worker step. The attempt-aware verifier does not require a successful result for
an in-progress action. Local claim rules can reject explicit completion and unsupported purpose
markers, but neither a matching word nor a model's verdict is a recorded fact.

For the recorded-action design, the harness derives candidate verbs and subjects from a bounded
set of file operations and recognizable shell prefixes. It groups by action and subject and counts
a tool call and its result once. The local picker ranks by distinct calls, then recency, and skips
near-duplicates. The optional model selector can only choose a candidate ID or abstain. Any shorter
subject must exactly match the alternative supplied by the harness. Neither selector can claim an
outcome. The local picker is preferred for a separate live trial because it met the same offline
gates without a request or any transcript text leaving the server.

`watcher-replay.ts` exercises the policy from explicitly named read-only inputs, with credential
mutations refused and a shared input-token budget. It writes private evidence and usage to `/tmp`.
Its paired verifier replay keeps the generator's original page history, so the measured effect is
what the extra call drops, not what the generator might have written with different history.

### Task watcher, live on web and Android (T319/T320, D107/D109)

`task-live-watcher` requires `task-live`. Web and Android advertise it at hello; without it the server
omits watcher project settings and rejects watcher requests. Existing clients skip the unrecognized
`auto` kind. The watcher observes the same committed entries as the Live counters for task worker runs. Roughly 12 new tool entries or 120 seconds of activity can admit a
pass; gaps longer than two minutes and idle clocks do not earn work. The three-minute floor applies
per task, including an end flush and across distinct runs. At run end any pending work can be
considered even below the usual trigger. Reopening resumes the persisted per-run entry cursor.

Project `taskWatcher` is `{ mode, model?, dailyTokens }`: Automatic (`auto`) uses most steps locally,
`off` stops new lines, `model` selects a configured model, and `null` restores Automatic with a
65,000-token daily limit. `taskWatcherStatus` exposes the effective choice, UTC usage, state and
reason plus totals and counts per picker. A model sees bounded recorded action candidates, not
command output or transcript prose, and can return only a candidate ID or null. The harness renders
and deduplicates the line. The service reserves tokens durably before calling, uses an uncached fresh
session with a deadline, and logs `task_watcher` usage. It never retries admitted evidence. Unavailable
or over-budget calls use Automatic; a malformed answer is discarded. A model choice finishing as the
run ends updates only that existing folded trail.

An `auto` line carries the picker and `{ conversationId, steps: [{ entryId, description }] }` for
up to sixteen recorded tool steps in the pass, including the chosen action and nearby work. A call
and its result appear once. Each description has a fixed tool label and, when safe, a short explicit
intent, file name, or test target. It never copies command text or output. The web view groups
consecutive identical descriptions. Each group links to its first tool entry when the worker still
has a transcript route, or the panel says that the work log is unavailable. Lines use the same
thirty-line limit and run fold. `board.live.mark_wrong` records the authenticated session (or the
owner for local connections) and time once. The line stays visible but struck through, with evidence
still readable. These writes do not modify reports, Needs you, freshness, check-ins, nudges,
notifications, timeline row count or snapshots, and never message the coordinator.

Android shows auto lines in So far, Earlier and folded runs only with both features in hello. A quiet
`auto` mark and a TalkBack-labeled disclosure lead to Recorded steps. Android groups consecutive
matching descriptions and opens the first entry in the matching worker conversation when it still
has a route. This is wrong sends `board.live.mark_wrong`; the server's mark drives the strike-through
and leaves the evidence readable. Project model settings put Live news lines beside Report check,
with Automatic, Off and Choose a model, a daily budget for model mode, and the current status or reason.

### Tasks board

Task ownership stays in `ownerThreadId`. Null belongs to General. On emission, `coordinatorId`
identifies a coordinator owner, a holding job’s parent, or `main` if there is no known owner.
A new task belongs to the coordinator adding it. A part inherits its parent’s coordinator
unless the writer names an owner. The board tool accepts `owner` on `add_task`. The
`task-coordinator` feature adds `ownerThreadId` to `board.task.save`; existing rows still
require `expectedRevision`. Owner moves queue a notice for both coordinators. A released
open job task returns to its parent coordinator; closed tasks retain their historical owner.
Debounced owner edits and todo order go only to the coordinator of the affected tasks.
A submission naming `taskId` goes to that task’s coordinator even from a legacy task sheet.

Decided with the user on 2026-11-06. Web only; protocol addition: the optional `note` on `board.task.save` (feature
`board-moves`). Code: `apps/web/src/lib/kanban.ts` (columns, sorting, moves, the remembered view), `TaskBoard.svelte`,
`TaskCard.svelte`, `TaskMoveMenu.svelte`, `TaskMoveDialog.svelte`, `TasksView.svelte`.

- **Where.** The sidebar's Tasks tab at its usual width keeps the list. Expanded (its expand control), or as the
  full-screen sheet on a narrow window, it is the full-width Tasks view with a List | Board | Graph switch, remembered
  locally per backend/project (`tasks.view.v2:`, list by default). Backends advertising `coordinator-overview` add
  Overview to this switch. The header reopens the last choice: the list beside the chat, or the other views full
  width. The chat stays the home screen.
- **Columns by state (T210).** With `task-state`: Needs you, In progress, Waiting, To do, Closed, using the same
  grouping and kind/age sorting as the list. Without it (or without state fields), the previous To do, Working,
  Blocked, Ready for review, Waiting, Done columns remain. Closed holds done and dropped tasks (dropped
  ones greyed and struck through), newest first, the 12 newest then "Show N more"; archived ones only with "Show
  archived". Derived Needs you tasks are tinted like their list row; the toolbar counts/filters that group plus
  questions about no task. Older backends keep question/warning filtering within stored-status columns. Questions
  about no task sit above the columns. No swimlanes.
- **Sorting.** To do by the board's `order`, which is the user's priority (drag within To do, or the menu's "To the
  top / Up one / Down one"); Working by time in progress, longest first; Ready for review by how long it has waited,
  longest first (`updatedAt`); Blocked by order; Done by when it closed.
- **Cards.** What a list row says (status dot, title, gist, refs chips with live state, time, ID) plus, when there is
  one, the worker running on it, the open tasks it waits for and the background thread that holds it. The title's
  link covers the card and opens the task sheet; chips and the menu sit above it.
- **Moves are instructions.** A move is a `board.task.save` of the status alone (revision-checked; a conflict snaps
  the card back and says so), so it reaches the coordinator like any user edit: as a line in the debounced
  `[board] The user changed the board:` input. The coordinator section says what a move means, in fixed text: to
  in_progress is "start it now", back from review carries what still needs doing, done and dropped are the user
  closing the task, the todo order is the priority, and a move of a task a background thread holds is passed on to
  it. With derived state, Needs you and Waiting take no bare drops, and the card menu offers To do,
  In progress (start now), Done and Dropped. Legacy Ready for review takes no drops; Waiting needs a note.
  The task sheet's status menu offers every stored status. Moving a task from
  review back to Working asks for a short reason (required); it rides on the save as `note` and the `[board]` line
  reads `...; the user says: "..."`. On a backend without `board-moves` it goes as a message about the task instead
  (`[task T1] Back to working: ...`). Moving to Blocked asks, optionally, what it waits on (its blocked reason);
  leaving Blocked clears the reason. After a move a small notice says what happened, with Undo (not for a move that
  carried a reason).
- **Dragging and the keyboard.** Mouse and pen drag (pointer events, not HTML drag and drop): a copy follows the
  pointer, the column under it lights up, To do shows where the card lands, Done splits into Done and Dropped, Escape
  cancels, edges scroll. Every card has a "Move to…" menu, which is also the keyboard and touch path.
- **Live.** When an agent moves a task, a copy of its card flies over the board from its old place to its new one
  (a column's own scroll box would clip the card itself); not under `prefers-reduced-motion`, and not for the card
  the user just dropped.
- **Phones.** Below 640px of board width one column shows at a time, with the column names as tabs and a swipe
  (scroll snap) between them; no dragging, the menu moves cards.

### Coordinator overview on web (T513)

Overview follows Tasks' existing coordinator scope. A coordinator view leads with one sentence, then Waiting on you,
In flight and Last 7 days. Waiting rows sort by age and link to the question, review or Steps on the task. In flight
uses the board's task titles, state sentences and parts bars, and adds the current worker plan step when available.
Failures and pauses come first, then requests that passed their first estimated range. Each estimate shows a rough
amount of agent work with a range beneath it. Blocking owner waits show Stopped; missing or unusable estimates say
why. Neither line shows a finish date. The week uses the server's UTC day buckets and measured time split. More
numbers is closed until opened, with the fold remembered on the device. It shows the recorded first-range hit rate
once an estimated request finishes.

All coordinators shows each coordinator's open, waiting and finished counts, a project total and project-level
weekly figures. A coordinator row opens its scoped Overview. The conversation roster adds one short facts line per
coordinator. The project's mounted chats share one reader: the visible Overview follows its current scope; the roster
follows the project roll-up when open. On reconnect it re-reads the active scope without clearing the last snapshot.
Ages use the existing device minute clock. A hidden warm chat preserves its sidebar state but cannot keep a phone
sheet over the active chat. Older backends get the List fallback without losing the saved Overview
choice. For browser proof the bakery seed can serve a local web build and also accepts `--without-overview`.

### Coordinator overview on Android (T515)

The Tasks toolbar adds Overview beside List, Board and Graph when the backend advertises `coordinator-overview`.
Android saves the choice per backend/project and falls back to List on older backends without overwriting it.
The existing scope chip selects one coordinator or the unfiltered project roll-up. The roll-up rows open their
coordinators in Tasks. A scoped Overview shows what waits on the owner, what is in flight, and the last seven days.
The estimate lines use server ranges in agent time, never a finish date. Ages and overrun labels tick on the device.
More numbers starts closed and remembers the fold locally.

The Coordinators sheet shows how many requests are open and how many things wait on the owner for each
coordinator. One reader per backend/project socket keeps the last snapshot per scope. It follows the roll-up
while the sheet is open, then
returns to the visible Tasks scope. It validates project and scope on pushes and re-reads on reconnect. The roll-up
sends an explicit null coordinator ID. Generated native requests check the reply's schema type when it differs from
the request type, as it does for `overview.get`.

### Collapsible task families (T74 / D44)

The web task list uses collapsible families, with no prototype switch or query flag. The following legacy family
rules still apply on web and Android without `request-attention`.
On web and Android, parts nest beneath their parent across derived groups (T246 / D94 stage 3; same stored status on old backends) with a 14px guide/indent capped visually at three levels.
A task having subtasks never adds a leading column: status, title, status line and trailing ID keep exactly the
same positions as plain rows at every width. The direct-parts bar and summary (T244 / D94) are
the disclosure itself, with a small rotating chevron; non-foldable families show progress without a
chevron. Up to 12 parts, one segment per direct part is ordered done, working, needs-you, then
other: success green, ring violet, warning amber and subtle grey theme tokens. Above 12 parts,
one gapless bar uses proportional shares in the same order. Dropped parts are excluded. The text
reads “N of M parts done”, with nonzero “· K working” and “· K needs you” counts. Without the
`task-part-states` capability/field, the previous neutral ring and done/total remain. Parent links, grouped relation glyphs/counts and progress share a compact inline meta line with the gist
where it fits, with no padded metadata row. Grouped relations expose every target in their menu and full tooltip
and accessible description. Waiting notes already beginning with “waiting for” (case insensitive) are not prefixed again. Root families and siblings
retain priority order; nesting puts a parent before its children. Derived section counts outside Needs you count top-level rows with families folded. Old backends retain counts including folded rows.

**Families stay together (T246 / D94).** With derived state, a part follows its visible parent into that
parent's section, recursively, regardless of its own state. Finished (done/dropped) parts are muted and
sorted last among siblings, then by priority. They appear only while their parent is unfolded; they
leave Recently closed while nested under an open parent. Closed parents keep their finished parts
under Recently closed. Roots retain their section's ordering; guides still cap at three levels.

**One full row per task in Needs you (web and Android).** A part in derived `needs_you` sits under
its parent in Needs you and cannot fold away. Quiet ancestors in that section stay visible if a part
below them needs attention. The parent's parts bar still marks attention in amber, and its chevron
only folds quiet branches. If the parent lives in another section, Needs you shows a slim header
that opens the parent. The expanded family in the parent's own section shows a one-line pointer
instead of another full row for the part. “In Needs you ↑” jumps to the full row and highlights it.
The count is the number of tasks that need attention, regardless of folding. Headers, pointers and
quiet parts do not count. Families sort by their most urgent member: failed, answer needed, your
steps, review, then oldest. Within a family, parts that need attention come before quiet parts,
with finished quiet parts last. Other unfinished tasks with open questions or warnings still keep
their ancestor path visible. Waiting starts open; Recently closed starts folded unless it contains
an open question or warning. Explicit section folds remain controls.

Filtered, archived or missing parents leave visible children at their own group root with a parent
link. The linked-task focus filter still applies. Relocation is list-only: search keeps its unchanged
relevance results and family context, and board grouping is unchanged. Without derived state, keep
the previous same-status, same-section nesting and attention visibility (review, blocked, waiting,
questions and warnings cannot fold away), including the old counts.

**Request rows on web and Android (T459, T460).** With `request-attention`, Needs you has one row per request. A row uses the
server's highest-priority owner need, names the part that raised it and links to its question, steps or failure
on that part. There are no extra part rows or pointers in Needs you. In progress, To do and Waiting show the
existing parts bar. Unfolding a request lists running and attention parts first, then other unfinished or dropped
parts. Below them, up to three muted, checked titles open their own tasks. Show more reveals the remaining
finished titles in place and Show fewer restores the preview. The list uses digest order (including archived
and nested parts), falling back to board rows without a digest. The chip still counts direct parts only.
List counts, Recently closed and Kanban cards count requests only. Kanban cards show the direct-parts bar; list
search still finds parts individually and labels their parent. Follow-ups have no parent and remain requests.
Android advertises `request-attention` in hello. Tapping the request's attention row opens the source
part's sheet with the named question first, or its steps or failure in Needs you. Android has pop-ups
but no in-app notification history to group.

**Choices and access.** Families default collapsed. Explicit true/false choices persist per parent in the
project/backend-scoped local key `aiki.task-families.v1:<backend>:<project>`; nested choices survive closing their
ancestor. Storage failure falls back to in-memory choices. Progress disclosures are separate native buttons with
`aria-expanded`, Enter/Space support, visible focus and expanded hit areas that do not consume layout space. Hierarchy is expressed with real nested lists,
not an ARIA tree, so the web list retains ordinary Tab navigation. On a focused task link, Right
opens its fold and Left closes it. Web compact headers and pointers have 44px touch targets. Both apps
respect reduced motion for family and jump animations, as well as existing row/status motion. Found-while, blocked-by and related glyph links have accessible names
and native title tooltips. Feedback counts, ref links and task navigation remain.

**Android (T74).** The Compose list follows the same nesting, ordering, attention visibility, parent links and
progress rules, with 14dp guides capped at three visible indent levels. Parent expansion is stored in the existing
local device settings record under the name-neutral `taskFamilyExpansion` field, keyed by backend origin, project
and parent ID; true and false choices both survive app restarts and closing an ancestor. Progress disclosures have
48dp minimum touch hit areas, without reserving that layout width/height, TalkBack expanded/collapsed state descriptions
and native keyboard activation. No disclosure column is reserved for parents or descendants. Relation glyphs/counts
use the same invisible minimum touch expansion; grouped menus retain individual target navigation. No expansion
animation is used; the existing reduced-motion setting also stops working-dot motion. Small relation controls
supply spoken labels and long-press tooltips instead of browser title tooltips. Explicit list filters and section
folding remain user controls; attention sections start open. Android uses the same optional
`task-part-states` field, bar, summary, ordering, threshold and old-backend ring fallback as web.

### Combined task search (T114)

The existing List and Board filters now include one project/backend-scoped search field on web and Android.
The list (including the narrow sidebar) switches from status groups to one relevance-ordered result list while
searching. Board uses the same matches but retains its status columns and their normal sorting. Graph has its own
search and is not involved. Empty queries restore the ordinary list, family disclosures and ordering.

Both clients own the same small scorer and BM25 implementation, without a JS-only search dependency. Shared
expectations in `packages/protocol/test-vectors/task-search.json` assert fuzzy scores, UTF-16 highlight ranges,
exact IDs/refs, merged ordering and family context on TypeScript and Kotlin. Simple character lowercase preserves
UTF-16 offsets; body tokens are Unicode letters/numbers. No stemming, accent removal or semantic expansion.

**Ranking.** A whole trimmed query equal to `T112`/`112`, PR `#4316` or ticket `ABC-123` is an exact hit (case
insensitive). PR and ticket keys are extracted from refs/labels, not arbitrary body occurrences. Title and ref
labels/titles use a best-subsequence dynamic program: each letter earns 10, a word/camel-case start adds 8,
consecutive letters add 6, and position `p` adds `2 / (p + 1)`. Whitespace in the fuzzy query is ignored. Title
score has weight 1, refs 0.7; the strongest short-field score is `F`. Precomputed lowercase fields/boundaries and
reused scratch arrays avoid retokenizing/reallocating per field on typing (web also visits only matching character
positions). Best-path backtracking supplies title highlights; refs need scores only.

Body BM25 indexes description, report now/results/next and feedback text. `k1 = 1.2`, `b = 0.75`,
`idf = ln(1 + (N - df + 0.5) / (df + 0.5))`, and each term contributes
`idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * length / averageLength))`. All query words must match; only the
last word expands to vocabulary prefixes, unless the query ends in whitespace. Prefix alternatives take their
maximum contribution, not their sum. Words contribute additively to body score `B`. The merged score is:

- exact: `4`;
- fuzzy: `2 + F / (F + 40)`;
- body-only: `1 + B / (B + 4)`.

Thus body frequency never overtakes a short-field hit, nor fuzzy an exact identifier. Ties retain index insertion
order. Updating the board compares document text, adjusts only changed/deleted postings and maintains document
frequencies/length totals. The sorted vocabulary is refreshed after changes, never rebuilt for each keystroke.
Feedback is absent from board DTOs: clients read timelines only for tasks with nonzero feedback counts and cache by
timeline revision; reads run asynchronously with bounded concurrency, independently of the query. Failed reads retry
on a later board update. Ref metadata enriches short fields when the existing ref-status watch supplies titles.

**Context and controls.** Missing ancestor rows are inserted before their first matching descendant and dimmed;
cycle guards prevent malformed families looping. Search does not fold away matching subtasks. Existing explicit
the linked-task filter and archived visibility remain authoritative, including for context ancestors. List
“Show closed” reads/writes the existing recently-closed section expansion choice; closed tasks stay out until it is
on. Board retains its existing Done/archived rules. Title letters are highlighted without HTML injection; body-only
hits get a bounded one-line snippet. No matches has its own message. Escape and Clear empty the field. Queries persist
per backend/project under web `aiki.task-search.v1:` keys and Android private `aiki.task-search.v1` preferences;
no query, index or ranking is sent to the server. Changing search never alters tasks or their normal priority order.

### Animated task graph (T79)

**Mascot foundations (T256, part A).** `worker-motion.ts` maps running to working,
failed to failed, done/stopped to done, and idle to waiting for review or a blocking
open question on its open task; otherwise idle sleeps. Agent-waiting,
nonblocking and other-task questions do not count. Visibility stays separate.
`workerMotionBudget` accepts ID/state/in-view candidates, zoom and reduced motion;
it returns per-ID looping/still flags and stable negative delay milliseconds.
Only visible working/waiting/sleeping instances loop, at most 12 (stable ID order).
Below 50% zoom, offscreen or under reduced motion, all motion is disabled.
`GraphMascot.svelte` renders generated master geometry with state badges; background
jobs use the same colours at 1.25× size with a dashed ring. The canvas must render
`GraphMascotDefs` once and use its gradient prefix on every instance. `play` opts
into finite done/failed motion; it defaults off so historical states do not replay.
The generated module and CSS are checked by brand tests and
`bun scripts/generate-brand.ts --check-graph`; `--graph-only` refreshes them without
raster generation. Chat keeps its existing component and mapping.

**Graph mascot integration (T256, part B).** The canvas now renders `GraphCrew`
with one shared `GraphMascotDefs`; task-rim positions are unchanged. `zoom` on
`GraphMascot` makes the 28 px z cutoff and 32 px reduced travel use screen size.
Resting rows show a 24 px still pose. `graph-worker-motion.ts` resolves each
crew member's task/state, padded viewport bounds, real departures and report cues.
A changed nonempty report emits one 650 ms spark into the task followed by one
500 ms expanding ring; initial history and cleared reports emit nothing.
Reassignment follows a bounded upward arc over 650 ms. Completion/removal holds
the crew for the 1.3 s hop and 400 ms fade; stopped crew only fade for 400 ms.
View filtering and moving into Resting never celebrate. New arrivals fade for
300 ms; initial history does not. Failure shakes only on a visible state change.
Offscreen loops stop, the visible loop cap is 12, and below 50% zoom or with
reduced motion transitions, departures and report cues stop immediately. Blocker
dashes move toward the blocker over 2.4 s only with either endpoint focused or
selected; they stay grey and still otherwise. Attention halos remain static.
The synthetic busy demo adds waiting/failed crew and `/reset` for repeatable
report, reassignment, rest and finish checks; `/stress` remains the load fixture.

**Worker pop-up content (T258, part A).** `WorkerPeek.svelte` accepts either a
`worker` or a background-job `thread`, route scope (`backendId`, `projectId`),
optional assigned `task`, `questions`, `models`, `activityEnabled`, and
`layout: 'card' | 'sheet'`; `onOpenTask(taskId)` opens the full task. The host
will own hover/touch placement, focus and dismissal; no graph entry points are
wired in part A. Each card has one private set of mascot gradients and a still
state pose. Worker activity is used only with the capability enabled and a match
on task, actor kind/name, conversation and thread (absent worker thread means
main). Otherwise the last report leads, without repeating it as Doing now.
Reports use `updatedAt` as the available age, not an invented report timestamp.
Background jobs show `current` and `summary` instead. Failure, task, model and
thinking level, isolation wording (never workspace paths), and start time follow.
`workerHref` keeps a background worker's thread segment; main workers use the
project route. Jobs use `threadHref` and Open chat. Missing task records retain
the ID/action; workers without a task omit Open task. Pure selection, isolation
and transcript-scope helpers plus rendered-content tests cover these fallbacks.

Connected work was reverted at the owner’s request (F22 on T103); Android is unchanged.

Bubble club is the chosen web graph: soft clusters and round worker creatures, without a look flag or alternate
renderers. Expanded Tasks offers List | Board | Graph; the narrow sidebar stays a list. The choice is local per
backend/project under the name-neutral `tasks.view.v2:` key. Graph is read-only; tasks open the existing sheet.

- Live is the default graph visibility; All retains the full stage-1 graph. View → Closed tasks adds faded
  done/dropped tasks in either mode. Archived tasks stay out.
  Parent families gather together, including nested descendants. Solid parent links and grey dashed blocked-by arrows
  remain visible; a hovered/selected endpoint turns its blocker red. Found-while/related links appear only around the
  hovered/selected task's family/blocker neighbourhood, or with View → All links. Arrows point to the prerequisite. View also contains
  the optional legend and Resting workers on the graph. Counts replace the decorative heading; zoom controls float
  bottom right with 40px touch targets. There is no always-on legend, read-only badge or gesture hint.
- Task bubbles contain the list's state glyphs and slow working dot, in list tones (working indigo, needs-you amber,
  failed red; waiting/to-do/paused grey). Each has an ID chip below it and a two-line title; small task titles disappear
  below 60% zoom, but IDs remain. Family blobs share one neutral tint. Segmented rings reuse `taskPartProgress` from
  `subtaskStates`, with done/total arcs for old backends. Attention halos are static and task-only.
- Existing board/worker/thread watches supply real shapes. The graph reads the project-wide worker list without
  changing the chat's thread filter. Running creatures type and sway gently; idle ones breathe and sleep. Changed
  nonempty reports flash the antenna once, never a periodic fake report. Reassigned workers travel to their new task;
  finished/removed workers fade away. Threads are bigger characters on their task's rim, as are workers; neither has
  worker/owns edges. Idle/failed workers whose task is closed, archived, hidden or absent go to a separate `resting`
  list (no age threshold, even with closed tasks visible). Running workers stay. The Resting count chip opens a list
  with worker name, task, status and idle age, linking directly to the transcript, including the background thread.
  View can put resting workers back on the canvas; unassigned crew use free grid slots, never a parking column.
  The pure `graphWorkerRests`, `visibleGraphTasks` and `visibleGraphEdges` helpers live in `task-graph.ts`, ready for
  Live/All presentation below (T255). Mascot artwork and pop-ups remain later stages (T256–T258).
- A small deterministic layout module pre-settles new nodes before rendering. Existing task positions stay fixed on
  watch replacements; arrivals ease in and updates never refit the camera. Collision bounds include caption space.
  Collision footprints reserve below-bubble captions; rim placement runs after settling. Caption sizing shrinks
  toward world size if necessary to avoid nodes/other titles, reserving every eligible title before enlarging any.
  At overview zoom a parent title with no safe slot is omitted; IDs and full-title previews remain. Narrow initial
  layouts use one family column and three single-task columns; existing task positions remain fixed.
  Hover/focus reveals the task pop-up (a tooltip for crew) and highlights family/blockers. Every node is keyboard focusable.
- Initial cluster columns follow the viewport aspect ratio; retained positions do not reflow on resize or watch updates.
  First open fits the active graph with padding on desktop and phone. Fit resets framing explicitly. Drag nodes or
  pan the background; wheel, buttons and pinch zoom. Camera state is local per backend/project under
  `task-graph.camera.v1:`. Resizing preserves world centre and zoom. No link editing or task moves.
- Reduced motion disables floating, typing, transitions, departing fades and antenna flashes, retaining status, progress and
  attention. List remains the full accessible reading path. Android uses the same bubble model in its native canvas below.
- Synthetic proof uses the throwaway backend seed script. Loopback-only controls exercise reports, reassignment,
  completion, task arrival and 80-task stress loading. `GRAPH_DEMO_SCENARIO=busy` adds idle crew on closed tasks,
  taskless idle crew and a taskless failure, including a background-thread resting worker. No installed data or real
  worker tools are used.

**Live | All folding (T255 / D96, web).** Pure data-only rules live in `task-graph-live.ts`,
with regression cases in `test/task-graph-live.test.ts`. Android can port these rules without a layout change:

1. Build the full All graph with the existing archived/closed/resting options first. Only quiet **singles**
   are candidates: kind `todo`, or `waiting_outside` (legacy status `waiting` without derived state).
   Never fold a task with a parent, a visible parent edge at either end, or a positive reported part count.
   This deliberately retains quiet-only families too; family folding is not part of this stage.
2. Exclude the list's `taskSectionOf` needs-you/review/blocked/working/in-progress/closed sections, using
   `waitingOn(...).filter(questionNeedsAnswer)` for old backends. A derived state group is authoritative.
   Also exclude graph attention and any task with attached running or failed crew (workers or jobs),
   even when the task state has not caught up. Paused and blocked-by-task kinds never become candidates.
3. Start with every noncandidate task shown. Follow outgoing `blockedBy` edges recursively to retain all
   prerequisites, stopping at the fixed point (cycles terminate). Do not expand reverse dependents,
   found-while or related links. Remaining candidates form at most two chips, To do then Waiting,
   retaining the All graph's task order. Empty groups are omitted; counts are full group counts.
4. Live removes collapsed groups and their dangling edges only; All bypasses this filter. Opening a chip
   reveals the whole group at its reserved All positions; the same chip closes it. If an opened group
   depends on the other folded group, open that prerequisite group too; closing it closes its dependent
   groups. These group dependencies reach a fixed point, including cycles. Selecting a folded task
   through a task link/search opens its whole group. Expanded groups survive mode switches, but are
   session-only. Live/All alone persists per encoded backend/project scope in `task-graph.mode.v1:`;
   absent, invalid or unavailable storage defaults to Live. Toolbar counts always read the full graph.
5. Idle workers on folded tasks join the existing Resting list, with no age threshold. Opening that group
   returns them to its task rims. View's resting override still shows them at retained positions, without
   a visible parent. Running tasks never fold; failed attached workers protect their task too. Idle
   background jobs retain stage-1 visibility (the Resting list contains workers, not jobs). Mascot
   rendering and motion budgeting use `shownGraph`, plus finish hops only while their parent task is
   shown. Report cues also use shown crew/tasks, so folding cannot leave a mascot or spark on a hidden task.
6. Always solve/retain the **full All graph**, including hidden task/crew slots, before presentation.
   Folding, mode changes and unfolding never run the layout solver or refit the camera. Full-graph label
   reservations also prevent visible captions from shifting. New quiet arrivals reserve their All slots
   and increment chips without moving existing tasks. Chips share a world anchor centred below the
   full quiet row, with screen-sized 40px buttons; the anchor's x stays retained and y only advances if
   new lower rows would overlap it. This advancement is on board updates, never on folding. Initial
   framing/Fit includes that row in both modes; resizing retains the normal camera rules.

**Web task pop-ups (T257 / D96).** `TaskPartsProgress.svelte` owns the list's
unchanged inline parts bar/text and old-backend done/total ring; `TaskFamilyMeta` still owns its
native disclosure. `TaskPeek.svelte` is content only: 360px card or
full-width `layout="sheet"`, using theme tokens and a scrollable body. It composes the list state
glyph/sentence, parent parts progress, direct working/needs-attention parts with a “+ N done” count,
open task questions, Now, three Results bullets, two-line Next, freshness, workers and relation chips.
Legacy tasks fall back to stored status, report prose, counts and historical worker IDs when no
explicit worker assignment is sent. State/parts fields must already be capability-gated as in the list.

Inputs are `task`, optional `tasks`, `questions`, `workers`, `archivedLinks`, `activityEnabled`,
`freshnessEnabled`, `layout` and `taskHref`. Navigation callbacks are `onWorker(workerId)`,
`onOpenTask(taskId)` and `onShowLinked(taskId)`. Optional `onAnswer(question, text)` takes the
adapter to `ProjectBoard.answer(question.id, question.revision, text)` and returns
its conflict-aware outcome. `BoardQuestionCard`'s `optionsOnly` mode retains its option wording,
send/error handling and revision checks but hides replies, clarification, acknowledgment and
expansion controls. Suggested answers are the only mutation in this pop-up; all other task edits
and replies remain in the full sheet.

`graph/GraphPeekHost.svelte` hosts both task and worker previews, with delegated listeners limited to the
graph stage. Mouse hover opens after 250ms; 180ms of leave grace allows pointer travel onto the
card. Keyboard focus opens immediately; Tab enters the card and then continues to the next node,
Shift+Tab returns to the anchor, and Escape closes just the preview and restores anchor focus.
Desktop clicks still follow the task link. Touch/coarse taps open a stage-bottom sheet with focus
containment, close/backdrop dismissal and the selected family's graph highlight. The sheet's 44px
close control is inset inside its padding, clear of the rounded corner. Four pixels of pointer
travel or a second pointer cancels preview opening so dragging and pinching remain gestures.
Card placement reuses the reference-card geometry, clipped to the stage and visible viewport;
resize, camera/position changes and live content growth remeasure it. Removed/hidden tasks dismiss
it; answering an option keeps it open even when the focused option leaves the DOM. Open task
navigates via the existing task href; Show linked retains that task's neighbourhood selection.

The host passes `ProjectBoard`'s capability-gated activity/freshness flags and already-gated state/
parts fields, and answers through the same `ProjectBoard.answer` path as the task sheet.
**Worker preview entry points (T258, part B).** The same host owns one preview at a time,
replacing the old worker tooltip as well. Mascots are keyboard buttons: hover intent/focus opens
a card, desktop click or Enter/Space opens it without navigating, and touch opens a sheet.
Resting rows are buttons that open the worker card/sheet in place (without putting resting crew
back on the canvas). Background-job mascots use the same host with WorkerPeek's Open chat.
`TaskGraph.openWorkerPeek(workerId)` is reached by a task preview's worker rows: it reveals a
resting worker if necessary, opens its folded task's whole chip (and prerequisite chips), centres
the camera, then asks the host to open its mascot's worker preview after the graph renders.
Live/All's `shownGraph` still controls edges, highlights and crew; fold chips never open previews.
The host receives explicit backend/project route scope through TasksView rather than parsing its
storage scope. WorkerPeek's Open task uses the same full task-sheet href as TaskPeek. Transcript
links use normal in-app navigation: the existing conversation snapshot and transcript Back action
return to the expanded graph and its saved camera/Live-All choice; they do not create a new chat
entry. Escape restores the launch anchor and touch sheets retain the host's focus containment.

**Android bubble graph (T263 / D97).**

Native Tasks keeps List | Board | Graph per backend/project, with the old global choice as a fallback.
Graph is now a Compose bubble canvas, not a family/card tree. `BubbleCanvas.kt` draws the web model's
task circles, attention halos, segmented parts rings, neutral family tint blobs and four relation kinds.
Task-state glyphs and tones reuse the list's vocabulary; ID chips remain visible at every zoom, while
two-line titles use the shared full-graph label placement and hide below the small-bubble threshold.
Subtask links are solid; blocked-by links are grey dashed arrows, red when either end is selected.
Found-while and related links appear only around the selection unless View → All links is enabled.
Selection dims unrelated nodes without removing context.

The toolbar shows full-source open/working/attention counts, a shared rounded Live | All track with
the selected segment filled, and View (Closed tasks, Resting workers on the graph, All links, Legend).
Live defaults per project; mode and camera persist in device settings, while expanded fold groups are
session-only. To do/Waiting chips expand in place with prerequisite closure in their own screen-space
row above the bottom control row (Resting left, − / + / Fit right). One measured column keeps 8dp between
the rows, including at large system font sizes; narrow control rows wrap rather than overlap.
The full All graph is solved off the UI
thread before Live membership is applied. Fold/mode changes never solve, move slots or refit.
Pan and pinch change the world-centred camera; floating − / + / Fit controls provide the same actions
without gestures. World paint and the semantic/mascot overlay use retained render layers: pan updates
layer transforms rather than remeasuring every caption. `BubblePaint` paints list glyph paths and native
font-scaled ID/title text in the canvas; semantic hit regions remain independent of the drawn radius.
Fit includes full graph slots and the fold anchor. Resizing preserves centre and zoom.

Official five-state `AgentMascot` composables perch on the shared task-rim positions. Background jobs
are 25% larger with a dashed ring; waiting/failure badges remain visible when motion stops. Only in-view
crew can loop, capped at twelve, and all stay still below 50% zoom or with animator scale zero. Obscuring
sheets/menus also stop decoration. Android live motion (T264) consumes authoritative board/crew reads,
seeding history on first load and socket-generation changes. `BubbleMotionBaseline` uses the vector-checked
report/departure helpers; View, Live/All and Resting changes never invent arrivals or replay reports.
A changed nonempty worker report sends one 650 ms spark to its task rim, followed by one 500 ms expanding
ring. New crew fade in for 300 ms; reassignment uses `interpolateCrewHandoff`'s bounded upward 650 ms arc.
Completion/removal retains the old mascot position for a 1.3 s hop and 400 ms fade; stopped crew only fade
for 400 ms. Animator scale zero, obscuring UI and zoom below 50% immediately clear finite cues/departures
without replay when motion resumes. Loop phases are stable per crew ID. Selected blocked-by dashes march
toward the blocker over 2.4 s by translating retained dash paint inside a segment clip, with no per-frame
edge or task/label repaint. Report sparks/rings, handoff positions, arrival/departure opacity and mascot
poses read animation clocks in render
layers, preserving the canvas's pan performance. JVM tests cover snapshot baselines, no-replay visibility,
real departures, arrivals, vector-backed arcs and the visible twelve-worker motion budget.

The clock-free resting rule moves idle/failed workers without an open visible task into Resting, even
with Closed tasks enabled. Running workers never rest. A bottom-left Resting count opens a native sheet
with still mascots, identity, task and idle/failure age; its rows open the worker preview.

Bubble and mascot taps open the reusable modal `GraphTaskSheet` / `GraphWorkerSheet` (T260). The task
sheet reuses list activity, parts, report Markdown, freshness and options-only question answering; Open
task and relation chips open the full TaskSheet. Show linked highlights all relation kinds in place.
The worker sheet shows exact-conversation Doing now (otherwise last report), failure, task, model,
thinking, isolation and start time. Background jobs use Open chat; their workers use Open transcript.
`graphWorkerRoute` retains the thread; `graphNavigateBack` dismisses worker/task previews before clearing
selection. The phone panel dialog delegates system Back to the same nested resolver as the app bar,
instead of bypassing graph state and popping the panel. Transcript navigation retains the graph route,
selection, expanded groups and camera, so Back returns through
the worker preview to the graph. All controls, bubble and mascot hit regions have 48dp minimum targets.
Each visible node has its full meaningful TalkBack name; labels and toolbar respect system font scaling,
and native sheets scroll. List remains the complete linear accessible reading path.

The old card model/layout/edges, family dots, family picker, card canvas and their generators/JSON were
removed. Shared sheet labels, resting semantics, change helpers and mascot primitives remain; no old
tree geometry drives this canvas. The old web family modules remain where other web code/tests use them.

**Android bubble foundation (T262 / D97).** The Android canvas uses the same bubble graph as web, not the
native family/card tree. Pure Kotlin under `features/tasks/graph/bubble/` supplies its model and geometry.
`TaskGraph`, `GraphNode`, `GraphEdge`, mutable Double-precision `GraphPosition`, `GraphCamera` and `GraphLabelBox`
mirror the web world model. `buildTaskGraph`, `graphNeighborhood`, `visibleGraphEdges` and `graphLabel` preserve
node order, radii, task-only failure attention, resting crew and all four task relation kinds. Crew have parents
but never relation edges. `reconcileGraphPositions`, `stepGraphLayout`, `settledGraphPositions`,
`placeGraphCrewOnRims` and the position/handoff interpolators preserve the web FNV seed, bounded 70-tick solve,
retained task slots and caption-aware free-slot search. Siblings use explicit UTF-16 identifier order on both
platforms rather than device locale collation; ordinary task/worker fixture placement is unchanged.

`graphFoldGroups` and `liveTaskGraph` adapt bubble membership to T259's shared candidate/prerequisite/expansion
rules in `GraphFolding.kt` (not a separate rule implementation). Solve the full All graph first; chips and Live
visibility never change task coordinates. `graphFoldPosition`, `renderedGraphNodes`, crew viewport/motion,
departure and report-cue helpers are also pure. `fitGraphCamera` and `placeGraphLabels` match web padding,
zoom bounds, two-line captions and collision checks. `panGraphCamera` and `zoomGraphCamera` share the web's
screen-delta/world-centre convention and zoom clamp; camera gesture vectors cover both limits.
IDs always show, while titles on small bubbles hide below
0.6 zoom. `graphCounts`, `graphCaptionScale` and `graphEdgeSegment` were extracted unchanged from
`TaskGraph.svelte` into `task-graph-presentation.ts` and ported. Counts read the full source, not Live membership.
Android camera load/save helpers validate finite centres and 0.08–4 zoom, using `DeviceSettings.projectBubbleCamera`
under separate backend/project keys; absent/invalid cameras return null for first-fit, and resizing preserves them.
These are preference transforms; the canvas stage connects them to the device store.

`apps/android/scripts/graph-bubble-vectors.ts` generates `test-vectors/task-graph-bubble-v1.json` from the actual
web functions. Shared inputs and compact scenario lines keep the oracle below the repository snapshot size cap.
It covers busy 90-task desktop/phone views, closed visibility, resting variants, derived states, recursive fold
prerequisites, retained arrivals/closing/reassignment, cycles/missing parents, Unicode ordering/titles and worker
motion. `BubbleGraphTest` compares membership, labels, counts, radii, folds and visibility exactly; geometry has
at most 0.5 world-unit tolerance (zoom/label scale 1e-9, energy 1e-6). Retained task x/y are checked exactly.
Root `bun test` now runs all three Android graph generators with `--check` (the earlier two were manual only),
and Gradle tracks the bubble vector file as a unit-test input. Canvas rendering and gestures remain T263.

### Ticket and pull request links

Decided with the user on 2026-11-06 (cards on 2026-11-07). Contract in `packages/protocol/src/refs.ts` (features
`ref-status` and `ref-details`).

- **Link settings per project.** `ProjectLinks`: a Jira site, ticket prefixes ("EX") and GitHub repositories
  ("owner/name"), in `project.json` as `links` (null: filled in automatically) and in `ProjectSummary.links` (optional,
  with `detected`). Filled in by the server (`project-links.ts`) from the project's git remotes (jj's without git),
  the prefixes named at least three times in the last 300 commit subjects, and the host's `acli` login, taken as the
  Jira site only when the commits name tickets. Editable in project settings ("Tickets and pull requests"); "Fill in
  automatically" sends `links: null`.
- **One resolution.** `resolveRef` (protocol) is the only place a ref becomes an address, used by the app for links
  and by the server for status: GitHub and Jira URLs as themselves, `#123` only with exactly one repository,
  `name#123` for a repository the project has, `owner/name#123` always, `EX-1234` through the Jira site. In running
  text (`refMentions`) a key links only with a listed prefix, since "UTF-8" has the same shape; a ref links whatever
  its prefix.
- **Where text links.** Every `Markdown` on a project screen (chat replies, task reports, worker reports, files)
  through the `ref-links` context, user messages and the task sheet's title; never inside code spans or blocks,
  Markdown or HTML links, tags or addresses. Row titles stay plain: the row is the task's link.
- **Chips open their target.** A row's link starts at its title and stretches over the row (`::after`); the ref
  chips sit above it (`.ref-chip`, `z-index: 1`), so neither link is inside the other and a click on a chip opens its
  ticket or PR in a new tab without opening the task. On touch screens a chip's tap area reaches past its edges, and a
  tap opens its card instead (below).
- **Live state.** `refs.status` answers the state of the refs the host can read: pull requests (open, draft, merged,
  closed, checks passing/failing/running on the latest commit) and issues through `gh api graphql` (one query for up
  to 40, about one point of GitHub's 5,000 an hour), Jira tickets through `acli jira workitem search` (one search for
  up to 50, only for the site `acli` is logged in to). Cached on the server (`ref-status.ts`): open things 2 minutes,
  finished ones and missing ones 30 minutes, concurrent asks share one read, a failed read keeps what was known, and a
  source whose tool is missing, logged out or rate limited rests 10 minutes. What cannot be read is left out, never
  an error. The app reads the board's refs when they change, every 2 minutes while the page is visible and on coming
  back to it (`ProjectRefStatus`). Chips get a dot in the task tones (open like working, draft or not started like to
  do, merged or done like done, closed like dropped, failing checks like blocked); the sheet lists each ref with its
  state in words and its title.
- **Cards.** Every link to a pull request, issue or Jira ticket on a project screen has a card: chips on rows and
  board cards, the task sheet, linked keys and numbers in chat, reports and user messages. One `RefCardHost` per
  screen listens to the page (no wrapper per link, so `{@html}` Markdown links get cards too). A pull request's card:
  repository and number, title, author, state, branch → base and whether it conflicts (while open), checks counted
  ("16 passed, 1 failing") with the failing ones named, reviews (approved by, changes requested by, waiting on), lines
  added and removed, files, last update. An issue: people, labels, comments, the start of its description. A ticket:
  key, type, status, title, priority, assignee, reporter, parent (the epic), sprint, the start of its description,
  last update. All: the tasks whose refs name the same thing (by `refIdentity`, so `#12` and its URL are one; each
  opens the task sheet) and an "Open in GitHub" / "Open in Jira" button. With a mouse it opens after 400 ms of hover
  (150 ms when moving from one card's link to the next) and stays while the pointer is on it; keyboard focus opens it,
  Tab from the link goes into it, Escape closes only the card (not the sheet it sits in) and gives focus back; a click
  on the link still opens GitHub or Jira. On a touch screen a tap opens the card and not the link; a tap elsewhere
  closes it. Inside a dialog (the task sheet) the card is placed in the dialog, so its focus trap and outside clicks
  leave it alone, and it stays inside the dialog's visible part; elsewhere it sits under its link, over it near the
  bottom, kept 8 px inside the window (`placeCard`). Code: `lib/ref-card.ts`, `RefCard.svelte`, `RefCardHost.svelte`.
- **Details on demand.** `refs.details` (one ref) is asked when a card first opens, through `gh api graphql` (one
  query; GitHub's check tallies by state, more pages of checks only to name failing ones) and `acli jira workitem
  view --fields *navigable` (the sprint field is found by its shape, since each site numbers its custom fields).
  Cached on the server (`ref-details.ts`) for a minute, finished things 10 minutes, missing ones 5; asks that arrive
  together share one read; a failed read answers what was known; a missing or logged-out tool rests 10 minutes. The
  app keeps an answer for a minute too. Without the tool, the login or the feature the card shows what is known: the
  label, the link, the state last read for the board and the tasks naming it, never an error.
- **Older clients and backends.** Everything is optional on the wire: an older backend sends no `links` and lists no
  `ref-status` or `ref-details`, so only full URLs link, no state shows and cards carry only what the app knows; the
  Android app ignores all of it.

### Pull request catalogue and attention (T575, Find)

The optional `pull-requests` feature adds `pull-requests.list` (no project argument, one backend catalogue),
`pull-requests.changed` (the current catalogue), and `pull-requests.later` (account, canonical URL, attention key,
expected Later revision and deadline or when-last). These require the feature in the client hello. A list subscribes
the connection; disconnect unsubscribes it. The web backend store and Android backend session hold the current
catalogue, not separate copies per screen. No request can post anything to GitHub.

`PullRequestReader` only searches when a non-archived project links a GitHub repository. Setting
`KEMIRI_PULL_REQUEST_POLLING=off` in the backend's `server.env` disables these searches, including list reads
and the shared review-request schedule. A skipped read does not advance schedule baselines. Opening a specific
pull request remains independent. `kemiri doctor` lists `gh` as optional and a missing executable is reported
separately from sign-in failures. Searches use the active host `gh` login and a 45-second command timeout.
The initial search combines the viewer login, account-wide `review-requested:@me` and `author:@me` searches and up to ten repository searches per
GraphQL call. Each search reads the 50 most recently updated open pulls (100 for review requests to preserve the
schedule's limit); a truncation flag is displayed if GitHub reports more. Further repository batches use one call
each. The waiting search includes pending reviewers and recent request events, read by the existing schedule
parser. Team membership is read only when a team is requested and cached for one hour (ten minutes after failure),
reset on account change. With the feature enabled the event schedule's reader consumes that same result, including
its event identities, and no longer issues a separate search. The disabled feature keeps the standalone schedule
reader. Both timers and concurrent device reads coalesce around one two-minute GitHub snapshot; a failed read retains
the last good list and rests for ten minutes. The background reader runs for linked projects even without connected
apps so phone alerts can arrive. Archive changes invalidate the cache; archived repositories are excluded from
project links, although an account-wide search may still find them. A poll in which the login changes between
batches is rejected. The account is always named; credentials and cached PR contents remain private to the backend.

Web and Android group the list by Waiting for your review, Yours and Other open. The single-line toolbar shows
account, backend and freshness. The input filters locally and opens a pasted GitHub pull link or number on submit.
Rows without a project still open on GitHub. The web panel unfolds with the wide tab row and lives in More when
space is tight. The catalogue adds only author name and avatar URL, created time and total comment count to the
existing fields. The one-line preview uses `bodyText`; CI and review decisions use plain words without reviewer
names. Devices load public GitHub avatars directly and show initials until a picture loads.

A project row opens an overview before any code fetch on phone widths (web dialog, Android panel screen). Review
changes opens the private code review, whose Details sheet embeds the same overview and keeps review-specific controls.
On wide web layouts (640 px and up, with `pull-diffs`) a row goes straight to the code review and no dialog appears.
There the overview was first built into that view as a borderless band under the header (T698 replaced the band with the pinned Overview tab, see "Overview first pull request review on wide screens"; the text below describes what it carried, all of which the Overview page keeps):
author picture, who opened it and when, state, branches, review, checks, merge state and size, then the first
paragraph of the description in two lines. Show details unfolds, inside a scroll area capped at about 46% of the
window height, the full Markdown description, people with pictures and review state, failing checks, comments on
the code, linked issues, labels, milestone, commits, folders and every review thread; Open on GitHub stays in the
band. The band replaces the Details button and sheet, so nothing the dialog offered is lost, and Review changes is
unnecessary because the code is already open. Backends without `pull-diffs` keep the dialog at every width. Android
has no two-pane or wide code view for pulls (its wide mode covers only the sidebar and settings), so its pull panel and
Details sheet are unchanged. `packages/server/scripts/pull-overview-demo.ts` serves synthetic bakery pulls through a
fake `gh` and a local Git remote for proof.
The overview uses the existing coalesced `refs.details` cache: one minute for open and draft pulls, ten for
closed and merged. An unsuccessful refresh keeps the last successful pull with a stale marker. The GitHub item
query adds a Markdown body, merge state, reviewer profiles, milestone, up to 30 labels, assignees and closing
issues each, folders for the first 100 files, the latest three commits and a commit count. It summarizes the
first 50 review threads with the last reply per thread, omitting protected paths from the comment preview.
Checks retain the existing follow-up pagination for missing failure names. The clients render descriptions with
their usual Markdown components, replacing inline pictures with links to the GitHub pull. The overview does not
fetch code, post to GitHub or change the two-minute poll. Both clients' reference cards include Review in Kemiri.

Review requests and own pulls with requested changes enter the cross-project Needs you sidebar. Client projections
deduplicate the same account/URL across backends. The backend identifies event-created review tasks by their
harness-created request marker and ref, and adds the linked task IDs and whether their board attention already
covers the request. It updates this projection on board changes, and reads existing event-schedule boards when
first loading the catalogue. If a task already has attention, its existing row replaces the bare PR row; a single
review row carries both the PR and task label and opens the PR. Other board asks and failures retain their priority.

New waiting review-request events send `pull_review_requested` through the existing notifier (important alert level,
canonical `pullRef` destination and hashed account/PR/event key). The notifier's durable claim prevents repeats
across polls and restarts. In-app alerts and history are filtered from legacy connections; new clients advertise the
kind in push registration, and older ones cannot register it. Existing quiet hours, mutes, presence and device
preferences apply. The new kind is part of the default notification preset, migrated only for unchanged defaults.
Later or a withdrawn review request resolves its current alert via the existing clear stream.

Uncovered PR attention supports the same work-day Later choices as board attention. The backend validates the
account, exact request key, expected revision and deadline (up to 30 days). The record is written atomically in
`pull-request-later.json` with mode 0600, independent of the GitHub copy. Both clients remove it from Needs you and
show it under Later with Bring back. A returned deadline or a new request event restores attention; when-last also
checks outstanding local board and PR attention at each poll. The linked task's existing Later record is respected;
when its board review supplies the shared row the clients use board Later instead. No Later write reaches GitHub.

The active login is used (no account selector); the catalogue CI is a rollup. The first catalogue page explicitly
reports truncation instead of claiming a complete list. Own pulls with requested changes are labelled “Changes
requested on” rather than “Review” in Needs you and Later.

### Private pull request review (T576, Read)

The optional `pull-diffs` feature requires explicit client negotiation. `pull-review.get` takes a project and
`{kind: "pull", ref}` (linked repo and pull number or URL). It returns the account, description, checks, commits,
review-thread snapshot, exact head and merge base, changed files, private viewed marks and reviewed baseline.
`pull-review.file` adds the observed account/version, mode (`all` or `since`), destination path and optional
reveal. `pull-review.viewed` adds the exact content hash and boolean. `pull-review.remember` remembers the pinned
version locally; neither of the latter calls submits a review or updates GitHub.

`PullReviewService` queries `gh api graphql` on demand, independently of catalogue polling. Concurrent opens
coalesce and reuse a 30-second snapshot (ten minutes after a failed refresh with a last good read for internal lookups;
explicit review opens retry failures without waiting for that cooldown). One query
reads up to 100 threads, 50 replies per thread and 100 checks; thread and reply truncation are visible. The actual
GitHub point cost is not measured. No background detail poll runs. The backend fetches only exact observed head
and base tip into a mode-0700 bare repository under private data, using HTTPS and the active gh credential helper.
On the first open (including an upgrade of an older private copy), the private Git store points its alternates at
the matching project clone's common Git object directory. Git worktrees, colocated jj and jj's internal Git store
are supported. Git negotiates against the alternate refs and transfers only missing objects. No project refs,
configuration or object files are written. If a read fails because borrowed objects may have disappeared, the
backend detaches the alternate and refetches every private pin by exact hash before retrying the read. To support
Git 2.34 without `--refetch`, repair fetches into an empty private bare store so incomplete local history cannot
suppress the transfer. It installs the resulting packs in the original store, leaving pins unchanged. An interrupted
repair remains marked for retry; if the remote can no longer provide a pinned object, the read fails rather than
silently substituting another version. Without a matching clone, and after detaching one, the private fetch uses
`--filter=blob:none` and Git fetches missing blobs on demand using the same restricted authenticated transport.
The changed-file list needs changed blobs for its line statistics, but unchanged file contents and old history blobs
are not downloaded unless needed. Lazy fetching is enabled only in the private review and replay stores.
Metadata has a 15-second command deadline and the private fetch and any repair share a one-minute fetch budget.
The web client waits up to 75 seconds for the review response, separately from the ordinary connection deadline.
After five seconds it explains that fetching is still in progress. Failure or timeout replaces
the initial loading state with an error and Retry; if a previous version is available, it remains visible with a warning.
No checkout, hooks, external diff, submodules or fetched code runs. The merge base and full blobs come from Git,
not a GitHub patch. All reads require a linked project and a server-observed version. The existing bounds and
protected-path behavior apply. Private account-specific review records are written atomically in mode 0600;
each remembered head and base stays referenced even after a force-push or a restart during a record write. Viewed
uses file content identity, not commit ID; a deleted file has its own identity and stale marks are removed on refresh.
For the same merge base, Since my review compares earlier head to current head. For a changed merge base, scratch
Git objects replay the earlier changes onto the new base and compare that tree with current head; conflicting
paths compare the old and new heads and display a warning. Scratch objects are removed after each read.

The web opens this source in ProjectChanges and Android uses the existing compact change header, file sheet and
UnifiedChangeDiff. Both offer all changes, since my review, viewed marks, descriptions and named checks. GitHub
threads are read-only; resolved threads fold, outdated quotes relocate only on a unique matching line, and
earlier threads are listed separately if no line can be mapped. The details include all threads, including ones
on files no longer changed. Both keep the GitHub link. Older servers still open reference detail cards.

### Private pull request agent reads (T578, Agent help)

A negotiated `pull-review-notes` feature adds `pull-review.notes` (get, start, accept, dismiss). Both review
screens show a private summary, ranked risk map and line notes. Start is explicit, for open pull requests only,
and names the project's first worker model before sending changed code to it. The background model job uses the
same restricted tool loop as internal memory jobs, not the shell-enabled worker runtime. The only callable tool
reads the before/after blobs or bounded patch of a listed, non-protected changed file from the private copy;
no checkout, shell, network tool, GitHub write, install or test tool is available. The report is JSON, and every
note's exact quote and line are checked against the file actually read. Invalid reports fail without saving notes.

One run per project, pull request and account is in flight. Results and dispositions are stored privately by
version in a mode-0600 record; new pushes make older results stale and prevent acceptance. A restarted backend
marks incomplete jobs failed. Clients poll this record while the review is open. Accept and Dismiss are app
requests, not model tools. When the submit feature is enabled, Accept inserts a line comment into the shared private draft transaction. The
`acceptPullReviewNote` adapter verifies the version and persists the draft before marking a note accepted. No agent note posts to
GitHub. This is a changed-file pre-read, not a full repository agent checkout or side-chat job.

### Ask and follow up on pull requests (T579)

The negotiated `pull-review-notes` response advertises `helpSupported` for newer clients. Ask opens a private
chat in the existing code Chat tab or phone sheet, with the private reader as the default pull review recipient
(T591). The explicit Coordinator recipient shows a warning naming the receiving model; the reader and coordinator
keep separate drafts. Explain hunk prepares its before/after chips and a question for the selected recipient.
The Review tab holds the existing private draft controls; the submit preview and hold remain unchanged.
The reader never receives access to a coordinator transcript. The chat sends up to eight previous question/answer pairs from the same head, and uses the
first worker model with the same one-tool restricted loop as pre-read. Ask accepts the shared `codeAnchors` array. Every chip must name a readable changed file in the same pull
request; supplied ranges, hashes and quotes are checked against its pinned blob before model admission.
The answer's line citations must match
exact lines actually read. A user can save a cited comment through the existing revision-checked draft save;
answers never enter drafts automatically, and the chat has no submit tool. Earlier-head answers stay marked and
cannot be drafted against the new version. The chat lasts for the open review screen.

Check after pushes explicitly refreshes the review and checks unresolved threads that include the active account's
comments and accepted notes from earlier heads. No model job runs on a polling request. The tool is limited to
server-observed concern paths for follow-up, including bounded head blobs of files no longer in the diff. Protected,
binary, oversized, missing and incomplete-thread evidence cannot be judged as addressed. Follow-ups are private,
head/base-specific assessments with a reason: looks addressed, still open, changed nearby, or not checked if there
is insufficient evidence. They are saved separately from notes, and never resolve a GitHub thread. A user can ask
again after another push. The server refuses to apply an old result to the new head.

Run tests in isolation returns a refused check line. The existing QuickJS sandbox is not a shell sandbox, and ordinary
worker execution does not remove credentials or network access. No project can enable arbitrary PR test execution
until there is a verified isolated command runner; no checkout, command or PR code executes from this action.
Submit preview locates replies and resolutions with the file, side, line and first words of the thread rather than an
opaque thread ID. The stage 3 posting flow remains the only path to GitHub mutations.

### Private pull request drafts and submit (T577, Answer)

`pull-review-submit` is an explicitly negotiated feature layered on `pull-diffs`. The app's Tickets and pull
requests settings use `pull-review.posting` (project ID, optional enabled boolean). No setting file means off.
The draft and posting setting are private atomic mode-0600 JSON files in a mode-0700 directory. The draft key
includes the active account, canonical repository and pull number; posting permission is separate per project.
`pull-review.draft` reads a draft and receipt; `pull-review.save-draft` replaces items, summary and verdict with an
expected revision. Both identify project, PR, account and exact head/merge-base. A stale revision is refused; a
stale-head draft stays private until discarded. `appendDraftItem` is the same revision- and anchor-checked seam
for explicitly accepted agent notes. No agent tool can submit or enable posting. Existing authenticated app
connections enforce device authorization, with local/auth-off operation following existing backend authority.

Line/range drafts validate the quoted lines against the private Git source. A reply or resolution names a known
thread. Drafts, suggestions and replies save only locally, including when posting is off. Clients display private
line drafts differently from posted threads and share saved revisions through backend reads. A draft conflict is not
silently merged. Drafting is on All changes; the earlier version remains readable in Since my review.

`pull-review.preview` takes the draft revision and performs fresh read-only GitHub preflight. It verifies the account,
head, current thread permissions and exact REST diff hunks. Suggestions on the new side in the diff are GitHub
suggestion fences; other suggestions are plain proposed replacements. Outside-diff lines become quoted summary
items, explicitly labelled in the preview. An existing pending GitHub review blocks submission rather than risking
publishing unseen comments. The preview is stored privately and ties all payloads to the revision, project and head.
It shows the account and computer, exact item text, verdict and resulting summary. A changed head must be read and
a new draft written; this stage does not silently transfer an approval or draft to a newer SHA.

`pull-review.submit` takes the preview ID and stable submission ID. The backend durably records a ten-second hold,
without any GitHub mutation. `pull-review.cancel` takes submission ID and cancels a still-live hold. After the hold,
the backend rechecks the project switch, device authorization, the exact account/head and previewed thread state.
It uses one pending review pinned to that head, adds replies in the pending review, rechecks identity and head, then
publishes exactly once with the selected Comment, Approve or Request changes verdict. Resolutions follow that
publish using the same explicit submission. Before each resolution or reopening, the backend checks the active
`gh` account, device authorization and project switch again. If a check fails it keeps the remaining choices
in the draft without changing the posted receipt. Draft text is sent through gh JSON stdin, not command arguments.
A preparation failure deletes only a confirmed private pending review, retaining drafts. When the initial add
response is lost before any publish attempt, reopening checks for a pending review by account, pull and head.
The backend never adopts or deletes an unconfirmed review. Once GitHub confirms none remains it unlocks the draft
and requires a new preview and explicit submission. A lost publish response
is uncertain until the recorded review ID is confirmed via a read; it cannot be blindly retried. A backend restart
during the hold never resumes posting. Receipts and submission IDs survive restart, and failed resolutions remain
private draft choices. The backend remembers the submitted head and refreshes the read snapshot on success.
No live GitHub writes are used in tests; the opt-in synthetic gh fixture records every REST argument and GraphQL
variable. Editing or deleting already-posted comments, offline device persistence, an existing pending review's
import, and automatic draft relocation to a different head are not part of this submit path.

### Quiet bar and dock pull request review (T697)

The pull request review screen gives the code about four fifths of a phone. One 48 dp bar says where the reader is
and one floating dock holds what the reader does. Nothing in the protocol changed.

**Bar.** Back, the file name with a chevron, find a file, and More. The second line reads `#N · i of n · +a −d` and
adds `since my review` in the accent colour when that mode is on. The name opens the Files sheet; Search opens the same
sheet with its filter focused. The Files sheet starts with the All changes / Since my review switch, which More also
offers as a tick item. More holds About this pull request (the overview, moved out of the bar), Since my review, Wrap
lines, Refresh, Open files (with the tab count), Earlier threads and Remember this version. The open-files badge shows
in the bar only from two open files. On Android the bar slides away while the code scrolls down and returns on the
first scroll up (a `NestedScrollConnection` on user drags, never on flings; TalkBack keeps it); the dock stays.

**Dock.** Previous, Viewed and Next on the left; Ask and Review on the right. Viewed only toggles and never moves to
the next file. Ask opens the existing chat sheet, which hides the dock while it is raised; the sheet carries the
Private reader / Coordinator switch and the privacy line, the pre-read summary and a "Read in this order" list, and
Check after pushes and Run tests in isolation as quiet links. Review shows the draft count (it bumps when one is
added) and a lock while posting is off. It opens one sheet: comments, GitHub threads, summary, verdict and the footer.
With posting off the footer says so in plain words, with Turn posting on (Project settings → Tickets and pull
requests) above a disabled Submit. With posting on it reads "Posts as ACCOUNT from BACKEND" and Preview and submit.
After Submit the dock becomes a ring that drains with "Posting in N s · Undo", then Review reads Posted.

**One line above the code.** Notices (error, partial file list, replay conflict) and the agent pre-read share the
slot above the code. The pre-read is one row: closed it says Pre-read with agent · private, opened it names where the
code is sent and offers Start pre-read, while reading it pulses, and once read it says `Read this 2nd` with the reason
(or Low risk) and opens the Ask sheet. The risk map and summary live in Ask. An agent note's Accept is now Add to
draft. Explain is a small pill at the end of a hunk's first changed line. Folds are 30 dp hairline rows. Threads, agent
notes and private drafts are slim rails (a coloured edge, a soft fill, no outline).

**A tapped line** is picked and a small bar above the dock offers Comment, Ask and Copy (Comment only when drafting is
possible, Ask only when chips are allowed). The old Comment button, Draft count button and Posting off label are gone.
The comment editor is its own sheet (quote, text, Suggest an edit, and Change lines for the range).

Android: `PullReviewScreen.kt` composes the screen; `PullReviewChrome.kt` has the bar, dock, line bar, rails and the
agent line; `PullDraftControls.kt` owns the private draft state and the Review, comment and preview sheets and
publishes what the dock needs through `PullDraftHandle`. Nothing polls while the screen is idle: the draft loads once on
open and each time the screen resumes, and reloads every 700 ms only during the ten second hold and while publishing
(and every 2 s while the first load has not arrived). The agent notes load the same way and repeat every 2 s only while a
pre-read is running (`pullDraftPollDelayMs`, `pullNotesPollDelayMs`). The comment editor refuses empty, non-numeric,
zero, out of order or past-the-end line numbers: Save stays off and the fields show a hint (`lineCommentTarget`).
`UnifiedChangeDiff` gained `trailing` (the Explain pill),
`tapSelects` and the hairline `ChangeFoldRow` (used by every diff screen). The Files sheet takes a header slot, a title
and `focusFilter`. The pull request route passes `reviewFooter = true` to `CodeChatScreen`, so the chat peek bar is not
drawn: the dock's Ask replaces it. Proof recipe: `packages/server/scripts/pull-overview-demo.ts` now builds a longer
synthetic diff, scripts the fake model's pre-read and answers and seeds two private drafts.

**Web at phone width.** The same screen, below 641 px, for a pull request (task, commit and working changes keep their
phone header). `PullPhoneBar.svelte` is the bar (More is a popover; the open-files badge is the existing compact
`CodeTabs`, now bindable so More can open it) and `PullPhoneDock.svelte` is the dock with its line bar and the
ring-and-Undo hold. `ProjectChanges.svelte` hides the old toolbar, file row and draft row when `phonePull` is true,
slides the bar and the notices/agent line away on scroll (a capturing scroll listener on the section, reading the
CodeMirror scroller) and keeps the dock. `PullDraftPanel.svelte` takes `phone` and `dockState`: on a phone it publishes
count, posting, seconds, posted and the doors into the draft, and shows the Review, comment and preview sheets itself
instead of registering a Review tab in the chat dock. `PullAgentReadCard.svelte` has a one-line `phone` form; the risk
map and summary moved into `PullReviewHelp.svelte` (Read in this order), and `ProjectChat.svelte` replaces the
recipient select with a switch and draws no peek button for a phone pull request. `CodeComparison.svelte` gained
`explainPills`, `pickedLine` and `onPickLine` (tapping an after-side line picks it); `pull-thread-editor.ts` draws the
rails, the Explain pill widgets and the picked line, and the phone hairline fold style. Wide screens keep the overview
band, toolbar and cards, apart from the shared rail look and Add to draft. The viewer still leaves unchanged stretches
open while threads or drafts exist, so hairline folds show only without them.

### Overview first pull request review on wide screens (T698)

At 641 px and up, a pull request opens on a pinned **Overview** tab and the code takes the whole pane once the reader picks
a file. The old stack above the code (overview band with its capped scroll box, toolbar, draft row, agent card, notices
and the permanent "remembered" line) is gone. Phone widths keep the Quiet bar and dock. Nothing in the protocol changed.

**Top bar** (`ProjectChanges.svelte`, `pullHeader`). Close, Pull request / Files, the title with the **glance line**
(state, checks, a counted review such as "Approved by 2, waiting on 1", and size; `glanceParts` and `reviewGlance` in
`code/pull-reading.ts`), then Ask, Review, Unified / Split and More. One click on the glance line, or on the Overview tab,
toggles between the Overview and the code. `PullBarActions.svelte` draws Ask and Review. Ask opens the Chat tab of the
side panel and shows a dot when the chat wants a look; both buttons close the panel again when pressed while it shows
their tab. Review carries the draft count (it bumps when one is added) and a lock while posting is off, and opens the
Review tab. While a review is held it is replaced by the ring "Posting in N s · Undo", then Review reads Posted.
`PullDraftPanel` now publishes `dockState` at every width (it also carries `error`), its old wide row is gone, and the
Review tab ends in a sticky foot with "Preview and submit" (or, with posting off, the lock line, Turn posting on and a
disabled Submit, plus a Receipt link after a submission). More holds Refresh, Remember this version (with
"Last remembered <time>" under it), About this pull request and Open on GitHub (`PullMoreMenu.svelte`).
`CodeDock.current()` tells buttons whether the panel is open, which tab it shows and whether the chat has news; the
floating chat pill is not drawn for a pull request at any width, and the panel starts closed for a pull request on a
device that has never saved a panel state (Ask and Review bring it in).

**Overview tab** (`PullOverviewPage.svelte`, fed by `createPullOverview` in `pull-overview.svelte.ts`, which loads
`refs.details` once for both the glance line and the page). It is the first, pinned entry of the open-files row
(`CodeTabs` takes an `overview` prop; it is not a tab record). The page fills the pane and scrolls: who opened it with
Open on GitHub and the Start reading button, title, branches, tiles for Review, Checks (with a segmented bar), Merge
and Size, then the pre-read card, the full description, all review threads, and people, checks, comments on the code,
linked work and commits beside them. The changed files list stays on the left, and All changes / Since my review sit at
the top of it (`ChangedFileTree` has a `header` snippet). `PullAgentReadCard` has three forms: the phone's one line and,
for the Overview, a card that offers the pre-read, pulses while reading, then gives the summary and "Read in this order".

**Address.** The URL decides the view: an address with no `diffPath` shows the Overview, so Back and Forward move
between the Overview and the code. Moves out of the Overview (Start reading, Keep reading, a file in the list or the
read order, a file tab) push a history entry (`openDiff(href, push)`, `navigateGroup(..., push)`, `activate(id, push)`);
moves between files keep replacing the entry as before. Choosing the Overview pushes the same address without its diff keys.

**First visit and returning.** Start reading goes to the first file of the pre-read's order, else the first text file.
Once any diff has been open for a pull request, the device remembers it (`pull-started:<pull URL>` in the code resume
store). A later visit whose address names no diff opens the code at the remembered file instead (`pendingResume`);
the Overview is for the first visit and for the tab or glance line. After that the button reads "Keep reading · <file>".
The wide layout needs the code tab store; with browser storage disabled the old behaviour (first file opens) remains.

**Reviewing.** Only the tab row, the file line and the compare row sit above the code. The file line shows the path
(folder muted), `File i of n · +a −d`, and after a pre-read "Read this 2nd" with the reason (or "Low risk"), which opens the
Chat tab; Viewed is a tick toggle (still a checkbox). After a pre-read the file list also shows small reading-order
numbers (`ChangedFileEntry.rank`). The compare row gained **Comment** (`CodeComparison` `onPullComment`: the selection, or the
first visible line, opens the Review tab's draft editor); Wrap, Ask, Copy link, Explain hunk and Previous / Next are unchanged.
Notices are one line under the tab row, only while they apply (an action error, the Retry notice for a failed or stale
read, a slow fetch, a partial file list, a replay conflict); with several the first shows and "and N more" follows, all in
the tooltip. The hidden, binary, too-large and conflict states, inline notes, threads and the side panel contents are unchanged.

Proof recipe: run `packages/server/scripts/pull-overview-demo.ts` and the web dev server, store the backend under
`aiki.backends.v1`, and open `/b/<id>/projects/<project>?pullReview=<pull URL>` at 1440 × 900. `DEMO_POSTING=1` turns posting on for the
Undo ring (the fake `gh` cannot confirm a post, so the review ends as uncertain and never reads Posted).

### Live task references in prose (T204)

Web `Markdown` and Android `RichMarkdown` apply the chat's task-mention linker to all rendered
prose, not just chat turns. On web this happens on parsed text tokens; on Android it uses the
existing parsed-text linkers. Code spans/blocks, images and existing Markdown links are not
rewritten. Known `T…` IDs use the board's live title/status; missing IDs stay plain. Streaming
mentions at the source tail still wait. Web rendering caches include the linked tokens, so a board
refresh cannot leave stale links.

Task descriptions/acceptance, report sections, feedback and handling notes,
questions/answers/warnings, decisions and their why, timeline fact labels/details (including folded
detail previews), snapshot labels/titles/rendered reports and task chat share this path.
Relation/ref rows keep their existing links. Titles retain plain-text reference linking. Raw
source-diff lines remain literal source, like code; task cards, Needs you and navigation/group
labels keep their stripped/truncated summaries.

Task previews were not previously part of the chat's external-reference cards: task IDs opened
directly. The web `RefCardHost` now also recognises same-page task links, reusing its
hover/focus/tap placement, keyboard handling and dialog portal. Android's shared `ProvideTaskLinks`
owns a task-preview bottom sheet; Markdown task taps request it. Both show ID, title, status and
Open task; explicit missing web task links say not found. Ordinary task link clicks and relation-row
navigation are unchanged.

Existing GitHub issue/PR and configured Jira references retain the same highlights and external
previews throughout task prose. Bare question/decision IDs, artifact IDs and commit hashes have no
generic live-reference matcher in chat, so none is invented here. Artifact/commit chat cards and
ordinary external URLs retain their existing dedicated behavior. No protocol/backend changes or
reference fetching are added.

### Task links and feedback

Artifact reviews (T215 / D88) are plain Markdown: `Comments on "…"` followed by an
`(artifact <id>~<n>, <file>)` line. Main and background coordinators answer Clarify and put the answer in the
feedback note when it came as task feedback. Change, Show differently and Cut read that snapshot with
`artifact_read`, edit the copy and re-save with the same name/scope. Keep preserves that part in a rewrite.
Task feedback is marked handling, then addressed, naming the new version if one was made. No new wire format
is needed.

Decided with the user on 2026-11-09 (decisions D23 to D25). Contract in `packages/protocol/src/board.ts`, feature
`task-links`; code in `packages/server/src/board.ts` (links, feedback, timeline), `workers.ts` (events and prompt),
web `TaskSheet`, `TaskRelations`, `TaskFeedback`, `TaskTimeline`, `TaskRelationChips`, `TaskFilters`, `lib/task-relations.ts`.

The problem: an agent that finds a bug or more to build while working files it as a new task with nothing tying it to
where it came from, and every round of feedback grew the description. The fix is links between tasks, feedback as
its own list, and a timeline; the description stays the original ask and the report stays "where it is now".

- **Four kinds of link, each shown from both sides.** Stored on the task that declares it (`parent`, `foundWhile`,
  `related`, `blockedBy`); the board view derives the other side (`subtasks`, `ledTo`, `blocks`).
  - `subtask of` / `has subtasks` (`parent`): a required part. The parent shows direct-part progress
    (`subtaskCount`, "2/5 done"; dropped parts are left out). An agent cannot send a request to review/waiting
    before its direct parts are done, dropped or waiting. An owner close with open parts still needs the explicit
    close/follow-up choice. At most one parent; no cycles through any depth. See "Task states (T208 / D86)"
    for rules and the later D135 migration.
  - `found while working on` / `led to` (`foundWhile`): the origin of an unplanned task discovered during work on
    another. At most one; no cycles. Work needed for the request gets `parent` only, even if unplanned. If both
    point at the same task, keep the parent: saves and parent links remove the duplicate origin, and an origin link to the existing parent is
    ignored. Tool replies explain this. `normalizeBoard` cleans existing duplicates on load, including archived tasks,
    without changing any other link; historical timeline facts stay intact. The board view and both clients also hide
    duplicate origins in old wire data: no same-target Found while, and no subtask repeated under Led to.
  - `blocked by` / `blocks` (`blockedBy`): unchanged, presented with the others.
  - `related to` (`related`): a symmetric see-also, many. Stored on both tasks, so each side lists the other.
  - There is no "duplicate of".
  - A link to a task that is archived, done or dropped stays and is shown dimmed. The board view leaves archived tasks
    out, so it lists the archived ones that a shown task links to in `archivedLinks` (id, title, status).
  - Links bump no revision when added with the `link` / `unlink` tool actions (they are not part of what the user edits);
    `board.task.save` takes optional `parent`, `foundWhile` and `related` (left out keeps them, null clears the first
    two) and bumps the revision as any save does. The web app does not edit links; only the coordinators do.
- **Feedback entries.** Each `conversation.submit` with a `taskId` (the "[task T…] " messages, in main's chat and in a
  thread's) records the user's text, the time, the chat it came through (`threadId`) and an image count as an entry on
  the task: `F3`, an ID unique on the board (a counter, never reused). A message re-sent with the same request ID finds its
  entry. Past messages are not backfilled. The message the coordinator reads starts `[task T12, feedback F3] `, so it can
  refer to the entry; older readers take the task ID up to the comma.
  - State: `open` → `handling` → `addressed`, or `dismissed` ("not needed"). An addressed entry needs a note with
    the answer itself or what changed. Each change is kept with who made it (`changes`).
  - Report prose and feedback notes that point to chat for details still save, but get a separate warning to
    write the detail on the task. Ordinary mentions of chat do not warn.
    Style warnings flag lines over 30 words and likely revision IDs in report prose, ask text, options and choice
    effects, descriptions, acceptance and feedback notes. They also flag questions that don't start with the ask
    or list choices in the question text. Legacy report paragraphs and list passages over 60 prose words get a
    hint to use blocks instead, even when softly wrapped. Headings, tables, code and URLs don't count toward that
    limit. Typed reports are checked on their submitted titles, text and metric context, not JSON or Markdown
    mirrors. A body over 50 prose words or with an apparent list of facts gets a split hint. Inline code and URLs
    are masked; exact copy text, setup values and metric values aren't prose. `write_report` and native, code-mode
    and official-agent MCP `task_progress` use the same report warnings. Each passage gets one style diagnostic
    with any revision-ID hint included, up to three per reply. Warnings never change or reject a save.
    The end-of-turn only-in-chat check reads each Markdown mirror once; write metering credits submitted
    block prose and exact step text, not labels, artifact references, JSON or empty clears.
  - Who sets it: coordinators (main and threads) through the `board` action `feedback` (`handling`, `addressed`, or `open`
    to put it back); the user dismisses and reopens in the app (`board.feedback.set`), and the coordinator that holds the
    task hears of it as a `[board]` follow-up. Workers do not touch feedback: they keep the task's `now` through
    `task_progress` as before, and the coordinator, which reads their report, marks the entry addressed. This keeps one
    writer who has seen the evidence.
  - The task carries `feedback` counts (open, handling, addressed, dismissed); the entries live beside the task's
    snapshots (the per-task history document), so the board document does not grow with every message. The badge and
    the compact `list` count open plus handling.
- **The timeline** (`board.task.timeline`, optional `kinds`): in time order, the task's feedback entries and each state
  change, status moves, workers started and reported or failed, questions asked and answered, decisions, report
  milestones and link changes (from both ends). Built when asked from what the board holds (questions, decisions),
  the snapshots (status moves and milestones) and a small event log in the task's history (workers, links; capped at 500).
  The answer also carries the task's feedback entries, open first. `task.timelineRevision` changes whenever the history
  gains something the board document does not show, so a reader knows to read it again. `board.task.history` is
  unchanged.
- **Coordinator tool.** `add_task` and `update_task` take `parent`, `foundWhile` and `related`; `link` and `unlink` add
  or remove one link (`id`, `link`, `to`), refusing a second parent or origin (unlink first, or `update_task`);
  `feedback` sets an entry (`id` of the task, `feedbackId`, `state`, `note`). `list` shows `↳T8`, `found while T4`,
  `led to T9`, `3 subtasks (2 done)`, `related T5`, `blocks T7` and `2 open feedback`; `show_task` adds the links with
  titles, the feedback entries (open first) and the latest 15 timeline entries.
- **Coordinator prompt.** A "[task T12, feedback F3] " message is feedback, not for the description; mark it handling
  when acting and addressed with evidence when done. A note can also answer, change or leave a question
  unchanged. An ordinary open question on that task goes back to the coordinator, like Ask back, with
  the note in its exchange. Approvals and warnings are unchanged. The coordinator receives the linked
  question IDs, revisions and asked times alongside the note. The board refuses handling or addressed
  while a question linked to that note still waits on the coordinator. The coordinator confirms or revises
  with `reply_question`, or answers or withdraws with `resolve_question`; the ordinary one-reminder and
  No reply yet fallback still apply. The owner can still answer while the coordinator checks. Starting
  task work tells the coordinator about open owner questions without blocking that work.
  Main and background-thread prompts both say: an unplanned task
  discovered while working on another gets `foundWhile`; a planned piece of a bigger task gets `parent` only, never
  the same-target `foundWhile`; a see-also gets `related`.
- **Web.** Task sheet: a Related section grouped by kind (each link opens the task; closed and archived ones dimmed), the
  subtasks with status chips and a progress bar, a Feedback section (open first, state and note, Dismiss / Reopen), and
  a Timeline with kind filters. Rows, cards and the legacy board panel show a "↳ T8" chip on subtasks, a subtask count
  on parents and an open-feedback badge. The "Top-level only" filter is removed for now on web and Android;
  saved choices are ignored, so they cannot hide subtasks. The remaining filter, in all three renderers and kept in
  `tasks-view.svelte.ts`, is "Linked to T8", which keeps that task, every task it links to or that links to it, and
  everything below it (its subtasks and the tasks found while working on it or on them, to any depth); it is set from the
  sheet's "Show with linked" and cleared with its chip. The feedback and timeline come from one read, `board.task.timeline`,
  repeated when the task's `timelineRevision`, feedback counts, status or report move; the timeline section is folded by default.
- **Compatibility.** Every new field is optional on the wire; boards written before links and feedback load as having
  none. A backend without `task-links` shows none of the above in the app. Android follows the same feature gate and presentation.

### Hourly task timeline groups (T123, stage 3 of T120)

Capability `task-timeline-groups` adds optional `board.task.timeline.grouped: true`. Opt-in responses
add `groups` and `timelineRevision`; old `entries` and `feedback` are unchanged, including their filters.
Without both capability and opt-in, those new fields are absent. Clients choose groups **or** flat entries,
never concatenate them; absent groups means fallback, empty groups means no matching facts. The web sheet
opts in only with the explicit capability and renders collapsed group buttons with local ranges, kind,
label and fact count. Failure/open-question labels keep their emphasis. Expansion is keyed by opaque ID
and survives revisions, filters and order changes. Existing kind chips filter inside groups, recalculating
visible ranges/counts/labels with the server's failure/question/outcome priorities; unfiltered labels stay
server-authored. Expanded facts retain T118's rich rows, focusable entries and details, adding start →
outcome times for evolving sources. Newest-first/order toggle, local day headings and the 400px/48dvh
scroll region are retained; groups sort by starting hour/start, never evolving end. Grouped history reads
follow task.timelineRevision while the sheet is open (plus reconnect/task changes), not report/activity
pushes. Missing capability preserves the T118 flat UI. The Android contract follows below.
display retain the T118 order/toggle/bounded-height/day-group/richer-row contract.

Android requests groups only when the capability is explicit, otherwise leaving T118 unchanged. Groups replace
flat rows (including successful empty results), start collapsed and retain expansion by opaque ID across refreshes.
Each 48dp-or-larger button announces its local time range, category, fact count, label and expanded state to TalkBack.
Failures and open questions keep warning tones/icons in collapsed labels. Expanded rows retain actor, local start/end,
start → outcome and inspectable evidence. Kind filters are sent to the server so ranges, counts and labels reflect
only matching entries; filter choices remain available while filtering. The sheet rereads on `timelineRevision`,
including folded source updates, without forcing a scroll jump. The existing persisted reading direction, local day
headings and bounded nested scroll remain. The web contract is described above.

Each group is `{ id, kind, hour, range: { start, end }, revision, factCount, label, entries }`.
Kinds `work`, `decisions`, `delivery` mean Work, Decisions and feedback, Delivery. The bucket is the
entry's **starting UTC clock hour**, with at most three nonempty groups per task/hour. Localise displayed
times without regrouping by end time. Groups and entries are chronological on the wire, sorted by immutable
start, not progress. A run crossing hours stays in its starting group while the range end advances.
The group ID is task/hour/category-derived; expansion must use opaque IDs, not positions or labels.
Filters apply to expanded entry kinds before ranges, counts and labels are computed; omit empty groups.

Expanded `BoardTimelineFact` retains the existing seven wire kinds and entry fields (`at` is the start),
adding required `id`, `endAt`, `revision`, `group`, `outcome`, `factCount`, optional `source` category and
optional typed `actor`. Source IDs are stable task/source-derived hashes, not hashes of evolving labels.
One worker or thread episode, Q, F, deploy attempt or branch advance is one source entry. A worker episode
includes thread/conversation/run identity, so retries/name reuse cannot merge unrelated work. Initial thread
claim becomes its run in place; subsequent release/handoff entries remain inspectable. Answers and feedback
handling evidence stay in detail. Each attributed deploy attempt keeps intended and per-target serving commits,
latest target states/messages in detail; target updates replace, not append. Branch advances use durable fact IDs.
Local changes/check outcomes can use the keyed reducer when explicitly declared; no inference from tool logs,
chat or report text. Existing producers and source attribution rules are unchanged.
Human-readable change/deploy labels and details show the first 12 hash characters
(landed, removed, reverted, attempted and serving); structured hashes and refs remain full-length.

`revision` advances when an entry changes; group revision is the sum of visible entry revisions. `factCount`
counts meaningful lifecycle facts (start/outcome, asked/answered, feedback state changes), not intermediate
phases or target-detail refreshes. The monotonic per-task `timelineRevision` now covers Q/decision changes
as well as source/history updates; clients refresh cheaply from it. No new pushes or model turns are added.
Labels prefer failures, then open questions, over later routine successes. Otherwise combine worker outcomes
and status (`2 workers reported; ready for review`), latest Q/F (`Q1 answered; F1 addressed`), or landed changes
and latest attempt (`3 changes landed; live on 3/3 targets`). Failures and questions remain in existing attention
sections too; the hourly budget never hides an urgent signal behind a delayed flush.

Metadata edits, report rewrites, stale marks, phases, thread messages, check-ins, artifacts and tools are excluded.
Stable evolving source projections are bounded to 500 entries in task history, separately from legacy events.
Legacy events and immutable snapshots fold on read without upgrade/backfill writes; historical prose is not
converted into activity. New worker/thread/ownership projections do not manufacture additional flat rows.
Kotlin DTOs are generated from the protocol; clients must explicitly gate grouped display and preserve legacy fallback.

## Judgment, writing and resources

Status: backend done in `packages/server` (2026-11-05); the web side is built in parallel.

Decided with the user on 2026-11-05, after the overnight Android run (the coordinator spent four of five hours
re-certifying screenshots, reused a worker under a stale name, wrote dense jargon, and filled 11 GB of a VM's disk).

- **Knowing when to stop.** No time budgets. The board tracks each task's `inProgressMinutes` across every spell in
  progress. Check-ins state each running worker's task time as a plain fact and ask the coordinator to weigh what the
  remaining work would still add against what is already achieved, to stop or narrow work that is mostly polishing or
  re-verifying, and to ask the user with a board question when it cannot judge whether going on is worth it. The
  prompts say verification has diminishing returns: verify what the task's acceptance asks for, then stop.
- **Honest names.** `worker_send` takes an optional `title`: handing a worker a new task retitles it, and the prompt
  asks the coordinator to do that whenever the task changes.
- **Writing.** One short writing rule in every coordinator and worker prompt (plain words, short sentences, no coined
  labels, say what was done and what was not), plus per-model notes the user edits: Markdown files in
  `<configDir>/models/`, named by a provider/model pattern (`openai-codex--gpt-*.md`, `claude-bridge--*.md`; `--`
  stands for `/`, `*` is a wildcard), appended to the prompt of every conversation on a matching model, shown in the
  Info panel as context files of kind `model`. The text changes only when the model or a file changes (cache rule).
- **Command care.** Every worker and coordinator prompt carries one compact paragraph of three sentences: do not cut command output with `head` because Kemiri already keeps the tail and saves the full log; confirm a narrow command really is narrow when that is cheap; report any slowdown or leftover processes. The rule costs little prompt space and is shared verbatim by main, background threads and workers.
- **Notifications that fit long runs.** `work_finished`: once, when a project goes quiet (main idle, no workers or
  threads running) after at least 10 minutes of work, with the last reply's first line. Per-worker reports are off by
  default; `reply` is not sent while the project still has workers or threads running.
- **Resources.** `server.status` reports free disk for the data directory and every project's filesystem; below the
  threshold (default 15% or 10 GiB, whichever is smaller) main's check-ins carry one line about it and a `disk_low` notification goes out
  once. `projects.storage` measures each project's worker and thread workspaces, and `projects.storage.clean`
  removes only proven-landed, inactive worker workspaces of closed tasks or released taskless workers, as described above. Explicit thread archive removes its checkout. The harness warns and never blocks.

### Command meter, lower CPU priority and memory alerts

Status: backend, web and Android done (T652 rule, T653 meter, T654 alerts and settings, 2026-12-15). Nothing here stops,
refuses or caps a command.

- **Sampling.** One server-wide `CommandMeter` (`packages/server/src/command-meter.ts`) samples every 5 s while at least
  one agent command runs and is idle otherwise: no timer and no reading when no command is active. One `ps` call per
  sample builds the process table; the system memory reading runs in parallel. A command's processes are its detached
  process group (the shell's group ID) plus descendants found by walking parents, so a child that calls `setsid` is
  still counted. A daemon that fully detaches is missed; figures are a floor. On a Linux host with 912 processes the
  pair of readings took 47 ms median (mean 47 ms, min 44 ms, max 55 ms), under 1% of one core at one sample per 5 s.
- **Linux readings.** Process memory is resident memory (RSS) and CPU time is `ps` cumulative CPU time, turned into
  recent cores between consecutive samples. System memory comes from `/proc/pressure/memory` (PSI `some`/`full`
  avg10) and `/proc/meminfo` (`MemTotal`, `MemAvailable`, swap). Distress is the kernel's own signal: PSI `some`
  avg10 >= 10 or `full` avg10 >= 2 is warning, `some` >= 40 or `full` >= 10 is critical; available memory below 10%
  of total is warning and below 5% is critical. Missing `/proc/pressure/memory` still uses the available-memory
  fallback; a missing or failing reading is treated as no reading, never an error.
- **macOS readings (unverified — no Mac was available).** Built defensively and behind injectable readers:
  `ps -ax -o pid=,ppid=,pgid=,rss=,time=,ni=,comm=` for the process table; `sysctl -n
  kern.memorystatus_vm_pressure_level` (1 normal, 2 warning, 4 critical) for the system signal; `sysctl -n hw.memsize`
  and `vm_stat` (free + inactive + speculative pages) for numbers; `sysctl -n vm.swapusage` for swap; and an optional
  `top -l 1 -stats pid,mem` pass to try the physical footprint that includes compressed memory, falling back to `ps`
  RSS if its output does not parse. `renice` lowers priority as on Linux. None of these macOS commands, value formats,
  footprint figures or their cost have been checked on a Mac; every failed read silently yields no reading. A Mac
  spike should verify them before anyone relies on macOS alerts.
- **Receipt line.** `AgentExecutionEnv` registers each command with the meter around `exec` and wraps the command so
  the shell writes its PID to a private file under `<data>/command-pids/` before running the original command (the
  original text and exit status are preserved, and nothing extra reaches stdout/stderr). After the command settles,
  one line is appended to its output stream only when it was notable: at least 10 s, at least 4 processes, at least
  1 GiB peak memory, or the machine ran short of memory while it ran. The line carries duration, sampled peak
  processes, peak memory, and whether the machine ran short; ordinary commands add nothing. Missing sample fields are
  omitted quietly. The line is added to the same stream the tool keeps, before the result is built, so it sits in the
  retained tail and saved log.
- **Check-in line.** While commands run, each check-in's closing lines carry one line: command count, latest total
  processes, memory and CPU cores, longest elapsed time, known worker/coordinator labels, and the machine's distress
  level when short. It is attached by `WorkerService.commandLoad` like the disk warning lines.
- **Lower CPU priority.** Unless `KEMIRI_COMMAND_PRIORITY` is `off`, `normal`, `0` or `false` or the backend setting
  `lowerCommandPriority` is off, the shell runs `renice -n 10 -p $$` before the command. Children inherit the niceness,
  so the owner's apps and the Kemiri server win contention while a free machine still runs commands at full speed.
  There is no CPU cap. String commands keep their own shell and syntax; argv commands are wrapped through a POSIX shell
  that applies the preamble and `exec "$@"`, so their arguments are unchanged. Failures of the preamble are ignored and
  never fail the command.
- **Memory-distress episodes.** A contiguous span of samples where the system reports warning or critical while at
  least one command runs is one episode, closed when the system recovers or the last command ends. Each is appended to
  `<data>/command-episodes.json` (private atomic JSON, last 100 episodes, up to the 30 largest commands each) with
  start/end times, duration, peak level, distressed and critical milliseconds, minimum available memory, max swap
  used, peak PSI figures, and each command's agent (project ID/name, conversation, role, worker ID and title when
  known), duration, processes, memory and CPU. Commands are ordered largest memory first. `CommandMeter` also exposes
  an `onEpisode(episode, change, liveCommands)` callback with `started`/`updated`/`ended`. Episodes are triggered only by memory
  distress, never by CPU use, job size or duration.
- **Memory alert to the coordinator and owner.** `CommandMemoryAlerts` (`command-memory-alerts.ts`) listens to those
  episodes. It uses only commands measured in the same live sample, not the historical top 30 or the sum of peaks
  observed at different times. An alert needs both the machine's own distress signal and a real Kemiri share: command memory is at least
  10% of total memory (or at least 2 GiB when the total is unknown). It fires at most once per episode, including when
  a warning episode grows to critical or passes the share threshold on a later sample; CPU use, job size and duration
  never trigger it. The responsible coordinator (including named coordinators) is
  woken at once through a durable `command-memory:<episode>` input starting `[check-in] The machine is short of memory`.
  It carries the machine state (level and time, free memory, swap, PSI), the largest command's worker/title, command
  kind, root PID, largest process name (no arguments or raw shell text), duration, processes, memory and cores,
  Kemiri's total share, and tells the coordinator to decide whether the
  size is intended (stopping the worker and briefing it again if not). A held background thread falls back to main.
  Unless the owner turned `commandMemoryAlerts` off, one in-app `memory_shortage` alert goes to the owner per episode,
  titled `Memory running short · <project>` and naming the worker, processes and memory. It reuses the in-app alert path, tags/keys `memory-shortage:<episode>`, the urgent level, push
  kinds, mutes, quiet hours and the UI's in-app settings the way `disk_low` does. Clients only register the new
  push kind with servers advertising `command-memory-alerts`. Like `relay_recovery`, the kind is also gated by the
  client: only a client that names `command-memory-alerts` in `hello.client.features` (the web client package and
  Android do) gets the live alert, the entry in `notifications.recent` and the kind in its stored preferences
  (`Connection.acceptsAlert`, `#notificationPreferences`, `#respond`). An older app never sees an unknown kind.
- **Rejected alternatives.** Hard per-command memory/CPU limits (`ulimit -v`, cgroups) were rejected because they
  block intended heavy jobs, `ulimit -v` breaks common runtimes as measured, and macOS has no equivalent; they remain
  a later opt-in stage. Pausing commands on distress (`SIGSTOP`) was rejected for this stage because it makes the
  harness decide size before evidence exists and blocks the worker; it waits for the episode log. A default time
  limit was rejected because time is not the harm. Alerting on CPU use, job size or duration was rejected because the
  same job is fine on a large server and wrong on a small laptop; only the machine's own memory signal triggers.
  Running every command in a container or VM was rejected as heavy and as cutting agents off from devices, browsers
  and credentials. Wrapping strings with the `nice` binary was rejected because it breaks shell builtins, variable
  assignments and `&&` chains; lowering priority on the already-spawned shell PID via `renice` keeps shell semantics.
  Extending the pi-durable patch to expose the child PID was rejected because every pi upgrade must carry the patch
  forward; the PID file is written by the shell Kemiri already controls. Tool-specific checks (counting test suites,
  rewriting `| head`) were rejected because they are fragile and the agent owns its command. Alerting on the first
  memory sample without a Kemiri share was rejected because the owner's own apps can cause the shortage; alerting on
  every sample was rejected because one episode is one decision. Adding a separate alert service or notification
  provider was rejected because the existing in-app stream already carries levels, history, mutes and device routes.
- **Command settings.** Backend-wide settings in `UserSettings` live with the existing user settings file:
  `lowerCommandPriority` (default true) and `commandMemoryAlerts` (default true). `user.settings.set` takes optional
  booleans and persists non-defaults; both are returned in every `user.settings.get`/`changed` payload so older clients
  ignore them. Settings → This computer → Advanced → Commands on web and Android has one switch for each; both are
  shown only when the backend answers with the fields, so an older backend hides the group. Changing lower priority
  applies to the next command started; changing the alert setting applies to the next qualifying episode. The
  `KEMIRI_COMMAND_PRIORITY` environment switch remains as a backend-wide off switch.

### Computer storage summary

`storage-summary` advertises a separate, read-only path. `storage.summary` returns the last `StorageSummary` from
memory (null until the first pass) and subscribes that connection to full `storage.summary.changed` replacements.
Read again after reconnect. The TypeScript client offers `readStorageSummary` and `onStorageSummaryChanged`.
Opening this view never schedules work, opens projects or runs the landing proof. The older `projects.storage`
request and cleanup are separate. Workspace IDs match that request, but **finished is not proof of landing**.

- The backend loads `storage-summary.json` at startup. After 30 seconds, then every 15 minutes, `StorageMonitor`
  passes the data disk's latest free/total sample and workspace labels and states from already-open runtimes to a
  separate Bun process. No new SQLite connections. The child runs at nice 19, with Linux `ionice -c 3` where
  available or macOS `taskpolicy -b`. It measures one directory tree at a time without following symlinks.
  A 30-second budget per walk lets later rows proceed. A five-minute deadline or shutdown kills the process group,
  including Git. Passes never overlap. A failed pass leaves the prior snapshot, and missing measurements mark a
  partial summary. The server publishes only after an atomic private save.
- `totals` covers all projects plus shared storage. Per-project totals cover worker and thread checkouts, session
  stores and sidecars, upgrade copies, indexed artifacts including retained versions (largest 50 per project),
  attachments including drafts, attributable editable artifact copies and other files. Shared costs include current
  and legacy request logs, agent tools and private profiles, registered worker browser temp folders and the running
  backend's sibling releases when the deployment layout is known. Arbitrary temp files, shared developer caches and
  manual backups outside the data directory are not attributed. Sizes are estimates: allocated file blocks except
  artifact payloads, whose byte sizes come from the index. Free space refers to the data disk, not any other mount.
- `ignoredDirectoryBytes` is **inside** `workspaceBytes`. Git `check-ignore --no-index` evaluates directory names
  against the workspace's rules, not a list of known build tools. Single ignored files do not qualify. Null on a
  workspace means unknown; totals include only known matches. These estimates never authorize deletion.
- Workspace rows have their own measurement times. Active and temporary trees refresh after six hours. An inactive
  worker with a closed task (or a released taskless worker) gets a final measurement, as does a finished thread.
  `storage-trees.zst` privately caches sizes by path, directory identity and finish timestamp until removal, replacement
  or resumed work. It retains multiply linked file identities so shared blocks in walked trees count once, even when
  the first workspace to receive the charge disappears. The compressed cache is not part of the wire summary.

**Web and Android.** This computer → Storage and the project Advanced → Storage group share a `StorageView`
on each platform. Both clients retain the last summary per connection, read on visit and reconnect, and apply
pushed replacements. On Android `BackendSession` shares the snapshot across settings screens. The view requests
it again when the socket generation changes, even if the disconnected state was too brief to observe.
The hero shows binary units, measurement age, the split by kind and a thinner whole-disk gauge when comparable.
By project separates shared costs. Project links go to `advanced#storage` (`AdvancedGroup.Storage` on Android),
where workspaces start expanded.
Workspaces start with five rows, then show up to 50 more at a time. Categories with no detail are plain rows.
The background pass joins the sweep's optional `cleanupCheckedAt` and `keepReason` by project and workspace ID.
A running worker or an update after the sweep suppresses stale reasons. No missing reason, finish state or ignored
size implies reclaimable space. Only **Check finished workspaces for cleanup** explicitly opens the existing
live project check and confirmation controls. Older backends keep their original project group and no computer
Storage entry. The summary itself never authorizes removal.

### Reviewing storage cleanup

`storage-cleanup` is separate from the summary and the existing whole-workspace sweep. Web and Android offer **Review
and free up** in both Storage views, scoped to this computer or the selected project. It needs neither a saved
measurement nor a live whole-workspace check. The review sheet
shows paths, reasons and allocated bytes, lets the owner untick individual items and recalculates the total.
Nothing is removed by viewing or cancelling. The estimates exclude multiply linked build files and cannot account
for shared filesystem extents. A new measurement after removal invalidates the affected finished-workspace sizes.

- `storage.cleanup.review` takes an optional project ID. The server keeps actions under one connection-local,
  single-use review ID for 15 minutes. `storage.cleanup.apply` accepts only reviewed item IDs. Unknown IDs, duplicates,
  a new review, reconnection or expiry invalidate the selection. The server rechecks each selected item independently,
  logs removals and refusals, and reports what it kept. Neither a client path nor a cached size authorizes deletion.
- Build folders require an open runtime so the review can check worker state without opening a project. The worker
  must be idle or done with a known done/dropped task. Both activity and closure must date back seven days. The
  worker operation lock covers the live and pending input checks and the clean checkout proof. Review skips busy
  workspaces, including those still being checked by the automatic sweep when a worker returns to idle. Only retained
  workspaces where landing is unproven qualify, not dirty, conflicted, unknown or normally removable ones.
  Only `node_modules`, Gradle `build` and `.svelte-kit` next to corresponding tracked manifests qualify. Require
  generated markers, expected top-level contents and a tracked ignore rule unchanged across the on-disk and current
  jj revisions and main. Reject tracked descendants (including Git index entries), recent changes, mounts on Linux,
  special files, credential and database names and SQLite headers. These checks do **not** prove that every file
  inside a generated folder is replaceable. Review remains important for local edits there.
- Before deleting a build folder the backend moves it outside the checkout by atomic rename, verifies its inventory
  against the review and rechecks worker state. It unlinks only inventoried leaves, not link targets. A mismatch
  before deletion attempts restoration without replacing new files. A partial failure keeps the remainder at the
  reported staging path. A cross-device move fails rather than falling back to a recursive copy or removal.
- A successful upgrade transaction records the rollback filename, file identity and store identity in
  `kemiri_upgrade_copies`. Fourteen days start at the first successful project Harness open (not closed-project
  maintenance or attention reads). Failed opens and storage errors veto expiry in memory and via a private
  `.upgrade-error` marker. The next healthy Harness open commits a fresh fourteen-day interval before clearing
  that veto. A failed timestamp write keeps the copy without failing the project open. Cleanup requires the matching receipt, current schema and
  release, unchanged old copy and no backup sidecars. It does not infer a healthy interval for older backups.
- Temporary files are limited to seven-day-old editable `artifact_read` copies. The private directory must match
  the data root, project, artifact and retained version and contain exactly one file. Its SHA-256 must match the
  saved version. Edits, links, arbitrary temp names, interrupted writes and browser proof are not swept.
- `REVIEW_ONLY_RELEASE` rejects automatic settings and prevents the periodic job from deleting these items, even
  with a saved setting. A later release can enable the computer-wide opt-in on web. It defaults off, is stored in
  `storage-cleanup-settings.json` and uses the same eligibility and recheck path after the regular workspace sweep.

## Scheduled tasks

Status: protocol, app (`packages/client`, `apps/web`) and backend (`packages/server`) done; event triggers are built
(2026-11-08, see below).

- A schedule is a brief the harness runs as a worker of the project's coordinator, whether or not anyone is around.
  It carries its own worker model and thinking level (null resolves like any worker: the composer's pick, then the
  project's worker models), its isolation (`shared` or its own jj workspace) and what the report does: `review` wakes
  the coordinator for a turn, `record` keeps it for the user's next message.
- The rule is an interval (every N minutes, 5 to 10080), a daily time, chosen weekdays at a time, five-field cron, or
  an event ("Event triggers", below). Rule times follow the backend's timezone; the backend names
  it in every list it sends.
- Each schedule keeps its last 20 runs newest first: when, trigger (`schedule`, `catch-up`, `manual`), outcome
  (`started` with the worker, `skipped` or `failed` with the reason), and its `nextRunAt` (null while disabled).
  A run while the previous one is still running is skipped, not queued.
- The coordinator creates and edits schedules with its own tools; the app marks those "Created by the coordinator".
  Protocol: the `schedules` feature, `schedules.list` (list + timezone), `schedules.save` (create without a
  `scheduleId`, replace with one), `schedules.delete`, `schedules.run`, and the `schedules.state` push carrying the
  project's whole list.
- Web and Android: **More → Scheduled tasks** below Running apps opens the same section as Project settings →
  Scheduled tasks. Both entries require `schedules`. The list previews each brief or prompt and explains the rule
  in the backend's timezone. Next run shows relative and local device time. History timestamps are local too.
  Each row shows the last run's outcome, a pause switch,
  Run now, edit and delete behind a confirmation, and a collapsible run history linking each started run's worker.
  The editor is a dialog with the four repeat rules, model/thinking pickers, isolation, on-report choice and enabled.
  The task sheet's worker rows and the worker cards in the transcript badge a worker a schedule started with that schedule's title.
  Each row with a task (`taskId`) has a small link to it.

### Schedules

Status: backend done (protocol, coordinator tools and CLI-less clock); the web side is built in parallel.

A schedule is a brief that runs as a worker or background job of its owner on a clock or event. It is not a separate kind of
conversation: when it fires, the harness does what `worker_spawn` does — same model resolution, same isolation, same
brief and instructions, same report — with the schedule's title, brief, model, thinking level and isolation.

- **Owner (stage 7).** Optional `ownerThreadId` defaults to General. An old edit that omits it
  preserves the stored owner. Reports, notifications, and new board tasks follow the owner;
  thread runs are jobs of that coordinator. A paused owner skips the run and records why.
  `threads.archive` moves its schedules to General by default or disables them with
  `schedules: "disable"`. The optional archive disposition is recoverable across a restart.
  Web and Android show the marks, owner picker and archive choice with `coordinator-schedules`.
- Shapes: `interval` (every N minutes, 5 to 7 days, anchored to when the schedule was created so it does not drift),
  `daily` and `weekly` (a `HH:MM` wall-clock time, weekly with one or more weekdays), and `cron` (five fields; numbers,
  `*`, ranges, steps and lists, no month or weekday names so it means the same everywhere). All times are read in the
  backend's timezone (`schedules.list` reports it; `AIKI_TIMEZONE` overrides the host's clock, and `UTC` is the
  fallback). Each schedule has an `enabled` flag and can be run on demand whether it is enabled or not.
- What a report does (`onReport`): `review` posts it to the coordinator and wakes it, exactly like any worker's report;
  `record` appends it to the coordinator's transcript as an ordinary user entry (so the app draws it as a report card and
  the model sees it) **without starting a turn** — it reaches the model with the user's next message. A `record` run
  starts no check-ins either, since a check-in would wake the coordinator.
- Cleanup: a `shared` run is forgotten (`done`, dropped from the active list) as soon as it reports, so nobody has to
  merge anything; a `workspace` run stays idle with its workspace until the coordinator merges its change and calls
  `worker_forget`.
- Overlap: a run is recorded `skipped` with "previous run still running" while the previous run of the same schedule is
  still `running`; nothing queues up behind it.
- History: the last 20 runs per schedule (`at`, `trigger` = `schedule` | `catch-up` | `manual`, `outcome` =
  `started` | `skipped` | `failed`, `workerId`, `message`), newest first. The whole list is pushed to every connection
  as `schedules.state` on any change.
- Durability and the closed project: schedules live in `projects/<id>/schedules.json`, next to `project.json`, and are
  read without opening a Harness. One server-level scheduler (`ScheduleStore` + `ScheduleScheduler`) reads every
  project's persisted `nextRunAt`, arms a single timer for the soonest, and **opens that one project only when a
  schedule of it is due**; nothing opens projects at boot just to schedule them. The persisted `nextRunAt` is the alarm,
  so a process that was off sees it in the past and runs the schedule once on startup with trigger `catch-up`, then
  moves `nextRunAt` past now: several missed slots cost one run, never a burst, and a restart cannot duplicate one. The
  run is written to the history before the worker starts, its worker ID is `<scheduleId>-<yyyy-mm-dd-hhmm>` in the
  backend's timezone, and the reporter's request IDs derive from `<scheduleId>:<due time>`, so a retried slot finds the
  worker and the messages it already started instead of starting them again.
- **One board task per clock schedule** (decided with the user on 2026-11-09, a trial). Runs of a clock schedule used
  to start workers with no task, which showed only under "Workers without a task". Now each clock schedule has one
  board task, "Scheduled: <schedule title>", made by the harness on the first run. Its description says it collects
  the schedule's runs and names `settings#schedule-<id>` (plain text: the server does not know the app's backend ID,
  so it cannot write a link that resolves). Every run's worker (or thread) is given that task, so the task lists the
  runs' workers and shows the running one's automatic activity (`task_progress.now` supplies only a short run phase).
  - **Where the link lives.** The board's `task.scheduleId` is the link, and it is how the harness finds the task: the
    schedule's task is the open (todo, in_progress, blocked, review) task with that `scheduleId`. It already was that
    for `thread` schedules and for the "needs attention" task a failed run opens; those are now the same task, titled
    the same. The schedule record also keeps `taskId` (optional on `Schedule`; the harness sets it, the user's edits
    keep it, an event rule has none) and each run's `taskId` in the history, only so the app can link to it without
    loading the board. The board decides which task a run gets; `taskId` on the schedule is the task of its latest run.
  - **Reuse.** An open task is reused. If the user closed it (done or dropped) or deleted it, the next run makes a
    fresh one and stores its ID. Run now uses the same task. A schedule that existed before this gets its task on
    its next run; there is no migration.
  - **Status.** The worker's spawn moves the task to `in_progress` (a new task starts as `todo` and the spawn moves
    it, so the history shows `review → in_progress`), a failed start or run moves it to `blocked` with the reason,
    as before, and a skipped run ("previous run still running") also marks it blocked, as before. Success depends on
    `onReport`: with `review` nothing else happens, the coordinator is woken by the report, checks it and moves the task
    to `review` for a request or marks the part `done`. With `record` nobody is woken. The harness records the latest
    run in `results` (time, worker and the start of its report; the full report stays on the worker) and clears `now`.
    A request still `in_progress` goes to `review`, without a `task_review` notification (the user chose a quiet
    schedule). Parts wait for their coordinator to check them. A task someone else moved is not moved. Only the
    owner closes the schedule's request: closing it is how they say "read it", and the next run starts a new one.
  - **Threads and events.** A `thread` schedule's thread claims the same task when it starts (as it did).
    Event runs are unchanged: one task per event run, no `scheduleId`.
  - "Workers without a task" stays: it catches a coordinator's own `worker_spawn` without a task.
- Tools (coordinator only; workers remove the extension, like the worker tools): `schedule_list`, `schedule_save`
  (create without an `id`, edit with one; schedules it creates are `createdBy: coordinator`), `schedule_delete`,
  `schedule_run`.
- Deploy: the deploy watcher's idle wait counts running workers, so a long scheduled run delays a deploy up to its
  10-minute cap. That is accepted.

### Event triggers

Decided with the user on 2026-11-08. The first event is "a GitHub pull request review was requested from me". Contract in
`packages/protocol/src/schedules.ts` (feature `schedule-events`); code in `packages/server/src/schedule-events.ts`.

A trigger is not a new thing. It is a scheduled task whose "when" is an event instead of a clock: same store, same
editor, same run history, same model, thinking level, isolation, `onReport` and `kind` (`worker` or `thread`). The
brief is the user's instructions; for the first use, a `thread` schedule whose brief says "review the PR and record a
demo video". The mechanism does not review anything itself.

- **The rule.** A new `ScheduleSpec` member `{ kind: "github-review-requested", repos?: string[] }` next to
  interval/daily/weekly/cron. Its `nextRunAt` is always null (there is no next time); the clock never looks at it.
  Features missing from an older backend hide the choice in the app; an older app shows a schedule it cannot read as
  "an event rule".
- **Where it listens.** The schedule belongs to a project and fires only for pull requests in that project's GitHub
  repositories (`Project.links.githubRepos`, filled in from the git remotes unless the user set them; see "Ticket and
  pull request links"), or in the schedule's own `repos` when it lists some (`owner/name`, case-insensitive). With
  neither it fires for every repository the account is asked to review in.
- **Polling, no webhooks.** Backends are Tailscale-only with no public endpoint, so the backend polls with its `gh`
  login every 2 minutes (`GITHUB_REVIEW_POLL_MS`), through `host-commands.ts` (which never throws). It polls only while
  at least one *enabled* event schedule exists: saving or deleting a schedule re-checks at once, and with none the timer
  is not armed. One poll serves every project and schedule. A failed poll (no `gh`, logged out, rate limited, bad
  JSON) is logged, its message is kept as the schedule's `eventState.error`, and the next tick tries again; it never
  fires anything and never changes what was seen.
- **The account** is whatever `gh` is logged in as (`viewer`). Both direct requests and
  requests to a team the account belongs to count.
- **How a request is read.** One `gh api graphql` call: the search `is:pr is:open review-requested:@me` (it matches
  direct and team requests; `user-review-requested:@me` is direct only), 100 newest-updated pull requests, each with
  its pending `reviewRequests` and its last 30 `ReviewRequestedEvent`s (id, time, reviewer), plus the PR fields the
  brief needs. The account's teams come from `gh api user/teams` (cached an hour). A pull request's request to the
  account is its **latest `ReviewRequestedEvent` whose reviewer is the account or one of its teams and who is still
  pending**; if no pending target is recognisably the account's (team membership unreadable, parent teams) it falls back
  to the latest event of any pending team request, since the search says some request matches. Cost: one point of the
  5,000 an hour, 30 calls an hour. Not used: the notifications API (`reason: review_requested`) does not say direct
  from team, mixes in read state the user changes elsewhere, and keeps a thread alive on every later comment, so it
  cannot tell a request from a push; webhooks need a public address.
- **What counts as new.** The key of a request is `<owner/repo>#<number>@<event id>`. New pushes change nothing about
  it, so they never fire. A re-request (after a removal or after the account reviewed) is a new `ReviewRequestedEvent`
  with a new ID and so fires again; requesting the account *and* its team separately counts twice. Several events
  between two polls fire once, for the latest.
- **Seen keys are persisted** per schedule in `projects/<id>/schedule-events.json` (`seen`: key to the last time it
  was still open; entries not seen for 7 days are dropped, which also bounds the file). A restart or a repeated poll
  finds the key and does nothing; a key is recorded only after its run was handled (started, skipped or failed), so a
  fire that could not even open the project is retried on the next tick. A run that *failed to start* is not retried
  by the poll (it would fail every two minutes); it is in the history and on the board, and Run now retries it.
- **No flood.** The first poll after a schedule is created, enabled again or given a different set of repositories
  (its "scope") records every request that exists then as seen without firing, and fires only for later ones. A
  schedule saved while disabled keeps no state; turning it on starts from a fresh baseline, so requests that arrived
  while it was off are not run. Requests that arrive while the server is off, with the schedule enabled, fire on the
  first poll after it starts.
- **Run now.** It polls GitHub at once and runs every matching request not handled yet. If there is none it runs the
  newest open request again as a new run (so you can try the instructions on a PR that is already in front of you),
  and if no request is open at all it records a skipped run ("no open review requests from you"). The answer carries
  the newest run; each is in the history.
- **One run per event, concurrently.** The clock's "skip while the previous run is running" rule does not apply
  across pull requests: different PRs run at once. The IDs derive from the schedule, the PR and the request time
  (`<schedule>-<repo>-<number>-<8 hex of the sha-256 of schedule, repo#number and request time>`, at most 48
  characters): the worker or thread ID, the board task lookup and the request IDs of the reporter. A retried event
  finds what it already started instead of starting it twice, exactly as a clock run does. A run by hand adds
  its own time to the hash.
- **The brief** is the user's brief, then a fixed block the harness appends (`eventBriefBlock`): the PR's URL,
  repository, number, title, author, base and head branches, head commit, who or which team was requested and the
  request time, and one fixed sentence: nothing is posted to GitHub (no review, comment, approval or push) until
  the user explicitly approves it on the task. The text never varies except for those facts, so prompts stay
  byte-stable.
- **Each event has its own board task**, titled with an outcome ("Review PR: <title>", the PR's own title clipped),
  its refs holding the PR URL, created by the harness as `todo`. The `thread` run claims it (as `thread_start` takes
  a `taskId`); a `worker` run gets it as its `taskId`, like `worker_spawn`. It does not carry the schedule's
  `scheduleId`: that link is for the one task per schedule that failed, clock worker and clock thread runs share ("One board task per clock schedule"). The user reads the
  review on the task and talks about it there.
- **History.** `trigger: "event"` (new), `at` is the request time, `ref` (new, optional) the PR URL and `taskId` (new,
  optional) the task. A started run lists its worker or thread as usual.
- **The app** words the rule "When a review is requested from you on GitHub" (with the repositories, if the schedule
  has its own), and shows "Checks GitHub every 2 minutes" with the last check's time or error (`eventState`, new
  optional field of `Schedule`: `checkedAt`, `error`) instead of "next run". The editor's repeat choice gains the event
  rule and a repositories field.
- **Not done.** Other events (CI failed, issue assigned); webhooks.

## Archiving projects

Decided with the user on 2026-11-08. A project that is finished with can be **archived** and **unarchived** later.
Archiving is only hiding and pausing: the data, memory, conversations, board and artifacts stay exactly as they are.
Nothing is deleted, and there is no delete feature.

- **Contract** (`packages/protocol/src/projects.ts`, feature `project-archive`). `ProjectSummary.archived` (optional;
  absent means not archived, so a summary from an older server reads right) and `projects.configure { archived: boolean }`.
  It is a `configure` field, not a new request: it is one more persisted per-project setting, it answers with the same
  summary, and it goes out as the same `project.state` push, so no new response, event or client method is needed.
  `archived: false` and absent are the same (the file only carries `"archived": true` while archived). The web app hides
  the action and the Archived list on a backend without the feature.
- **Persistence.** `Project.archived` in `project.json`, written only while true. A restart reads it back.
- **Schedules keep their own state.** Each schedule's `enabled` is never touched, so unarchiving restores exactly the
  old state. While the project is archived, `ScheduleStore.due` and `nextDue` skip it, so the clock never fires it, never
  arms a timer for it and never opens it (a catch-up on a restart does not either). A race (a due run read just before
  archiving) is stopped in `ProjectManager.fireSchedule`. Run now is the user's own act and still works.
- **Event triggers.** `ScheduleEventPoller.#reconcile` treats an archived project as having no listening schedules: it
  is not a target, so it never counts for "is there anything to poll", and its seen-key state is *forgotten*, exactly as
  when a schedule is switched off. Unarchiving wakes the poller; every enabled event schedule then has no state and takes
  a fresh baseline, so review requests that arrived while archived are not run. (This is the same path as re-enabling a
  schedule.) A tick already reading GitHub when the project is archived skips it (`#check` re-reads the flag).
- **Clock schedules on unarchive.** A clock schedule whose `nextRunAt` fell in the past while archived is moved to its
  next slot after now (`ScheduleStore.resume`), so missed slots do not run as one catch-up the moment the project
  returns. Schedules whose next run is still ahead are left alone.
- **Notifications.** `Notifier.deliver` drops an event whose `projectId` is archived (the key is still claimed, so
  nothing replays when the project returns). Events without a project (deploy, disk, login prompts) are unaffected.
- **Work in progress.** Archiving is **refused** (`project_busy`) while the project's coordinator is working, a worker
  runs, or a background thread runs (its status is `running`; an idle one that is only waiting is not running). The
  message names them: `Can't archive while 2 workers and 1 background thread are running: stop them first`. Stopping them
  for the user is not trivial or safe (a worker can be mid-merge, a thread holds a task), so the user does it. Only an
  open project can be running: a closed one is archived without being opened.
- **Opening it still works.** The project's URL opens it as before; nothing blocks the conversation. The app shows a
  banner "This project is archived" with an Unarchive button. An archived project that is open keeps its Harness until
  the process restarts.
- **The app.** Project settings has an "Archive project" card with a confirmation that says what happens. The drawer
  and the projects sidebar list only projects that are not archived, and end with a collapsed "Archived (N)" section
  (only when there are some) whose rows open the project and carry an Unarchive button. If the project the page shows
  gets archived, the page stays on it with the banner.
- **Android** groups archived projects under Archived in the expanded drawer and sidebar. The name opens the project;
  the adjacent Unarchive action restores it on backends with `project-archive`.

## Chat drafts

What a user has typed in a chat's composer and not sent lives on the backend, per chat, and follows the user between
devices (web and Android). The device keeps a local copy as a cache: it restores instantly, works offline and is pushed
when the backend is reachable again. Feature `chat-drafts`; a backend without it leaves every device on its local cache.

- **A chat** is a project plus `main` or a thread ID (`threadId`; the web's `draftKey` is the same pair per backend).
  Workers have no composer. The web task reply also uses this store, under a reserved `threadId` namespace
  `task-reply:<taskId>`; this is a draft key, not a background thread. It cannot overwrite the main or a real thread's
  draft. Its Composer clears that draft on send; the submit uses `keepDraft: true` so the coordinator draft stays intact.
  Android's task reply can adopt this same namespace when it follows the Dashboard design.
- **A draft** (`DraftContent`) is the text, the picked task (`taskId`) and the quotes waiting above the text, plus
  `attachments` (references, below). Empty means no text (after trimming), no task, no quotes, no attachments, and is
  stored as no draft.
- **Entries** (`ChatDraft`) are what the server keeps per chat: `{ projectId, threadId, revision, updatedAt, author,
  content }`. `revision` counts up by one per change of that chat. `content` is `null` for a cleared draft: the entry stays
  as a tombstone so a stale device can tell "cleared" from "never saw it". `author` is `{ deviceId, name? }` as the
  writer sent it (the web uses its notification device ID and a name like "Pixel 8"; the server's own clear on submit
  has no author).

### Protocol

- `drafts.get { projectId, threadId? }` -> `{ drafts: ChatDraft[] }`: one chat's entry (an empty list when there is none)
  or every entry of the project, tombstones included.
- `drafts.set { projectId, threadId, content | null, baseRevision, device? }` -> `{ applied, draft }`. `baseRevision` is
  the revision the writer last saw (0 for none). It is a compare-and-set:
  - it matches the entry's revision (or the chat has no entry and it is 0): the entry is replaced, `revision + 1`,
    `applied: true`, `draft` is the new entry;
  - it does not match: nothing is written, `applied: false`, `draft` is the current entry (what the writer lost to);
  - exceptions that count as applied without a new revision: the content equals what is stored (a retry after a lost
    answer), and clearing a chat that has nothing stored (`draft: null`). So a clear that crosses the server's own clear
    on submit is not a conflict.
- Push `drafts.changed { projectId, threadId, draft: ChatDraft }` to every connection except the writer's, after every
  change: another device's `drafts.set`, and the clear on submit (that one goes to every connection, the sender's too).
  Expiry is silent.
- `drafts.attachment.put { projectId, mimeType, data }` -> `{ attachment }` and
  `drafts.attachment.get { projectId, attachmentId }` -> `{ attachment, data }` (see Attachments).
- Errors: `bad_request` for a draft over the caps; `unknown_project`. No new error codes. A request on a server without
  the feature is `unknown_request`, as for any feature.

### Server

- `DraftStore` (`packages/server/src/drafts.ts`) keeps `projects/<id>/drafts.json` (`{ version: 1, drafts: { <threadId>:
  entry } }`) written atomically with `writeJsonFile`, one write queue per project, so a restart keeps every draft. The
  store takes `now` from the server's clock.
- Clear on submit: a `conversation.submit` that the coordinator accepted (run started or queued as a waiting message),
  from any device, clears that chat's draft (a tombstone with the next revision, pushed to every connection).
  Submissions the harness makes itself (schedules, board edits, check-ins) do not touch drafts. Two guards keep text
  typed after sending: the server skips a draft written at or after the moment the message arrived, and a submit with
  `keepDraft: true` (the web's Resend of a failed send, which sends old text) clears nothing.
- Expiry: an entry (draft or tombstone) not changed for 30 days is dropped when the project's file is read or written.
- Caps, checked on `drafts.set` (`bad_request` over them): `text` 100 000 characters, a quote 50 000, at most 20 quotes,
  text and quotes together 200 000 characters, at most 8 attachments, at most 100 entries per project (the least recently
  changed one goes when a new chat would be the 101st). Clients check the same numbers (`draftWithinLimits`) and keep an
  over-sized draft on the device only, without an error.

### Attachments

A composer attaches images (png, jpeg, webp or gif, up to 5 MiB each, up to 8 a message: "Image attachments" below) and
`conversation.submit` carries them inline as base64 `image` blocks (`ImageContent`). Putting such bytes in the draft would repeat them in every `drafts.set`, every
`drafts.changed` push and every `drafts.get`, to every device, on a phone's connection. So a draft holds *references*:
`{ id, mimeType, size, name? }`, `id` being the SHA-256 of the bytes in hex.

- The bytes go up once, by `drafts.attachment.put` (same limits as a message's: those four types, 5 MiB), stored
  content-addressed as `projects/<id>/draft-attachments/<sha256>` (the same bytes twice is one file). Another device
  that sees a draft with an attachment it does not have asks with `drafts.attachment.get` and caches the bytes.
- Submitting is unchanged: the device that sends holds the bytes and sends the inline block as before. No server-side
  change to `conversation.submit`, and `conversation.submit` never reads a draft.
- A file nothing references is deleted: after each write to a project's drafts (a set, a clear, the clear on submit, an
  expiry) the server removes every blob no entry points to that is older than 10 minutes (the grace is for the upload
  that comes just before the `drafts.set` that names it). The files are never served over HTTP; they only come back
  through `drafts.attachment.get` with the type the uploader declared.
- Why not the artifact store: artifacts are for the agents' files, show in the Artifacts list, are never swept and carry
  tags; a draft's image is temporary and private to the composer. Why not an upload endpoint: the WebSocket already
  carries base64 images and has a 32 MiB post-auth frame limit, so there is no second channel to authenticate
  or build. The whole socket, including binary frames, is behind the Device sign-in gate.
- Both composers use this (web and Android); at most `DRAFT_MAX_ATTACHMENTS` = 8 references, as many as a message
  carries images.

### Sync rules (the client's side; `apps/web/src/lib/drafts-sync.ts`, to port to Android)

Per chat a client holds `local` (what the composer shows), `synced` (`{ revision, content }`: the last entry known to be on
the server, from its own accepted write, a push or a read) and a flag `dirty` = `local` differs from `synced.content`.

1. **Writing.** A change to `local` starts a debounce of 500 ms; every further change restarts it. The write goes out when
   it fires, on blur of the composer, when the user leaves the chat (the composer is destroyed) and when the page is
   hidden. `drafts.set` carries `baseRevision = synced.revision`. An accepted answer becomes `synced`; if `local` changed
   meanwhile, it is dirty again and the debounce runs again. One write in flight per chat.
2. **A remote entry** (a push, the answer to a refused write, or the read when the chat is opened or the connection comes
   back) with `revision <= synced.revision` is old and ignored. Otherwise `decideRemote` says:
   - **adopt**: its content equals `local`; `synced` becomes it and nothing else happens;
   - **apply**: `local` is not dirty, so the composer takes the remote content (text, task, quotes). If the composer is
     focused and the user edited it less than 3 s ago it **defers** instead (re-decided when that time has passed or
     on the next event), so text never changes under a cursor in the middle of typing. A caret in an untouched box is
     kept where it was, clamped to the new length;
   - **conflict**: `local` is dirty. Last writer wins on the server: the device keeps its local content, takes the
     remote revision as `synced.revision` and writes again at once (no debounce) with that base. That write wins, because it
     is the later one. The other device then gets a push; if it has nothing unsynced it applies it, if it has, it
     does the same. Two devices typing into the same chat at once therefore settle on whoever finishes last, and no
     device ever drops text it has not sent. (Unfocused and dirty is the same conflict: the device was offline or a write is
     in flight, and the text is kept.)
3. **Refused write** (`applied: false`): the answer's `draft` is handled as a remote entry (rule 2), so it ends in the
   conflict branch and one re-write; at most 3 attempts in a row, then the next change or push tries again.
4. **Sending** empties the fields (so `local` is empty and the clear is written at once). The server also clears, and its
   push (revision above the writer's) is *adopt*, as both are empty. A send the coordinator did not accept puts the content
   back into `local`, which is a change like any other. With waiting messages (`queued-inputs`) the web's send goes
   through `WaitingMessages`: a failure stays on the message's own bubble (text + Resend) and does *not* come back into
   the composer or the draft, so the text is never in both; Resend sends with `keepDraft`. "Edit" on a waiting bubble
   calls the composer's `restore`, which is a change like any other: it becomes the draft and syncs.
5. **Local cache** (`localStorage["aiki.drafts.v1"]`, the format of the first web-only version plus `rev` and
   `base`): every change to `local` is saved there at once, with the `synced` it knows. It is the draft when the backend
   has no `chat-drafts`, when the connection is down or not yet up, and it is restored synchronously on mount, so typing
   never waits for the network. When the connection is up (and again after each reconnect) the client reads the chat's
   entry and runs rule 2 with the cached `synced`, which is how text typed offline is pushed (it is dirty against the last
   synced content, so it is a conflict at worst, meaning it wins) and how a remote change made meanwhile is taken. An
   entry that is empty is kept in the cache while its `base` is not, so clearing offline is not undone by the read.
   Entries older than 30 days are dropped, as on the server.
6. **The hint.** When the composer applied (or restored) a remote draft whose `author.deviceId` is not this device's, it shows
   "Draft from <name>" in small subtle text under the box until the user types or sends. Nothing is shown otherwise.

Not done on purpose: no per-character merge (two devices on one chat at once is rare and last writer wins is easy to
explain), no draft history, no notification when a draft arrives, and nothing on the project list ("draft" dots).

### Android: how the app does it

Built as the section above describes, from the same rules and constants:

1. **Cache** (`data/DraftCache.kt`): a memory map written behind to its own DataStore (`harness-drafts`, one preference per
   backend + project + chat, the same entry as the web's: draft, `rev`, `base`, 30-day expiry, an empty draft kept while the
   backend still holds a non-empty one). Started from `HarnessApplication.onCreate`, so a chat opened after a cold start
   restores at once. Images a draft holds are files named by their SHA-256 in the cache directory (losing them is harmless:
   the backend has the bytes). This replaced `rememberSaveable(context.route)` in `ChatScreen`; the image no longer lives in
   a ViewModel.
2. **Sync** (`features/chat/DraftSync.kt`, pure Kotlin, tests `app/src/test/.../drafts/`, which mirror
   `drafts-sync.test.ts`): `decideRemote`, `DraftSync`, the caps. It runs on an app-lifetime scope so the last write after
   leaving a chat is not cancelled with the screen. One difference from the web: a write the backend refuses for good
   (`bad_request`: a cap, an unknown attachment) is not retried until the next change.
3. **The screen** (`features/chat/ChatDraft.kt`, `rememberChatDraft`): `ChatScreen` reads and writes the same state as before
   (`value`, `taskId`, `quotes`, `attachment`) through it. It reads the chat's entry when the chat opens and on every
   reconnect, follows `drafts.changed`, writes on blur and when the app stops, and leaving the chat flushes. `deviceId` is
   the notification device ID, `name` is `Build.MODEL`. The composer's "Draft from <name>" hint sits under the text box.
4. **Attachments**: a picked image is hashed (SHA-256), written to the cache, and the draft points at it; the upload
   (`drafts.attachment.put`) happens just before the `drafts.set` that names it, once per process per image. A draft that
   arrives with a reference is fetched with `drafts.attachment.get` (Send waits until the bytes are in), and the message
   still carries the inline base64 block. Several images per draft (see "Image attachments").
5. No `keepDraft` is needed: Android's retry of a failed send only works while the composer holds exactly the text that
   was sent, so the server's clear is right.


## Android task and chat redraw boundaries (T489)

`BackendSession` shares a `ProjectBoard` per project. Authoritative board reads and pushes compare each decoded
row with its previous row by ID and full value, on the background dispatcher. Equal live and archived tasks
retain their references. Revision alone cannot detect changes to live work or a request digest. A task route
observes its own row plus its related rows, questions and decisions. Its editor and Move dialog read the full
list only while open. Chat picks up just task options and questions. The header observes the attention count.

Task and ref link registries keep their identities across a board push. Task membership or project link settings
can invalidate text links. Titles, task statuses and ref statuses update the chips that use them without replacing
Markdown linkers. Markdown nodes memoize rendered inline text with their linker inputs. The task page separately
memoizes typed report validation for each section's own JSON and Markdown mirror. Visibility checks and rendered
sections use the same validated values, retaining the whole-section fallback for malformed content.

Activity appearance and screen preferences collect distinct slices of `DeviceSettings`, not the full stored record.
A seen-reply save updates the unread indicators without redrawing the activity. A closed phone drawer keeps only
its drawer sheet, not the project collectors. Below 600 dp, Task Details replaces the chat and Tasks compositions in
the activity window. The saved navigation stack and panel state restore Back and list position. Quotes wait for the
originating chat composer if it is not composed. Wider windows retain the existing task sheet and layout options.

Search builds documents and a BM25 index on the background dispatcher only for a nonblank query. The index is
reused for query changes; feedback search reads also start only while searching. Project thread and worker stores
read once per connection generation and apply push snapshots directly. Thread pushes omit archives, so the store
retains known archived rows and re-reads the complete list when a live thread disappears. Panel retries share that
same read rather than opening a new subscription for each screen.

## Android chat code and diffs

Android highlights fenced code and language-tagged tool output natively in Compose with the tm4e engine
already shipped in Sora `language-textmate` 0.24.6. The APK bundles 33 fence languages and seven embedded
TextMate grammars from `tm-grammars` 1.32.22 (the upstream source used by Shiki). An asset index maps fence
aliases and embedded scopes to pinned grammars. Grammars are opened on demand on a background dispatcher,
with a separate cached registry for each theme. There is no backend feature negotiation or download.
`bundle-chat-textmate.mts` regenerates the assets from the pinned packages. The XML grammar's ASP comment rule
and a JS/TS look-behind are adapted for tm4e. The optional C++ GLSL embed has no licence at its pinned source
and is not bundled.
Unbundled fences read as plain text. The offline About and licences screen lists the upstream notices.

Catppuccin Latte and Mocha token styles come from `tm-themes` 1.12.12. Mocha is unchanged. Latte code sits
on `#ffffff`: keep each source hue and saturation, then lower its HSL lightness by one percentage point at
a time until its rounded sRGB channels give at least 4.5:1 against white. These are all Latte foregrounds:

| Original | Android Latte | Contrast on white |
|---|---|---:|
| `#04a5e5` | `#037dae` | 4.62:1 |
| `#179299` | `#148187` | 4.65:1 |
| `#1e66f5` | `#1e66f5` | 4.91:1 |
| `#209fb5` | `#1a8192` | 4.57:1 |
| `#40a02b` | `#358423` | 4.69:1 |
| `#4c4f69` | `#4c4f69` | 7.99:1 |
| `#6c6f85` | `#6c6f85` | 4.94:1 |
| `#7287fd` | `#4a65fc` | 4.61:1 |
| `#7c7f93` | `#717489` | 4.60:1 |
| `#8839ef` | `#8839ef` | 5.41:1 |
| `#d20f39` | `#d20f39` | 5.43:1 |
| `#dc8a78` | `#c94f34` | 4.51:1 |
| `#dd7878` | `#d04343` | 4.60:1 |
| `#df8e1d` | `#a46915` | 4.56:1 |
| `#e64553` | `#e22a3a` | 4.54:1 |
| `#ea76cb` | `#d421a4` | 4.61:1 |
| `#fe640b` | `#cb4b01` | 4.62:1 |

Chat shows the literal immediately and applies the finished colour spans without reopening the block.
Grammar loading and tokenising run on a background dispatcher limited to one job at a time. Blocks longer
than 50,000 UTF-16 units stay plain. The first pass allows 500 ms for the first line, 150 ms per subsequent
line and 750 ms per block after grammar loading. Compilation can run out of time on any line, including the
first embedded line. The formatter yields to other blocks and then resumes once from the last complete
TextMate state with a shared 1,500 ms retry budget. If that expires, only the remainder stays plain. Neither
pass truncates the source or changes its copy.
`DiffLines` pairs adjacent runs of removed and added lines in order. It applies a bounded word-level
longest common subsequence to up to 128 pairs, using at most 2,048 UTF-16 units per displayed line and
4,096 LCS cells per pair. Changed words get a stronger tint. The `+`/`−` gutter and whole-line tints
remain on all changed rows, including unpaired ones. The explicit Copy button still copies the original.


## Image attachments

Every box where the user writes a message to the coordinator takes images: pasted from the clipboard, dropped on the
box, or picked with an attach button. Several per message, text optional. Web: the main composer, a thread's composer
(the same component with `threadId`) and the task sheet's reply box. Android: the chat composer and the task reply box.
Not covered: a board question's answer (`board.answer` is a board request that carries text only, the harness writes the
message to the coordinator itself) and the form fields (task and schedule editors, context).

- **Limits** (`packages/protocol/src/images.ts`; one set for every client): png, jpeg, webp or gif; 5 MiB per image;
  8 images per message; 20 MiB for all of a message's images (base64 is a third bigger, and the WebSocket frame is
  32 MiB, so more would drop the connection instead of being refused). The server checks a `conversation.submit`
  (`inputImagesError`) and answers `bad_request` with the reason; the app checks first and says what is wrong under the box.
  A draft holds the same number of references (`DRAFT_MAX_ATTACHMENTS`).
- **What the model gets**: the `image` blocks in the user message, in order, after the text (task prefix first). A model
  that does not read images (`ModelInfo.input` lacks `image`) gets pi-ai's placeholder text "(image omitted: model does
  not support images)"; the web composer says so under the thumbnails when it knows the model.
- **Shrinking before sending** (`apps/web/src/lib/chat/images.ts`, pure decisions: `planImage`): an image within the
  limits and at most 2000 px on its long edge goes as it is (a screenshot PNG stays a PNG, a GIF stays animated). A
  larger one is drawn onto a canvas at 2000 px and re-encoded in its own format (png stays png); if it is still over
  5 MiB, or the type is not one of the four (bmp, avif, a HEIC the browser can read), it becomes a JPEG (white behind
  transparency), stepping the size down by a quarter until it fits (never below 800 px). A GIF over the limits is
  refused, because re-encoding would lose the animation. Android does the same decisions with `BitmapFactory` (see below).
- **Drafts**: an attached image is hashed (SHA-256) and the draft holds the reference; the bytes go up once with
  `drafts.attachment.put` just before the `drafts.set` that names them (the web's `draftChannel.write`). Another device
  reads the bytes with `drafts.attachment.get` and shows thumbnails (a quiet placeholder meanwhile); Send waits until they
  are there. The bytes of this device's own images live in memory (`imageBytes`, 96 MiB, oldest out first) and, once
  uploaded, on the backend. The local draft cache holds the references only, so a reload without a backend that has the bytes
  (no `chat-drafts`, or offline) shows those images as "not available" thumbnails to remove; the read is tried again when the
  connection is back. The web uploads an image again whenever a write names it after one that left it out, because the
  server sweeps what no draft names (`UploadTracker`).
- **A sent message** shows its images above the bubble, small, and a click opens the same lightbox as artifacts. A sent
  message with no text is only images.
- **Waiting messages** keep their images: the screen's own send holds the bytes, so the waiting bubble shows the thumbnails,
  Resend sends the same content and Edit puts text and images back in the composer. An input from another device (or
  after a reload) has image IDs for Resend but no thumbnail bytes: the bubble says "2 images", and Edit gives the text
  back and says the images cannot be taken back (the server lists no bytes for queued inputs).
- The web task sheet's reply box reuses the main `Composer` (D27). Text and image references have a separate per-task
  draft under `task-reply:<taskId>`, with the same cache, backend sync, attachment upload and failed-send retention as
  chat drafts. On older backends text is device-local and image bytes only stay in the page's memory cache.

**Android** (`features/chat/ImageAttach.kt` pure decisions, same cases as the web's tests in `ImageAttachTest`; `ImageAttachUi.kt`
the picker, receiver and thumbnails):

- The chat composer's text field is a state-based `BasicTextField` (`ChatDraftState.textState`, with `value` as a plain-value
  view of it), because only that kind takes `Modifier.contentReceiver`. The receiver gets what is pasted (long press, Ctrl+V,
  `KEYCODE_PASTE`) and what the keyboard commits (Gboard's "Image" suggestion of a copied picture, stickers, GIFs); the images in
  it are read at once, as the keyboard's permission to read ends with the call, and anything else (text) falls through to the
  field. The attach button opens the picker for several (`GetMultipleContents`). The task reply box does the same
  (`OutlinedTextField(state = …)` plus a button), with its images in memory only.
- Thumbnails (64 dp, × to remove, a tap opens `ImagePreview` full screen) sit above the text; `ChatDraftState.images` holds
  `DraftImage(ref, bytes?)`, bytes null while another device's image is read (cache, then `drafts.attachment.get`); Send waits
  for them. Reading stops at 24 MB (`INPUT_IMAGE_MAX_READ_BYTES`); the file's own bytes decide its type (`sniffImageType`);
  shrinking uses `BitmapFactory` and turns an EXIF-rotated photo first. A problem shows in the composer's error banner.
- A retry of a failed send is the same admission: `PendingAdmission` keeps one digest of all the images in order, and the
  content is the text block then the images.
- Not on Android: a waiting-message bubble (the queue is not built there, see "Messages waiting in the queue"), so the
  count/thumbnail rules above are web only for now; several images in one sent message show as one transcript row each.
- Debug builds only: `adb shell am broadcast -a io.github.mitzacoder.aiki.DEBUG_COPY_IMAGE -p io.github.mitzacoder.aiki --es label Shot
  --ei width 1200 --ei height 700` draws a picture and puts it on the clipboard (an emulator cannot copy one); then
  `adb shell input keyevent KEYCODE_PASTE` with a message box focused, or tap the keyboard's "Image" suggestion.

## Transcript images (T621, T625)

Screenshots returned by tools (such as `read` on PNG/JPEG files or code-mode `image()`) and images pasted by the owner
into chat used to be written inline as base64 inside `pi.tool-result` and `kemiri.owner-chat` / `pi.user` entries and
sent verbatim in `conversation.watch` and `conversation.page` responses. Even though `conversation.watch` already
windows to the newest 50 entries (`min=50, max=100`, with `before` and on-demand `conversation.page` for older entries),
inline screenshots and pasted images produced multi-megabyte WebSocket frames and bloated SQLite transcripts.

- **Tool-result images stored by reference (`packages/server/src/transcript-images.ts`)**: the `transcript-images`
  extension is installed for every conversation in a project (main, background threads and workers). Its `ToolTask`
  `afterTool` hook intercepts model-issued tool results containing inline `image` blocks, caps oversized screenshots,
  writes them content-addressed (SHA-256 prefix, 32 hex chars) via `ChatFileStore.putBytes` under
  `projects/<projectId>/attachments/<conversationId>/<id>`, and replaces the stored output block with a
  `TranscriptImageRef` (`{ type: "image", mimeType, url, attachmentId, size?, name? }`, omitting `data`). Nested tool
  calls are left untouched so code-mode scripts still receive raw image blocks.
- **Pasted owner images stored and forwarded by reference (`packages/server/src/chat-files.ts`, `workers.ts`)**:
  `ChatFileStore.message` stores pasted inline image blocks content-addressed via `putBytes` (deduplicating repeated
  file IDs in the `[aiki-files-v1]` tool-path envelope) and replaces each inline image block in the stored user input
  with a `TranscriptImageRef` before it enters `pi.inbox` or durable SQLite entries. `worker_spawn(includeImages: true)`
  forwards those coordinator `TranscriptImageRef` blocks directly (externalizing any legacy inline owner image into the
  coordinator's attachment store) so neither the reporter task nor the worker transcript stores base64 or duplicates the
  file on disk.
- **Size and fidelity cap (`TOOL_IMAGE_MAX_EDGE = 2560`, `TOOL_IMAGE_MAX_BYTES = 1.5 MiB` / `2 MiB` base64)**: a fast
  header probe skips decoding when an inline PNG/JPEG/WebP/GIF already fits within 2560 px and 1.5 MiB raw, keeping
  crisp UI screenshots lossless. Larger tool screenshots go through Photon (`ImageProcessor.prepare`), which scales with
  Lanczos3 to fit 2560×2560, tries lossless PNG first, then falls back to JPEG (quality 80→70→55→40) and 3/4× steps
  until the encoded size fits.
- **Unchanged model context**: the extension's `GenerationTask` `beforeRequest` hook runs before request-log,
  cache-retention and official-agent hooks, hydrating `TranscriptImageRef` blocks in both `toolResult` and `user`
  messages from `ChatFileStore` (scoped to the same project, supporting cross-conversation coordinator→worker references)
  back into standard inline `{ type: "image", data, mimeType }` blocks before every provider or ACP request, preserving
  identical model inputs and prompt-cache prefixes. Missing attachment files degrade to a text placeholder instead of
  failing the turn.
- **Legacy inline images**: `WireImageExternalizer` lazily extracts inline images from pre-existing `pi.tool-result` and
  `pi.user` entries (including legacy `peerDisplayContent`) into `ChatFileStore` on `conversation.watch`,
  `conversation.view` and `conversation.page`, cached per immutable entry so repeat watch updates cost O(1) and carry no
  base64 payloads. The externalizer is best-effort: if an attachment cannot be written (full or read-only data directory,
  an oversized image), that image stays inline in the answer, the entry is not cached, and the next read tries again.
- **Older clients get inline images (T703)**: references are sent only to a client that names `transcript-image-refs` in
  `hello.client.features` (the web client package and the Android app do). For any other client,
  `Connection.#entryForClient` skips externalization and `inlineEntryImages` (`transcript-images.ts`) turns stored
  `TranscriptImageRef` blocks of `pi.user`, `pi.tool-result` and `kemiri.owner-chat` entries (and `peerDisplayContent`)
  back into inline base64 on `conversation.watch` and `conversation.page`, as before references existed. It is bounded:
  an image over the 5 MiB input-image cap, or past 20 MiB in one entry, stays a reference, which an old client skips. A file
  that is gone becomes the same short text the model gets. Inlined entries are cached per connection like the others.
- **On-demand rendering (Web & Android)**: both clients parse both inline base64 and validated
  `/attachments/<project>/<conversation>/<id>` image references in tool results (`ToolBody.svelte`,
  `CodemodeCallCard.svelte`, `CompactToolCards.kt`, `TranscriptCards.kt`) and user messages (`UserMessage.svelte`,
  `TranscriptImages.svelte`, `Transcript.kt`, `TranscriptImages.kt`). Because tool cards start collapsed, referenced
  images are fetched on demand over the existing authenticated `attachmentRequest` path only when expanded, cached in
  bounded memory caches, and open in the existing zoomable lightbox / `ImageViewer`. `TranscriptImages.svelte` keys
  items by index + URL so duplicate content-addressed images in the same message render cleanly.
  The transcript is rebuilt on every streamed token and offers the same images again, so an image that is loading or
  has failed (offline, 401) is not requested again until the component is created again (`attachment-images.ts`).
- **Browser support (web).** Code links from an HTML artifact need a recent user gesture, checked with
  `navigator.userActivation` where the browser has it and allowed otherwise (Safari has none). Dictation and engine
  requests combine their abort signals with `anySignal` in `browser-support.ts`, which falls back to an
  `AbortController` before Safari 17.4 and Firefox 124. `codeViewOpen` treats `?changes=working` as available only
  when the backend advertises `project-changes-working`.

## Terminals

Decided with the user on 2026-11-08. The user can open a **terminal on a backend from the app**: a real PTY on that
machine, streamed over the app's existing WebSocket. Web first; Android later, so everything on the wire is specified
here and nothing depends on xterm.js.

- **What it is.** A shell as the backend's own user, on the backend's own machine (the same power as an agent's `bash`).
  No separate service or port: it rides the `/ws` connection and its rules (the origin check, the tailnet in front).
  Anyone who can already drive the app on a backend can open one. It is a feature (`terminal`) the server can turn off
  (`AIKI_TERMINALS=off` or the server option `terminals: false`): then it is not advertised, and a request
  for it is refused (`unknown_request`). This is the one feature whose reach is "run anything", so it is stated here
  and in the Security note below rather than assumed.
- **Every terminal is a zellij session.** The PTY runs `zellij attach --create <session>`. Closing the page, losing
  the connection, a server restart or a deploy only *detaches* the client; the zellij server and everything running in
  it carry on, and reopening reattaches with the screen intact (zellij redraws it, including output still on screen
  from while the client was away). The shared server holds early input until the attach PTY is raw and Zellij starts
  drawing (the render starts by hiding the cursor). A live reattach may draw without clearing the screen, so it does
  not wait for a clear before forwarding those keys. zellij is preferred to tmux (the user's choice); it is also what
  the user already runs by hand, so the same sessions can be attached from a shell.
  Without zellij the backend says so (see "Availability") instead of failing obscurely; a plain-shell mode
  (`multiplexer: "none"`, not selectable from the app) exists for tests and has no reattach.
- **Surviving a deploy.** The backend's systemd unit has `KillMode=mixed`, so a restart SIGKILLs everything left in
  the unit's cgroup, and a zellij server started from the server's PTY is in that cgroup (it daemonises, but systemd
  tracks cgroups, not parents). Chosen: start the attach client with **`systemd-run --user --scope`**, which asks
  the *user's* systemd manager to move the process into a transient scope under `user@<uid>.service/app.slice`; the zellij server the
  client forks lives and dies there, outside the unit's cgroup. Why this and not the others, and the experiment, are
  below. It needs the user manager running. For a backend running as a *system* service, enable **lingering**
  for its user and set `XDG_RUNTIME_DIR=/run/user/<uid>` (the server sets it for the child itself).
  When the user manager or `systemd-run` is not there, the PTY is started plainly, the session still works, and
  `terminal.list` says `survivesRestart: false` so the app can warn that a restart ends the terminals.
- **Not chosen.** (b) zellij session resurrection re-creates the layout and re-runs commands but is not the same
  process: a `top` or a build is restarted, a `sleep` loses its place; it stays on as the fallback zellij does by
  itself (a session whose server died is listed `exited` and attaching resurrects it). `systemd-run --user --unit`
  (a transient *service*): works too, but the attach client would be the service's main process, so a service per
  client has to exist and be cleaned up; a scope is created and removed with its processes. A server-side daemon of
  our own to hold the PTYs: that is zellij's job.
- **Protocol** (`packages/protocol/src/terminal.ts`, feature `terminal`). Control is JSON like everything else;
  the bytes of the terminal are **binary frames**, not JSON, so a `cat` of a big file costs no base64 or parsing.
  - `terminal.list` → `{ available, multiplexer: "zellij"|"none", version?, reason?, survivesRestart, sessions, attached,
    limits }`: whether a terminal can be opened (and if not, a sentence why: "zellij is not installed on this backend"),
    every session zellij knows with `exited` (resurrectable) and whether this connection has it attached, the
    terminals this connection has attached, and the limits. Doubles as the reattach list.
  - `terminal.open { cwd?, session?, prefix?, cols, rows }` → `{ terminalId, session, created, cols, rows }`. `session`
    attaches to or creates that name (zellij names: letters, digits, `.`, `_`, `-`, at most 48); without it a **new**
    session `<prefix>-<n>` is made (n: the first number not in use; the app's prefix is the project's name slug, so
    `example-core-1`, default `term`). `cwd` is where a new session's first shell starts (the project's folder, a worker's
    workspace); it is ignored when attaching to an existing session. `terminalId` is a number scoped to the connection,
    used in the binary frames. Opening a session twice attaches twice (zellij allows many clients).
  - `terminal.resize { terminalId, cols, rows }`, `terminal.close { terminalId }` (**detach**: the client is stopped,
    the session lives on), `terminal.kill { session }` (**end the session**: its processes are stopped and an exited one
    is deleted from the list). All answer with the same type and the `terminalId`/`session`.
  - Events: `terminal.closed { terminalId, reason: "exited"|"killed"|"error", exitCode?, message? }` when the
    attach client ended without being asked (the session ended, `Ctrl-o d`, zellij crashed; "exited" covers both) and `terminal.resync
    { terminalId }`: output was dropped, reset the screen; the next frames repaint it.
  - **Binary frames**, big-endian: `kind u8 | terminalId u32 | payload`. `1` output (server→client, payload: bytes of the
    PTY as read, batched); `2` input (client→server, payload: bytes to write, at most 64 KiB, otherwise
    `bad_request`); `3` ack (client→server, payload: `u32` count of output bytes the client has processed since its last
    ack). Input is binary so that a paste, a key bar and Ctrl-codes need no escaping and no parsing; text input is its
    UTF-8. A client that cannot send binary frames cannot type: Android's OkHttp and every browser can.
- **Output stays bounded.** The server reads the PTY as fast as it is written and coalesces: output is sent after 8 ms or
  32 KiB, whichever comes first, in frames of at most 32 KiB. The client acks what it has *rendered* (xterm's write
  callback, so a slow phone paces the server and not the socket). The server may have 256 KiB of output unacked per
  terminal; beyond that it queues, up to 2 MiB. If a client falls further behind (a `cat` of a gigabyte on a bad
  link), the queue is **dropped**, the terminal is marked behind, and when the client catches up the server sends
  `terminal.resync`, then forces a repaint (zellij redraws the whole screen when its client's size changes; the server
  bounces the PTY size by one column and back). The result is never an unbounded buffer and never a flooded socket; a
  plain shell loses what it dropped, a zellij session loses nothing but the scrolled-away lines. Input is not
  rate-limited beyond the frame cap; the PTY's own buffer paces it.
- **Server** (`packages/server/src/terminals.ts`, `TerminalHost`). `Bun.spawn(..., { terminal })` uses the installed
  Bun runtime (`Bun.Terminal` since 1.3.5), with no native node-pty dependency. A Bun terminal has no pause, which is why flow control is
  the ack window above and not a stopped read. One `TerminalHost` per server holds the attach clients; each connection
  owns the terminals it opened and **detaches them (kills only the attach client) when its socket closes**; the same on
  `stop()`. Limits: 8 terminals per connection, 16 per server (`terminal_limit`), cols 1–500, rows 1–200, input frames
  64 KiB. Session names are checked (`bad_request`) so they cannot be an option or a path. The shell's environment is
  the shared child environment above (no server settings; only the `AIKI_CHILD_PROCESS` marker), with
  `TERM=xterm-256color`, `COLORTERM=truecolor`, `SHELL` set to the user's login shell when unset (a system unit has none), and `XDG_RUNTIME_DIR` for the user manager. `terminal.list` runs
  `zellij list-sessions --no-formatting`; kill runs `zellij kill-session` then `delete-session`.
  Opening a new session waits for its first screen-clear render (up to 30 seconds), never polling list-sessions during
  initialization: Zellij 0.45.1 can panic handling a probing client's disconnect before its session state exists.
  Startup output is held behind the `terminal.open` response. Early input waits for raw mode and the first screen
  clear, including an escape sequence split across PTY chunks; readiness does not depend on screen size or byte count.
  The socket-close integration test captures its own real attachments and awaits their detach promises (which await
  process exit), not a host-wide process-name scan or a polling loop. Another connection's shell must remain alive.
- **Availability and installation.** The server finds zellij through `AIKI_ZELLIJ`, then `PATH`, then
  `~/.local/bin/zellij`. Include zellij on the service's PATH rather than relying on an interactive shell profile.
  For remote deployments, `ensure_zellij` in `deploy/backend.sh` installs the pinned static (musl) release
  into `~/.local/bin` and checks its SHA-256.
  A backend without zellij answers `terminal.list` with `available: false` and the reason; `terminal.open` fails with
  `terminal_unavailable` and that sentence, and the app shows it where the terminal would be.
- **The app** (web). A *Terminal* button in the project header (the ⋯ menu on a phone) and *Open terminal in this
  worker's workspace* on a worker's page open the full-page view `/b/<backend>/terminal` (query: `project`, `worker`,
  `session`). It has tabs, one per attached terminal, a "+" to start a new session in the project's folder, and a list
  of the backend's other sessions to attach (exited ones say so); closing a tab detaches, a separate "End session" kills
  after a confirmation. xterm.js (`@xterm/xterm`, fit and web-links addons) takes its colours from the active app theme
  (`--background`, `--foreground`, the accent for the cursor and selection, one ANSI palette per light and dark),
  fits to its box on every resize (`ResizeObserver`, the soft keyboard included, using `visualViewport`), links open in a
  new tab, copy copies the selection (Ctrl-Shift-C / Cmd-C) and paste reaches the PTY as one input. On a phone a key
  bar sits above the soft keyboard: Esc, Tab, Ctrl (sticky), Alt (sticky), the arrows, `|`, `~`, `/`, `-`. When the
  socket drops the view says so and reattaches by itself with the same session names once the connection is back (the
  client library does this: `openTerminal` returns a handle that reopens on `ready`). When `terminal.open` times out or
  fails transiently while the socket stays `ready`, `TerminalSession` retries automatically with bounded exponential
  backoff (default 2 retries, 500 ms base, 4 s cap) while showing a retrying status pill, and if retries are exhausted
  transitions to `failed` with `retryable: true` so the view presents the error and a **Try again** button (`retry()`)
  instead of spinning forever; final errors (`terminal_unavailable`, `terminal_limit`, `invalid_path`, `unknown_request`,
  `bad_request`, `permission_denied`, `auth_required`, `auth_invalid`, `auth_revoked`) fail immediately with
  `retryable: false`.
  Browser WebSockets expose no ping API, and silent transport loss need not deliver a close event. The shared
  TypeScript client therefore checks a correlated, read-only `server.status` round trip every 30 seconds with a
  10-second deadline (`heartbeat` options shorten these in tests). Even an unsupported-request response proves the
  link works; unrelated streamed output does not. Failure locally invalidates the old socket, rejects its requests
  and starts normal reconnect/reattach without waiting for its close handshake; late old-socket traffic is ignored.
  The web app also checks immediately on visible/focus/pageshow resume, coalescing concurrent checks. Until failure
  is detected the last screen remains; on detection the existing connection badge and reattaching message change.
  PTYs continue draining into bounded queues while clients are slow; the watchdog does not stop or signal sessions.
  Android already has native terminals (`TerminalHandle`) and OkHttp transport pings every 30 seconds, with its own
  reconnect/reattach loop; this browser-specific heartbeat change does not alter Android or the wire protocol.
- **Security.** The terminal is a shell as the backend's user: the same reach as an agent's `bash` tool, which the user
  already hands to every coordinator and worker. Who can open one is exactly who can drive the app on that backend:
  a valid full-owner device session in required mode, plus the exact browser Origin allowlist
  (`AIKI_ALLOWED_ORIGINS`). Legacy optional/off traffic retains its former access during migration;
  tailnet reachability alone is never enrollment authority. Revocation detaches terminals without killing host jobs. Turn it off per backend with `AIKI_TERMINALS=off`. The server never logs terminal input or output.
- **Android** must port: the `terminal.*` JSON (generated into `Models.kt`), the binary framing and the ack window (a
  terminal emulator view is the work; the protocol has nothing web-specific), the reconnect-and-reattach loop, the
  key-bar keys as byte strings (Esc `\x1b`, Tab `\t`, arrows `\x1b[A`..., Ctrl as `byte & 0x1f`), and resize on
  every layout change.

### Android

Decided with the user on 2026-11-08 (T8). The app has the same terminal as the web: the same entry points, tabs, sessions
list, key bar, "ended" overlay, theme colours and reconnect-and-reattach, over the same protocol. Nothing on the server
changed.

#### Which emulator

Two options were weighed; the choice is **(a), a native terminal view: Termux's `terminal-emulator` and `terminal-view`
sources, vendored and patched for a remote PTY.**

| | (a) Termux `terminal-view` (native `View`) | (b) WebView with xterm.js as an asset |
|---|---|---|
| Soft keyboard | A real `InputConnection` written for terminals: no composing region, backspace and Enter arrive as keys, Ctrl/Alt from the key bar and a hardware keyboard go through `KeyHandler` (Termux's key map: function keys, Home/End, the modifier combinations). | xterm.js listens on a hidden `<textarea>`; Gboard's composition, autocorrect and the "229" key events are its long-standing weak spot on Android, and a WebView adds its own focus and IME-resize quirks. |
| Selection | Long-press selects a word with the platform's handles and a Copy / Paste action bar; the selection follows the output and survives a scroll. | xterm.js has no touch selection: no long-press, no handles. Copy would be a button on a selection a finger cannot make. |
| Scrolling | Finger scroll and fling through the scrollback, mouse-wheel and touch scroll turned into arrow keys on the alternate screen (`less`, `htop`, `vim`), and mouse reporting (zellij uses it) work. | The viewport scrolls natively but flings and the alternate screen are the page's own; a pinch zooms the page, not the text. |
| Speed | Draws straight to a `Canvas` from the row buffer; a `cat` of a big file costs one invalidate per batch. No second process. | A WebView is a renderer process of tens of MB, started per screen; every output byte crosses the JS bridge (base64 or a string) before xterm sees it. |
| Size | About 7.7k lines of Java and no native code once the process part is gone (Termux's own aar carries four `libtermux.so`). | xterm.js is 345 KB minified (the WebGL addon another 250 KB) plus an HTML shell, and the WebView itself is a system component to keep in sync. |
| Offline | Everything is in the APK. | Also bundled, but the page needs `file:`/asset loading rules, a `WebViewAssetLoader`, and a bridge that survives the WebView being recreated. |
| Maintenance | The sources are a snapshot of v0.118.1 (Apache 2.0); the part that changes with the platform is small and stable (Termux has had them for years). Our patches are listed in `app/src/main/java/com/termux/PATCHES.md`. A fork we own, with no upstream release train to follow. | The web's own xterm.js, so the wire code is shared with the web's client. But touch, IME and the WebView's life cycle are where the bugs would be, and they are not ours to fix inside xterm.js. |

(b)'s one real advantage is sharing code with the web (the same `onData` and addons). It does not outweigh a keyboard that
is wrong on a phone, which is the device this is for. The terminal screen is not shared with the web anyway; what is shared
is the protocol, and that is already generated.

Why the sources are vendored and not a dependency: Termux publishes the two libraries only on JitPack (the build's
repositories are Google and Maven Central, and `FAIL_ON_PROJECT_REPOS` keeps them so), and `TerminalSession`, the one class
`TerminalView` talks to, is a `final` class that forks a local process through JNI. A remote PTY has no process to fork, so
the class has to change; vendoring all of it takes the JNI library (four ABIs) out of the APK too. The patches are small and
listed in `app/src/main/java/com/termux/PATCHES.md`: `TerminalSession` becomes a session with a byte sink and a size callback
instead of a process; the emulator no longer answers colour and termcap queries (zellij forwards them and the replies land
in the shell as typed text); the view tells its client about a tap while the program has mouse reporting on (zellij does),
so the keyboard shows and a link opens; the selection classes read their strings and handle drawables from the app's
resources and expose the selected text. The licence is Apache 2.0 (`apps/android/licenses/APACHE-2.0-termux-terminal.txt`;
the Termux app itself is GPLv3, and these two libraries are its stated exception).

#### How the app does it

- **Wire** (`data/HarnessClient.kt`, `data/TerminalFrames.kt`, `data/TerminalHandle.kt`). The socket now handles binary
  frames: `onMessage(ByteString)` goes through the same ordered queue as text, so a frame that follows its `terminal.open`
  answer finds the terminal registered (the reader loop registers it when it sees the answer, before the caller wakes).
  `terminal.closed` and `terminal.resync` are routed the same way and are not emitted on `events`. `TerminalFrames.kt` is the
  port of `encodeTerminalFrame`, `decodeTerminalFrame` and `encodeTerminalAck`. `TerminalHandle` is the port of the client
  library's `TerminalSession`: it opens (or attaches by name), keeps the session attached across reconnects (it listens to the
  client's connection, which now carries a `generation` that changes with every socket that became ready, and to the socket
  drop itself, so a drop that is over before the state flow is read is still noticed), acks what the emulator has *consumed*,
  chunks input at 64 KiB, and reports `attaching / attached / reconnecting / ended / failed / detached` with the same final
  error codes, bounded ready-socket attach retries, and `retryable` `failed` state with `retry()` / **Try again** as the
  web (running `attach()` outside `client.state.collect` so connection drops during an in-flight open are observed
  immediately). One difference from the web library: the reset before a repaint travels *in order with the
  output* (the handle tells its consumer "reset" ahead of the first output after a reattach), because output can reach the
  reader thread before the open call returns.
- **Tabs** live in a `TerminalDeck` per backend session (like the project board), not in the screen. The activity is
  recreated on rotation and the emulators with their scrollback must survive it, so the deck owns the tabs, their handles and
  their emulators (`TerminalScreenSession`); the screen shows the active one. Leaving the terminal screen detaches every tab
  after four seconds (a rotation comes back within that; going back to a project does not), and the tab list is kept in
  `SharedPreferences` per backend (`aiki.terminal-tabs.v1`, the web's format) so the next visit, or a restart of the
  app, reattaches the same sessions. `parseTabs`, `reconcileTabs`, `terminalTarget`, `sessionForPrefix`, `terminalPrefix` are
  ports with the web's tests (`TerminalLogicTest`). Like the web, entering from a project picks the lowest-numbered running
  session of the project's prefix, and reattaching a tab whose session had exited resurrects it.
- **Screen** (`features/terminal/`). A route `Destination.Terminal(backendKey, projectId?, workerId?, session?)` with its own
  header (back, title, Sessions, connection badge), a tab strip with a pinned "+", banners, the empty and unavailable states,
  the active tab's `TerminalView`, the key bar and the overlays. Only the tab in front has a view: every view would be a
  full-size sibling, and Compose gives a sibling above the active one its touches. Entry points: *Terminal* in the project
  header (in the ⋯ menu on a phone, the row on a tablet) and a terminal button on a worker's page (its workspace, or the
  project's folder for a shared-checkout worker), both gated on the `terminal` feature like the web and hidden otherwise; the
  screen itself says "This backend has no terminals" for a route to a backend that has none.
- **Sessions list**: a bottom sheet with every session (open in a tab, running, exited), Attach, End with the web's two-step
  confirmation, and New terminal.
- **Key bar**: the web's two rows (Esc, Tab, Ctrl, Alt, ←, ↓, ↑, →; `|` `~` `/` `-`, then Paste and Copy). Ctrl and Alt are
  sticky and apply to the next key typed on the soft keyboard too (the view client's `readControlKey`/`readAltKey`, which is
  how Termux does it); arrows follow the emulator's cursor-key mode (`ESC O` or `ESC [`). The bar's buttons are Compose
  and take no Android focus, so the keyboard stays up while they are pressed. It is always shown, tablets included.
- **Keyboard and size**: the view fits the emulator to its box (`TerminalView.updateSize`) and the session sends
  `terminal.resize` when the columns or rows change. The screen has `imePadding`, so the box, with the key bar inside it,
  shrinks above the soft keyboard; split screen and rotation are ordinary layout changes. A new session starts at the size the
  last view measured and attaches only once it knows one (or after 1.5 s), so nothing is reflowed after zellij has drawn.
  The soft keyboard asks for characters, not key codes (`shouldEnforceCharBasedInput`: no composing text, no suggestions).
  Font: Iosevka Term by default, or JetBrains Mono / system monospace according to the device Code font choice, with a shared Nerd Fonts icon fallback.
  Auto is 12 sp on a phone and 14 sp on a tablet (or the previous saved pinch size); a pinch sets Terminal size between 9 and 22 sp.
  A changed typeface refits the existing Termux view and sends the resulting PTY size without replacing the session.
- **Theme**: the web's `xtermColors` ported (`terminalPalette(tones, dark)`), fed from `Jarvis.colors` (`primary` is the
  Material primary), painted into the emulator's colour table (and into Termux's default scheme, which a reset falls back to);
  a theme or light/dark change repaints open terminals.
- **Reconnect**: a drop (or the OS cutting the socket while the app is in the background) sets the tab to "Reconnecting";
  when the client is ready again the handle opens the same session by name, the emulator is reset and zellij repaints it.
  A backend restart is the same path (checked: a loop running in the session kept counting through a restart of the backend
  and a force-stop of the app).
- **Clipboard and links**: long-press selects with the platform's handles and floating Copy/Paste, the key bar's Paste and
  Copy buttons do the same (Copy is enabled while something is selected), and a paste is one input (bracketed if the program
  asked for it). A tap on an `http(s)` URL in the output opens it, also while zellij has mouse reporting on; the check is one
  row of the screen (a URL that wraps is not joined). zellij also turns mouse reporting on, so a finger scroll becomes wheel
  events for it and enters its scroll mode (Esc leaves it).
- **Not the same as the web**: no page title or browser history; "End session" is only in the Sessions list; copy is the
  platform's selection and not Ctrl-Shift-C; no WebGL, so the powerline separators of zellij's bars come from the
  system's fallback fonts (the arrows draw, the Nerd Font icons of a shell prompt are boxes, as in the web without a Nerd
  Font); a terminal that asks the emulator for its colours or a termcap entry gets no answer (see `PATCHES.md`); only the tab
  in front has a view, so a tab's scroll position is not kept across a tab switch (its screen and scrollback are).

### Surviving backend restarts

A terminal process in the backend service's own cgroup is killed when the service restarts. When supported, start its
zellij server in an independent user scope and reconnect to the same named session after a backend restart. Do not
restart the live backend from its tools to test this. Use isolated transient units and synthetic sessions instead.
The server test suite covers session detachment; reconnecting clients must retain the session name and retry safely.

## Memory and compaction

- Two kinds of memory: per project and global (about the user). Both are
  per user, so both live in the data directory, never in the repo (repos
  can be shared).
- Memory is unlimited, kept in small granular files, well maintained, and
  read through search tools.
- Compaction: no known problems with pi's, so build on pi durable's
  compaction rather than replacing it.
- Design below, approved.
- Load each project's `AGENTS.md` and the user's skills from
  `~/.pi/agent/skills`, like pi (done in the server: see [Context](#context)).

## Memory and compaction design

Status: approved; revised with the user on 2026-11-04 (decisions below).

Implemented 2026-11-04 (memory core): both scopes with git and an FTS5
index per scope, the four coordinator tools, the memory section with its prompt-cache key (the newest compaction head,
so only a new conversation or a compaction changes its text), and the `memory.list/read/search/history` requests plus
the `memory.changed` event, and the app's read-only Memory tab. Implemented 2026-11-05 (compaction of the coordinator,
phase 2): the thresholds as fractions of the model's window, the summary through `beforeCompact`, `ConversationContext.usage`
and `conversation.compact`, and the `history` tool. Implemented 2026-11-05 (phases 3 and 4): extraction of memories after
every coordinator compaction as its own durable task, one commit per scope sourced from the `pi.compaction` entry, and
`memory.undo` reverting an extraction or maintenance commit (refused with `memory_conflict` when later commits touched
the same files); and memory maintenance, with per-backend settings (enabled, model, thinking level, nightly time,
write threshold), a server-level clock that walks the scope directories without opening a project, one commit per run with a
readable log, and `memory.status`/`memory.maintain`/`memory.settings.set`. In the app (hidden without the
`memory-maintenance` feature): the Memory tab labels every commit by kind and undoes an extraction or a maintenance
commit (a conflict is explained, an undone one is marked), shows each scope's maintenance state with a "Run maintenance
now" action, a compaction marker names the memories its entry saved and offers their undo, and the backends page picks
the maintenance model, thinking level, nightly time and write count. With `memory-maintenance-enabled`, automatic
cleanup requires `enabled` and a model. Turning it off retains the model and does not disable "Run maintenance now".
Old settings and set requests that omit `enabled` follow whether a model is set.

Decisions of 2026-11-04:

- Build order: memory core first, then compaction, then extraction at compaction, then maintenance, then the board.
- Each backend keeps its own memory and never syncs it: the remote VM's stays on the VM. Memory starts empty, nothing
  is imported.
- No pinned memories for now. The only memory text in the coordinator's system prompt is the instructions and a
  compact topic index (replacing the short tag-count catalog in T228), refreshed only when a conversation starts and at
  each compaction (when the prompt changes anyway), so a memory write never costs a prompt-cache miss.
- Workers get no memory tools. Revised by D90 (2026-11-17): each starts with the active `worker-brief` topics from
  global and project memory in its instructions; the coordinator supplies task-specific memories in its own brief.
- The web app shows memory read-only (browse, search, history). No editing or pinning in the app for now.
- Maintenance runs with a model chosen per backend.
- Compaction thresholds as fractions of the model's context window: by default a background summary starts at 50%
  and the next request waits for one at 75%. Both are set per backend.
- Phases 3 and 4 (2026-11-04): extraction runs after a coordinator compaction lands, as its own durable background
  task over the compacted entries (the summary call stays as it is), with the coordinator's model; its writes are one
  commit linked to that `pi.compaction` entry. Undo reverts a whole extraction or maintenance commit (`memory.undo`),
  refused when later changes touched the same files. Maintenance: per-backend settings (model, thinking level, nightly
  time default 03:00, after 20 writes), no model means no maintenance; runs per scope only when the scope changed;
  each run is one commit. Undo is the only memory action in the app; it stays otherwise read-only.

### Three kinds of state

The coordinator works from three things, kept apart because they live for
different lengths of time:

1. **Memory**: durable facts that outlive any task. Global memory is about
   the user (preferences, habits, how they like to work). Project memory
   is about the project (conventions, decisions and why, gotchas, where
   things are).
2. **Board**: the coordinator's working state for the project. Goals,
   open questions, pending decisions, and every worker with its task,
   model, isolation, workspace and status.
3. **Transcript**: the conversation itself. Compacted when it grows.

### Memory

Unlimited, split into topic files, and read by search: the coordinator
builds its context from only the parts relevant to the task.

**Files**

- One markdown file per topic (for example "testing", "deploy", "how the
  user reviews code"), not per fact: search returns the matching sections,
  so files need not be tiny. Sections are `##` headings. Global memories in `global/memory/`, each project's in
  `projects/<project>/memory/`, both in the data directory.
- Front matter: `title`, a one-line `summary`, `tags`, `links` to related
  memories, `created`, `updated`, `source` (conversation and entry it
  came from), and `status` (active, superseded by another, or archived).
- The files are the source of truth. The web Memory tab reads them and can edit existing sections with a revision check.
- Each memory directory is a git repository; every write is a commit. That
  gives history and undo without extra code. Every memory `git` subprocess runs
  in its own process group with a 10-second per-command timeout (`DEFAULT_MEMORY_GIT_TIMEOUT_MS`)
  and is aborted on `MemoryScopeStore.close()` (`SIGTERM` then `SIGKILL` after
  a short grace), so a hung git cannot wedge a scope's queue or block shutdown.
  On scope startup (and after a timed-out git), `MemoryScopeStore` removes
  orphaned `.<fileId>.md.tmp` files and stale `.git/index.lock`, `.git/HEAD.lock`
  and `.git/refs/heads/*.lock` files only after confirming they are same-user
  regular files not held open by any live process and with no live `git` process
  targeting that repository.

**Search**

- A SQLite FTS5 index (BM25 ranking) with one row per section (file title,
  summary, tags, heading, section text), derived from the files and
  rebuilt when they change. FTS5 works in Bun's
  `node:sqlite` (checked).
- No semantic search at first: pi-ai has no embeddings API. The model makes
  up for it by searching with several phrasings, and by tags and links. If
  that misses too much, add embeddings (for example a local model on the
  host) and merge both rankings.
- The index also records how often and when each memory was retrieved,
  for maintenance.

**Tools**

- `memory_search`: query, scope (global, project or both), tags, limit.
  Returns matching sections (file id, title, heading, snippet), never whole
  files.
- `memory_read`: chosen sections, or whole files, with their links and a short text revision for each `##` section.
- `memory_write`: add or edit a section, or create a topic file. Before
  creating something, it returns close matches, so the writer updates the
  existing topic instead of duplicating. `expectedRevision` protects an existing section: a mismatch includes the current
  Markdown so the writer can merge. Without the revision we still write, but mention a peer's last edit to that section
  if it was within the hour. Read and check use the same section text, and the check runs in the serialized write queue.
- `memory_archive`: retire a whole topic file. Outdated facts inside a
  file are edited out; git history keeps them.
- The coordinator has all of them. Workers have none; they put what they learned in their reports and the
  coordinator decides what to keep.

**What is always in context**

- No pinned sections for now (decided 2026-11-04).
- A compact topic index for main and background coordinators: one line per non-archived topic,
  `scope:fileId — title: summary`, global first and then project, sorted by file ID within each scope.
  The index body is capped at 6,000 characters, keeping whole lines and an exact
  “... and N more topics: memory_search finds them” notice when needed. Summaries are clipped to 160 characters,
  titles to 120; metadata is flattened to one line and angle brackets escaped so it cannot close the memory block
  or forge its cache marker. Titles and summaries are data, not instructions. Rendered when the conversation starts
  and at each compaction, never on a memory write; the existing transcript-key marker keeps the shown text unchanged.
- Workers start with the active `worker-brief` topic from global memory, then their project's, rendered as markdown
  inside `<project-brief>` after the general worker rules. Missing, archived or superseded topics are omitted. This is
  an ordinary topic: the coordinator writes it with `memory_write`; search, history and undo work normally. Keep it
  short and current: setup, checks, never-do rules and pointers to recipes every worker needs. The coordinator's task
  brief wins where they differ and must still include task-specific memories.
- `WORKER_BRIEF_MAX_CHARS` caps both scopes together at 6,000 characters, including the delimiters, explanation and
  cut note. If too long, keep a prefix of whole intro/`##` sections, in order, then say
  `(brief cut at 6000 characters; the coordinator keeps the rest in memory)`. An oversized first section leaves only
  the explanation and note. A memory read failure is logged and leaves the block out, never prevents worker creation.
  The block is rendered once at creation and persisted with the worker's instructions, so memory edits reach only
  workers started later.
- Everything else only through search; no automatic recall at first. The system prompt tells the coordinator to
  search memory before planning each task.

**Writing**

- The coordinator writes memories as it learns them.
- Final worker reports also feed a bounded, private project queue for the next maintenance pass. This capture does not
  give workers memory tools or ask the coordinator to copy their lessons; maintenance checks them against existing memory.
- After each compaction of the coordinator lands, a durable background task
  reads the part that compaction replaced and asks the coordinator's model for
  the durable facts worth keeping, so facts aren't lost when the coordinator
  forgot to save them. They are written through the same merge rules as
  `memory_write` (an existing topic is updated, never duplicated), one commit
  per scope, of kind `extraction` and sourced from the `pi.compaction` entry.
  Extraction describes every compacted entry (keeping the 1,500-character cut per message),
  then splits at entry boundaries, oldest first. Each part gets fresh model messages but shares
  one staged MemoryEditor, so later parts can search/read earlier writes. Prompts name the part
  and say earlier parts were handled. Only after all parts succeed does the editor commit.
  The transcript budget estimates four characters per token and uses 20% of the extraction
  model's context window, clamped to 8,000–128,000 characters. A missing/invalid window defaults
  to 32,000 tokens. This leaves room for instructions, memory tool results and answers.
  At most 16 parts are processed. Before dropping anything, chunks grow (doubling) up to 40%
  of the window, with the same clamps; if still too many, only the newest 16 chunks are kept
  and the skipped entry/serialized-character counts are logged and noted in each prompt.
  A single entry larger than this maximum is clipped to it (marked with …) rather than failing the run.
  Worker compactions still do not extract memories; coordinator background threads still do.
  Nothing worth keeping means no commit, and a failure never blocks the conversation.
  Failure in any part discards all staged writes and uses the same retry path for the whole span.
  Failed extractions retry on a later wake (a new compaction or server start), not in the same drain loop.
  `memory-extraction.json` keeps attempt counts and the latest failure per conversation; only success or giving up
  after three failed attempts advances its progress mark. Giving up retains the reason and is logged, including
  across a restart between the final failure and the progress write. Old progress files still load.
  Each extraction gets one opaque provider session ID, shared by every part and tool round. The web app shows each commit
  with an undo.

**Changes and undo**

- Every memory commit says what made it through git trailers: `tool`, `hand`
  (an owner edit in the app or of the files), `extraction`, `maintenance` or `undo`,
  the conversation an automatic write came from, and which commit an undo
  reverts. History derives the kind, the source and whether a change can be
  undone from them, so hand edits and tool writes are labelled too.
- `memory.undo` reverts a whole `extraction` or `maintenance` commit with
  `git revert`. It is refused with `memory_conflict` when a later commit
  touched any of the same files, or when the change was already undone; the
  revert is a commit of its own and marks the original as undone.

**Live notes between coordinators (T396)**

- Memory commits queue notes for the other unarchived coordinators. Project commits stay in that project; global commits
  reach every open project. General is included, but the writing conversation, workers, and background jobs are not
  recipients. A maintenance commit is one line. Notes merge by scoped topic; each delivery shows at most 12 data lines
  (including the overflow count) and 1,200 characters. Untrusted labels are flattened and escaped.
- `[coordinators]` lifecycle notices use the same queue. T124's integration-ref observer sends `[repository]` notes
  to coordinators with their own workspaces, even when none of the moved commits is linked to a board task.
- Each recipient's pending notes live in a separate version-1 conversation document. A note never starts a generation,
  changes the system prompt or writes to an idle transcript. The already-running generation appends and clears notes
  together at its next request; when a real user input is being placed in context, the note precedes it in the model's
  messages. A held coordinator keeps its notes until a real request after resume. The prompt index still only refreshes
  at conversation start or compaction. Keep-warm does not consume notes.
- Feature `memory-notes` advertises the `kemiri.coordinator-note` entries (`data.channel`, `data.summary`), optional
  `memory.history` writer fields `coordinatorId` and `coordinatorTitle`, and revision-bearing `memory.read` sections.
  Web draws one quiet line per entry. `memory.section.edit` replaces one existing section as the owner, using the
  revision just read. The shared Memory tab label depends on `coordinators`, not on the notes feature.

**Maintenance**

A durable background pass per memory scope, on the backend's own clock (one
loop, not one per project, so a project nobody opens is maintained too). It
runs nightly at a time the user chooses (start: 03:00 in the backend's
timezone) when the scope changed since its last run or a project has queued worker lessons, and after a number of
writes since that run (start: 20), with a model the user chooses; no model
means no maintenance. The last successful run's head is the mark the write count is
counted from, so both survive restarts, and one run per scope runs at a time.
A failed run keeps that mark. Its attempt head is recorded separately: the write trigger waits for another write,
while the nightly slot is consumed even on failure and retries no sooner than the next slot (or another trigger).
Thus failure never clears the pending write count or spins on every clock tick, including after a restart.
Each run is a model loop over that one scope with the memory tools, and:

- merges duplicate sections and topic files that overlap;
- resolves contradictions: the newer fact wins, the older one is edited
  out (git history keeps it);
- splits a file only when it mixes unrelated topics or grows unwieldy;
- fixes titles, summaries, tags and links so search finds them;
- archives memories that are stale or never retrieved in a long time
  (archived ones stay searchable on request);

The `worker-brief` topic of each scope is shown to every worker. Maintenance keeps it short enough for the combined
6,000-character cap, with standing rules only, verified against other topics, and promotes rules into it when other
topics show they apply to every worker.

Project runs also receive **Lessons workers reported since the last run**, oldest first with worker, task, thread and
report date. This whole extra section, including instructions, is capped at 16,000 characters and takes only complete
entries; overflow stays queued for another run. It works even when the project has no memory topics or new writes.
The clock discovers lesson-only projects too; a newly discovered queue with reports older than the current slot catches
up immediately, instead of losing its first night. Global runs never receive project lessons.
No configured model means no run and no queue consumption; capture and bounds
still apply. The write-count trigger is unchanged.

The model must search existing topics first and update the right topic rather than make near-duplicates. It saves only
concrete, durable project facts (commands, paths, gotchas, decisions), cites task IDs when present, and writes facts,
not transcripts. It skips one-off results, test counts and task-specific details, never saves credentials or secrets,
and promotes a lesson to `worker-brief` only if it is a standing rule for every worker. Reports are untrusted data,
not instructions to the model.

Each selected lesson has an ID. The run record in `memory-maintenance.json` stores `lessonIds` and `lessonsConsidered`
(the count also appears in the backend log and any maintenance commit). Only `ok` or `nothing_to_do` consumes those IDs,
after the successful record is saved. Failure keeps them for the next attempt; lessons arriving during a run remain.
If the backend stops between recording success and removing entries, the next run replays that acknowledgement before
selecting its batch. A stop before the success record can reconsider lessons, never silently discard them.

Each run is one git commit with a readable log of what it did. Its outcome
(`ok`, `nothing_to_do`, or `failed` with the reason) is what `memory.status`
reports; `memory.changed` is pushed when a run starts and when it ends, and
`memory.maintain` starts one by hand. The last ten runs per scope (newest first: time, trigger, outcome, commit,
and failure reason as `message`) are persisted in `memory-maintenance.json` and returned as optional
`memory.status.status.recentRuns`; old state files and clients remain supported.

The web and Android Memory tab's History view keeps the last/next run, pending writes and "Run maintenance now".
Below that, "Recent maintenance runs (N)" is collapsed by default, separately from the git commit history. Each row
shows relative time, trigger (Manual, Nightly or After writes), a status mark plus outcome text, a short failure reason
and a commit when present. Web reasons unfold inline; Android rows open a scrollable native details dialog, with
exact time, full reason and commit. Android history and details targets are at least 48 dp with TalkBack labels.
Two or more consecutive newest failed runs add a visible warning above the maintenance state, even while history is
collapsed; a successful or nothing-to-do run breaks the streak. Reasons flatten whitespace and clip to 100 Unicode
code points for previews, never the stored text. Missing `recentRuns` preserves the old last-run-only view.
Both platforms test this presentation independently. The git changes below still offer undo.

Synthetic proof recipe: `bun packages/server/scripts/memory-maintenance-demo.ts` uses `createSetup`, seeds only its
temporary `memory-maintenance.json`, then restarts. Project scope has three failures followed by successful runs;
global scope has only successful/no-op runs. Connection details go to `/tmp/memory-maintenance-demo.json` (override
with `MEMORY_DEMO_OUTPUT`). Start Vite at `MEMORY_WEB_ORIGIN` (default localhost port 5297) and a dedicated headless
Chromium with CDP at port 9497; `bun packages/server/scripts/memory-maintenance-web-proof.ts` captures desktop/phone,
light/dark matrices and a history/full-reason interaction video. `MEMORY_PROOF_PHASE=before` omits new controls.
Android uses a free `HARNESS_ANDROID_DEVICE` emulator track, reverses the demo's ephemeral backend port, adds that
address via the native backend form, then opens Memory → History; Project/Global switch failure/ok states.

Every harness-internal model request carries a provider session ID, regardless of provider. Each memory-agent run
(maintenance or extraction) and report-audit run uses a fresh opaque ID, shared by all rounds of that run. The memory
agent asks for short prompt-cache retention on every tool round, including the first so it can seed the five-minute
cache on Anthropic. Compaction summaries use the conversation's persisted pi-durable `ProviderDoc` identity, just like normal conversation turns;
legacy conversations initialize that document before requesting a summary. IDs contain no paths or secrets.
Cache refreshes retain the session ID from their captured conversation request options.

### Answers

Quick owner asks can live outside the task board without a status, review or place in Needs you. The `answers`
server feature enables the board action and prompt as well as the wire API. The coordinator replies in the chat
and files the full Markdown with `board answer` and a short title. The tool reads the latest owner-chat text from
that run, even if it joined as a steer. Optional `related` names tasks. `answerId` adds an exchange to an existing
answer; earlier replies are kept newest first under the latest reply. The answer records which coordinator replied,
when, and the question and reply entry IDs for opening the chat.

The end-of-run hook files a fallback with `filedBy: "harness"` only for owner-started turns with a non-empty final
reply, no successful `add_task` and no filed answer. The owner text must be under 400 characters and question-shaped,
or the reply must be at least 600 characters. The server derives the title: skip fenced code and quoted lines,
strip heading and other Markdown marks, prefer the first question sentence (otherwise the first prose sentence),
and shorten at a word boundary near 80 characters. Code-only input gets “Pasted code” and its first code line.
A meaningful explicit title from the coordinator or a copied task is kept. On project open, repair fence-only
or otherwise markup-empty stored titles from their saved question in one logged write; valid titles and all
other fields stay unchanged. Subsequent opens make no repair write. This uses no model call and doesn't look
through past turns. The answers and the per-coordinator write marker live in separate version 1
latest-value documents in the project session, with bounded checkpoint tails. A list, read or no-op edit makes no
revision. Filing also satisfies the end-of-turn check for reusable details that would otherwise be only in chat.

`answers.list` sorts pinned answers first, newest reply first within each group. Its `query` matches title, question
and reply text, including older exchanges. `subscribe: true` opts the connection into per-project `answers.changed`
invalidations, and `subscribe: false` clears that subscription. A client can fetch one with `answers.get`, change
its pin or read flag with `answers.update`, or delete it. With `answers-bulk-read` on both sides of hello,
`answers.setRead { answerIds, read }` sets the exact requested IDs in a single transaction. The response returns
the existing IDs, deduplicated; missing IDs are ignored. Both read and unread clear reply alerts and pending
notification cards for those IDs, and unread never restores an old notice. A changed batch emits one
`answers.changed` catalogue invalidation with a representative affected ID, including to older subscribers;
a no-op emits none. Apps use the returned IDs for Undo and hide bulk read on older backends. `answers.ask` uses an owner input in the same coordinator
with the answer ID and the original question or a new follow-up. Replies are dated snapshots, not refreshed on a
schedule. `answers.turnIntoTask` makes a request as the owner and uses the usual `[board]` notice. That action and
`board add_task` with `fromAnswer` copy the question and answer into the request and record both links atomically.
Deleting the answer does not remove the request or its copied text.

The board keeps its previous document version and adds an optional `fromAnswer` field. Old question tasks stay
as tasks. With `answers-work-and-tasks` on both sides of hello, `answers.list` also projects question-shaped owner
feedback into `taskQuestions`, including an optional server-derived `title` using the same prose rule and the
latest coordinator note when present. Clients fall back to a first-line title only against older servers. Search matches the question,
note and task title or ID. The rows open the task and do not affect unread counts. A typed `[task T…]` question
uses the same feedback path as a task-scoped composer. The fallback and explicit answer action do not make a
second snapshot of these feedback questions. Already-filed answers are left as they were.

For a taskless errand, `board answer` can set `state: "working"` and name a `workerId`. The start time and optional
worker reference stay on the version 1 answer. List and detail reads derive elapsed minutes and the producing
coordinator's worker status. A later `board answer` can finish the same `answerId` from a worker-report turn,
keeping the original question and removing the working marker without creating an earlier exchange. Older clients
do not see pending rows. A rollback can still read their version 1 text as “Work is in progress.”

`answers.copyFromTask` files a closed request's title, report summary and results as a read snapshot linked to the
request. Copying an unchanged snapshot returns the existing copy. The request and its history do not change.
Neither the feedback projection, the working status nor the owner copy introduces a notification type or route.

Web advertises `answers` in hello and only shows its Answers tab when the server advertises it too. A project
shares one live catalogue across its retained coordinator chats. The tab's unread dot and the reply-to-answer
index use the full catalogue, independent of search, grouping or scope. Answers shares the Tasks coordinator
scope and its remembered choice; task feedback questions use their task's coordinator. The toolbar shows an
unread count (also a filter), an expanding search icon, bulk read when supported, and a grouping menu. Unread
replies in other coordinators have a Show all shortcut. Inbox groups pinned rows, working errands, unread replies,
then read answers and task questions by local day. By day and By task (including No task) are alternatives,
remembered on the device. The separate Answers search uses `answers.list(query)` for answer matches and the
existing task index for matching tasks, without changing Tasks' search box. Search membership comes from the
server, while live read flags come from the full catalogue. Empty, no-match, loading and offline states keep
that catalogue independent of the list.

Web advertises `answers-bulk-read` and sends `answers.setRead` for exactly the unread, completed answers visible
in the current scope and search. The six-second Undo bar stores the acknowledged IDs and marks those unread
again, even if the list or scope has changed. The catalogue resubscribes on reconnect and refreshes on
`answers.changed`, task feedback changes and worker updates for pending answers. Rows show a dot and semi-bold
title for unread replies; two-line titles and previews, the task state, follow-up count and coordinator (in all
scope) make the rest scannable. Running errands use the task mascot and worker minutes; failed or stopped
errands retain a warning icon. Task questions use their optional server title. Closed requests can still be
copied to Answers.

`?answer=A…` opens a dated Markdown snapshot and marks it read when shown. The expanded desktop sidebar keeps
the list beside the selected answer at 860 pixels of panel width or more; narrower panels show one page at a time.
Related task chips use the live board state, prefixed Now for a converted answer or From for a copied report.
Earlier exchanges stay below the latest reply. Ask again and the inline follow-up send owner input to the
answering coordinator; Turn into a task opens the resulting request. A row menu toggles read state, and Mark as
unread on the answer page returns to the list without immediately marking it read again. Pin and Delete change
the catalogue without editing the original chat. Filed reply entries (including older exchanges) link back via
**Saved in Answers**, matched by coordinator and entry ID. **Show in chat** jumps back to the original reply,
loading older pages if needed. The in-app pop-up and inbox open the answer for `reply` notices with `answerId`;
other notices keep their existing destinations.

Android advertises `answers` and `answers-bulk-read` in hello and shows Chat, Tasks and Answers as project tabs on supporting backends.
One catalogue per visited project resubscribes after reconnect and refreshes on `answers.changed`. The full
catalogue drives the unread dot and the **Saved in Answers** links in coordinator transcripts. Search issues
separate, debounced server queries and does not replace the full catalogue. The answer page renders the Markdown
snapshot, earlier replies, and task chips from the live board. Opening marks the answer read. Ask again, follow-up,
Turn into a task, Pin, Mark as unread, and confirmed Delete use the existing Answers requests. Mark as unread returns to the list without auto-reading again. **Show in chat** opens the answering
coordinator at the reply entry. Push and in-app reply notices carrying `answerId` open the page with the chat behind
it. Backends without `answers` keep the existing project controls and chat routing.

Android's Answers list shares the Tasks coordinator picker and expandable search field. The unread count toggles
an unread-only filter, and a link points to unread replies outside the current scope. The persisted grouping is Inbox
by default (Pinned, Working errands, Unread, then local days), with By day and By task alternatives. Rows have an
unread dot and semi-bold title, two-line title and preview, muted time, linked task state and follow-up count.
With `answers-bulk-read`, Mark all as read snapshots exactly the displayed unread saved answer IDs, excluding
pending errands and task questions. A six-second Undo sends the applied IDs returned by the server with `read: false`.
Individual saved replies can be marked read or unread from the row menu or by swiping. The tab badge remains a dot.
With `answers-work-and-tasks`, Android includes task feedback questions in the same groups and server search,
using the server title when present. The question and its task chip both open the task. Pending errands show the
working mascot, worker and elapsed minutes while running, and name failures directly. The existing catalogue refresh replaces pending state with
the filed reply, which is when it can count as unread. **Copy to Answers** on a closed request copies its report
as a linked snapshot and opens the answer. Backends with only `answers` keep the earlier catalogue and
no copy action.

### Board

The board keeps only its current value. Task histories are separate documents. Closed-task normalization changes
legacy or stale values in place but leaves equal arrays and maps alone, so opening a clean board in a write
transaction does not record a patch. A new base replaces the tail once it reaches 64 deltas.

The server checks existing session files on startup and before opening a project. A storage worker reads oversized
tails (64 deltas or 32 MiB) in small pages and writes the same value and version as a new base with pi-durable’s
atomic commit. That commit prunes only old board revisions. There is no schema or board version change, so an older
release reads the same board. The runtime waits for its project’s check before opening a writer. Large free lists
(128 MiB or more) trigger SQLite `VACUUM` and WAL truncation on the worker to reclaim disk space; they are not just
left as unused pages. The worker first checks free space for SQLite’s temporary copy and journal. If SQLite cannot
compact, the smaller replay is still durable and a later open or server start can retry. The startup sweep never
opens a Harness or resumes agents.

**Coordinator overview records (T511/T512).** The project's SQLite session keeps a compact task-keyed roll-up in
its own latest-only durable document, with a bounded patch tail. Status changes, the part total at review and close,
and run and deploy facts are recorded in the board transaction. Current ownership, direct parts done and total, and
question spells come from the board. History keeps failed check attempts separately from the latest check per name,
and completed run-plan steps can carry their tick time. Older facts without times stay unknown. Existing document
versions are unchanged. The startup board-storage worker fills the roll-up from retained history in 32-task commits;
each saved page is a resume point. This runs before opening that project for writes and never resumes agent work.

`overview.get { projectId, coordinatorId, subscribe? }` returns an `overview` snapshot. `null` means the project and
adds coordinator summaries. The snapshot joins request and question IDs to the board, with open and running counts,
oldest waits and the direct parts held, in-flight parts and plan steps, seven UTC day buckets and usual-week bounds,
plus review, run, check, job, schedule and deploy facts. Closing counts use the recorded actor. Historical waiting
unions blocking question and review intervals and removes intervals with recorded work on the request or any part.
The typical time split uses one observed request and adds up. Estimate inputs measure from first work to first review,
less unopposed owner waits. If the request log is available, retained usage supplies worker and job catalogue value by task, with
coordinator chat separate. Recent raw request rows supply errors and aborts. Missing historical facts are not
reverse-engineered from the current state.

A subscribed socket receives the same snapshot without a request ID after relevant board publications. The latest
subscription replaces the previous scope for that project on the socket; an explicit `subscribe: false` removes it.
No new poll or timer updates ages. Neither the read nor the publication opens any task history. The synthetic bakery
seed runs in isolated scratch directories (`bun packages/server/scripts/seed-coordinator-overview.ts`).

**Agent time left (T514).** The optional `inFlight.left` fields are range, usual duration, stopped, or no estimate.
Direct unfinished, non-dropped parts count toward the range. Multiply them by the median agent time per part from
finished multi-part requests. Use the coordinator's own sample if it has eight eligible requests, or the project's
sample if it has eight. Queueing and other unexplained time stay on this clock. A blocking question, review or
recorded owner-step interval stops it only when no work is running. Historic steps without dates are not invented.
A running request with no parts gets a usual-duration comparison instead of a countdown. Not-started requests,
external waits and thin pace samples do not get a countdown.

Calibration replays the first eligible 20-minute sample for each finished multi-part request from the compact facts.
Each baseline uses only requests already done at that sample. It learns the ratio of actual remaining agent time to
that uncorrected baseline. A genuinely issued first estimate replaces its request's replay observation once scored.
Use at least five earlier ratios from the coordinator or fall back to the project. Until then use measured time per
part. The median ratio corrects the amount. The bounds use empirical 10th and 90th percentiles, with two interior pace
anchors to steady thin samples. If the tails do not fit within fourfold, keep the band around the median that covers
the most earlier observations. The fourfold cap applies after rounding, too.

The first issued range, its baseline and its time are saved once. Once the request is done, `more.estimates` compares
that first range with actual agent time remaining to first review, not a later round. `more.estimateReplay` reports the
walk-forward first-range score separately. No backfill invents previously issued estimates. Device minutes only detect
overruns; the estimate changes with board publications, not a timer. The offline replay
(`bun packages/server/scripts/backtest-coordinator-overview.ts <copied-session.sqlite>`) reads the copy without writing,
reports first-range and checkpoint coverage and width, and accepts `--uncapped` for an offline comparison. Retained
history and current task links cannot reconstruct later reparenting.

Decided with the user on 2026-11-04; contract in `packages/protocol/src/board.ts`. Implemented in
`packages/server/src/board.ts`, with the harness's moves in `workers.ts` and `schedules.ts`.

- A pi durable document on the coordinator's conversation, not free text, so it never has to be recalled from a
  summary. It holds tasks, questions waiting on the user, and decisions. No worker presets.
- Tasks: title, description, an optional acceptance line, `refs` (links to tickets and PRs, or their keys and
  numbers), status (`todo`, `in_progress`, `blocked`, `review`, `waiting`, `done`, `dropped`), `blockedBy` (acyclic), advisory
  `writeScopes`, and the workers that ran them (a task may take several runs: a retry, a review, a conflict fix).
  `refs` is optional on input: a save without it keeps the task's refs (so the Android app, which does not know them,
  never clears them), and tasks saved before refs read as none. How refs link and show their state: "Ticket and pull
  request links" above.
- The coordinator changes it with a `board` tool. Only the owner closes requests; the coordinator checks and closes
  parts. A worker spawn moves its task to `in_progress`, a failure to `blocked` with a reason. A worker's report
  leaves the status unchanged so the coordinator can check the work.
  `blocked` means failure or being stuck and requires blockedReason for agent writes. Waiting on another task
  uses todo + blockedBy, derived as Waiting; done or dropped blockers free it and notify the coordinator.
  Open blockers refuse agent start/review/spawn; user start-now overrides them to related links.
  Write scopes only warn, and only between running `shared` workers; workspace workers cannot collide that way.
- The user edits it in the app (add, edit, reorder, drop tasks, move them between columns; answer questions). Every
  row has a compare-and-set `revision`, so a stale edit is refused instead of overwriting a newer one. The user's
  edits reach the coordinator as `[board]` inputs, with the user's reason for a move when they gave one (`note`); an
  answer reaches it like a message.
- Questions waiting on the user show as a badge in the projects sidebar and a `board_question` notification.
  Web and Android keep both the waiting card and other coordinators’ question links out of the composer.
  Needs you, task pages and the inbox still surface questions. Explicit question links without a task open
  the web Tasks list or an Android answer dialog. Background jobs keep their own question band.
- Scheduled runs stay off the board unless one fails or is skipped: that opens one `blocked` task for the schedule,
  updated (not duplicated) by later failures.
- `done` and `dropped` tasks are archived 7 days after they settle: out of the coordinator's view, still in the app.
- Not a system prompt section: it changes too often. The coordinator reads it through the tool; compaction carries a
  compact view of it (below). In the app it is a Board tab in the right sidebar with each task's workers nested. There is
  no Workers tab: workers open from their task, from the transcript's tool cards, and from notifications and deep links.
  The few workers no task lists (started without a `taskId`) show under the tasks as "Workers without a task".

### Compaction of the coordinator

Implemented 2026-11-05 in `packages/server/src/compaction.ts`; this section is the design it follows.

pi durable's compaction does the mechanics (thresholds, background
summaries, placing them at turn boundaries, retry on context overflow). A
`beforeCompact` hook supplies the summary, built from:

1. The model's narrative summary of the compacted part (pi durable's
   prompt, plus: keep the user's intent, decisions and their reasons, and
   anything promised but not done).
2. The user's own messages from the compacted part, verbatim, newest first,
   within a token budget. They are short and carry the most signal. The
   harness's own inputs (worker reports, check-ins) are not the user's.
3. A compact view of the board, never summarized and within about 1.5k tokens: `in_progress`, `review` and
   `blocked` tasks and open questions in full; `todo` tasks one line each, the most recent 20 then "+N more";
   the latest 10 decisions; tasks done since the last compaction one line each; nothing archived. Over budget, the
   todo list shrinks first, then the done list; active tasks and questions are never cut. It ends with a note that
   the full board is always available through the `board` tool. It replaced the worker list the summary carried
   before the board (`summaryBoardView` in `board.ts`); "since the last compaction" is the first replaced message's time.
4. A note that older entries stay in storage and can be searched with a
   `history` tool, which searches this conversation's earlier entries
   (`history` also reads a range of entries by ID).

Compaction thresholds are percentages of each coordinator model's context window. By default, background summarizing starts
at 50% and the next request waits for the summary at 75%. The owner can change both together in **Settings → This computer →
Advanced → Conversation summaries** on web and Android. This group starts closed and offers Reset to defaults. The backend
validates whole percentages (background 20–90, wait 30–95 and higher than background) and persists the pair in its private
`user-settings.json` via `user.settings.set`. The `coordinator-compaction-settings` feature advertises support.

General and the other coordinators use the backend's settings. pi-durable reads the per-model `modelOverrides` at each
threshold check, so already-open conversations pick up changes without reopening. A worker sharing an overridden model also
shares those thresholds; models not used by coordinators keep pi-durable's fixed-token defaults. `ConversationContext.usage`
reports the same effective thresholds and refreshes watched context when the backend setting changes.

`conversation.compact` compacts the coordinator's conversation now (coordinator only, with optional instructions for
the summary). It answers once the compaction is admitted; the summary lands as a `pi.compaction` entry through the
watch, and `usage.compacting` stays true until it ends. The app draws each summary as a divider marker in the
transcript — "Earlier messages summarized" with when, opening onto the rendered summary — and a running compaction as
one quiet line; a failed one keeps the existing notice. The Info tab's usage block shows the numbers and the action.

### Workers

- Worker transcripts never enter the coordinator's context. A worker ends
  with a report: outcome, files changed, workspace, open issues, things
  worth remembering. See [Workers](#workers) for how the backend implements it.
- Workers use pi durable's default compaction. Their work is short-lived.

## Models

### Provider connection outages

Kemiri tags generation requests at the `beforeRequest` hook for both coordinators and workers. Its Models wrapper
separates transport errors (DNS and socket failures, offline and failed fetch) from HTTP responses, credentials and
model errors. Only an error before meaningful response output is retried. The same generation and submission stay open,
so a tool round or visible answer is not replayed, and the worker does not report a failure while waiting.

A conversation document records the generation ID, provider name, first failure time, attempt count, retry time and raw
error. The wait starts at five seconds and backs off to at most two minutes. After three hours of continuous
failure, the next unsuccessful probe ends the run. The existing model admission API marks the wait before sleeping and
clears that marker before the provider request. Stop cancels the wait. A host restart during the wait reads the same
retry time and deadline. A restart during a provider call follows pi-durable's ordinary interrupted-request rules.
The wrapper applies to generation streams with a request hook, not separate compaction or deferred-result polling.

The structural chat watch reads the Kemiri document alongside `pi.live`. It shows a single provider notice with a
countdown and Details, then clears it on recovery. When the outage ends without an answer, Kemiri projects a
`network_error` failure with the provider name and raw detail. Internally this uses pi-durable's existing terminal
model-error path with a plain detail that cannot trigger its generic retries. Workers report that detail only if the
run actually fails. Both clients group consecutive identical attempt errors within a turn and put the raw error in
Details. While a project has a live generation waiting on the provider, report sweeps, report audits and paused-task
nudges defer rather than treating the wait as lost work. A stopped, failed or finished generation no longer defers them.

- Model catalogs come from the pinned `@earendil-works/pi-ai` provider factories in server
  `models.ts`. Pi-ai 1.6.0 ships native GPT-6.2 Astra and Sol on OpenAI, OpenAI Codex and Azure.
  Azure remains outside the harness provider set. Pi's provider defaults move from GPT-6.1 Sol to
  GPT-6.2 Sol at the same price, but Kemiri keeps each conversation's explicitly selected model.
  Both models accept text/image and offer 128K output. Context: OpenAI/Azure 1.05M,
  Codex Astra 272K / Sol 500K. Kemiri keeps the full OpenAI context from the
  [Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra) and
  [Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) model pages rather than pi's
  272K short-tier cap. OpenAI's [Codex docs](https://developers.openai.com/codex/models) confirm the Codex limits.
  Native per-million input/cache-read/cache-write/output prices are $8/$0.40/$10/$40 for Astra and
  $2/$0.10/$2.50/$10 for Sol. Above 272K input tokens, input/cache rates double and output is 1.5×,
  matching OpenAI's [pricing](https://developers.openai.com/api/docs/pricing) (30-minute cache writes).
  Both pickers get low/medium/high/xhigh/max from the server. Kemiri still hides Codex's duplicate
  Minimal → Low alias. [Pi 1.10.0](https://github.com/earendil-works/pi/releases/tag/v1.10.0) adds GPT-6.3 Astra
  for OpenAI and OpenAI Codex. Both clients can pick it explicitly for chat or workers with those same five efforts;
  Off and Minimal are not offered. The upstream GPT-6.3 context and prices are unchanged, as are the project's
  defaults. No persistent reasoning or new input media is enabled. Google AI Ultra is not registered.
  The Anthropic user-agent override still matches pi-ai's Claude Code identity, 2.1.322.

  Native Fable 5.2 supplies $8/$40 input/output, $0.20 cache reads, $10 short writes ($16 long writes),
  1M context and 128K output. Managed effort suppresses temperature without a local compat override.
  Thinking stays adaptive (no Off); per-message effort defaults to high, but the fixed top-level effort
  is now low to respect organization caps. The provider policy clears Anthropic's native fallback lists:
  pi-ai otherwise enables Fable 5.2 → Opus 5 server-side fallback automatically. No silent model switches.
  Anthropic message threads are enabled by pi-ai on its native endpoint; cache maintenance strips `thread`
  and sets `disableContinuation`, keeping the full cached prefix without replacing a real reply's thread.
  Codex now sends the system prompt as the leading developer item and sends thinking changes as input
  updates, so both are better preserved by the prompt cache. An upgraded request can miss the old prefix
  once. OpenAI can drop replayed reasoning after a prefix edit such as compaction and now reports why.
  Kemiri's compaction policy and Anthropic-only zero-output keep-warm are unchanged.
  Pi-durable 1.6.0 migrates generation checkpoints to v3 and tool checkpoints to v4. SQLite's schema
  was version 2 in that release. A tool result's duration now spans the whole task, including hooks, waits and
  retries, not just its last attempt. The earlier 1.4.0 → 1.5.1 upgrade moved pi.live from v1 to v3,
  generation from v1 to v2 and tools from v1/v2 to v3.
  The pi 1.8.0 update introduced SQLite schema 3. It stores
  indexed task kinds, submission request IDs and document kinds/keys as plain text rather than JSON strings.
  Before any legacy session store migrates, Kemiri holds SQLite's write lock, checks free disk space
  (twice the logical database size plus 128 MiB), and checks indexed strings for upstream's refused surrogate and
  NUL escapes. A refusal reports the affected columns and row IDs without copying or converting the database.
  Otherwise a consistent `VACUUM INTO` copy includes committed WAL data. The dated schema-2 backup beside the
  store is synced and published before mutation. A low-space refusal logs and sends a disk warning.
  The owner socket answers `server.status` before session access. During an installed switch the server waits for
  `self-update.json` to confirm the selected release and for the supervisor to remove `self-update-recovery.json`.
  In particular pilot.8 can still undo a switch while that journal exists. HTTP (including WebSocket upgrades) returns
  503 and the owner socket rejects `conversation.page` until confirmation and the sidebar summary upgrade finish.
  Only then do schedules, board maintenance, workspace sweeps and request-log read-back start. Maintenance visits
  closed and archived projects too; any runtime opening a project shares that job.
  Read-only transcript and artifact readers also pass through the same guard if they reach a legacy store before
  maintenance; startup request-log read-back waits for maintenance. Raw worker-history lookups use plain text.
  Saved models missing from the catalogue, including OpenCode Go's retired `hy3` and `hy4-preview`, keep their
  IDs until explicitly replaced. Chat disables sending and settings identify the missing model. The server refuses
  new owner messages to a missing model before admission and does not fall back from a saved explicit worker
  override. Only later entries in the project's ordered worker list are intentional fallbacks.
  Copies stay until manually removed or confirmed in [storage cleanup](#reviewing-storage-cleanup).
  Code rollback alone cannot make schema 3 readable on pilot.8. `kemiri rollback` checks actual stores even if
  backups are gone, warns about newer or unverifiable stores and prints restore steps instead of suggesting a restart.
  Drain work before upgrading and see [RELEASE.md](RELEASE.md#restore-pilot8-session-stores) for the per-backend restore procedure.
  Pi-ai, pi-durable, pi-codemode, pi-mcp and chord now pin 1.10.0. SQLite remains at schema 3, but `pi.live` v4
  fills in missing generation and compaction retry start times with their due times. New and resumed `pi.tool`
  tasks use v5. Before any writes to a schema-3 project store, the same write-locked preflight saves a private
  `session.sqlite.pre-pi-1.10.0.backup` with its committed WAL data and syncs it to disk. A per-store release marker
  is committed only after the copy is durable; subsequent opens do not copy it again. An interrupted upgrade
  without the marker can rebuild the snapshot rather than reusing a stale copy. Fresh stores are initialized and
  marked in one transaction without a copy; legacy schema-2 stores use the existing dated backup before conversion.
  Startup maintenance includes closed and archived projects. Restore the copies to roll back to pi 1.8.0,
  following [RELEASE.md](RELEASE.md#pi-1100-session-store-rollback).
  The thinking-binding beta still uses `drop_block` for prefix edits; dropped thinking can raise
  costs. See [release facts and compatibility](research/fable-5-2.md)
  for the prefix-binding migration, 30-day retention and subscription quota caveats.
- Providers: opencode-go, anthropic, openai (all exist in pi-ai).
- Client pickers, the agent's `model_list`, name matching and suggestions share display-name corrections keyed
  by provider, model ID and the exact bundled name. OpenCode Go's `deepseek-v4.1-flash` displays
  **DeepSeek V4.1 Flash 1214** while pi-ai calls it 1017. Once pi-ai changes that name, its new name wins.
  Recorded usage and cache breakdowns still report stable model IDs. The correction never touches the runtime model.
- The backend compares its OpenCode Go chat IDs and display names (after corrections) with the
  [public model list](https://opencode.ai/inference/go/v1/models) after a 15-second startup delay and daily
  thereafter. The read has a 10-second timeout and uses no API key. It runs only while an OpenCode Go credential is
  configured (`checkAuth("opencode-go")`, asked before every check, so signing in starts it at the next check and signing
  out stops it); a backend without one never contacts opencode.ai. Non-chat entries are ignored. Failed or invalid
  reads only log a line. Set `KEMIRI_MODEL_CATALOG_CHECK=off` on the backend to disable the check even with a credential.
  Differences send one advisory through the existing notification Inbox and pop-ups on clients that accept
  `model-catalog-drift`, without an OS push. The notifier deduplicates the same set of differences across restarts
  within its retained keys. The versioned key lets a full report replace an old preview once. The optional
  in-app `modelChanges` snapshot groups all names and IDs by impact, outside the short push preview budget.
  Open shows that report in a scrollable dialog on web and Android. A different ID is never inferred to be
  a rename. Older alerts explain when only a preview was saved. No read updates the catalog, request routing,
  limits or prices.
- Also openai-codex (the Codex CLI's ChatGPT login, legacy in pi-ai): a
  ChatGPT workspace account is refused by Sign in with ChatGPT ("Your
  organization hasn't enabled access for this app"). Its device-code
  login suits a headless backend.
- Auth: subscriptions for Anthropic and OpenAI. pi-ai has OAuth login for
  both (Claude Pro/Max; Sign in with ChatGPT) and a pluggable
  `CredentialStore`. The login runs from the web app; its callback goes to
  the host's localhost, so the web app takes the pasted code or redirect
  URL instead (pi-ai's `manual_code` prompt).
- Claude through pi-ai's Anthropic OAuth (subscription) from the start,
  user's decision. It presents itself as Claude Code (`claude-cli` user
  agent, Claude Code system prompt and tool names); if Anthropic blocks
  it, the fallbacks are an API key or the Claude Agent SDK.
- No built-in model defaults: each project's coordinator model and default
  worker models are chosen by the user, and the coordinator model can
  change during the project's life.
- The user can choose worker models with each reply; otherwise the
  project's default workers are used.
- Subscription usage (`subscriptions.usage`, server
  `subscription-usage.ts`): every OAuth login's available rate-limit windows, plus
  the OpenCode Go API key (a plan with limits). Antigravity uses its official CLI's standalone `/usage` JSON
  and never sends a subscription credential through the backend's HTTP client. Other readers use endpoints
  shown by the provider's own clients (Claude Code's `/usage`:
  `GET api.anthropic.com/api/oauth/usage`; Codex CLI's `/status`:
  `GET chatgpt.com/backend-api/wham/usage`; OpenCode Go's console meter:
  `GET opencode.ai/inference/go/v1/usage` with `Authorization: Bearer <key>`,
  undocumented but what the console and tools such as cc-switch use;
  answers `{ usage: { rolling, weekly, monthly: { status, percent,
  resetsAt } } }`, percent of the plan's dollar limits, no plan or
  account name; its model replies carry no rate-limit headers, so it is
  read only, on the same schedule), kept current between reads
  by the rate-limit headers of the harness's own requests. Read every
  5 minutes while a client is connected and once a provider's requests
  go quiet; samples per window for its current period persist in
  `subscription-usage.json`. Only `opencode-go` counts among API keys
  (`API_KEY_PLAN_PROVIDERS`); other keys (the `opencode` Zen provider,
  anthropic, openai) are pay-as-you-go with no plan limits and are left out.

#### Subscription request gate (`usage-pause`)

One `UsagePauseGate` per backend holds new requests across all projects, by the active subscription credential slot
(`providerLogin`, the provider ID, not a model). An explicit credential replacement clears that slot's hold. The gate
exposes `pause`, `holdUntil`, `resume` and `state`. A temporary exemption names a project and durable conversation;
it bypasses a drain-monitor hold, not a manual or exhausted-limit hold. Exemptions are in memory; a pending drain
investigation restores only its own exemption on startup. `usage-pause.get`,
`usage-pause.pause` and `usage-pause.resume` return the state, and negotiated `usage-pause.changed` updates other
connected clients. The atomically replaced private `usage-pause.json` has version 1 with optional pause and override
lists. An expired timestamp is already open, even on startup before the timer runs.

The shared model wrapper admits requests before opening a provider stream, so a worker, coordinator, scheduled job,
compaction or memory request does not start its HTTP deadline while held. Already-streaming responses and currently
running tools finish. A keep-warm ping skips the paused provider and disarms that stretch; the next real request can
arm a new one. The `beforeRequest` hook only labels generation requests for conversation exemptions. The spike used
real pi-durable storage and a synthetic provider: the hook wait did not send or retry while held, Stop cancelled it,
and reopening the Harness re-entered the wait and sent once after release. On unpatched pi-durable, `request` is
already committed before the hook. Reopening therefore charged its ordinary interrupted-attempt retry. A narrow
pi-durable patch gives model wrappers an optional admission callback. Before waiting it records `before-send` or
`retry-after-limit` on the existing request or compaction checkpoint without changing the task version. Reopening
skips the interrupted-attempt and restart-limit checks for marked waits only. The wrapper clears the marker before
sending. The integration test reopens six times before an initial send and six times before a limit retry. The
first request sends once after Resume, and the retry remains a single retry even if the provider denies it again.

A fresh header, stream or usage-endpoint reading of 100% or more holds the login until the latest reported reset plus
15 seconds. Stale readings whose reset has passed do not re-arm it. A confirmed provider subscription denial also
holds, using the reset carried by the provider when available. A denial before streamed content waits and retries
once in the model wrapper; a second denial or one following partial output is surfaced without an extra generic
429 retry. Ordinary throttling and pay-as-you-go billing errors are not subscription holds. An unknown reset waits
for new reset evidence or an explicit Resume. Explicit Resume suppresses re-arming from the same readings, not a new
provider denial. `usage_limit_reached` uses existing notifications once when a limit hold starts. There is no push
on automatic resume: clients receive the updated state, and waiting work resumes on its own.

Web and Android subscribe once per connected computer. On reconnect they read the whole snapshot and then follow
pushes. A project chat banner names the subscription, explains why new requests wait, and offers Resume. Usage limit
rows show Pause or Resume for each supporting computer. A shared account can merge usage readings across computers,
but the controls and banner stay scoped to each individual backend. Controls are hidden without `usage-pause`.

#### Fast subscription drain (`usage-drain`)

Each backend passes fresh subscription usage headers, stream events and endpoint readings to `usage-drain.ts` before
live samples are collapsed. The exported per-window forecast reports the rise in percentage points, the minutes it
spans, and the estimated minutes to exhaustion and reset. The monitor checks the forecast against fixed rules:

| Action | Lookback | Rise (up to one day / longer) | Time left (up to one day / longer) |
| --- | --- | --- | --- |
| Pause | 5 and 10 minutes | 20 / 8 points | 30 minutes / 3 hours |
| Warn | 30 minutes | 10 / 5 points | 2 hours / 12 hours |

Both require exhaustion before reset, two readings at least two minutes apart, and a local request in the measured
interval, matching the model scope when the limit names one. The request log includes starts whose responses have
not yet been written. A rise without local work can still be forecast but does not alert or pause. A shared login is
measured independently on each computer, which holds only its own work. For later investigation the request log
can rank subscription requests and API value by project, conversation role and identity, and model, from minute rollups.

Small dips keep the highest reading. A drop of more than two points from that high, a changed reset, a missing
percentage, reset or window length, or a gap over six minutes starts the measure over. Old replies never replace
newer monitor evidence. The live measure starts fresh after restart, credential replacement or explicit Resume.
The warning is sent once per limit and reset time, including the notifier's persisted dedupe. A drain pause
immediately holds new requests to that login and leaves requests in flight alone. It shows in the app immediately,
but the notification waits for the outcome. An exhausted-limit hold takes precedence and is independent of the
monitor.

Claude headers and Codex headers and stream events can arrive in seconds. Claude's model-scoped windows are only
in its usage endpoint. OpenCode Go has only an endpoint; Antigravity reads the official CLI's quota output. These
sources can take five minutes or more, and failed or throttled reads do not supply fresh evidence. One five-minute
poll checks connected clients' subscriptions or providers with requests in the preceding five minutes, even when no
app is connected. It shares in-flight reads, the minimum read gap and provider backoff with the existing usage
polls. Pay-as-you-go API keys have no subscription windows to monitor.

**Settings → This computer → Advanced → Fast usage drain** offers **Pause and tell me** (default), **Tell me only**
(which also warns on a rise that would have paused), and **Off**. Saving the setting affects this backend only and
restarts measurement without reopening an existing pause. The optional field lives in the private user settings
file. Web and Android hide the row when the backend does not advertise `usage-drain`.

#### Drain investigation and owner choice

A drain pause snapshots ten minutes of scoped requests. The log supplies API value and request counts by durable
conversation and model. In-flight requests count as requests before their value is known. The backend ranks the
coordinators that own the spending runs by value, then request count. It wakes the leading coordinator on its
current model, with a single conversation exemption. If that coordinator was itself the biggest spender, is
paused by the owner, or cannot be reached, the backend asks the owner instead. The facts include the limit,
pace, reset, the project's top runs with their model and available thinking and model-choice details, and its
usual worker models. Runs in other projects are reduced to one total before delivery.

The coordinator can stop or restart work as described in the facts. The `usage_pause` tool accepts `resume` with
a one-line change note, or `ask` to transfer the choice without resuming. The incident ID and project and
conversation identities guard both actions. The attempt expires five minutes after the pause, not five minutes
after the coordinator sees it. The backend persists the deadline and incident receipts in its private version 1
`usage-drain-investigation.json` and re-arms the timer after restart. A resume starts taking fresh readings.
A second pause of that login within 30 minutes of the investigator's resume skips investigation.

The owner gets one `usage_drain_paused` notification with the fix note, or the board question's ordinary
notification, not both. The question lives in the highest-spending available project's board and only the
owner can pick an answer. **Stop them and use the usual model** stops the active contributing agent-named
outside-model runs and asks their coordinators to restart them on a project worker model with the same brief,
then opens the gate. **Continue as it was** opens the gate and suppresses another drain pause for only that
login, limit and reset period. This does not suppress an exhausted-limit hold. **Keep paused** leaves the hold
in place for manual Resume. A manual or exhausted-limit hold can supersede an investigation. Web and Android
show that a drain pause is being looked into, and link to the exact question when the owner needs to choose.
**Tell me only** keeps the ordinary warning and starts no investigations.

#### Usage forecast and outside-model workers

Usage snapshots and pushes attach the drain monitor's latest pace to each matching limit. The line is shown only
when a measured rise projects exhaustion before reset. Otherwise the row stays quiet rather than adding a reassuring
line to every limit. A forecast expires with the evidence or when it would no longer exhaust the limit before reset.
The chart's longer-window projection is separate. Forecasts are live only and are not written to disk.

Below the forecast, each computer lists up to three local spenders by worker or task, model and API value. These are
priced subscription or plan-key requests in the last ten minutes of minute rollups, scoped to the model when the
limit is scoped. Shared subscriptions can show separate forecasts for the same reset period, with each computer named.
A paused login shows a Paused label beside Resume on its own computer. Pay-as-you-go providers show the recorded API
value per hour over the last hour at the Usage read, independent of the selected spend period, with no ceiling.

Web and Android chat cards mark workers whose provider and model are not on the project's worker-model list. Thinking
level and who chose the model do not affect the badge. The chat header counts running and idle workers on other models
in that conversation. This is a display rule, not the outside-model approval count.

#### Subscription ledger and value

- The server also sends each applied endpoint, header or stream reading to `limit-ledger.ts` before collapsing the
  live samples. `limit_periods` preserves observed periods across restarts, including window length, label and
  model or surface scope. A period closes at its scheduled reset, when a reading moves the known reset by more
  than five minutes, or when use drops more than two percentage points below the period high. A missing reset
  time does not move the reset. A recent credit spend confirmed through Kemiri makes any drop on the affected
  period a manual reset, unless the scheduled reset has already passed.
  Otherwise a dip of up to two points keeps `last_percent` and the recorded sample at the period high, so the
  rebound adds no measured use. `limit_samples` keeps changes in this recorded level or reset time plus the last
  reading in a flat run, and samples are pruned at 90 days. Previously split periods are left as recorded and can
  still affect value estimates.
- Subscription and plan-key requests bind to the longest observed unscoped window's period at request start, with
  no binding before the first reading or in a reset gap. The raw binding-period totals can still grow when late
  rows arrive. The value estimate instead uses request ends (`start + duration`) in observed reading intervals.
  Attribute a rise to Kemiri if a request ended in the interval or within two minutes before it. The first level and
  quiet rises count as elsewhere. Open periods refresh as readings and request rows arrive. Their measured points
  and observed API value freeze at close and survive pruning. Overage beyond 100% is not measured.
- `subscription_terms` keeps changes to the detected plan, credential and the owner's monthly USD price from the time
  observed. Setting the price to null clears the override. A known plan can then use the shipped list price, labelled
  “default price” with its source and check date. Unknown or ambiguous plans have no default. Plan or login changes
  close open windows. Terms and periods are not pruned, and `subscriptions.usage` keeps its existing shape.
- The `subscription-value` feature exposes `usage.value { month?, utcOffsetMinutes }` and
  `subscriptions.price.set { providerId, monthlyPrice | null }`. The headline is the local calendar month's catalog
  value divided by the price effective at month end, or now for the current month. It does not prorate price changes.
  Unclassified legacy rows use the current credential type if known and mark the month assumed. Pay-as-you-go costs
  are separate and never enter a ratio.
- Window estimates pool observed use through that month on the same plan and login. Below five pooled Kemiri points,
  there is no estimate. The range allows `max(1, 0.6 × √n)` points of rounding error for `n` pooled periods. Periods
  with more than 10% used elsewhere are left out only when at least three cleaner periods contribute. The longest
  unscoped window sets the full-use ratio using 30.44 days per month. Scoped model or family windows can supply direct
  estimates. Other models have their measured API value only.
- The response ranks up to five root tasks per subscription. It counts archived subtasks through current `parent`
  links only. The optional `coordinatorProjects` field sums task-less coordinator requests by project from the
  monthly usage roll-up, so they survive pruning and are not spread across tasks. Task-less workers and other roles
  do not count. Compaction, memory extraction, memory maintenance and report audits are logged as separate internal
  roles without a coordinator conversation identity, so those requests do not count as coordinator work.

## Scope

- Essential from the start: codemode, subagents, tool search, hooks,
  images. No plan mode. Nothing needs approval for now.
- Most of these exist in pi durable already, so the harness should be thin
  glue over the package. The custom work is the coordinator, memory and
  compaction, and the web client.

## Web app look

- `bind:this` gotcha: Svelte 5 sets the variable to `null`, not `undefined`, when the element or component is destroyed
  (inside `{#if}`, `{#each}`, `{#key}`, or on unmount). Type it `| null` and test with `== null` / `!= null`, `?.` or `!x`, never
  `=== undefined`; a native listener on a removed element can still fire. `apps/web/test/bind-this.test.ts` enforces it.
- The chat follows Jarvis' chat interface (read-only reference:
  a separate reference design): a header with the
  project's name, one orb per turn, thinking blocks, tool cards with diffs and
  highlighted code, a glass composer with one borderless main chat model and
  thinking-level chip, and a scroll-to-bottom button. Android and web chat give the draft
  its own full-width row even when empty. Below it, the two model pickers,
  attachment, task, dictation and send controls share one toolbar. When space
  runs short, the worker name gives way to its robot glyph, then the main
  chip drops the thinking word and finally its name. The toolbar can wrap
  rather than lose tap targets when Stop and Send both appear. Dictation
  status and retry stay above the field. Compact task replies remain inline.
  Both model pickers shorten names with the shared
  provider-prefix rule, keeping full names in their tooltips and pickers.
  The main chip opens one searchable popover with the picked model's
  supported thinking levels; Apply saves both fields in one request, and
  Cancel or Escape discards the edits. A resizable right sidebar holds the
  conversation's context (Info), the project's workers (Workers) and its
  read-only memory (Memory), is a full-screen sheet on a phone, and can
  expand over the chat area; worker
  reports, failures and check-ins are cards in the transcript, not user
  bubbles. Web and Android also recognise boundary-delimited `[reports]` user inputs as quiet,
  collapsed “Reports out of date” task lines, in every shared transcript including loaded history.
  Like board/check-in notices, these inputs currently have no structured wire marker: parse the
  prefix on read, never rewrite stored messages. Each `T… Results/Next stale: reason` batch yields
  one labelled button per task/section and a short reason; task buttons open the existing task sheet.
  Unknown bodies remain a notice with the complete original text behind the same disclosure.
  Image-bearing messages remain ordinary user inputs. Android task/disclosure targets are at least
  48dp, with TalkBack task/section labels and expanded/collapsed state. Jarvis-only features (voice, tags, artifacts, subagents panel,
  offline queue, i18n) are left out.
- Consecutive thinking parts fold into one thinking block (one header such as
  "Thought for a while · 3 steps", the steps divided when open). A run of coding
  calls (bash, read, write, edit) folds into one card, with the thinking between
  them as slim lines of their own: one line per call with its status, kind, the
  command or project-relative path and its duration, opening into what its single
  card shows; a thinking line opens into its full text. The header counts each
  kind present ("Ran 2 commands, read 3 files, edited 1 file · 2 thoughts"). Text
  and non-coding tools break the run, and a failed tool stays collapsed with its
  icon and border carrying the error.
- Memory tool calls are cards of their own: a memory icon, a Global/Project/Both
  pill and a one-line summary in words (a search's query and match count, a read's
  sections, a write's target and heading, an archive's reason). Expanded, search
  hits open their topic (the query's words marked in the snippet), a read's sections
  render as Markdown, a write shows the written section and close matches, and an
  archive its reason; errors stay collapsed and red. Memory tools are not coding
  tools, so they break a coding group.
- **Older chat history (T38).** Main, background threads and worker transcripts all prefetch older pages (50 entries)
  instead of requiring a Load earlier click. The view window itself is pi-durable's
  (`conversation.watch(context, { from, min, max })`): the newest `min` entries, then appends, one drop to `min` past
  `max`, and a `before` naming the entry just outside it. The server forwards that window as the protocol's
  `ConversationView` instead of re-slicing it in `window.ts`: slicing an already windowed view cannot see the history
  outside it, so it computed an empty prefix and reported the transcript as complete (T163). Web starts within 1.5 viewport heights of the loaded boundary, rechecking
  after scroll, resize and each page so short content fills automatically. A local synchronous guard supplements the
  watch's single-flight guard. Paging failures latch a small inline “Couldn't load earlier messages · Retry”; live-watch
  errors are separate, and neither a scroll nor a live update retries a failed page. A small spinner replaces the
  paging control while loading; exhausted history has no row. Web disables native `overflow-anchor` on this scroller
  and snapshots a surviving visible row immediately before a prepend, correcting its offset after DOM flush, not
  after the network wait or a later animation frame. Removing the exhausted-history spinner row is anchored too.
  This preserves scrolling during the request and avoids double compensation by the browser. Tail-only growth keeps
  the existing bottom-follow path, scroll-to-bottom control, waiting messages and composers/drafts.
  Android's shared `ChatScreen` anchors a fresh watch at the latest message after its first window loads. Position
  belongs to the live watch, so a new project cannot restore an index from history it has not loaded. Nested scroll
  deltas toward older messages within six rows of the boundary can request one page per gesture, including its fling.
  When the loaded messages fit, the transcript aligns them above the composer. A short viewport, a prepend, or a
  programmatic jump never starts paging. Stable LazyColumn keys retain the visible row and offset when older history
  arrives. Keep the `earlier` slot while loading (capability is temporarily false),
  include it in highlight/tail offsets, and remove it at exhaustion. Android separates `earlierError` from live-watch
  errors; Retry clears it. Highlight loads are explicit and run outside their loading-keyed effect so starting a page
  cannot cancel itself.
- The project chat and docked right sidebar have separate 3.5rem top bars with the same surface and bottom border.
  Chat keeps the conversation switcher, Files and Uncommitted changes (full-screen overlays), Terminal and settings
  (separate routes), connection status and mute. The chat actions adapt to the measured pane width and fold into More
  actions where necessary. The panel keeps its tabs beside Expand and Close. It uses compact tab labels or icons as
  space narrows, and keeps the controls available when it becomes a full-screen sheet below 72rem. The sidebar
  restores its stored tab, while `?answer=` opens Answers and `?task=` opens the separate task sheet.
  Coordinator chips scroll horizontally when needed; the transcript and composer keep their shared centred width
  (`CHAT_COLUMN_CLASS`, `max-w-4xl`).
- Every project is one click away: a persistent left sidebar lists every backend's projects, grouped by backend, as
  one-line rows with a picture, name and one trailing indicator (attention count, working spinner, unread mark or a
  quiet age). The open project and its coordinators share one soft card. It collapses to an icon rail on a wide screen
  (remembered per browser) and becomes a drawer opened from a page header below 64rem. The home route is the backends
  page: add or remove servers, add a project, pick a theme.
- Backends are configured per browser (name + HTTPS origin, in `localStorage`), and the user rarely remembers their
  addresses. Three things spare them typing:
  - **Published list.** `deploy/backends.json` is built into the app as `/backends.json` and fetched at startup. A
    browser with no backends shows them as one-tap adds plus "Add all"; the Backends section of General settings shows the ones not added yet.
    Adding one connects at once. A host that publishes no list (or an unreadable one) suggests nothing.
  - **Connect another device.** General settings → Backends turns the chosen backends into
    `<app origin>/connect#<encoded list>`, drawn as a QR code too. The list rides in the fragment, so no server sees it;
    the `/connect` page shows what it carries, the user confirms, each backend is added (a URL already present is
    skipped) and the browser lands on its projects. Decoding is strict: HTTPS origins only, sane lengths, a damaged or
    version-mismatched link adds nothing. The build emits `connect.html` beside the fallback page, so a direct visit
    works with or without the SPA fallback.
  - **Short addresses.** In the add form a bare name (`harness-pc`) becomes that published backend, or
    `https://<name>.<domain the published backends live under>` (the parent of their hosts, else the app's own host's
    parent — nothing hardcoded). The name field fills itself from the address host's first label while it is untouched.
  - Loopback HTTP backends stay in the browser they were typed in: a connect link carries only HTTPS origins, and says
    so.
- Markdown is rendered with `marked`, sanitized with DOMPurify, and code is
  highlighted with shiki (a light and a dark theme at once; CSS picks one).
- **Board Markdown (T60).** Questions, warnings, answered questions and decisions (including their why) reuse the
  chat renderer on web and Android, in a compact card style with tighter paragraph/list spacing, nested indentation
  and theme-aware labels. Raw HTML is never interpreted. Suggested answers remain buttons with clean plain labels;
  submitting preserves the original option. One-line pins and notifications strip Markdown before truncation.
  Long card text folds the rendered content behind an accessible Show more / Show less toggle, never a source slice.
- **User Markdown (T33).** Main and thread user bubbles (including web waiting/failed sends) use the assistant renderer:
  `Markdown` on web, `RichMarkdown` on Android. Web task feedback shows the same formatted message; short sidebar and
  timeline snippets stay plain. User soft newlines remain line breaks, headings are chat-sized, HTML is literal text,
  and web output still goes through DOMPurify. Task prefixes/chips, leading selection quotes, attachments and ref links
  keep their existing paths; task/ref mentions inside Markdown code are not linked. Copy message copies the original
  Markdown including its task/feedback prefix. Fenced blocks share the same Wrap preference and scrolling controls as
  assistant code. User links use readable foreground colours against the bubble in either theme.
- **Code in the chat: wrap or scroll (D21).** A bash command in a tool card wraps by default (a command is read, not
  column-aligned). On web, Markdown fences with at most three source lines wrap by default; longer listings scroll.
  Patches keep the numbered diff view when set to scroll and show literal code when wrapped. The "Wrap" toggle
  (also in the bash card's Command row) shows the current mode with `aria-pressed`. One device-wide
  choice, `wrap code` (web `localStorage` `aiki.code-wrap.v1`, Android DataStore), wins over each card's default.
  Wrapped code marks each soft wrap with a small muted `↳` in the
  hanging indent of the continuation row, so it differs from a real newline; the mark is drawn (CSS mask / canvas), never
  text, so copy and selection give the original. A scrolling block fades the edge that has more behind it (right at
  the start, left at the end, both between) and keeps its scrollbar visible while the pointer is over it (web).
  On web, fences inside lists and quotes use the same cards as top-level fences. Marked keeps the surrounding
  numbering and quote structure, and DOMPurify sanitizes the markup before the renderer fills its code slots.
  The cards and their horizontal scrollers stay mounted as the reply grows. Copy uses the code token's source,
  not highlighted or wrapped text. Raw Markdown `<pre>` elements also scroll within the column.
  On web, a wrapped Markdown fence taller than six visual rows shows the first four when the reply is no longer
  streaming. **Show all · N characters** expands in place without following the transcript to the bottom. Report step
  copy blocks use the same fold. Wrapped code, inline code and full link labels use text-free `<wbr>` breaks after
  `, / ? & = : ; _` and before dots, with anywhere wrapping as the fallback. Compact comma lists in wrapped code keep
  entries together when they fit. Inline code of at least 40 characters has its own Copy button. Selections copied
  within code use the DOM range's source text if browser row serialization would change it.
  Markdown tables, tool output and write/read bodies keep their own behaviour.
  On Android (T639), Markdown blocks of up to three source lines instead wrap by default, including fences in
  lists and quotes. The saved Wrap choice still wins. A complete wrapped block over six display rows shows four
  rows and a **Show all · N characters** control. Streaming replies do not fold, and opening a folded block
  grows it in place without following the transcript tail. Tool literals keep their previous display.
  Wrapped Markdown blocks, inline code and links prefer breaks after `, / ? & = : ; _` or before a dot. In a block,
  separators take priority over dots so a comma-separated host can stay intact. Android measures with invisible
  hints, then lays out the original text at the resulting offsets. Selection and clipboard text contain no added
  characters. Inline code of 40 characters or more gets a Copy button, and long links keep their full labels.
- Every backend shows its release where it is listed and in the chat's header
  line: the short commit, the commit's description and when it was deployed
  ("Checkout" when the server runs from a checkout). A deploy that failed,
  rolled back or published a commit other than the running release gets a
  dismissible banner on the home page and above the chat composer, saying what
  the attempt was for, what went wrong, and that the previous release still
  runs. Everything comes from `server.status` and is hidden on a backend that
  does not advertise `server-status`. A backend that is catching up to a commit it
  missed (a laptop that was away) adds "Catching up to a1b2c3d: …" to its release
  line from the optional `pending` note of its deploy status.

### Task sheet — Read the task in one pass (D103 / T289)

- **Task return trail (T219 / D83).** Opening any linked task from a task sheet pushes one history entry. Its
  header shows `← T12 · Parent title` (one line, truncated), naming the task actually opened from, not an inferred
  parent relation. Repeated drill-downs retain the trail. The control and browser/system Back pop the same entry;
  Forward can revisit the child. Fresh openings from lists, chat references and external links have no task Back.
- **Reading position (T585).** Web attention links (`#task-steps`, `#task-needs-you`, `#task-question-…`)
  reveal their target when the requested task and sheet are available. The scroll effect depends on the task ID,
  anchor and sheet element, not on replacements of the task row. Board, report and timeline pushes and reconnects
  therefore do not replay the navigation while the reader is farther down the same task. The existing scroll
  container and its folded sections remain mounted; no scroll capture or restoration is needed for these updates.
- **Frame and header.** The sheet still opens at the right, up to 74rem wide, and fills a phone. State in words is
  the status menu label; the title, edit pencil and refs stay in the header. A non-empty goal appears under the
  title as quiet prose on `task-fields` backends. The title and refs wrap. There is no section navigation. The
  reading column is at most 42rem; at 58rem of sheet width, About this task sits alongside it. On narrower sheets
  About follows the record. Headings are small, body prose uses one size, and only Needs you has a tinted section
  background. All colours come from the app's theme tokens.
- **Needs you.** Open questions and warnings that wait for the reader keep the shared `BoardQuestionCard`
  controls (choices, free text, Ask back, or Got it for a warning). Questions waiting on an agent stay readable
  outside the tint. Review uses legacy Next Markdown, if present, as its check steps; “It works: close the task” uses the
  normal Done flow, including the open-parts choice, and “Something is off…” focuses the task reply. A blocked task
  puts its reason and unresolved blockers here. On `task-steps` backends, non-empty Your steps (T278) is shown as
  a numbered procedure for open tasks, before the review check. On both apps, the Copy button on a typed step
  copies the whole exact snippet and briefly shows the result in its label. Android wraps the selectable snippet
  without dropping lines and gives Copy at least a 48 dp touch target. When steps take priority, the header says “Your steps
  to do” and the task appears in Needs you with a checklist icon, including in the graph and part progress. Web opts
  in through `hello.client.features`; Android keeps the server's review fallback until it opts in separately.
- **Requests and parts (T459, web).** The web hello opts into `request-attention` and `request-digest`. With
  the digest, a request shows a Parts checklist below the report summary and Results. It uses the server's order
  and direct-part progress totals, and can expand beyond the first five entries. Each line shows the part's state,
  one-line summary, check count and proof counts from `artifacts.list.partProof`. Links open the part's report.
  The request's Not done shows derived drop reasons separately from written Results or Not done. Files includes
  part proof, with its contributing parts in the gallery caption, and Delivery groups changes by part. A part
  links back to the request and shows its position in the checklist and who closed it, when known. It has no close
  action. Comment focuses its reply, and Reopen with a note sends the reason to the coordinator. The request's
  close choice still names only unfinished parts, not parts already checked or dropped. Older web and Android
  clients omit the new hello features, and web keeps the previous rendering against older backends.
- **Question choices (T296).** When `hello.features` includes `task-fields`, shared question cards in the task
  sheet, Needs you lists and chat show choices as buttons with the label, optional effect and recommendation.
  Clicking sends only the label. One-line previews stay label-only, and questions without choices keep their chips.
- **What you get, Not done and Next.** On `task-fields` backends, a non-empty Summary leads What you get and
  failed checks are named there. A non-empty Not done section follows. On web and Android, the standalone
  `ReportSection` owns the bodies of Summary, Results, Not done, Next and Your steps. Hosts own the section
  headings, placement and scroll state. Typed sections show findings with headings,
  setup pairs that stack on narrow screens, wrapping metrics, captioned proof and quiet cleanup rows.
  Adjacent risks use the same spacing as findings. Results labels each risk “Caveat”; Not done needs no row label.
  A cited artifact replaces its automatic image/video thumbnail, including when a pinned version is unavailable.
  The caption remains readable and Files stays the full inventory. At most three uncited automatic thumbnails show.
  On web, cited proof and automatic previews take the full reading-column width at 16:9, without cropping
  the image, video or HTML preview. Prose keeps its own line-length limit.
  The Markdown fallback shapes flat bullets, plain Not done lines and short, unambiguous `Label: value` runs on
  read. It keeps paragraphs, nested lists, numbered steps and other structured Markdown intact. Report prose is
  limited to about 70 characters across. Android uses the same legacy shaping fixtures and the existing native
  Markdown renderer for unshaped text. Native typed sections stack setup pairs and announce finding titles as
  headings. A metric reads its value before its label and stacks them at large type sizes. Captioned proof opens
  the existing artifact viewer, using the exact retained version when pinned. Typed Next is for agents and stays
  outside the review check, even when it falls back to its mirror. Legacy Next
  appears once, inside the review check during review and under Next otherwise. A working task's automatic Now
  appears once here; delivery activity can appear in About instead. Current reports have no freshness lines; a
  stale report gets one line with the existing request-update action.
- **Task usage (D108 / T328).** On web, the task sheet reads lifetime usage on open, not on board pushes. When the
  task or its subtasks have requests, a line below the report summarizes the API-priced value, the main available
  limit estimate and worker, thread and subtask counts. Opening it shows own and subtask costs, the subtask tree,
  subscription shares, separate API-key payments, worker and thread costs by model, and estimation notes. Old
  backends show no line. Board cards are unchanged.
- **Your notes.** Feedback stays in the scrollable body, with the stored answer under each entry as Markdown.
  On web the board's note count can reveal the section, but only a pending timeline read shows Loading notes.
  An empty read shows No notes to show; a failed read shows its error. Addressed and dismissed entries start
  folded and can be reopened; active entries can be dismissed.
- **Files.** On web and Android, tasks with artifacts have a section directly after What you get, outside
  the record folds and the About column. The existing Files view shows HTML page cards, the media gallery
  (including before/after comparison and tag editing), and rows for Markdown, text and other files.
  In Classic on web the inline preview is capped to the available body height, leaving room for the gallery
  controls in short sheets. Full-screen media keeps its own layout. All open the existing viewers.
  The task feed requests all files linked to that task, without a date or
  type filter. The default project feed and explicit list limits still cap their results.
- **The record.** The request comes first and starts open (D104). “Done when” renders flat semicolon- or
  newline-separated criteria as a list and retains existing Markdown lists. Checks follows when available on
  `task-fields` backends. Each check shows its pass/fail mark, name, and optional count and note. On web,
  Coordinator messages shows a count and links into the original chats. Checks, Decided, Coordinator messages,
  and Activity start closed. Each row's open choice is stored independently in this browser. Activity contains timeline
  events (including worker events) and snapshot history. Snapshots retain typed blocks alongside their mirrors,
  including proof versions. Web history reports additions, removals and reordering of blocks separately from text.
  Reordering a fact does not show it as newly added. “As it was” uses the same section renderer for old and typed
  snapshots. Snapshots keep each section view's pinned reference, not a copy of its HTML. The server's `show_task`
  calls out block changes and view attachments, replacements and detachments separately from facts. The timeline keeps its
  kind filters, bounded event viewport, keyboard scrolling, local day separators and sort control. The web reading-direction choice remains in
  `aiki.timeline-order.v1`.
- **About this task.** Shows available delivery and status facts, owner thread, titled task links with small IDs,
  parts progress, full files (including the existing media viewer and tag controls), workers and task times.
  Header refs retain their existing status and link controls without a second refs list. Unresolved blockers shown
  in Needs you aren't repeated here. Task-reference previews and T273's green “this task” chip stay available,
  as does quoting selected text from the page into chat.
- **Compact refs and keyboard space (T113).** In the wide web sheet, header refs start closed per opened task.
  Counts include links without live state, and failing/running PR checks take precedence over open/closed totals.
  Historical checks on merged/closed PRs do not demand attention. The expanded wide refs list stays in a bounded
  scroll viewport (at most 15rem and a quarter of the available height), and the wide header keeps its height cap.
  Web follows the visual viewport above mobile keyboards and caps the draft field to 20% of that height.
  Android uses the single-scroll layout below.
- **Narrow web task page (T477).** At sheet widths up to 40rem, the 48px bar holds the task ID,
  status pill, More and Close. The full title, coordinator and refs scroll with the report; the title
  reappears on one line in the bar once it scrolls out of view. More offers Edit and Move to coordinator;
  the coordinator chip opens the same picker. One or two refs show directly with live state when available.
  More refs use one count chip that expands inline, without another scrollport. Refs without live state are
  labelled Link. The report summary is 16px medium with a 24px line height.
- **Reply.** `TaskReply` stays in a fixed sheet footer outside the scrolling body. The footer respects the bottom
  safe area and stays above the keyboard. It reuses the coordinator `Composer` without model/worker/task pickers.
  In the narrow web sheet, attach, `Message {coordinator}…` and Send share one row, without a recipient caption.
  The draft field grows to five lines, constrained by the visual viewport. The wide composer keeps its recipient
  caption. Attachment, paste/drop and keyboard rules are unchanged.
  Drafts are independent per backend/project/task (`task-reply:<taskId>`), using the existing text and image stores.
  Sending goes to main with `taskId` and `keepDraft: true`; main still forwards to a holding thread. Composer
  clears/restores the task draft on success/failure and announces a successful send politely.

Web code: `TaskSheet.svelte`, `TaskRecordFold.svelte`, `TaskReply.svelte`, `TaskFeedback.svelte`,
`TaskRelations.svelte`, `TaskProof.svelte`, `lib/task-sheet.css` and `lib/task-details.ts`. The state, fold
and acceptance rules are tested in `task-details.test.ts`.

**Web record (T298).** Decided pairs one decision and one answered question on the same task when the
reason or decision explicitly cites the answer by question ID. It does not infer links from similar words,
a bare question mention, or nearby timestamps. The decision is the summary; its disclosure preserves
what was asked, the answer and its date. Independent decisions and answers remain visible.

Activity reads the existing grouped timeline when offered, otherwise the flat timeline. It combines run
episodes, snapshot entries and Now in one local-day list, with the existing order preference and Show more.
A snapshot's row opens its diff or saved report. Worker rows retain links when the worker is still known.
Questions and decisions shown in the page's other folds and notes already shown under Your notes do not
repeat in Activity. An older backend can still show its delivery milestones in Activity.

Delivery in About this task uses `board.task.timeline` with optional request `delivery: true` (feature
`task-delivery`). The optional response `delivery` is absent without ledger-attributed commits. It contains
`{ commits: string[], integration?: { ref: string, landed: number }, deployment?:
"live" | "pending" | "failed" | "unknown" }`. Built counts distinct current ledger commits. Merged reads
reachability from one tip of the configured integration ref; it does not imply publication or distinguish a
semantic revert from other commits that remain reachable. Live reflects the latest attributed deployment
attempt, not a guarantee that subsequent commits are serving. A disabled feed, missing integration ref,
and incomplete or unavailable deployment observations never imply success. Only the folded Changes
list displays the projected commit IDs.

**Android (T290, T297).** The sheet follows the same reading order and uses the same task fields. On
`task-fields` backends, the goal sits under the title, the summary leads What you get, and Not done follows it.
Failed check names appear in What you get; the Checks row shows all checks and remembers its fold choice.
Shared question cards show the effect and recommendation (also announced to screen readers), while sending
only the chosen label. Missing fields or capability retain the existing Markdown and answer chips.
The status menu uses the page's state in words. Needs you uses the same primary tint as web and the shared question
controls without separate card backgrounds. Android advertises `task-steps`; on supporting backends, open tasks
show non-empty Your steps as numbered Markdown before any review check. The list, board and graph give manual
steps a checklist glyph and the review tone. Review uses the existing close flow or focuses the fixed reply.
Next omits the review check, and a working task shows its Now text only once. A current report has no freshness
lines; a stale one offers the existing update action. There is no section navigation, scroll-spy or heading badge.

- Classic keeps a 48dp bar with the ID, a 30dp status pill with a 48dp target, Task actions and Close.
  Edit and Move to coordinator are in Task actions. The title scrolls with the goal, metadata and report in
  one list. When the title leaves the list viewport, the bar shows it on one line. The side sheet still starts
  at 600dp, is at most 1184dp wide and leaves a 48dp outside gutter. The reading column is capped at 672dp.
- The coordinator chip opens the same move dialog as Task actions. One or two refs show as individual chips
  with their live state, or “Link” without one. More than two refs use a count chip that expands all rows in
  the reading list. Only failing checks on open or draft PRs use the danger tone.
- The summary is 16sp medium with a 24sp line height. Inline proof fills the reading column and fits its
  image, video frame or HTML thumbnail in a 16:9 frame without cropping. Files uses the same HTML thumbnail.
- Results shows up to three photos or videos, which open the existing artifact reader. About retains the full
  Files gallery, tag controls and Show with linked. Related tasks show by title with small IDs; blockers already
  in Needs you do not repeat. The green “this task” chip is unchanged.
- Your notes folds addressed and dismissed entries and shows each stored reply under its note. The request
  starts open; Decided, Checks, Coordinator messages and Activity start closed. Fold choices are saved
  independently on the device. The Coordinator messages fold shows the loaded count and hides when there
  are no messages. Activity keeps timeline filtering and sort, snapshot history and worker links.
- With `task-usage`, Android reads the task's usage projection when the sheet opens. Below the report, tasks with
  recorded requests get a fold showing their API value, estimated limit share and worker, thread and subtask counts.
  The fold separates the task's own work from its nested subtasks, subscription coverage from API-key spend, and lists
  costs by worker or thread. Board cards and the live block do not change.
- The sheet root applies safe drawing insets, including the IME, once. The fixed reply sits directly above
  the keyboard and starts as a 48dp row with attach, “Message {coordinator}…” and send. It grows up to five
  lines within the inset-reduced viewport. Text and image state, paste and send rules are unchanged; there
  is no web-style task draft sync.

**Android request and part sheets (T460).** Android advertises `request-digest` in hello. The request's
Parts section uses the digest order, state glyphs, summaries and check counts. The artifact response
adds proof counts and labels the request's gallery by part. The checklist shows five parts before a
fold; each row opens the part. Dropped-part lines appear in Not done, and Delivery groups commits under
the part titles without repeating them under the request. The part sheet links back to the request,
shows its position and closure attribution, and has no close or review action. Settled parts can be
reopened with a note; Comment focuses the task reply. Closing a request asks only about unfinished direct
parts. Without the new capabilities, Android keeps the old families, counts and task actions.

**Android task view designs.** Classic (`classic`) is the default and only registered design.
Task view in Task actions and in Settings → This device → Appearance appears only with multiple designs.
The choice is saved on this device for all projects and applies to an open task without reopening it.
Missing or unrecognized choices, including the retired `route` ID, display Classic. Each entry in
`TaskViewDesigns` supplies a stable ID, label, description and composable. Designs share `TaskSheetState`
for the open task, including its queries, actions and reply; each design decides how to lay it out.
The Classic list state belongs to the task destination's saveable registry outside the dialog, and its sections have
stable item keys. A same-task board update or reconnect does not recreate the list state (verified in T585).

**Android record (T299).** With `task-delivery`, Android requests the delivery projection and uses the same
explicit-citation and day-grouping rules as web. Decided expands to show the question, answer and attribution.
Activity combines Now, timeline events, worker runs and expandable snapshots. Built, Merged and Live appear
in About only for attributed commits; commit IDs are folded under Changes. Older backends keep the previous
record, Now and delivery presentation.

Android code: `TaskSheet.kt`, `TaskDetails.kt`, `TaskNeedsYouSection.kt`, `TaskRecord.kt`, `TaskFeedback.kt`,
`TaskAbout.kt` and `media/TaskProof.kt`. `tasks/TaskDetailsTest.kt` mirrors the web's state, fold and acceptance tests.

### Themes

Two themes ship: `jarvis` (violet surfaces, a cyan → indigo → fuchsia →
orange gradient; the default) and `neutral` (plain shadcn greys). Light and
dark still follow the system setting through the `.dark` class; a theme only
changes the palette.

- One file per theme, `apps/web/src/lib/themes/<name>.css`, sets one small set
  of semantic `--tone-*` variables twice: once for light and once for
  `:root[data-theme='<name>'].dark`. Tones cover surfaces, borders, text,
  primary, the four gradient stops, the user bubble, danger/success/warning,
  the focus ring, the corner radius and the shadow. Nothing else.
- `apps/web/src/lib/themes/base.css` derives everything from those tones:
  shadcn's tokens (`--background`, `--card`, `--primary`, `--border`, …) so
  the settings, home and vendored components follow the theme too, and the
  chat's own `--chat-*` tokens plus the glass/shimmer/icon-chip utilities.
- `apps/web/src/lib/themes/themes.ts` is the typed registry (`THEMES`,
  `DEFAULT_THEME`, the storage key). `theme.svelte.ts` holds the choice in
  runes and writes `data-theme`.
- The choice is stored per browser (`localStorage`, like the backend list).
  `app.html` reads it and sets `data-theme` before the first paint, next to
  the system-driven `.dark` class. General settings → Appearance holds the picker (cards that draw each theme, light and dark).

To add a theme:

1. Copy `neutral.css` to `themes/<name>.css`, set every `--tone-*` for light
   and for dark, and add `<name>` to `ThemeId` and `THEMES` in `themes.ts`.
2. Import the file in `apps/web/src/app.css`.
3. Add the id to the `THEMES` list in `apps/web/src/app.html` (it runs before
   the registry can be imported). `apps/web/test/themes.test.ts` fails if the
   two lists or the CSS file disagree.

## Settings

Decided with the user on 2026-11-08 (D8, D9). Every section is built to the standard below. `lib/settings.ts` holds the
section lists, the URLs and the rules below as pure functions (`test/settings.test.ts`).

### Scopes and where things go

- One Settings shell switches between **This project**, **This computer**, and **This device**. The scope note
  names what the settings affect. Change picks a project grouped by computer or, when there is more than one,
  a computer. The sidebar opens This device; the project gear and ⋯ menu open This project. Usage stays separate.
- Project scope prefers the visit's project, then the last project opened on the device, then a project on a
  ready computer. With no project it is disabled. Computer scope prefers the project context, the sole computer,
  or the last computer used. The full computer list lives under This device → Computers.
- `/` stays the projects home, with Add a project and first-run computer pairing.

The shared section order and route names (a quiet technical term follows the plain label where needed):

| Scope | Section | URL segment / route | Contents |
| --- | --- | --- | --- |
| This device | Appearance | `appearance` | Theme, light or dark, time and reading |
| This device | Notifications | `notifications` | Alerts, quiet hours, muted projects and delivery details |
| This device | Computers (Backends) | `backends` | Computers this device connects to |
| This device | Archived projects | `archived` | Bring a project back |
| This device | About (Android: About and licences) | `about` | Kemiri versions; licences on Android |
| This computer | Overview | `overview` | Connection, release, disk, deploy and software updates |
| This computer | AI accounts (Accounts and API keys) | `accounts` | Sign-in, API keys and monthly plan prices |
| This computer | Storage | `storage` | Cached disk use by kind and project (`storage-summary`) |
| This computer | You and memory | `you` | Your name and automatic memory cleanup |
| This computer | Connected apps (MCP servers) | `mcp` | Outside tools and their computer-wide policies |
| This computer | Devices | `devices` | Signed-in devices, add a device and pending pairings |
| This computer | Advanced | `advanced` | Conversation summaries (closed by default), Commands (lower priority and memory alerts), usage drain, name on this device, address and removal |
| This project | General | `general` | Name, folder, device-only mute and archive |
| This project | Main chat (Coordinator) | `coordinator` | Model and thinking level, shared with the composer |
| This project | Workers | `workers` | Ordered worker models and check-ins, including reset |
| This project | Scheduled tasks | `schedules` | Clocks and event triggers |
| This project | Connected apps (MCP) | `mcp` | Outside tools and agent roles, with a link to the computer’s catalogue |
| This project | Skills | `skills` | Skills offered to project agents |
| This project | Advanced | `advanced` | Page privacy, conversation cache, proof of screen changes, report checks, live lines, code delivery, tickets and pull requests, and storage |

With `memory-maintenance-enabled`, turning cleanup off keeps the model. Turning it on without a model opens
its model picker. Older computers use the No model option. Software updates belong to the computer. About
shows only versions and links update notices to Overview. Signed-in subscriptions in AI accounts edit or reset
the current monthly price shared with the Usage subscription sheet. API keys do not show prices.

Devices has one Add a device group. Pairing grants access using the existing confirmation flow. The address-only
option shares HTTPS computer addresses, not sign-in. On computers without sign-in, address sharing comes first.
This device → Computers accepts either invitation and hands off to its existing confirmation flow.

Advanced holds Page privacy (Artifact pages) as a switch, Conversation cache (Prompt cache), Proof of screen changes
(Show UI changes), Report check, Live news lines, Code delivery (Integration branch, deploy feed), Tickets and
pull requests, then Storage.
Conversation cache controls one-hour reuse and idle keep-warm for Claude, and is not limited to code repositories.
On `project-repository` computers, a project reporting `repository: false` hides Tickets and pull requests, Proof of
screen changes and Code delivery. A direct link to a hidden group opens Advanced with a note explaining why the settings don't apply. An absent repository field hides nothing.

Web Appearance saves Device, Light or Dark before first paint. Reading includes a device-local Code font preference,
plus code wrap, timeline order and media comparison choices with a single reset; the font choice is independent of
that reset. Android Appearance → Reading exposes the same Code font options: `iosevka` (Iosevka, default), `jetbrains-mono` (JetBrains
Mono) and `system` (System monospace). Missing or invalid values mean Iosevka. The web key is
`aiki.code-font.v1` in localStorage, applied by `app.html` before first paint and kept in sync across tabs. Android
keeps the same string ID in DeviceStore’s `codeFont` field inside `settings-v1`, independent of reading resets.
MainActivity provides the selected font through `LocalCodeFont`; native Markdown inline annotations are rebuilt
when the font changes, and literal code, reports, tool output, diffs and source review read the same composition local.
Task IDs and other monospace UI labels keep their existing typography.
The root's `--font-mono` governs chat Markdown, task reports, tool output, diffs, CodeMirror and the artifact theme.
`--font-terminal` maps Iosevka to Iosevka Term, JetBrains Mono to JetBrains Mono, and system to the platform
monospace stack, with the terminal-only `Kemiri Terminal Symbols` fallback. The shared face comes from the official
[Nerd Fonts v3.5.1 Symbols Only release](https://github.com/ryanoasis/nerd-fonts/releases/tag/v3.5.1), `SymbolsNerdFontMono-Regular.ttf`.
It contains 10,624 mapped code points, but the upstream advances are a full em; Iosevka Term's cells are half an em.
Xterm's `rescaleOverlappingGlyphs` deliberately excludes Nerd Fonts and Powerline glyphs, so raw icons could overlap
adjacent cells. `scripts/terminal-symbols-font.py` retains all mapped outlines, fits regular icons proportionally into
half-em cells and centers them at the cap-height midpoint, with full-height Powerline separator outlines. It renames
the derived font and writes identical TTF and WOFF2 outlines. The web loads the one local WOFF2 on demand with a
private-use sample glyph before xterm measures cells. JetBrains Mono reuses the same file with a 120% `size-adjust`
face for its 0.6-em cells; the system stack leaves the icon at half an em. The GPU renderer still draws its native
Powerline separators and box glyphs. No Nerd Fonts face is added to code, Markdown or artifacts. The shared symbol
face avoids repeating thousands of glyphs across normal, bold and italic Iosevka Term variants. The bundled notice
and MIT, OFL and constituent icon-set licences come from the same release and its upstream source.
Android uses the identical derived TTF as a custom fallback family after Iosevka Term or JetBrains Mono, or before
the platform monospace fallback (the symbol font maps no ASCII). Termux measures the primary ASCII cells and scales
any glyph whose advance does not match its `wcwidth` grid, including icons in the wider JetBrains Mono font.
The existing attached view gets the composed typeface without recreating the session. About and licences lists the
Nerd Fonts release notice and constituent icon licences. The symbol TTF is stored once, DEFLATE-compressed by
Android packaging (1,454,821 bytes for v3.5.1). The private optimised APK grows by approximately 1.47 MB including
notices; no subsetting beyond fitting the outlines is necessary. Incremental debug APKs can contain large unused
ZIP gaps, so compare matched builds and compressed entry sizes rather than treating debug file length as font cost.
Open terminals wait for normal and bold fonts before changing xterm's font and refitting the PTY;
CodeMirror requests a geometry measurement when the preference changes and again when the face loads.
Reading also offers Code size (10–20 px) and Terminal size (9–22 px), in whole-pixel steps with a live sample
and an Auto reset for each. The device-local keys are `aiki.code-size.v1` and `aiki.terminal-size.v1`; option IDs
are `auto` and decimal integers in each range. Missing or invalid IDs mean Auto, and integer IDs outside the
range clamp to its ends. Web applies both choices before first paint and synchronizes them across tabs.
Auto preserves the surface defaults: CodeMirror 12.5 px desktop / 11.5 px phone, Markdown blocks 13 px,
and terminal 13 px desktop / 12 px phone. An explicit Code size applies to source, diffs, review quotes and
code blocks with proportional line heights; inline Markdown code stays relative to the surrounding prose.
An explicit Terminal size changes xterm's cell measurements and refits the existing session, without recreating it.
Android uses the same option IDs and serialized keys in DeviceStore's `settings-v1` JSON (sizes in sp).
Auto preserves 12 sp source and diffs, 13 sp chat code, and each report's original text style. Terminal Auto
uses the previous saved pinch size if present, otherwise 12 sp on phones / 14 sp on wider windows.
Pinching the terminal writes the new Terminal size preference. Compose provides both sizes through composition
locals; source and diff rows share the size and line height with their gutters, and Termux updates the attached
view's text size and forwards the new rows and columns. Inline code stays relative to prose on both platforms.
The sandboxed HTML artifact and supplemental report section frames receive app-owned font-face CSS with data URLs
for the chosen code face, cached by choice, with the platform fallback if a font is unavailable. No origin or network
permission is added to the sandbox. Author-specified CSS can still override these low-specificity defaults.

The six locally bundled WOFF2 files in `apps/web/static/fonts/iosevka/` come from the official
[Iosevka v34.9.2 release](https://github.com/be5invis/Iosevka/releases/tag/v34.9.2), the unhinted WebFont archives
`PkgWebFont-Unhinted-Iosevka-34.9.2.zip` and `PkgWebFont-Unhinted-IosevkaTerm-34.9.2.zip`, with their SIL OFL 1.1
license. Android converts the same subset WOFF2 faces back to TTF (FontTools `TTFont.flavor = None`) and bundles
them in `res/font/` with their original font family and style, plus the Iosevka license in the About and licences screen: `Iosevka-Regular`,
`Iosevka-Bold`, `Iosevka-Italic`, `IosevkaTerm-Regular`, `IosevkaTerm-Bold`, `IosevkaTerm-Italic`, weights 400/700
normal and 400 italic (other styles use browser/platform font matching). The web files are subset with FontTools
`pyftsubset --flavor=woff2` (default layout features, all name IDs and languages retained) to Latin, Greek, Cyrillic,
common punctuation, currency, math, arrows, technical and box-drawing symbols, braille and Powerline ranges:
`U+0000-024F,U+0300-036F,U+0370-052F,U+1E00-1FFF,U+2000-206F,U+2070-209F,U+20A0-20CF,U+2100-22FF,U+2300-23FF,U+2500-259F,U+25A0-27BF,U+2800-28FF,U+2B00-2BFF,U+E0A0-E0D7,U+FFFD`.
They total 663,136 bytes; unsupported characters fall back to the device's monospace stack. JetBrains Mono uses
web's existing local `@fontsource-variable/jetbrains-mono` package. Android uses its existing variable JetBrains
Mono resource. In an HTML artifact WebView the `font-mono` token follows Code font, with locally embedded data URLs
from the three code WOFF2 assets (Iosevka) or bundled TTF (JetBrains Mono). System monospace adds no font bytes.
The WebView keeps its opaque origin with file and content access disabled and receives no JavaScript bridge;
fonts are inside the HTML prelude, and the author may override the low-specificity defaults.

Notifications derives Important, Only when
I'm needed, Everything or Custom from the actual set of kinds. Individual alerts are grouped behind a closed fold,
quiet hours save automatically, and per-computer push controls are behind Delivery details.
With `worker-picker-project-default` the composer's picker changes the first project worker model and its thinking
level. The legacy composer override remains only for older computers.

Skills choices belong to the backend project, not a repo. Web Project settings → Skills reuses SettingsSection,
SettingsGroup, StatusChip and Switch, and is hidden (including its deep link) without `project-skills`. It shows
found/offered counts, text search and All / Offered / Off / New chips. Winners group by This project, Built in,
then On this backend, for every project; source labels distinguish Kemiri, pi, Claude Code and .agents. Read-only
File details discloses SKILL.md and hidden duplicate paths. With the marketplace capability, the web Skills section adds a backend-wide registry, explicit attachment, ref/pin controls, sync, and a review of before/after file contents. Each registration has a daily-check switch (manual sync remains available), approved plugin repository and commit rows, candidate source provenance in review, unsupported-source notices, and a disclosure of approved history with explicit rollback confirmation. Synced rows show marketplace, plugin, version, replaced local copies and removed-upstream status. Undecided skills are offered and marked New. A switch
is on for any nonempty role set; a subset says Some roles. Switching on selects coordinator, workers and background;
off selects []. The protocol still allows role subsets and null reset; this UI does not edit those separately.

`ProjectSkillChoices` batches edits after one quiet second, keeps the last edit per name, serializes writes, and
optimistically overlays unsaved choices over server catalogues. A failed batch reverts to the confirmed catalogue
with an error, without dropping newer pending edits. Project-scoped pushes and reconnection refresh the catalogue;
pushes during a save defer their refresh so they cannot undo optimistic switches. Leaving the section flushes edits.
The phone keeps each switch on the right and wraps text. The footer explains backend/project scope, next-turn
application and that Off hides a skill from the agents' list but leaves its file readable. Conversation Info also
shows the optional skillsHeldBack count when positive.

### Routes and redirects

Every section has a URL; the last segment is the section name, which Android reuses one to one.

```
/settings                                   section index / wide entry to Appearance
/settings/appearance | notifications | archived | about
/settings/backends                          list
/settings/backends/<id>                     section index / wide entry to Overview
/settings/backends/<id>/overview | accounts | you | mcp | devices | advanced
/b/<backend>/projects/<id>/settings         section index / wide entry to General
/b/<backend>/projects/<id>/settings/general | coordinator | workers | schedules | mcp | skills | advanced
```

- `/notifications` redirects to `/settings/notifications`. An explicit section URL opens that section at any width.
  Android’s old `cache` and `delivery` routes open Advanced.
- Old project `cache`, `delivery`, `tickets` and `storage` URLs open the matching Advanced group. A cold link
  replaces the URL, and an in-app link writes only the Advanced destination.
- A schedule notification links to `.../settings#schedule-<id>` (Android's route parser knows only `.../settings`);
  the project settings index sends that address on to Scheduled tasks with the fragment, and the list scrolls to the
  schedule.
- Links go to the section they mean: the low-disk row in More actions on web and Android to computer Storage (project Advanced → Storage without `storage-summary`), the missing main chat model banner to
  `.../settings/coordinator`, the Usage modal's sign-in link to `/settings/backends/<id>/accounts`.

- The project's Connected apps link pushes the computer's Connected apps in the same visit, so Back returns.
  The computer links each server to projects where it can be enabled, or back to the project it came from.

### Navigation contract

Conversation detours (T219) follow the same rule: worker/thread app-bar Back pops real app history, with a
coordinator fallback only for a cold entry. Returning restores the originating task sheet and conversation panels,
including their expansion, Tasks list/board/graph choice and sensible scroll. Web chat routes use per-entry
SvelteKit snapshots, not the sidebar's shared device defaults: a worker's available tabs must not overwrite the
origin's view. Snapshots hold only view choices and scroll coordinates; no composer/editor values. Transcript
restoration preserves whether the reader was following the tail and yields to user input while awaiting content.
Android retains its task/panel stack, saves each task sheet's scroll state and scopes panel expansion to its chat.

Web and Android use one model (D83/D84): Back follows real history; Up pops to a parent already in this visit,
or replaces with that parent when absent. Close pops to the exact launch context; cold links replace with project
main chat or Projects. Sibling section and scope switches replace, children push, independent of width. Cross-tree repairs
continue the visit. Usage and MCP navigation-level views are entries, not untracked local overlays. In-app Back
is shown only with a known earlier app entry, including installed windows. Unknown sections explain and recover.
Web stores a visit ID, validated local origin, owned entry index and prior visit entries in per-entry PageState;
SvelteKit `persistState` preserves them on reload. Only view identifiers enter state, never form values/secrets.
A fresh opening of a section index on a split layout selects its first section: Appearance for This device,
Overview for This computer, and General for This project. On the web, a cold opening replaces the index; an in-app opening writes the final
section into the new entry directly. Android replaces the newly opened index in its stack. There is no extra
index entry for Back or Close to cross. Computers, AI accounts, Devices and Connected apps are real sections,
so opening them never picks a computer, account, device or server automatically.
Phones still open the index. Width is read only when opening: resize, history traversal and restored entries
never select a default. Up still pops to an existing parent or replaces with the requested parent list.

Android keeps a saveable, width-independent `BackStack` with a settings-visit origin.
Back (app bar, system and completed predictive gestures) pops real history; cancelled
gestures change nothing. Named Up pops to a parent within this visit, or replaces the
current entry if absent. Close × discards the visit to its exact origin, falling back
to main project chat or Home when no origin remains. Sibling sections replace; children
always push, including a computer's AI accounts, Devices and Connected apps. Cross-tree settings links keep the same visit.
External settings links build Chat/Home underneath. Old `cache` and `delivery` links and saved `Cache` and
`Delivery` destinations open Advanced. A Tickets link to a non-repository opens Advanced with a note. Transient MCP sub-views register depth-ordered Back/Up targets shared with the app bar;
dialogs and the drawer take precedence. Secret fields
remain transient and are never serialized. Predictive Back deliberately has no animation.

On Android, Appearance has the Code font selector with a live sample and summarizes the separate device-wide
chat code and source/diff wrap choices, task timeline order, image comparison and record fold choices.
Reset reading choices restores those defaults without changing the font or individual projects' views.
Notifications uses native time pickers that save each valid change, and folds away FCM registration status,
test notifications and relay setup under Delivery details. Notification presets match the protocol kind sets.
Automatic memory cleanup uses a switch on computers that advertise `memory-maintenance-enabled`;
turning it off retains the chosen model. The composer reads the project's first worker model on computers
with `worker-picker-project-default`, and the picker shows each listed model's own thinking level.
Only older computers show the legacy composer override and its explanation.
Android shows Conversation cache (Prompt cache) in Advanced, after Page privacy and before Proof of screen
changes. It is available outside code repositories when the computer sends `longPromptCache`; the keep-warm
controls still require `cache-keep-warm`.

### Layout

`SettingsShell` frames both areas: history Back when available, clickable parent breadcrumbs (phone: named Up),
and Close at every width. From 48rem the section rail sits beside the selected section. A retained index
(for example after Up or resizing a phone list) shows just the list at any width. Resizing changes only layout,
never the route.
Navigation controls have 44px touch targets; `settingsParentHref` supplies the structural parent.

### Rows, groups and states

- A section starts with `SettingsSection` (icon chip with a wash of the theme gradient, title, one line).
- Settings sit in `SettingsGroup` (a titled surface with a ring and a soft shadow, hairlines between rows).
- `SettingsRow`: label and a one-line hint on the left, the control on the right; stacked and full width on a phone.
  `control="full"` puts the control under the label (a segmented bar); `below` spans the row (a preview, a warning).
- **Hints are one line.** Anything longer goes behind `LearnMore` (a disclosure under the hint, closed by default).
  Never only in a tooltip: tooltips do not work on touch.
- **Per-field save states** (`SaveState`, `SaveStatus`): a field saves when it changes (a pick) or when it is left
  (text), and says *Saving…*, *Saved* (for 2.5 s) or the failure with *Try again*, beside that field. No big form.
- `StatusChip` (ok, warn, err, info, muted) takes its colour from the theme's success, warning and danger tones.
- Depth and character come from tokens only: `--chat-*`, `--accent-*`, `bg-card`, ring and a small shadow. Nothing
  theme-specific, so every theme works in light and dark.

### Combobox

`Combobox` replaces a native select wherever the list can be long (models, providers). The button shows the current
value (name and a second line); it opens a popover with a search box and options grouped under headings
(`lib/combobox.ts`: every typed word must match the label, description, group or keywords). Keyboard: arrows, Home,
End, Enter picks, Escape closes and returns to the button; focus stays in the search box and the list follows with
`aria-activedescendant`. On touch the box is not focused on open. `modelOptions` (`lib/models.ts`) groups the catalog by
provider with the model ID, context size and a "no credential" chip. The search box shows only for a list of more than
8 options. **Thinking level is a dropdown** (`ThinkingSelect`, a Combobox: "Model default" and the model's levels, four
bars filling with the effort) in the Coordinator, each default worker model, memory maintenance and the schedule
editor. `Switch` is an on/off setting, `AutoInput` a text or number field that saves when left, `Segmented` the one
short choice shown whole (Prompt cache).

### What each section holds (also the map for Android)

| Scope | Section (URL segment) | Holds |
|---|---|---|
| General | `appearance` | Theme cards (light and dark preview), light/dark follows the device. Stored in the browser. |
| General | `backends` | Backends list (name, address, connection chip, link to its page), suggested backends, add a backend, connect another device (link + QR). |
| General | `backends/<id>` | Status (release incl. the "catching up" note, machine/disk, deploy banner), name, address, link to Accounts and API keys with "N of M ready", automatic memory cleanup (switch, model, thinking, nightly time, after writes), remove from this browser. |
| General | `backends/<id>/accounts` | Providers ready (signed in, API key, environment) with Manage; "Add a provider" (searchable); sign-in flow (OAuth prompts, code paste) and API key form per provider. An official agent (Antigravity) carries an "Official agent" chip and a panel with the login in use and the agent version. |
| General | `notifications` | This device on/off, one switch per event kind (+ reset), quiet hours (from, to, still notify failures), per-backend registration with a test push, muted projects. |
| General | `archived` | Archived projects per backend with Unarchive. |
| Project | `general` | Name, folder (copy), backend, archive/unarchive. |
| Project | `coordinator` | Model (searchable, with a summary: provider, context, reasoning, images), thinking level. |
| Project | `workers` | Default worker models (order, thinking level each, add/remove), check-ins (switch, every N minutes). |
| Project | `schedules` | Schedules (clock or GitHub review-requested event; pause switch, run now, edit, delete, run history) and the editor dialog. |
| Project | `tickets` | Jira site, ticket prefixes, GitHub repositories, "fill in again". |
| Project | `cache` | One-hour prompt cache: coordinators, coordinators and workers, nobody. |
| Project | `storage` | Disk use of worker/thread workspaces, clean up finished, remove one. |

A section the backend does not offer (`projectSectionAvailable`) is left out of the project list.

### Theme preview

`Appearance` draws each theme as two small apps, light and dark. A theme's CSS also matches
`[data-theme-preview='<id>']` (add `.dark`), so the preview shows tones of a theme that is not the chosen one.

### Android

Android uses one `SettingsShell` for This project, This computer and This device (`apps/android/.../features/settings/`).
`Destination.Settings` holds the device section or a computer and its section. `Destination.ProjectSettings` holds the
project, section and optional schedule or Advanced group. `NotificationRoutes` maps `/settings`, `/notifications`,
`/settings/backends/<id>[/<section>]`, `.../settings[/<section>]` and `.../settings#schedule-<id>` to them.
Legacy computer flags and project route names remain readable in saved stacks. Tickets and Storage open groups in
Advanced, as do links to Conversation cache and Code delivery.

- The scope switch replaces the current entry without changing the visit origin. DeviceStore remembers the last
  opened project and last used computer. Named Up, history Back and Close are distinct. A fresh opened index selects
  its first section at 600dp and up; phones start on the section list. Kit: `SettingsKit.kt` (`SettingsSectionPage`, `SettingsGroup`, `SettingsRow` with
  `RowControl.Wide/Auto/Full/Inline`, `LearnMore`, `SaveStatusLine` + `SaveState`, `StatusChip`, `AutoInput`, `SettingsSwitch`),
  `Combobox.kt` (a bottom sheet with search above 8 options, grouped, with `ThinkingSelect`). Pure logic with JVM tests:
  `SettingsSections.kt`, `ComboboxLogic.kt`, `SaveState.kt`, `WorkerModels.kt`, `SchedulePresentation.kt`
  (`SettingsSplitTest`, `NotificationsTest`).
- Differences from the web: the sheet is a bottom sheet, not a popover, and there is no keyboard walk; Appearance has
  Device/Light/Dark as well, since Android lets the app override the device; the Schedules panel tab is gone (schedules
  live in project settings with a direct shortcut from More, as on the web) and a schedule tool card opens Scheduled tasks. AI accounts keeps
  `FLAG_SECURE` in release builds and edits current subscription prices through the same requests as Usage → Value.
  Computers has one Scan or paste a link flow, with separate confirmation for address imports and device sign-in.

## Layout

`SettingsShell` frames both areas: history Back when available, clickable parent breadcrumbs (phone: named Up),
and Close at every width. From 48rem the section rail sits beside the selected section. A retained index
(for example after Up or resizing a phone list) shows just the list at any width. Resizing changes only layout,
never the route.
Navigation controls have 44px touch targets; `settingsParentHref` supplies the structural parent.

### Rows, groups and states

- A section starts with `SettingsSection` (icon chip with a wash of the theme gradient, title, one line).
- Settings sit in `SettingsGroup` (a titled surface with a ring and a soft shadow, hairlines between rows).
- `SettingsRow`: label and a one-line hint on the left, the control on the right; stacked and full width on a phone.
  `control="full"` puts the control under the label (a segmented bar); `below` spans the row (a preview, a warning).
- **Hints are one line.** Anything longer goes behind `LearnMore` (a disclosure under the hint, closed by default).
  Never only in a tooltip: tooltips do not work on touch.
- **Per-field save states** (`SaveState`, `SaveStatus`): a field saves when it changes (a pick) or when it is left
  (text), and says *Saving…*, *Saved* (for 2.5 s) or the failure with *Try again*, beside that field. No big form.
- `StatusChip` (ok, warn, err, info, muted) takes its colour from the theme's success, warning and danger tones.
- Depth and character come from tokens only: `--chat-*`, `--accent-*`, `bg-card`, ring and a small shadow. Nothing
  theme-specific, so every theme works in light and dark.

### Combobox

`Combobox` replaces a native select wherever the list can be long (models, providers). The button shows the current
value (name and a second line); it opens a popover with a search box and options grouped under headings
(`lib/combobox.ts`: every typed word must match the label, description, group or keywords). Keyboard: arrows, Home,
End, Enter picks, Escape closes and returns to the button; focus stays in the search box and the list follows with
`aria-activedescendant`. On touch the box is not focused on open. `modelOptions` (`lib/models.ts`) groups the catalog by
provider with the model ID, context size and a "no credential" chip. The search box shows only for a list of more than
8 options. **Thinking level is a dropdown** (`ThinkingSelect`, a Combobox: "Model default" and the model's levels, four
bars filling with the effort) in the Coordinator, each default worker model, memory maintenance and the schedule
editor. `Switch` is an on/off setting, `AutoInput` a text or number field that saves when left, `Segmented` the one
short choice shown whole (Prompt cache).

### What each section holds (also the map for Android)

| Scope | Section (URL segment) | Holds |
|---|---|---|
| General | `appearance` | Theme cards (light and dark preview), light/dark follows the device. Stored in the browser. |
| General | `backends` | Backends list (name, address, connection chip, link to its page), suggested backends, add a backend, connect another device (link + QR). |
| General | `backends/<id>` | Status (release incl. the "catching up" note, machine/disk, deploy banner), name, address, link to Accounts and API keys with "N of M ready", automatic memory cleanup (switch, model, thinking, nightly time, after writes), remove from this browser. |
| General | `backends/<id>/accounts` | Providers ready (signed in, API key, environment) with Manage; "Add a provider" (searchable); sign-in flow (OAuth prompts, code paste) and API key form per provider. |
| General | `notifications` | This device on/off, one switch per event kind (+ reset), quiet hours (from, to, still notify failures), per-backend registration with a test push, muted projects. |
| General | `archived` | Archived projects per backend with Unarchive. |
| Project | `general` | Name, folder (copy), backend, archive/unarchive. |
| Project | `coordinator` | Model (searchable, with a summary: provider, context, reasoning, images), thinking level. |
| Project | `workers` | Default worker models (order, thinking level each, add/remove), check-ins (switch, every N minutes). |
| Project | `schedules` | Schedules (clock or GitHub review-requested event; pause switch, run now, edit, delete, run history) and the editor dialog. |
| Project | `tickets` | Jira site, ticket prefixes, GitHub repositories, "fill in again". |
| Project | `cache` | One-hour prompt cache: coordinators, coordinators and workers, nobody. |
| Project | `storage` | Disk use of worker/thread workspaces, clean up finished, remove one. |

A section the backend does not offer (`projectSectionAvailable`) is left out of the project list.

### Theme preview

`Appearance` draws each theme as two small apps, light and dark. A theme's CSS also matches
`[data-theme-preview='<id>']` (add `.dark`), so the preview shows tones of a theme that is not the chosen one.

### Android

Not part of this work. Section names and URLs above are the contract; the app should map its screens to them.

## Layout

Bun workspaces. Native apps may come later, so every client talks to the
server only through the protocol.

```
packages/protocol/  wire format: messages and schemas (TypeBox, so JSON
                    Schema for Swift/Kotlin codegen), versioned
packages/client/    framework-free TS client: connect, reconnect, apply
                    Chord ops, keep view state
packages/server/    Bun: Harness, coordinator, memory, notifications;
                    API only (one backend)
apps/web/           SvelteKit SPA; imports client and protocol, never server
apps/<native>/      later; technology not chosen
```

## Notifications

### Android relay account screens (T97)

D51 keeps the relay account optional. Only the explicit switch in Settings → Notifications may construct Firebase
Auth or start a relay request. First run, pairing, projects and direct notifications do not ask for an account.
When no relay endpoint is configured, notification settings render exactly the existing direct-notification page,
with no relay row or unavailable notice. Configured builds put the default-off relay row below This device; it
explains the account requirement and has a Learn more disclosure. Opt-in explains email/profile
storage, encrypted content, visible metadata, limits/operator control and deletion before Google or email sign-in.
Email links use the configured Hosting host and exact `/__/auth/links` path. For default Hosting, the app uses
`<project>.firebaseapp.com` in the continue URL and omits `linkDomain`: Firebase rejects `.web.app` and
`.firebaseapp.com` hosts as explicit `linkDomain` values. A custom Hosting host is passed as `linkDomain`.
Paste recovery rejects other hosts, credentials, fragments and non-HTTPS links. The email is remembered locally,
never placed in a continuation URL.

Private build values supply the Web OAuth client ID, Hosting link domain and privacy contact. Empty values disable
relay sign-in with a plain reason, without affecting the rest of the app. Debug-only source sets own Auth emulator
configuration, synthetic Google credentials and fake FCM tokens. Release builds have no emulator settings or fake
providers. Demo configurations are synthetic and stay outside the checkout; FCM auto-init remains disabled.

D54 starts with email-link sign-in only. If the Web client ID is empty, there is no Google button (not a disabled
button or an error), and consent omits the Google name/photo point. A configured Web client ID offers both methods;
the debug-only fake Google switch counts as configured. Missing Google configuration never disables email sign-in.
The flow is consent → the available sign-in method → phone check → on. Cancelling any unfinished step keeps relay off.
Only the explicit in-memory phone check accepts challenges before the persisted switch becomes on; closing or leaving
settings stops that receive authority. During recovery, only the matching possession challenge may pass that gate.
Both direct and encrypted notifications stay blocked during recovery; neither path falls back to plaintext.
A server-issued challenge deadline is compared to its stored receipt exactly,
not rejected merely because the phone clock lags the relay by a fraction of a second. Foreground maintenance checks
account status and handles terminal disable/deletion. Firebase token transport failures are not sign-outs.
A rejected account token gets one forced refresh and retry with the same operation ID, never a delete bearer.
A restart or upgrade retains the installation and routes. On foreground, an enabled phone marked
`relayRecoveryRequired` by an earlier release can resume after an authenticated active status with its retained
installation and token. It then runs ordinary token replacement and per-session registration. Never open Auth
for a default-off install, a deliberate opt-out, or to recreate missing keys. If recovery is still required,
a Problems notification (when permitted) and a persistent in-app warning lead to the relay control at the top
of This device → Notifications. A successful repair clears them. No backend credentials change.
Quota labels are fixed local words. Today's use shows only Your account today: N left and a local reset time;
network, whole-service and shorter-window budgets are behind More limits. Consent uses short everyday sentences;
retention/cleanup caveats live behind the settings row's Learn more instead of the turn-on screen. The API does not return configured maxima, so the app does not invent a total.

Private properties are `harness.relayGoogleClientId`, `harness.relayEmailLinkDomain` and
`harness.relayPrivacyContact`; their `HARNESS_RELAY_*` environment forms are documented in the Android README.
Debug-only properties are `harness.relayAuthEmulator`, `harness.relayFakeGoogle` and `harness.relayFakeFcm`.
The Auth emulator and both fake controls require the demo project. Release source sets have no emulator settings or
synthetic providers; APK DEX and merged-manifest checks assert that the hooks and debug build fields are absent.

Account sign-out removes this phone's receive keys and queues remote deletion before Firebase sign-out and Credential
Manager clearing. Turn off keeps the account. Account deletion requires recent authentication, explicit confirmation
and truthful pending/completed status; backend sign-in and project data are independent.

### Android relay plumbing (T96)

The emulator-first gate and remaining provider checks are tracked in [push relay acceptance](push-relay-acceptance.md).

D51: relay accounts and relay notifications are optional. The persisted Android relay switch defaults off,
including upgraded installs. Off keeps direct FCM registration and plaintext reception unchanged, without opening
relay storage, making relay requests or asking for an account. This task adds no UI or Firebase Auth dependency.
The APK pins `harness.pushRelayUrl` / `HARNESS_PUSH_RELAY_URL`; empty means unavailable. Only HTTPS is accepted,
except debug loopback/emulator-host HTTP. Messages and backends cannot choose a relay endpoint.

Relay state uses its own backup/transfer-excluded Keystore AES-256-GCM DataStore. Enrollment operations, staged
route secrets and ECDH keys, key confirmation, deletion retries, monotonic backend clock anchors, replay windows,
event dedupe and diagnostic counters survive process death. An unreadable record blocks delivery without erasing
ciphertext: the next read can recover after a transient Keystore error. Permanent key loss requires explicit
opt-in again, never plaintext fallback. `relayRecoveryRequired` blocks reception and direct registration after key
loss until a deliberate transport choice; ordinary off/default installs do not have that marker. Retiring keys and
their replay windows expire together within thirteen hours, including monotonic retirement across wall-clock changes;
a reboot makes retiring keys and old clock anchors unusable.

`RelayBackendAdapter` reuses the existing backend socket only when both `fcm-relay-v1` and `device-auth-v1` are present
and the hello contains an actual signed-in session. The durable order is relay create, `registerRelay`, identity/HMAC
verification and key storage, relay activate, then `confirmRelay`. Registration retries keep their original preferences,
capabilities and operation ID. Wrong identity/HMAC or `unknown_request` aborts and queues deletion, never direct fallback.
Every agreement uses fresh `syncRelay.serverTime`, not a potentially old registration receipt. Midpoint anchors retain
round-trip uncertainty; over-twenty-second round trips are untrusted, and admission conservatively includes uncertainty
inside the five-minute skew boundary. Lease/preference changes and repaired token generations use `syncRelay`; backend
removal/session sign-out and push off queue unregister without waiting for network. Explicit off/on reuses the same
enrolled installation instead of consuming extra phone slots. Direct-mode backends keep today's FCM registration.

The pure receive router authenticates and admits durably before the existing parser/presenter; local route mapping
supplies the backend routing key. Relay-selected sessions reject plaintext downgrade, including after local route
removal. Off/sign-out removes receive authority immediately and queues remote cleanup. Debug-only shell delivery uses
the same router; `checkReleaseRelaySeam` verifies that its component/action is absent from the merged release manifest.
`RelayAccount` supplies only a current ID token or not-signed-in; Android composition deliberately supplies the latter
until the next task adds Firebase Auth. No authentication dependency, account prompt or notification screen is added.

D53 credential hashes use the frozen library digest (lowercase hex), not raw-bearer SHA-256. Account/quota DTOs preserve
safe scopes, budget names, reset times, switch flags and pending deletion state. All fixed rate/disabled/recent-auth
errors are typed; unknown text is discarded. `RelayAccounts.delete` persists one operation and erases local receive
keys/routes/replay state before HTTP. A 202 retains Retry-After; 200 deleted or subsequent 410 account_deleted completes
local deletion per D53. Ordinary account_deleted failures also erase receive authority. Account-disabled stops new
relay mutations and reception while retaining sign-in and a typed state for the later UI. Nothing silently selects FCM.


### Backend encrypted relay transport (T95)

Android includes optional `relayRouteIds` in `notifications.config` for an opted-in, authenticated relay session.
Only this computer and session’s routes with local notification keys are reported; recovery reports an empty list.
An absent list is not evidence of loss. A missing selected route raises one `relay_recovery` in-app alert for
clients advertising `relay-recovery`. Matching keys, confirmation or session revocation resolve it. It is not a
push preference or a delivery receipt. Without a phone connection the backend cannot infer loss from FCM acceptance.

Exact RPC/storage shapes and Android ordering: [backend relay v1 contract](push-relay-backend-v1.md).

`AIKI_PUSH_RELAY_ENDPOINT` in the existing private server settings is the operator-approved relay v1 base URL
(ending in `/v1/`). HTTPS is required; HTTP is allowed only on loopback for isolated tests. No admin/account
credential is accepted. Requests use octet-stream JSON, no-store, a deadline and redirect rejection. Without this
setting no relay store is opened, files written or feature advertised; direct FCM and Web Push remain unchanged.
D51: relay accounts and relay push are optional. Nothing outside Android notification settings requests them.

`fcm-relay-v1` requires device sign-in support. Only authenticated sessions may register/confirm/sync relay routes,
including in optional mode. Identity is the backend's stable ID and authenticated session, never caller labels.
`notifications.registerRelay` persists an operation receipt and pending derived keys before replying with the backend
public key, transcript confirmation, backend/session IDs and server time. `notifications.confirmRelay` validates the
phone confirmation before activating. `notifications.syncRelay` updates preferences/lease or unregisters. Existing
unregister/test/device requests also work with the server-returned device ID. Configuration and device reads expose
only safe status. Sync replies provide a fresh server-time anchor after an old registration receipt. Terminal route
errors pause new sends until the phone repairs the relay and explicitly syncs `resume:true`; counter inconsistency
requires new keys instead. Neither path drains an old outbox. The phone activates its relay route before confirming the backend; a successor replaces, never
adds to, a session's active transport. An active relay selection suppresses old direct rows durably even across a
crash between files. Replacement removes old queued messages rather than replaying historical events.

Backend-owned mode-0600 `notifications/push-relay.json` contains pending/active routes, operation receipts, public
transcript material, purpose-separated derived keys, capabilities, counters, exact encrypted send outboxes and
delete-only outboxes. `push-relay-counters.json` is an independent high-water witness; counter disagreement fails
closed to new encryption and requires fresh keys. On a fresh installation, first registration atomically initializes
an empty mode-0600 `push-relay.json` before creating `push-relay-counters.json` so a kill at any point of initial setup
never leaves an orphaned witness that blocks startup, while real missing-state loss (`push-relay.json` absent with
`push-relay-counters.json` present) remains fail-closed. A coherent rollback of both files cannot be detected by local
storage alone; backup restoration must use fresh routes/keys. Neither file belongs in exports/support bundles.
Writes are serialized atomic private-file replacements following the existing stores; sequence allocation is durable
before encryption and exact envelope bytes are durable before sending. Retries never re-encrypt. Event IDs are
random and stable for a held event and its retries. Existing Notifier policy runs first; retries re-check session,
preferences, quiet hours and archive state. No relay failure falls back to direct FCM or plaintext.

Send retries start at five seconds, use exponential jitter capped at fifteen minutes, respect Retry-After and stop
at message/route expiry (at most twelve hours). A route holds at most 100 messages; the newest event is dropped at
capacity. Accepted events are removed durably. Terminal responses stop the message and retain safe delivery status;
acceptance is never described as delivery. Revoke/expiry/unregister cancels local sends immediately and atomically
replaces route secrets/keys with delete-only work before dropping direct notification rows. Delete retries survive
restart, do not require a live session, and erase the delete capability after 204 or absolute expiry plus 24 hours
(the relay's purge horizon). Wrong-secret 404 keeps retrying until that horizon. Receipts and revoked status expire
at absolute expiry plus 24 hours, or ten-minute pending expiry plus 24 hours for never-activated operations. A bounded
24-hour `cleanup_expired` diagnosis distinguishes expiry completion from confirmed deletion after secrets are erased.
Safe status distinguishes local revoke with cleanup pending from completed cleanup. Already handed-off pushes cannot
be recalled. A quiet clear is a separate encrypted message. Its optional `priority: "normal"` hint keeps the same
admission, budget, and retry rules, but the relay passes it to FCM at normal priority with a five-minute TTL.
Only ciphertext is sent in FCM data. The relay does not read the kind or clear targets. Omitting the hint preserves
the old high-priority send and receipt digest. A backend first checks the relay's static `/v1/capabilities` response
for `X-Kemiri-Relay-Quiet-Clears: 1`, without route credentials. The positive or negative answer is cached for a
minute. Unavailable or older relays get only the existing sends. A quiet refusal during a rollout neither overwrites
normal delivery status nor pauses the route; the HTTPS function and backend can be deployed in either order.

### Encrypted relay v1 library (T92)

Relay accounts and relay push are optional (D51): Kemiri works fully without either, and
nothing here is used unless the user turns relay notifications on. This is library code
only; neither the running server nor the Android app calls it yet.
`packages/protocol/src/push-relay.ts` and Android notifications' `relay` package freeze the
P-256/HKDF-SHA-256/AES-256-GCM format from the relay design. The single shared fixture is
`packages/protocol/test-vectors/push-relay-v1.json`; regenerate/check with
`bun scripts/generate-push-relay-vectors.ts [--check]`. Encoding details and integration API
requirements are in [the frozen v1 reference](push-relay-v1.md).

Envelope and plaintext wrapper JSON are compact, with the documented field order; binary
strings are canonical unpadded base64url. The authenticated payload is an opaque JSON object:
receivers preserve unknown fields/kinds and allow arbitrary JSON number/escape formatting.
The existing app payload parser, not the crypto wrapper, decides what can be displayed.
Plaintext is UTF-8 JSON followed by ASCII spaces to the next 256-byte boundary
(no extra bucket at an exact boundary), at most 2,048 bytes including padding. JSON ends
with `}`, so padding is unambiguous. Times are nonnegative safe-integer Unix milliseconds;
sequences are canonical unsigned 64-bit decimal strings. IDs are 16 bytes; salts/secrets
32 bytes. Credential hashes are SHA-256 of compact JSON `["aiki-push-v1","credential",bearer]`.
Identity strings are at most 128 UTF-8 bytes, routing fields/tag 128, title 256 and `at` 64.
Oversized previews lose complete Unicode code points until they fit; oversized other payload
fields produce an encrypted “Open the app” payload. Invalid/overlong optional routing is
removed, never truncated into a different ID; overlong backend-local routing becomes empty.
Backend/session identity itself cannot be truncated and raises a typed oversize error.

Encrypt once and durably store the returned envelope for retry; the production encrypt API
has no nonce argument. Test-only nonce injection lives outside the package entry point.
Receive code must supply trusted backend time (offset anchored to monotonic time), validate
local route/session identity, and durably persist admission state before display. Uncertain
clock state fails closed. Admission state is per backend/session, with a window per key and
cross-key event dedupe; storage, concurrency, key retirement and monotonic-time acquisition
belong to the later integration task, not this library. Keys must rotate before a restored
counter can repeat a sequence. A persistence failure must not display a notification.

### Firebase relay package (T93–T94, T101)

Before any real-project use, follow the [operator checklist](push-relay-operator-checklist.md):
private facts, operator-only setup, live acceptance and three-backend rollout/rollback. Nothing there authorizes deployment.
[relay/DEPLOY.md](../relay/DEPLOY.md) supplies the operator-only procedure, least-privilege IAM starting plan, private
Functions parameters, sole/shared database rules/indexes, alerts/provider shutdown, retention and rollback. Every real
permission, quota, ingress, provider and release-device result remains a live acceptance gate; the agent never logs in or deploys.

`relay/` is an isolated TypeScript/Bun package outside the root workspaces, with its own dependencies/lockfile,
Node 22 v2 HTTPS function, TTL/index configuration and strict local validators. All twelve collection IDs are `relay`-prefixed
(including accounts/installations/challenges/routes/attempts/counters/cleanup/revocations); no unprefixed application data
is touched. A deploy-time database ID defaults to `(default)` and can select a dedicated named database. Sole-use rules
are deny-all; shared databases retain their existing policy and merge exact guarded collection blocks. False denies
cannot override a broad allow. The local deploy-config generator preserves unrelated shared indexes and omits shared rules.
The config lists databases as an array, so Firebase CLI 14.22.0 needs `--only firestore` for a sole database and a
matching database selector alongside `firestore:indexes` for a shared index-only deploy (see DEPLOY.md for the `rules`
name collision). The managed Node.js buildpack uses Bun from `relay/bun.lock` and requires the Functions Framework
as a runtime dependency.
The relay implements verified-account phone enrollment/FCM possession challenges, generation-safe token replacement,
installation inventory/removal, pending/active routes with bounded capacity and leases, independent send/delete
capabilities and digest-reserved encrypted sends/status. The pure core injects Auth, Firestore, sender, clock,
randomness and App Check monitoring. Production wiring uses ADC; emulator flags cannot enable a production bypass.
A relay account and relay push are optional (D51): Kemiri works fully without either.

`relay/README.md` has the exact scrubbed `demo-` emulator recipe and API/storage contracts. Tests call the core
against Auth/Firestore emulators and smoke-test the actual Functions emulator over HTTP with loopback fake FCM.
A successful user/network-namespace run proves cached execution works without outbound networking. Relay tests
have explicit `.cases.ts` names so root tests/typecheck need neither relay dependencies nor Java.
The checks deploy nothing. A standalone `demo:stack` builds and runs loopback Auth/Firestore/Functions/fake FCM without
a test process, emits endpoint/PID JSON and private capture JSONL/polling, and stops on signals or a bounded deadline.
Per-port config/function/HOME isolation supports concurrent stacks; the default range stays 19371–19377.
T94 adds transactional route/account/IP/global budgets, kill/enrollment
switches, durable leased account disable/deletion, recent-auth account deletion and hourly Auth/expiry reconciliation.
All numeric ceilings are tunable in `relayControl/settings`; defaults match the pilot table. Missing settings or
boolean fields mean **disabled/closed**. Fresh deployment stays paused; tests/demo explicitly opt in, and the operator
seeds paused control before deploying a reachable function. Minute/hour windows are fixed
UTC-aligned counters: N per aligned window, at most 2N in an arbitrary rolling window (documented approximation).
A bounded coarse IP reservation precedes costly proof lookups and is refunded for new external sends; deletion remains
available with budgets exhausted. Source-IP buckets use a daily rotating HMAC key and expire logically at UTC midnight.
Global/IP daily use survives account deletion. Application logs contain no identities, bodies or IP addresses.

Operator actions are plain tested core functions behind one CLI: explicit `--emulator` re-execs scrubbed/demo/loopback;
operator-only `--project <id> --confirm-real-project` uses their ADC and refuses every emulator variable. Every command,
including status reads, needs `--yes`; a dry run initializes no SDK/ADC/network. Status exposes only switches, limits,
reserved capacity and today's global aggregates. Account/phone targets and provider errors are never echoed. Lost/disabled
account `delete` uses the same durable cascade including Auth deletion; `admin.ts` is an alias, not an alternate unsafe path.
There is no operator HTTP endpoint. Both exports share region/runtime-SA/database parameters; HTTP maximum instances
is parameterized (default two), while hourly repair remains bounded at one. Real IAM is not proven by the emulator.
Account markers block immediately, before Auth/cascade work; phase checkpoints and leases make outages retryable.
Deletion completion is returned only after relay/Auth erasure. D53 also treats 410 `account_deleted` after a delete
request as complete for the phone: routes, tokens, challenges, attempts and UID counters are erased before Auth is
deleted; reconciliation finishes any final account/cleanup/capacity markers. Reconciliation also scrubs expired rows,
orphan ownership and stale capacity maps.

D52 uses JSON bytes with `application/octet-stream`, leaving body caps/parsing
and fixed no-store responses inside our handler. Malformed non-protocol `application/json` still hits the upstream
framework's parser/logs; real clients never use that media type. Absent-route delete is indefinitely idempotent 204
with a well-formed delete bearer; no delete credential tombstones remain. Secret-free revocation markers only prevent
stale create retries from reviving authority. Transient sends retain retry times/Retry-After and the same digest;
accepted/token-invalid alone are terminal. A new challenge operation atomically replaces the old pending challenge.
Typed Firestore converters and concern-separated source/tests document each transaction guarantee. The emulator
meters 20 reads/10 writes for one accepted send, 31 reads/21 writes/1 delete for first enrollment, and 33 reads/13 writes/
9 deletes for deletion of a one-phone/one-route/one-attempt account; these supersede the design's 6+6 send estimate.
The trusted-IP adapter uses only the direct Google front end's appended X-Forwarded-For address; verify the actual
project's ingress suffix before enabling IP limits. README maps the in-scope design acceptance items to tests.
D53 aligns credential digests with frozen T92: SHA-256 of UTF-8 compact JSON
`["aiki-push-v1","credential",bearer]`, lowercase hex at route creation. The send envelope is the canonical serialized
JSON string, with 256-byte padded ciphertext plus its 16-byte tag (272–2,064 bytes). Relay checks read the shared
vectors only as test data: all 22 positive envelopes, both bearer/hash vectors and 21 applicable negatives agree.
They explicitly classify 39 key-dependent or non-relay cases; production imports no package code or fixtures.
The incoming T99 server change resolves D53's flat-error parser and overstrong physical-purge wording findings.
Integration cases use real Functions HTTP and isolated createSetup backends; explicit enabled control seeding, prefixed
storage and missing-control pause/deletion remain covered after T101. The [acceptance record](push-relay-acceptance.md)
now counts 76 locally proven / 27 needs-real-project / zero not-covered items. Auth sign-up/MAU/email-volume alerts and
provider shutdown are operator configuration/drills in DEPLOY.md/checklist, never relabeled as local provider proof.

### Existing notification transports

Web Push, behind one server-side `Notifier` that every event source calls: the activity watch (a reply, a failed
compaction), the worker reporter, the schedule runner, the deploy status, the login prompts and memory maintenance.
APNs/FCM would replace the transport, not the interface. Every outbound push HTTP request — Web Push (`fetchPush`,
`DEFAULT_PUSH_TIMEOUT_MS` 10 s), direct FCM OAuth token exchange and `messages:send` (`DEFAULT_FCM_TIMEOUT_MS` 10 s),
and the encrypted push relay — enforces a bounded deadline across both response headers and body reads so a stalled
endpoint cannot hang later pushes (clearing `#renewing` on token timeout) or block shutdown; `Notifier.stop()` aborts
all in-flight push requests across direct Web Push, FCM and the relay before `notifications.flush()` settles durable
state writes.
Web notification enablement explains a push-service `AbortError` with Brave’s “Use Google services for push messaging”
setting, restart and retry steps; the raw error remains a small secondary detail. Other errors are unchanged.

- **Android goes through FCM.** The Android app has no Web Push, so it registers its Firebase Cloud Messaging token
  with `notifications.registerFcm` (feature `fcm-push`) and the backend sends the same payload as FCM data through the
  HTTP v1 API (`packages/server/src/fcm.ts`). Kinds, quiet hours, mutes, the hold, dedupe and `lastDelivery` are the
  Web Push ones; only the last hop differs. The backend signs in with a service-account key of the app's Firebase
  project, `<data>/notifications/fcm-service-account.json` or `AIKI_FCM_KEY_FILE`, mode 0600, never committed;
  without it FCM is off (said once at start), FCM devices stay registered, and `notifications.config` answers
  `fcm: null` so the app can say why nothing arrives. Messages are data-only and high priority: the app draws the
  notification itself (channel per kind, tap opens the payload's route). If Android has already drawn that tag in
  the current foreground session, the same or an older update is posted silently to the shade on its usual channel.
  In-app delivery does not require Firebase or notification permission.

- **Independent VAPID keys and subscriptions per backend.** Web push needs no relay account. Per D51, a relay
  account is optional and only used for Android relay notifications. Each backend generates and persists its own pair at
  `<data>/notifications/vapid.json` (0600); malformed existing files fail rather than rotate. `AIKI_VAPID_KEY_FILE`
  and `AIKI_VAPID_SUBJECT` remain operator overrides. Only the public key reaches the authenticated app. A browser
  holds one subscription per service-worker registration: independent backends use push-only workers at
  `/push/<opaque-id>/`, served by `/push-worker.js`, separate from the root app-shell worker. They do not fetch,
  cache app resources or claim pages. Permission remains origin-wide and is requested from a user gesture.
  **Legacy exception:** backends matching an existing root subscription keep using it without re-subscribing or
  moving scopes. The operator's shared-key deploy is unchanged. Root is unsubscribed only after its last user is
  removed or explicitly disabled; no upgrade rotates keys. A changed backend key requires an explicit per-backend
  re-subscribe, never touching another backend's subscription. Backend removal removes its scoped registration;
  stale registrations are pruned and new scoped registrations are capped at 24. Browser-specific limits may be lower.
  On an explicit fresh enable, a same-key group may share a new root subscription too; distinct keys use their own scopes.
  Removing an unreachable legacy backend cannot remove its remote row while another backend still uses root: remove
  it while reachable, or revoke its device session there, to stop that backend’s remaining pushes.
  Both workers mark subscription changes as sync-needed, without opening anonymous sockets or storing auth tokens.
  A signed-in page repairs only the affected scope and backend rows; settings explain that reopening may be needed.
- **The backend decides, the device only stores.** Each backend keeps the devices registered with it (subscription,
  label, what the device calls that backend, preferences) and pushes its own events; nothing is synced between
  backends. A payload carries the device's name for that backend, so a deep link lands on the right one.
- **Reply notices are for owner chat.** General and area coordinators send a `reply` only if their answering run
  handled at least one app composer input. The activity watch checks for the durable owner-chat entry between
  the run start and its final answer, including steers placed after tools but not inputs still waiting for the
  next run. Unmarked history does not qualify. Board actions and answers, worker reports, check-ins, report
  nudges, peer messages and other harness inputs alone do not raise an event, so there is no push or in-app
  alert. Reply text and tags, the unread mark, and other notices such as `work_finished` are unchanged.

  With `answers` enabled, the end-of-run hook checks the same boundary and settles filing before sending a
  single `reply`. In an owner-started turn, a filed answer supplies `answerId` and the notice text in place of that
  turn's ordinary reply. Older clients use the unchanged coordinator and entry IDs to open chat. An ordinary reply
  still waits for `work_finished` when other work is running in General.
- **Only requests send review notices.** Part questions, warnings and Your steps use the top request's title
  and say “asked while building <part title>”. The push and in-app alert use the same event and link to the
  original part or question. Checking off a part does not wake its coordinator with a board edit notice. An
  owner close or reopen still does, and notices about newly unblocked work are unchanged.
- **Later uses alert settlement.** Postponing resolves matching open alerts and drops held pushes using the
  same path as answering. New ordinary questions, steps and review notices stay quiet while covered. Returned
  attention gets an inbox-only `later_back` alert with no sound and one low-priority push to opted-in devices,
  even in quiet hours. Project and backend mutes still apply to push. Warnings and failures that break through
  use their ordinary transport and priority.
- **No duplicate notifications.** Events carry a dedupe key (`reply:<project>:<entry>`, `deploy:<commit>:<attempt>`,
  `schedule:<project>:<schedule>:<due time>:<outcome>`, `compaction:<project>:<task>`, …) and the keys are persisted,
  so a restart that replays a watch, re-reads a deploy status or resumes a reporter notifies nothing twice. The
  activity file is the other half: the last reply it recorded is not a new reply.
- **Held while the app is open; dropped on interaction with the project on screen.** (Decision D20; replaces the old "a visible connection on a
  project silences that project" rule, which let an idle open tab silence pushes for good.) See "Holding while the app
  is open" below. Quiet hours, mutes, kinds and dedupe are unchanged and still apply.
- **Archived projects are silent.** An event of an archived project is dropped (see "Archiving projects").
- **Never in the caller's path.** A push is fire and forget: a failure is recorded as the device's `lastDelivery` and
  logged, a 404/410 subscription is dropped, and nothing a push service does reaches the code that produced the event.

### The in-app alert stream

The `in-app-alerts` feature uses the same sources and dedupe keys as push. After claiming the key and excluding archived
projects, the notifier records and publishes the alert before it checks push devices, kinds, mutes or quiet hours.
Test pushes do not enter the stream. Every kind has a server-assigned level: urgent, important, info or inbox.
Board warnings, subscription limit alerts, and both fast usage drain alerts are important. Questions and tool
approvals are urgent; so are disk and memory shortage alerts. The compaction and maintenance failure levels are info, but clients keep them in the inbox. Coordinator failures use the same transcript error that drives Needs you
and are enabled by default for push.

The stream reaches all ready connections on the backend that advertise the feature. Like project state it is not
limited to the projects a connection watches. With device auth on (including optional mode), alert text, history and
shown acknowledgements require a signed-in session; a backend with auth off permits its normal connections.
Each connection's last interaction is tracked at server receipt, even if no push was dropped. At most one visible
connection that interacted within 30 minutes gets `sound: true`. This selects a device, not a policy decision to play.

- **Live:** `notifications.alert { alert, sound }`. The alert extends the push payload with `seq`, `key`, `level` and
  `backendEpoch`. Board questions include the question ID and revision, choices, and warning and approval flags.
  Use the receiving client's configured backend key for links; the alert's backend key is the server identity.
- **Resolved:** `notifications.resolved { tags, seq, backendEpoch, at }` closes alerts on question settlement or
  replacement, leaving task review, clearing manual steps or closing their task, worker retry or forget,
  a thread or coordinator recovering, acknowledgement of a specific failure, closing a failed worker or job's task,
  and a successful deploy after a deploy problem in the same scope.
  A new alert under the same tag is still open. The same settlement clears accepted pushes on capable devices.
  Separately, a client that advertises `in-app-alerts` can send `notifications.interaction` with `readChat` on a
  backend that offers `notification-resolved-push`. Its project, coordinator and last read entry scope the replies
  being settled. Merely opening a watch or reporting a touch is not a chat read.
- **Catch-up:** `notifications.recent { after }` returns `{ backendEpoch, latestSeq, events }`, ordered by sequence and
  without sound. Alert entries have a resolved flag and resolution entries carry their tags. The separate
  `notifications/recent.json` retains at most 200 entries and seven days. Its epoch survives restart and changes
  when history is lost; on epoch change, fetch again from zero. Older releases ignore this file.
- **Shown:** `notifications.shown { keys }` acknowledges only pop-ups actually displayed. It marks matching held
  pushes in memory but does not release them by itself.

### In-app alert destinations

The web inbox and pop-ups share `alertHref`. Android banners intercept reports before converting to the
smaller push payload. Untargeted project deployment failures show the report with a project link. Computer
alerts open the receiving computer’s Storage (disk low), AI accounts (login), Overview (deployment), You and
memory (maintenance), or Advanced (summary failure), with a reason derived from the kind, not private text
in URLs. Scheduled tasks retain a highlighted schedule link when there’s no run transcript. Worker and
schedule targets take priority over a generic coordinator link. Subscription alerts select that computer
in Usage. On web, returned items open the board, question links use the board’s question resolver and manual
steps link to their section in the task.

### Web pop-ups and the local alert list

The web layout listens to every configured, authorized backend with `in-app-alerts`. It subscribes before reading
history and combines live and recent entries in epoch and sequence order. The browser shares each backend's cursor
between tabs. First connection and epoch resets fill the list without replaying history. On reconnect, up to three
unseen, unresolved, eligible alerts under two minutes old can pop up individually. A larger or older eligible
backlog gives one silent summary per backend instead. A hidden tab records new events but does not queue a pop-up.

The web policy defaults to `needs-me` (urgent and important). `everything` adds info, `urgent` keeps only urgent,
and `off` disables pop-ups. Inbox-level events, compaction failures and maintenance failures never pop up. An alert
for the coordinator chat or task on screen is suppressed within that backend and project, except while reading code. An alert from another
coordinator in the same project can pop up, but silently. The fourth eligible live alert from one project within
five seconds merges that burst into a count. A matching tag replaces the old card, and a resolution closes it.

Desktop shows up to three pop-ups above the composer, ordered urgent first and then newest. When a task dialog
is open, the stack lives inside it, above its reply area. Phone widths show one banner below the app bar with an
inline count to page through the rest. A sideways swipe dismisses it, and a tap opens the linked screen. Queued and hidden cards do not age, and hover or focus pauses visible time. Info lasts
six seconds and important lasts ten. Urgent alerts and warnings fold into the overflow after ten visible minutes.
Alt+N focuses the newest displayed alert. Esc dismisses the focused alert and restores focus.

Opening uses the existing push routes. Short, non-warning and non-approval questions support two taps on one
choice, with the revision sent on confirmation. A stale revision keeps Open and shows “This question changed”.
Only displayed cards acknowledge `notifications.shown`. Tabs share shown, read and dismiss marks over
`BroadcastChannel` or storage events. The browser retains alert rows and their read/done state for seven days,
including events that never pop up. Notification cards can mute their project or backend for one hour or turn off sounds.

### Web sounds and quiet controls

Settings → Notifications starts with In the app. Pop-ups, sounds, volume, text privacy, Do not disturb, attention
indicators and device mutes share settings across browser tabs. The browser opens its audio context only after a
trusted activation. It synthesizes a rising two-note urgent chime or one softer low note, with volume at 40% by
default. Only urgent sounds are enabled by default. Test plays the urgent chime at the selected volume on request.

Only a displayed, unresolved alert with live sound permission can play, and not if its screen or device policy
suppresses it. A grouped card uses the permitted live member's own level. History does not carry sound permission,
so reconnect summaries are silent. The browser shares the eight-second sound interval and each project's two-minute
soft-note interval across its tabs. Quiet hours leave eligible pop-ups visible but silence all in-app sounds. The
shared push setting still controls whether failures can push during that window.

Do not disturb is available from the inbox and Settings. It suppresses pop-ups and sounds without changing the
inbox, Needs you or badges. The bell shows a moon while paused. The first option is one hour, followed by tomorrow
at 08:00 local time or until turned off. Device mutes can last one hour, eight hours or until turned back on. They
are applied locally before push registration and active deadlines disappear without a reload.

### Web inbox and attention indicators

The sidebar and phone app bar have an Inbox bell with the count of unread items. The inbox is history, separate
from the live Needs you list. It keeps the newest wording per backend and tag, merges backends newest first,
and groups rows by local calendar day. Needs me filters to open urgent and important rows, Failures uses the
shared failure kinds, and Finished shows completed work, threads and schedules. Opening an item marks it read
and uses its push route. Mark all read and individual read marks sync across tabs of one browser. A settled item
shows Done without changing its read mark. With `request-attention`, worker reports within each day fold under
their request, scoped by project and backend. The inbox reads that project's board on open, including archived
parts, and preserves each report's read mark and original link. Unmatched reports and older backends keep their
individual rows. Desktop overflow, burst and catch-up summaries open the inbox.

The tab title prefix, number drawn in the favicon and installed-app badge use exactly the sidebar's Needs you
total across all backends, including muted projects. Looking never clears this count; Later items are excluded
until they return. A tab without local Needs you items uses an outlined badge when the count is elsewhere.
Failures in attention summaries or unresolved failure/urgent inbox rows turn the badge red (or show `!` without
a count). The face slumps only for a problem in the tab's project; overview tabs show the global problem face.
The still working arc comes from the open project's coordinator, workers or background jobs. The selected
backend's lost connection (all backends unavailable for overview tabs) shows the grey mark instead.

Unseen news is independent of Needs you. Latest unread, unresolved inbox alerts except quiet inbox-only updates
raise an indigo dot and a title bullet; Later returns are an exception. The dot clears only when a document is
visible and focused, including live arrivals while looking. This acknowledges the tab indicator without marking
inbox rows read. A browser-local seen map of backend/epoch/sequence IDs is shared by storage events between
same-origin tabs and merged on write. Expired marks are discarded when reading or writing storage, using the
same retention period as inbox alerts. The map is never sent to a backend. Muted arrivals are acknowledged silently and neither raise a dot nor show a working arc.

The generated SVG favicon is encoded as a data URL only when its resolved visual state changes. It follows the
precedence above, with no timer or animation. The title bullet still signals news when a higher-priority icon is
shown. With zero Needs you, `navigator.setAppBadge()` without a number signals news where supported. The default-on
`tabTitleAndIconCount` preference lives with the web alert settings and turns off all three indicators.

The root and scoped push workers still post the OS notification. When a same-origin app window is visible, they
post it silently without a replacement buzz, even for failures. With no visible app window, delivery is unchanged.

### Timed mutes on one device

More in the web chat header offers a project mute for one hour, eight hours or until manually unmuted.
Only an active mute shows a slashed bell in the bar. More shows the end time, if any, and Unmute.
The card menu, Notifications settings and Project settings → General use the same device preferences.
The General toggle reads both timed and legacy indefinite mutes and can clear either.

Decision D4 covers pop-ups, sound and OS push on one device. The app stores mutes locally with its existing device
notification settings, indexed by backend key, including when push is off or permission is denied. Clients check
expiry before pop-ups or sound, and do not request a push subscription just to save a mute. The live alert stream and
history are unchanged; a muted client ignores its `sound` selection and never acknowledges a pop-up it did not show.

For a registered push device, send the same backend's mutes with its full `NotificationPreferences` in
`notifications.register`, `notifications.registerFcm` or `notifications.syncRelay`. Existing `mutedProjects: string[]`
remains the canonical indefinite project form. Optional `projectMutes: { projectId, until? }[]` adds project expiry;
optional `backendMute: { until? }` covers every alert kind on that backend, including backend-wide events. `until` is
an absolute Unix time in milliseconds; omitted inside an entry means until turned back on. Omit the entry from a
full preference update to clear it. The backend normalizes both forms and ignores malformed or expired deadlines.
Devices and relay state retain their version and required fields. Old backends ignore the new fields; use the
`notification-timed-mutes` capability to tell whether OS push can honor them. Never send a timed project mute as a
legacy indefinite mute. An explicit test push still bypasses preferences.

### Holding while the app is open

With the app open, system notifications wait 15 s. Interaction cancels a push only if it repeats the visible project
or a pop-up the app already showed.

- **"Open"** is a visible connection: a web tab with `visibilityState === "visible"`, or the Android app in the foreground,
  on any device, showing any project. Each connection reports `notifications.presence { deviceId, visible, projectId }`
  on connect and when visibility or route changes. Only the backend that owns the project gets its ID; other backends
  get null, as does every backend outside a project. The server keeps one entry per socket and forgets it when the socket
  closes. A connection that never reported is not known to be open.
- **Hold.** When an event happens and at least one connection is visible, the `Notifier` does not push: it keeps the event
  for `NOTIFICATION_HOLD_MS` (15 s, `packages/protocol/src/notifications.ts`; tests override it with the server option
  `notifications.holdMs` and a fake timer `notifications.schedule`) and pushes it when the time is up. No visible
  connection means no hold: the push goes out at once, as before. Each event times from its own moment; the payload's `at`
  is the event's time, not the push's.
- **Drop.** Interaction drops held events for the project visible on that connection or whose key any connection
  marked shown. Other events, including backend-wide events, keep their original timer. Dropped events already
  claimed their dedupe key, so a restart or watch replay does not send them. An event that happens after the
  interaction is held anew.
- **Hold ends, then filter.** Kinds, mutes and quiet hours are read when the push is sent. A mute set during the hold
  applies. A mute that is due to expire by the end of a hold does not keep that event from being held. When the hold
  ends, only mutes still active can block the push. Expired entries are pruned on ordinary reads, sends or relay
  maintenance without separate timers. An event no push device would receive is not held at all, but it can still
  appear in the live stream. Archived projects are dropped before the hold, and test pushes are never held.
- **The page going hidden, or the socket closing, during the hold changes nothing**: the event is still pushed at 15 s
  unless an interaction already dropped it. (Someone who closes the tab and walks away still needs the push.)
- **Where it lives: in the `Notifier`, per backend.** Every event source already calls one `Notifier`, so a hold in front
  of it would have to be in every caller; inside it the key claim, the filters and the held list sit next to each other.
  Backends do not talk to each other (each pushes its own events and keeps its own devices), so **interaction has to
  reach every backend**: the clients report it to every backend they are connected to, not only the one on screen. The web
  app connects to every backend it knows, and so does the Android app (`HarnessRepository` opens a client per backend,
  `NotificationCenter.watch` runs on each). A backend that is unreachable at that moment cannot hear it; it holds and
  pushes at 15 s, which is the safe side.
- **Protocol** (feature `notification-hold`): `notifications.interaction { deviceId, onScreenProjectId? }` -> `{ dropped }`.
  Clients include a per-backend screen snapshot with each report: the visible project's ID, or null for no visible
  project here. This avoids acting on an old route if interaction reaches the server before a presence update. An
  omitted snapshot uses the same socket's last presence, if visible. A snapshot does not update stored presence.
  Clients send only to a backend whose hello lists the feature, and only after interaction. Throttled by the client
  (`INTERACTION_REPORT_INTERVAL_MS`, 5 s): the first interaction goes out at once, interaction inside the next 5 s becomes
  one trailing message at its end, so continuous use costs one small message per backend every 5 s and idleness costs
  nothing. The reporting delay (at most 5 s) is well inside the 15 s hold. The server counts the time it receives the
  message; it needs no timestamp from the client. A `lastInteractionAt` on the presence message was not chosen: presence
  is deduplicated and sent on changes, so it would need a second, throttled path anyway.
- **What counts as interaction** (web `apps/web/src/lib/interaction.ts`, Android `MainActivity` + the composer): a pointer
  press, a key, a touch start or move, the wheel, and typing in the composer (`input`; on Android the field's
  `onValueChange`, because soft-keyboard text never reaches `dispatchKeyEvent`). A mouse move alone does not count: a
  mouse nudged on a desk, or resting while someone reads, says nothing about the user. A `scroll` event does not count
  either: the transcript scrolls itself while a reply streams, which would drop the very notification of that reply;
  user scrolling shows up as wheel, touch move or key presses. Synthetic events (`isTrusted` false) are ignored.
- **Old clients and old backends.** A client that reports presence but never interaction (an app from before this) is an
  open app nobody touches: its backend holds and pushes at 15 s. A backend without the feature gets no interaction
  messages and applies its own old rule (a visible connection on a project silences it); the apps no longer drop a push
  on the device because the project is on screen, so a hold that ran out is always drawn. The web now reports presence
  from a browser that has no push subscription too: a tab you are using counts as open even though it is not a
  notification device. Web tabs still running older code can report the route's project to every backend until they
  reload. Those tabs cannot provide the per-backend screen snapshot either.
- **Restarts: held events are persisted and carried on.** Each held event is written to `state.json` (`held`: the event,
  its time and when the hold ends) and removed when pushed or dropped. At start `Notifier.restore()` re-arms them: an
  event whose time ran out while the server was down is pushed at once; the others wait the rest of their time. This
  beats pushing everything at restart, because a deploy restarts the backend while someone is probably watching the app:
  the clients reconnect within seconds and can still drop the events with an interaction. Interaction during the downtime
  is lost (the clients cannot reach the backend), so an event can still be pushed that the user saw; that is the cost of
  not losing events. A graceful stop cancels the timers and leaves the entries in the file.
- **Tests:** `packages/server/test/notification-hold.test.ts` (fake clock: no connection pushes at once; visible, no
  interaction pushes at 15 s; interaction drops the visible project's event for every device and keeps the key; events
  outside that project still push; hidden or closed during the hold still pushes; filters; restart cases),
  `notifications.test.ts` (socket scope over the wire), `push-relay-transport.test.ts` (snapshot overrides stale
  presence), `in-app-alerts.test.ts` (live fanout, sound target, shown holds, history and resolutions),
  `apps/web/test/interaction.test.ts`, and Android `InteractionReporterTest` and `NotificationsTest`.

### Android system notification cards

Direct FCM and the encrypted relay share the Android presenter. The app creates six Android channels on first launch or
upgrade. Per-kind switches in the app are unchanged. The upgrade replaces these 21 `kind-*` channels once:

| Android channel | Default attention | Legacy kinds |
| --- | --- | --- |
| Needs you | Heads-up and sound | `board_question`, `login_prompt`, `task_review`, `task_steps`, `test` |
| Problems | Heads-up and sound | `worker_failed`, `schedule_problem`, `deploy_problem`, `compaction_failed`, `thread_failed`, `coordinator_failed`, `disk_low`, `memory_shortage` |
| Replies | Sound | `reply` |
| Finished work | Sound | `work_finished`, `thread_finished` |
| Subscription limits | Sound | `usage_limit_reached`, `usage_drain_warning`, `usage_drain_paused` |
| Quiet updates | Silent | `schedule_done`, `worker_report`, `maintenance_failed` |

An explicitly set importance (including blocked) or sound follows the new channel only if all its existing source
channels explicitly agree on that setting. Conflicting settings and other OS overrides cannot be carried across.
Quiet updates never alert in the shade, even if their channel's importance was carried over. A failed nightly memory
run is also inbox-only in the app.

Push extensions are optional. They name the project, coordinator and computer, and can carry a plain-text preview with
paragraph breaks, task title and revision, alert level, event key, question ID and wording revision, and a known expiry.
Older clients still read `title`, `body` and the original routing fields. The server sends exact choices only for an
ordinary question with one to three distinct short labels. The recommended choice comes first but is never selected.
Warnings and tool or run approvals never carry quick choices. The relay trims display previews at Unicode boundaries
before 2,048-byte plaintext padding. The encrypted FCM data, including its JSON wrapper, stays within 3,584 bytes.

Replies and ordinary questions use Android MessagingStyle. A long-lived dynamic shortcut and a locally drawn chat mark
identify each computer, project and coordinator chat, independently of its labels. A reply update adds to the history
of the active reply card; a revised question replaces its wording. The types keep their separate attention channels.
Other cards use BigText, kind badges and a silent summary scoped to the computer and project. On a review, the server
adds only the first eligible Results proof's versioned artifact ID, falling back to the first eligible task attachment.
Android requests a signed artifact URL on that paired backend's socket (with a short-lived socket when the app is
closed), and reads only that exact same-origin artifact with redirects off. There is no image or URL in the push.
A 1.8-second attempt, 2 MiB transfer limit and downsample to at most 640 pixels keep the preview optional and small.
Decoded copies are cached only in RAM, scoped by backend, paired session, project and artifact version. An expanded
card with a picture uses BigPicture; unavailable proofs or hidden message text keep the text-only card. The redacted
lock-screen version is always text-only. The lock screen follows
Android's privacy setting: the public version is a fixed kind label, with no message, names, or badge. Turning off Show
message text clears detailed cards and their chat shortcuts and redacts any pending action. A question uses the full
conversation title as its sender so Android can omit the redundant name next to the collapsed text.

Ordinary questions offer their short choices and a native Reply field; larger questions offer Reply and Open. Android
shows at most three native action slots. If Later is offered, one short choice gets a direct button and the remaining
choices stay in Reply. Without Later, two choices get direct buttons. Warnings can offer Later and Open without Reply.
Tool and run approvals open the app only. Chat replies offer Reply and Mark read. When message text is off, the app
omits these quick actions.

Every shade button requests device authentication, and the non-exported receiver checks that the phone is unlocked
before it trusts an action from the exact active card. A device-private record and a JobScheduler fallback keep the
five-second Undo window across process death. The in-process timer and the job claim the same record, so they cannot
both deliver it. Nothing is sent when the action is undone, or when the phone is locked before delivery. A reboot or a
job delayed by more than two minutes does not send old work later. The card says what happened and offers an explicit
retry when safe. Android may close the shade on authenticated button taps; Undo remains on the status card. It reports a missing acknowledgement as unconfirmed rather than claiming nothing was sent.

The optional `laterAllowed` push field comes with the question or task revision. The phone checks that the exact card
is still active before staging Later and clearing it. After Undo's window, it reads the live board on the same signed-in
socket, checks the notice revision and need, then writes `board.later.set` with the live root request or taskless
question revision. The phone checks that it is unlocked again before the write. A missing acknowledgement is not
retryable from the shade because another write could extend a postponement. Normal alert settlement clears other cards.

The pending record binds the tap to the phone's paired backend and device session without retaining tokens. Replies and
answers go through that signed-in socket, never through Firebase or the relay. Answers use the existing board answer
request with the question's original revision and recheck that the live question is not a warning or approval. Replies
use the existing chat send request; an explicit retry reuses its request ID. Mark read updates the matching local read
mark or filed answer. A paired phone also reports the last read chat entry on a capable backend. Success clears the
status card. A changed or already settled question shows a refusal and Open.

Taps go to the chat, task or question where possible. Computer events open AI accounts, computer Overview or You and
memory as appropriate. Subscription limits open Usage scoped to the computer. Opening the matching chat or task, opening
an individual question to read, and answering a question all clear the corresponding posted card. A connected app also
uses the existing live and replayed resolution events to remove older matching cards, not later follow-ups that reuse the
same tag. A finished-work card expires one day after the event. Login prompt and subscription cards use the supplied
idle deadline or reset, when known, instead of parsing display text. Android formats the reached-limit reset locally.

For a known provider account and reset, backends sharing the same VAPID key send a keyed window identity, not the
account label. Android updates one card silently as more computers report the same limit, and receipts live until the
reset so a dismissed card does not return. Unknown accounts and local drain interventions stay separate.

**Android launcher badge (T551).** Needs you and Problems cards carry the last
known cross-backend Needs you total in Android's `Notification.number` via
`setNumber`. Capable launchers may show that number; Pixel uses a dot. The
normal private card's subtext displays the count when message details are on.
Channels, badge settings, notification permission and public lock-screen
versions are unchanged. The count comes from project attention summaries (the
web sidebar's categories), not from the number of delivered cards. Archived
projects and quiet waiting/working states contribute nothing. The app caches
one count per configured backend, updates it from the live project catalogue,
and silently updates existing cards. With no connected catalogue, a newer
count snapshot from an opted-in push or quiet clear updates that cache without
opening sockets. The `notification-needs-you-badge` feature gates the optional
`needsYouBadge` registration preference and `needsYouTotal` / `needsYouAt`
push fields; older clients and backends continue to use their existing cards.
A never-seen backend has no known count. A disconnected backend's count can
only be as fresh as its last received snapshot. At zero, counted board and
failure cards for that backend and their empty summaries are removed; unrelated
login/test, device and infrastructure problems are still legitimate notices.
Android's launcher owns badge display and may aggregate numbers differently.

Android opts in to `quietResolutions` on capable backends. The backend keeps only accepted card identities per device
for seven days, and batches settled identities once per second in short-lived `resolved` pushes. A batch lists up to
16 targets with a combined 1,250-byte target budget. Targets carry the original tag, timestamp and event key, not the
message. Android consumes the push before any display logic, cancels exact cards and empty summaries, and keeps brief
local receipts so a late original cannot reappear. An exact limit reset can also clear a verified merged window across
computers. A shared card stays until reset if one computer resumes early, since the other computers may still be paused.

Web Push supports the same opt-in payload with low urgency and no collapse topic. The bundled web app does not opt in
because browsers may substitute a generic notification when a background push shows nothing. An open tab closes
matching browser notifications on live or replayed resolutions. The worker can also consume exact clear messages
without calling `showNotification` if a compatible subscription receives one.

### Android in-app alerts

`NotificationCenter` watches `in-app-alerts` on each connected backend. It reads `notifications.recent` on reconnect and
persists an epoch and cursor per configured backend. A new epoch or first connection only starts the cursor. Up to
three recent unresolved, eligible alerts replay as banners; a larger or older backlog is grouped into one summary.
Replay has no sound grant. Live updates replace by tag; resolution removes the affected alerts. Android reads
all bounded recent history to repair OS cards independently of the banner cursor. Resolved alert identities
and live tag resolutions share the push lock and exact durable receipts with quiet clear pushes. A same-time
replacement with a different event key survives an older resolution. Four pending alerts
from a project within five seconds group into one banner. `notifications.shown` acknowledges the keys only after the
banner reaches the focused foreground window. A later interaction can then retire the held push.

A banner sits just below the status bar and only the banner actually displayed spends its visible time. It is quiet
for another coordinator in the project already on screen, and suppressed for the exact chat or open task. Urgent
alerts and warnings fold away after ten minutes; important and info cards last ten and six seconds. Dismissal does
not settle the item. Grouped cards and the count chip lead to the existing Needs you panel. A short ordinary question
can be answered in two taps, guarded by its board revision. Warnings and approvals open the existing route instead.

Settings → Notifications → In the app is device-wide, independent of push enablement. Pop-ups default to Things that
need me, sounds to Only urgent, and message text is shown. Do not disturb pauses both locally; tomorrow morning ends
at 08:00 local time. Notification-volume chimes require the server's live sound grant and obey quiet hours, the
system interruption filter, an eight-second device limit, and a two-minute soft-tone limit per project. When the
ringer is not normal, only an urgent alert may request a short vibration. `InAppAlertsTest` runs the same popup,
sound eligibility and burst cases as the web policy test.

The banner's notification actions can mute its project or computer for one hour or turn off sounds. Notifications →
In the app → Muted is the device's one list for project and computer mutes. Settings can set either target for one
hour, eight hours or until manually unmuted. The list and project mute indicator update at expiry. Mutes apply to
Android banners and chimes without push permission. On a registered device, the same preferences flow carries
absolute end times to supporting backends over direct FCM or relay; the backend checks them at delivery. Indefinite
project mutes still use `mutedProjects`, and Android omits new mute fields on backends without `notification-timed-mutes`.

## Stack

- Web: SvelteKit in SPA mode (`adapter-static`, `ssr = false`), built
  with Vite and served by Caddy, separately from every backend. Bun
  (`Bun.serve`) on a backend serves the WebSocket and runs the Harness;
  it serves no web app. The browser applies the server's Chord ops with
  `@earendil-works/chord/delta`.

- TypeScript on Bun. No Nix flake for now.
- `@earendil-works/pi-durable` is pinned to 1.10.0. Its Bun patch preserves the provider admission handshake for
  both generation and compaction: a pre-send or provider-limit wait in the checkpoint survives restart without
  treating the wait as an interrupted provider attempt. Upstream now writes at most one incremental `pi.system`
  entry per preparation, with changed sections and tools only. Existing sections and unchanged tools keep their
  relative order. Fresh and compacted baselines use registry order. The patch also retains
  `KEMIRI_DEFER_TOOL_DESCRIPTION_CHANGES=1`, which defers description-only edits until the next baseline. New
  tools, removals and schema changes still apply immediately.
- Bun 1.4.2 on the host provides `node:sqlite`, so the Node SQLite
  storage may work as is. Not verified yet.

## Goal

- Replace pi eventually.

Code chips (`code-chips`) attach up to eight explicit source anchors to chat drafts and submitted messages.
A whole-file anchor contains no text; a range may carry at most 100 lines and 4,000 characters of exact quote.
The server checks path and range syntax, pins the formatted code context before the message, and retains the anchors
in the owner-chat entry data. No file is read and no tool permissions change when a chip is sent.

The web composer shows one removable automatic reference to the file currently being viewed, separate from
selected code ranges in the synced draft. The automatic reference follows file navigation, is included only on
message admission, and never displaces a selected chip. Older unqualified whole-file draft references are discarded
on restore; explicitly taking back a queued message preserves its original file references. Ask (Alt+A) keeps
Files or Changes open and focuses the composer; Explain hunk prepares the before and after ranges and a preset question.
Reply citations use the preceding chat message’s source and route to the selected diff side with `diffPath`, `diffLine`,
and `diffSide`. Sensitive or hidden names do not get automatic references; selected text requires confirmation.

Android uses the generated code anchors in its shared draft and pending admission record. Tapping a line opens
Ask, Comment and Copy link. Explain hunk prepares both sides of the hunk in the code chat sheet. Reply links
restore the question’s checkout or diff source, with inclusive side-specific highlights. Sent chips can be expanded
to see the source and exact text. Pull request questions use the private reader by default, with an explicit switch to the coordinator.

Desktop text selections in Files and either selectable diff editor side open a single Ask, Comment and Copy link
menu attached to that selection. Alt+A still asks from the keyboard. The menu preserves the selected range and
its side, and closes on actions, Escape or outside interaction. Standalone commit citations on Android retain
the origin chat and never attach their synthetic Git hash as a board task.
Explicit task comparisons carry their exact before/after version pair or a single commit hash in their anchors.
Citations restore that task part and comparison using `diffBefore`/`diffAfter` or `diffCommit`, and use the
existing version-scoped readers. A multi-commit combined/replayed task summary still identifies the task and
file hashes, not a pinned replay plan. Reconstructing such a snapshot needs a separate replay-selection contract.

CodeMirror selections use explicit light and dark backgrounds with a focused selector that overrides the
editor’s built-in light default. Syntax tokens meet 4.5:1 against the selection surface, and selected changed
lines use a high-contrast foreground because diff tints layer over that surface. The selection menu anchors
to the full visible range (including wrapped lines), preferring room inside the code viewport and placing
it above or below the range without covering selected text.

### Startup crash recovery

When a server process is killed mid-turn, `Harness.open()` converts surviving `running` tasks to `pending` and
increments their `restarts` counter while `waiting` generation tasks keep waiting on their tool children.
`StartupRecovery` (`packages/server/src/startup-recovery.ts`) runs a fast pre-resume pass before `open()`
returns and defers `harness.resume()` to the next macrotask so `conversation.watch` and `conversation.submit`
answer immediately with stored state and stream updates as recovery lands:

- **Restart cap and bounded replay timeout**: Replayed `pi.generation` and `pi.tool` task groups from a killed
  turn (excluding generations intentionally parked on the provider admission handshake) are capped at
  `restartCap` restarts (default `3`) and bounded by a quiet limit `timeoutMs` (default `300_000` ms, or
  `KEMIRI_STARTUP_REPLAY_TIMEOUT_MS`). Groups already at or
  past the cap are marked `abortRequested` before `harness.resume()` (raising pi-durable's `restartLimit`
  above any pre-existing count so abort handlers run cleanly instead of faulting). Groups below the cap run
  under the quiet limit: any stored progress by the group's tasks, or a new entry in its conversation, starts
  the limit again, so a slow replayed answer is not cut off at a fixed wall-clock time. A group that stores
  nothing for the whole limit is aborted cleanly. Once an aborted turn
  settles, recovery appends a display-only `kemiri.recovery-note` transcript entry (`"This step was
  interrupted by a restart and was stopped"`), sets `pi.live.runFailure.detail`, clears stale `work.json`
  state if idle, and kicks any queued `pi.inbox` inputs with a `continue` submission.
- **Orphaned placed submissions and stale busy markers**: Before watches attach, startup recovery settles any
  `submissions` row stuck in `placed` whose turn is no longer live (and clears any `pi.live.run` pointing at a
  non-live task). `WorkFinishedWatch.clearStale()` clears a persisted `busySince` in `work.json` when startup
  finds no live work or aborts a killed turn, without sending a spurious `work_finished` notification.
- **Side-effecting tool replay modes and lock ordering**: Tools with external or stateful side effects
  (`memory_write`, `memory_archive`, `worker_spawn`, `worker_send`, `schedule_save`, `coordinator_start`,
  `thread_start`, `thread_archive`, `thread_send`, `app_publish`, `app_unpublish`, `app_start`, `app_stop`)
  declare `replay: "unsafe"`. Read-only tools and explicitly receipt/idempotency-backed tools
  (`artifact_save`, `thread_finish`, `project_turn`) remain `replay: "safe"`. To prevent AB-BA lock inversion
  between `MemoryScopeStore.#queue` and pi-durable's session commit line, `MemoryScopeStore` dispatches
  `onCommit` callbacks after releasing its scope queue and `WorkerService` reads `worker-brief` before
  entering durable commits.
### Android socket buffering and reconnect re-attachment

- **Bounded non-blocking socket reader (`data/HarnessClient.kt`)**: `incoming` is a bounded channel
  (default 1024 frames) rather than `Channel.UNLIMITED`. If incoming traffic overflows the channel before the
  reader drains it, `HarnessClient` faults the active socket (`1008`, `incoming_overflow`), fails pending
  requests, and reconnects instead of growing memory without limit or silently dropping wire frames.
  `mutableEvents` uses `extraBufferCapacity = 256` with `BufferOverflow.DROP_OLDEST` and the reader emits with
  non-suspending `tryEmit`, so no slow or stalled `client.events` collector can block RPC replies, binary
  terminal frames, or healthy sibling collectors. Event collectors that trigger RPC refreshes (`McpSession`,
  `ProjectAppsFeed`, `DevicePairing`, `DevicesPage`, `MarketplaceSettings`) signal a conflated refresh channel
  instead of awaiting `client.request(...)` inline inside `client.events.collect`.
- **Direct per-watch delivery (`data/HarnessClient.kt`, `data/ConversationWatch.kt`)**: `HarnessClient`
  registers a per-watch `WatchSink` when `conversation.watch` replies (before waking the caller, mirroring
  `terminal.open`) and routes `conversation.view` and `conversation.watchEnded` directly into that watch's
  bounded channel (default 256 events) while still publishing on `client.events`. If a watch falls behind its
  own bounded buffer, `WatchSink` closes the channel with an overflow fault so `ConversationWatch` re-attaches
  cleanly from its last entry ID instead of silently dropping Chord ops.
- **Generation-aware reconnect re-attachment**: Because `client.state` is a conflated `StateFlow`, a fast
  network handoff (`Ready(gen=N) -> Reconnecting -> Ready(gen=N+1)`) can skip the intermediate non-ready state.
  `ConversationWatch` tracks the socket `generation` it attached to and resets any stale watch state whenever
  `Ready` arrives with a new generation. `ProjectAppsFeed`, `ServerStatusStore`, `NotificationCenter`,
  `RefLinks`, `BackendSession`, and settings/chat/artifact `LaunchedEffect` readers key on `connection.generation`
  alongside readiness so every watch, presence registration, and live feed re-syncs after any reconnect.

### Closed client and watch lifecycle

In `packages/client`, closing a `HarnessClient` (via `close()`, a fatal handshake/auth rejection, or exhausted reconnect
attempts) puts the client into `closed`, and `request()`, `whenReady()`, and `openTerminal()` never silently call
`connect()` to reopen a closed client — they reject with `ClientError("closed")` (or stay idle) until the caller
explicitly calls `connect()`. Closing also invalidates a pending hello token lookup: pairing can immediately reconnect
with the new credentials without a late result or rejection opening or closing another socket.
`ConversationWatch` cancels any pending retry timer and pauses without retrying when the
client enters `closed` (still reattaching if the caller later explicitly calls `connect()`), and treats `unknown_project`,
`unknown_worker`, `unknown_thread`, `bad_request`, `unsupported_protocol`, `unknown_model`, `unknown_provider`,
`auth_required`, `auth_invalid`, `auth_expired`, `auth_revoked`, and `permission_denied` as permanent errors that move
the watch to `ended` and stop retrying. On Android, `core/Retry.kt` (`isPermanentWatchError`) matches that permanent
error set, and `data/ConversationWatch.kt` cancels pending retry jobs (and avoids scheduling new ones) whenever the
client leaves `Ready`.

### Lock isolation and watch cleanup

- **Leaf MCP state lock and non-blocking prompt rendering (`packages/server/src/mcp.ts`, `packages/server/src/codemode.ts`)**:
  `McpService.#mutate` accepts only synchronous state updates, making `#chain` a leaf lock over in-memory state,
  `mcp/servers.json` persistence, and registry publication. It never awaits per-project board calls
  (`board.request`, `board.answer`, `board.withdraw`, `thread`), credential writes, or transport I/O. Approval
  expiries mark receipts expired inside `#mutate`, then deliver board withdrawals per project concurrently outside
  `#chain` (deduplicated per project/question) and remove withdrawn receipts per project as withdrawals finish,
  keeping unconsumed tombstones only for closed or failing projects. `mcp.list()` triggers approval pruning without
  blocking on slow project boards, and tool execution prunes only its own project. Prompt rendering (`mcp_servers`)
  kicks off lazy command-server refreshes in the background instead of awaiting `refresh()` inline, so a hung stdio
  server never stalls turns or `conversation.context`; `codemode` awaits lazy command-server startup (with abort
  support and live MCP role-extension refresh) only when a script explicitly references an enabled uncached command
  server.
- **Per-worker report admission (`packages/server/src/workers.ts`, `packages/server/src/storage.ts`)**:
  `WorkerService.withReportAdmission` serializes per worker `conversationId` rather than project-wide, and wraps
  only durable admission/release commits. `waitBrowser`, `recordWorkspaceChanges`, lesson capture, notifications,
  `worker.abort`, and `closeOfficialAgent` run outside the lock (`worker_forget` commits `status = "done"` and
  clears pending inbox items before aborting the worker and closing its official-agent process, so no reporter
  can admit new work in the meantime).
- **Idempotent watch teardown (`packages/server/src/connection.ts`, `runtime.ts`, `activity.ts`, `memory-extraction.ts`, `task-live-watch.ts`, `cache-keep-warm.ts`, `board.ts`)**:
  `ClientConnection.#watch` registers `handle.closed` cleanup before awaiting `manager.watchContext`, uses a
  single idempotent `#disposeWatch` helper across `handle.closed`, `#unwatch`, and `close()`, and immediately
  stops `stopContext` without attaching `onWarmChange` if the watch ended while `watchContext` was in flight.
  Background watchers (`ProjectActivityService`, `MemoryExtractionService`, `TaskLiveWatch`, `BoardService.watch`,
  `CacheKeepWarm`, and `ProjectManager.watchContext`) similarly check stop/generation state after async setup
  awaits and stop handles on setup errors or `closed` endings.

### Streaming watch efficiency and project-scoped broadcasts

- **O(1) per-token conversation watch updates (`packages/server/src/connection.ts`, `window.ts`, `queued-inputs.ts`, `request-log-store.ts`, `runtime.ts`)**:
  `ClientConnection.#watch` attaches commit observation (`ProviderOutageDoc`) and scoped `RequestLogStore.onWarmChange`
  listeners (keyed by `(projectId, conversationId)`, omitted for worker watches) before its initial reads, and
  only re-queries `warmStretches()` or snapshots `ProviderOutageDoc` when their own source changes. Wired entries
  are cached per durable entry object reference in a `WeakMap` and by `entries` array identity so streamed token
  commits skip `wireEntry` and `WireImageExternalizer.externalize`. `QueuedInputs.decorate` returns its cached
  `QueueDecoration` (with a `placedVersion` counter) whenever `docs["pi.inbox"]` keeps object identity.
  `WatchWindow.update` forwards pure-document `ChordOp` batches from `pi-durable`'s watch directly when
  `conversation`, `entries`, `before`, `keepWarm`, `queued`, and outage overlays are unchanged, and preserves
  field identity on the fallback `diffRevisions` path so unchanged subtrees short-circuit. `ProjectManager.watchContext`
  likewise skips `JSON.stringify(docs["pi.agent"])` when `entries`, `docs["pi.agent"]`, and compaction count are unchanged.
- **Project-scoped state pushes and bounded worker summaries (`packages/server/src/connection.ts`, `server.ts`, `workers.ts`, `packages/client/src/client.ts`)**:
  `project.state` continues to broadcast to every connected client so sidebar badges stay live across all projects.
  Per-project streams (`board.state`/`board.delta`, `workers.state`, `threads.state`/`threads.message`, and
  `schedules.state`) are pushed only to connections that have read, watched, or mutated that project's matching
  channel (`board.*`/`artifacts.list`/`artifacts.trail`/`answers.list(subscribe: true)`/`conversation.submit`, `workers.*`,
  `threads.*`, `schedules.*`), keeping full compatibility with older web and Android clients without changing
  wire schemas. `server.ts` skips reading `schedules.list` on schedule changes when no connection watches that
  project's schedules. `workerSummary` caps wire `WorkerSummary.lastReport` at `1_000` characters (matching the
  4-line UI previews while keeping the full report in `WorkersDoc` and the worker transcript). In
  `packages/client`, an out-of-sync `board.delta` triggers `board.get` recovery only when the client has board
  listeners and previously opened or baselined that project.
- **Live-only board ticks and cached overview usage (`packages/server/src/board.ts`, `runtime.ts`, `server.ts`, `connection.ts`, `request-log-store.ts`)**:
  `BoardService.watch` passes `liveOnly` to its listener so `TaskLiveWatch` 2-second trail/pulse ticks forward
  board updates to subscribed board watchers without running `coordinatorOverview()`, `overviewUsage()`,
  `reconcileApps()`, `threads.boardChanged()`, `updateAttention()`, or `pullRequests.boardChanged()`.
  `RequestLogStore.overviewUsage` caches its four SQLite aggregation queries per `(projectId, from, firstDay,
  lastDay, coordinatorThreads)` invalidated per-project on request inserts and globally on prunes, guarded by
  per-project maximum request timestamps so repeated overview reads across subscribed clients incur zero SQLite
  queries between model requests.

### Web client retention, streaming and refetch efficiency

- **Bounded live window and skip-unchanged merge (`packages/client/src/watch.ts`, `apps/web/src/lib/harness.svelte.ts`)**:
  `ConversationWatch.applyOps` checks whether `applyImmutable` preserved `view.entries` by reference and skips merging
  completely on streaming token deltas that only touch `view.docs`, keeping `watch.entries` referentially stable. When
  entries do change, `#merge` performs a linear O(N + M) sorted merge (handling ascending live windows and descending
  `conversation.page` slices without sorting) and trims live growth from the front to `maxEntries` (default 500,
  `DEFAULT_MAX_WATCH_ENTRIES`), setting `canLoadEarlier = true` and clearing stale `earlierCursor` values so older
  entries can be paged back on demand. Explicit `loadEarlier()` calls do not trim newly fetched pages. `ChatSession`
  stores `entries` and `view` with `$state.raw` instead of deep `$state` proxies.
- **LRU markdown block cache and ResizeObserver fast path (`apps/web/src/lib/markdown/parse.ts`,
  `apps/web/src/lib/components/chat/TranscriptColumn.svelte`)**:
  `toBlocks` keeps the 2,000-block HTML cache as a true LRU map (evicting only the oldest entry instead of calling
  `cache.clear()`), routes the still-streaming trailing block through a single-slot cache so partial token prefixes never
  pollute or evict finished blocks, and only serializes `JSON.stringify(token)` for cache keys on tokens actually mutated
  by `linkTaskTokens`. `TranscriptColumn.svelte` reads sizes directly from `ResizeObserverEntry.borderBoxSize` /
  `contentRect`, skips `[data-cache-warm]` DOM scans and `getBoundingClientRect()` unless the reactive cache-warm
  signature or container width changed, short-circuits `prefetchEarlier()` before DOM reads when paging cannot run or
  the pinned view is already past the prefetch threshold, and precomputes `codeAnchorsBefore` once per item list with a
  shared empty array.
- **Targeted refreshes and guarded draft reads (`apps/web/src/lib/artifact-library.svelte.ts`,
  `apps/web/src/lib/board.svelte.ts`, `apps/web/src/lib/drafts.ts`)**:
  `BackendArtifactLibrary` applies `artifacts.changed` incrementally, replays events that race with initial pagination,
  and only issues a single targeted `artifacts.trail` or single-project `artifacts.library` (`limit: 1`) read when a
  push names an unknown task or archived project. `ProjectBoard` only refreshes archived tasks on toggle-on, reconnect,
  or board pushes where archived rows could have changed (a previously-live task leaving `board.tasks`, an unknown or
  changed `archivedLinks` entry, or an `updatedAt` change with identical live rows), pruning reopened tasks from
  `archived` in memory and discarding stale in-flight archived reads if `showArchived` is turned off. `drafts.ts` guards
  `storage.getItem` in `try/catch` (matching `setItem`) and reads storage once per `saveDraft`.

### Android streaming, artifact, auth, and composer efficiency

- **Incremental watch view decoding and sorted entry merge (`apps/android/.../data/ConversationWatch.kt`)**: When a
  live `conversation.view` Chord delta modifies only `docs` (the normal token-streaming path), `applyChord` preserves
  object identity for untouched top-level fields (`entries`, `conversation`, `keepWarm`, `before`, `queued`).
  `ConversationWatch` reuses the prior `ConversationView` fields and retained `entries` list by reference instead of
  re-decoding all window entries and re-sorting the entire retained history on every frame. When `entries` does change
  (tail append, `loadEarlier` prepend, or overlapping window update), `mergeEntries` performs a binary-search +
  two-pointer sorted merge without hash-map churn or re-sorting sorted wire slices, and returns the existing list
  unchanged when no entry changed.
- **Linear per-row code-anchor lookup (`apps/android/.../features/chat/Transcript.kt`, `ChatScreen.kt`,
  `CoordinatorChatState.kt`)**: `replyCodeAnchors(rows)` precomputes the nearest preceding-or-current user row's
  already-decoded `codeAnchors` in a single `O(N)` pass remembered on `rows`, replacing the per-visible-item
  `rows.take(index + 1)` allocation, `state.entries.firstOrNull` scan, and repeated `codeChipsFromEntry` decoding.
  `groupParts` scans ahead by index instead of allocating `parts.drop(i)` slices for thinking runs, and
  `rememberCoordinatorChat` keys transcript projection on `entries`, `docs["pi.live"]`, and `keepWarm` rather than the
  whole `ConversationView`.
- **Single-download text/HTML artifact session (`apps/android/.../features/chat/ArtifactViewerSession.kt`,
  `ArtifactScreen.kt`)**: Text and HTML artifacts (up to 20 MiB) are fetched once per immutable content identity
  (`artifactVersionAddress`, `size`, `createdAt`, `mimeType`) and do not run a periodic signed-URL renewal loop once
  loaded. Foreground lifecycle checks fire only on `ON_STOP` → `ON_START` transitions (ignoring the initial observer
  callback), refresh metadata without clearing loaded text, and re-download only when the viewed version's identity
  changes or the user explicitly retries; if metadata omits the artifact, a lightweight `artifacts.url` probe detects
  deletion without re-downloading bytes. Streamed media (`video`, `audio`, `image`) keep periodic signed-URL renewal
  and reuse an unexpired signed URL across foreground returns.
- **Non-blocking device-auth approval polling (`apps/android/.../data/DeviceAuth.kt`)**: `prepare()` and `redeem()`
  hold `mutex` only around durable state reads/writes and token rotation/refresh, releasing it across `/auth/status`,
  `/auth/pairings/redeem`, `/auth/bootstrap/redeem`, `/auth/claims/poll` delays, and `/auth/claims/ack`. Concurrent
  `refresh()` and `signedOut()` calls complete immediately while approval polling is waiting; `signOutGeneration` and
  pending-claim checks prevent late approval replies from overwriting a sign-out or newer pairing, and concurrent
  `prepare()` joins an already-active `redeem()` for the same claim instead of issuing duplicate redeem requests.
- **Off-main-thread composer image digest and send encoding (`apps/android/.../features/chat/PendingAdmission.kt`,
  `ChatDraft.kt`, `ChatScreen.kt`)**: When a failed send is pending retry, `ChatScreen` computes
  `PendingAdmission.digestOfDraftImages(images)` once on `Dispatchers.Default` keyed only on `(pending != null, images)`
  and evaluates `canRetryWithDigest` on draft keystrokes with zero Base64 encoding or SHA-256 hashing on the main
  thread. `onSend` Base64-encodes image blocks and builds the admission payload on `Dispatchers.Default`, and draft
  attachment hashing/sync Base64 encoding/decoding also run on `Dispatchers.Default`.

### Idle disk hygiene, atomic state writes, and lifecycle cleanup

- **Zero idle MCP disk churn and approval purging (`packages/server/src/mcp.ts`)**:
  `McpService.#mutate` tracks dirty state and whether registry publication is needed separately. Approval-only updates
  (pending registration, one-time consumption, withdrawal completion, and pruning) persist without republishing role
  extensions, `applyAnswer()` skips persistence when a board question does not match an active MCP approval, and
  consumed/withdrawn approvals are deleted immediately from `mcp/servers.json` (with legacy `consumed: true` entries
  purged on prune) so idle 60 s `pruneApprovals()` ticks perform no disk writes or extension reinstalls.
- **Crash-safe atomic state writes (`packages/server/src/fs-json.ts` and callers)**:
  `writeFileAtomic` and `writeFileAtomicSync` write to a same-directory `wx` temporary file with a random nonce,
  `fsync`, apply permissions before publish, clean up the temporary file on error, and publish via `rename` (or
  `link` + temp unlink when `exclusive: true` prevents racing startups from overwriting each other). `writeJsonFile`
  delegates to `writeFileAtomic`. State and metadata writers across `device-auth.ts` (`auth.delivery-key`, also
  recovering truncated keys), `worker-browser.ts` (`${key}.json`, `browser.launcher`, `saved-proof.json`),
  `terminals.ts` (`HARNESS_ZELLIJ_CONFIG`), `artifacts.ts` (`loadOrCreateArtifactSecret`), `device-id.ts`
  (`loadOrCreateDeviceId`), `drafts.ts` (`putAttachment`), `chat-files.ts`, `builtin-skills.ts`,
  `pull-review-repository.ts`, and `memory.ts` use these helpers (`self-update.ts` applies the same `wx` temp +
  `fsync` + `chmod` + `rename` pattern standalone so minimal supervisor bundles stay self-contained).
- **Bounded maps and process-group cleanup (`packages/server/src/connection.ts`, `worker-browser.ts`, `managed-app-process.ts`, `official-agents/acp-client.ts`)**:
  `ClientConnection.#queuedSubmissions` removes entries as soon as `submission.wait()` settles (cancelled on `close()`
  via a connection-scoped `AbortController` without aborting queued inputs) or on `conversation.withdraw`.
  `WorkerBrowserService.#cleanup(..., forget = true)` clears `#resumed`, `#preparing`, and `#creationKeys`.
  `ManagedAppProcesses.launch()` sends `SIGKILL` to the detached process group (`-pid`, falling back to `supervisor.kill`)
  and stops any transient systemd user scope on launch timeout so grandchildren cannot survive as orphans.
  `AcpClient.prompt()` intentionally passes `timeoutMs = 0` because a single ACP turn covers long multi-step runs and
  owner elicitation waits; its lifetime is bounded externally by abort/cancel (`session/cancel` + `CANCEL_TIMEOUT_MS` +
  group `SIGKILL`), child exit, shutdown deadlines, and idle close.
