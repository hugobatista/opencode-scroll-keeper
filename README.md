# opencode-scroll-keeper 📌

[![GitHub Tag](https://img.shields.io/github/v/tag/hugobatista/opencode-scroll-keeper?logo=github&label=latest)](https://go.hugobatista.com/gh/opencode-scroll-keeper/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/hugobatista/opencode-scroll-keeper/ci.yml?label=CI)](https://go.hugobatista.com/gh/opencode-scroll-keeper/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/opencode-scroll-keeper.svg)](https://www.npmjs.com/package/opencode-scroll-keeper)
[![Check my other OpenCode addons](https://img.shields.io/badge/Check_my_other-OpenCode_addons-1f6feb?logo=opencode&logoColor=white)](https://github.com/stars/hugobatista/lists/my-opencode-addons)

Persistent, configurable timeline memory for OpenCode Desktop.

Remember where you were reading, restore it when you return, choose where a
session opens when it is at the end, and choose whether a streaming reply follows
the newest content or holds the turn start or the reply start in view. Positions
survive reloads and are shared by every Desktop window.

> **A compatibility layer with its own value.** The Desktop timeline still has
> gaps that this plugin fills today. It also adds capabilities the app does not
> expose today: positions that survive reloads and are shared by every Desktop
> window, a placement policy for the end of a session and for streaming replies,
> retention pruning, and a debug log. Disable it when the app's own behavior is
> enough.

## Features

- **Desktop:** remembers the viewport per session. Leaving it scrolled up
  restores the row and offset when you return. Leaving it at the bottom uses
  **When at the bottom** to decide between the newest content and your saved
  position.
- **Start of the last turn:** an opt-in placement for long sessions. **Start of
  the last turn (always)** starts at the first assistant text of the last reply
  when the session opens at the end or has no saved position, and the reply is
  taller than the window; it falls back to the last prompt before the reply text
  starts. **Start of the last turn (new output)** does the same after new output
  arrived while you were away, or when there is no saved position; with no new
  output it stays at the end. Shorter replies stay at the end. Positions inside
  an assistant reply are always restored exactly; a position inside the prompt is
  the start of the turn.
- **New output:** with **Keep my position**, you can keep the old position even
  when the session received output while you were away. The app's **Jump to
  latest** button takes you to the newest content when you are ready.
- **Send and stream:** **While a reply streams** chooses what sending a prompt
  does. **Follow the reply** jumps to the new turn and follows the whole reply.
  **Keep my position** leaves the view where it is. **Keep the start in view**
  follows only until the turn fills the window, then holds the last prompt at the
  top so the reply grows below it. **Keep the reply start in view** follows the
  same way but holds the first assistant text of the reply instead. The app's
  **Jump to latest** button resumes following.
- **Reopens:** choose whether Home → Back, a reload and a fresh open restore the
  saved position and start the stream hold when one is selected, or only a direct
  switch between sessions does.
- **Persistence:** saved positions survive a reload in the app's durable store.
  All Desktop windows share them.
- **Prune:** choose how old a saved position may be before the Prune button
  removes it, or remove everything.
- **Row anchor + delta:** stores the first visible timeline row and its offset,
  not only `scrollTop`, so rows that re-measure while you are away keep their
  place.

## Beyond the upstream fix

- **Persistent memory.** Positions survive reloads and are shared by all Desktop
  windows.
- **Placement policy.** Choose Follow newest, Keep my position, or Start of the
  last turn (always or after new output) when a session opens, and Follow the
  reply, Keep my position, Keep the start in view, or Keep the reply start in
  view while a reply streams.
- **Defined edge cases.** New output, sending, streaming, reopens, short turns and
  running sessions have explicit behavior.
- **Maintenance.** Prune old positions by retention, and use the file-backed
  debug log to diagnose the DOM shim.

## Requirements

- **OpenCode 2.4.4 to 2.5.x**, Desktop. The GUI plugin API is experimental.
  OpenCode 2.6.0 moved Desktop GUI plugins to Psychoscript; compatibility is
  tracked in [#13](https://github.com/hugobatista/opencode-scroll-keeper/issues/13).
- **Bun** for development.

## Install

```sh
opencode plugin add opencode-scroll-keeper
```

This writes the package to the global `opencode.json(c)`, which Desktop reads.

Manual alternative:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-scroll-keeper"]
}
```

Keep the package in `opencode.json(c)`, not only `cli.json`: the Desktop GUI
bundle and the settings RPC are loaded from the connected server.

Settings are edited in the app, not in `opencode.json(c)`.

### Local checkout

```sh
bun install
bun run build
```

Add the absolute repository path to `opencode.json(c)`. A local directory with a
`name` and `exports` resolves the server and Desktop entries. Restart Desktop
after the first install; a rebuild usually reloads the plugin.

## Settings

Settings live on the server in the plugin's storage and are edited in
**Settings → Scroll Keeper** or the Command Palette command “Scroll Keeper
settings”. Changes apply live. The page shows the installed plugin version in
its **About** section. When the plugin is disabled, only **General → Enabled** and **About** remain; enable it to edit the other settings.

| Setting | Default | Description |
|---|---|---|
| `enabled` | `true` | Keep the Desktop timeline position when you switch sessions. Off stops all automatic placement and saving. |
| `bottomPlacement` | `"keep"` | Where to land when a session opens at the end or has no saved position. `"follow"`: newest content. `"keep"`: your position when new output arrived; otherwise the end. `"last-turn"`: the first assistant text of the last reply when it is taller than the viewport; otherwise the end, falling back to the last prompt before the reply text starts. `"last-turn-on-new-output"`: the same after new output arrived while you were away; with no new output, the end. A session with no saved position still opens at the reply text when it is taller. Positions inside an assistant reply are always restored exactly; a position inside the prompt is the start of the turn. |
| `streamPlacement` | `"keep"` | What sending a prompt does while its reply streams. `"follow"`: jump to the new turn and follow the whole reply. `"keep"`: leave the view where it is; follow only when it was already at the end. `"start"`: jump to the new turn, follow until it fills the window, then hold the last prompt at the top. `"reply-start"`: jump to the new turn, follow until it fills the window, then hold the first assistant text of the reply at the top; follow the end until that text exists. Short replies still follow to the end. |
| `restoreOnReopen` | `true` | Also apply the position on Home → Back, reload and a fresh open. Off applies only on a direct switch between sessions. |
| `persistAcrossReload` | `true` | Save new positions in the app storage so they survive a reload. Shared by all Desktop windows. Off stops new saves; existing positions stay until pruned. |
| `pruneRetention` | `"30d"` | `7d`, `30d`, `90d`, `180d`, `1y`, `all`, `never`. |
| `debug` | `false` | Write `[scroll-keeper]` diagnostic lines to the plugin log file on the server. |

**Reset settings** restores this table; it does not clear saved positions.

The old **Follow on send** toggle is replaced by **While a reply streams**:
stored `true` migrates to **Follow the reply** (`follow`) and `false` to **Keep
my position** (`keep`).

### Opening a session

`bottomPlacement` only decides what happens when a session opens at the end or
has no saved position. A position in the middle of a reply is always restored
exactly.

| You left... | `follow` | `keep` | `last-turn` | `last-turn-on-new-output` |
|---|---|---|---|---|
| Mid-reply | exact position | exact position | exact position | exact position |
| At the end, no new output | end | end | reply text if taller than the viewport; otherwise end | end |
| At the end, new output | newest content | saved position | reply text if taller than the viewport; otherwise newest content | reply text if taller than the viewport; otherwise newest content |
| No saved position | end | end | reply text if taller than the viewport; otherwise end | reply text if taller than the viewport; otherwise end |

A turn is one prompt and its reply. Both **Start of the last turn** modes align
the first assistant text of the reply, falling back to the last prompt before
the reply text starts. They apply only when the session is idle; while a reply is
running, **While a reply streams** decides what happens. **Start of the last turn
(new output)** replaces the end only when the session gained output while you
were away; with no new output it stays at the end. With no saved position, both
last-turn modes open at the reply text when the reply is taller. A saved position
inside the prompt is the start of the turn and does not block the placement; a
position inside an assistant reply is restored exactly. **Apply on reopen** gates
all of the table on Home → Back, reload and a fresh open.

The plugin does not add a message-navigation command. Manual navigation remains
with the app. While a session opens, the placement may step through the loaded
turn until the first assistant text row mounts; the view settles at the end if
it never appears.

### While a reply streams

`streamPlacement` decides what sending a prompt does while its reply streams. It
applies on send and when a session opens while a reply is already running; a
position in the middle of a reply is still restored exactly. On Home → Back, a
reload or a fresh open, **Apply on reopen** also gates the hold; a direct switch
between sessions always applies it.

| Value | On send | While the reply streams |
|---|---|---|
| `follow` | jumps to the new turn | follows the newest content to the end |
| `keep` | leaves the view where it is | follows only when it was already at the end |
| `start` | jumps to the new turn | follows until the turn fills the window, then holds the last prompt |
| `reply-start` | jumps to the new turn | follows until the reply fills the window, then holds the first assistant text |

With `start` or `reply-start`, the anchor cannot sit at the top of the viewport
until the content below it can fill the window: before that, following the end
is the only way to show the new content. The keeper stops when the anchor can
fill the window, at the moment the anchor's top and the end of the content are
the same offset, so the view does not jump. It then keeps the anchor below the
sticky header while rows re-measure. `start` anchors the last prompt;
`reply-start` anchors the first assistant text of the reply, matching the idle
last-turn placement. Before that text exists, and if the turn never renders a
text row, `reply-start` follows the end. When the reply text exists but its row
is not mounted—for example when opening a session mid-stream—the keeper reveals
the prompt and steps down from the turn start until the first text row mounts.
When the session goes idle it waits briefly for the final reply layout to settle
before releasing, so a reply whose final rows appear at once still pins the
anchor. Short replies still end at the bottom. Any wheel, pointer, touch or key
action in the timeline releases the hold; the app's **Jump to latest** button
resumes following.

### Debug log

**Debug logging** writes scroll events, hold transitions, storage failures and
errors to a per-user file. It never includes prompt text, session content, tokens
or credentials.

- Linux: `$XDG_STATE_HOME/opencode/scroll-keeper/debug.log`, falling back to
  `~/.local/state/opencode/scroll-keeper/debug.log`.
- macOS: `~/Library/Application Support/opencode/scroll-keeper/debug.log`.
- Windows: `%LOCALAPPDATA%\opencode\scroll-keeper\debug.log`.

The file is capped at 1 MiB and rotated to `debug.log.1`. The Desktop **Debug**
section shows its server-side path and can copy, reveal or clear it. Errors are
written even when debug logging is off.

### Saved positions

The **Saved positions** section also holds **Save across reloads**, which
controls new writes. It shows how many session positions the app keeps, shared by
all Desktop windows. **Prune** removes positions older than `pruneRetention`:

- `7d`, `30d`, `90d`, `180d`, `1y` — remove older positions.
- `Everything` — removes every saved position; the button becomes **Remove all**.
- `Never` — disables the Prune button.

Pruning is manual. There is no fixed entry cap; the retention setting is the
control. Prune also cleans the durable store.

## Upstream context

Desktop v2 can lose the timeline position on every session switch:

1. Open a long session and scroll up, away from the bottom.
2. Switch to another session, for example to approve a permission.
3. Return to the first session.
4. The timeline opens at the newest content instead of the row you were reading.

The follow state starts fresh for each session, and the activation path scrolls
to the end. Nothing stores the viewport per session. The
[upstream fix](https://github.com/anomalyco/opencode/pull/64615) covers the base
switch; this plugin remains useful for persistent memory and placement policy
when the app's own behavior is not enough.

Upstream references:

- [anomalyco/opencode#64578](https://github.com/anomalyco/opencode/issues/64578) — asks for a setting to stop the timeline following streamed output. `streamPlacement: "start"` and `"reply-start"` are the plugin's approximations: they follow until the turn or reply fills the window, then hold its start.
- [anomalyco/opencode#54572](https://github.com/anomalyco/opencode/issues/54572) — asks a session to open at the start of the last message instead of the bottom. This plugin offers the opt-in `bottomPlacement: "last-turn"` and `"last-turn-on-new-output"` approximations.
- [anomalyco/opencode#55699](https://github.com/anomalyco/opencode/issues/55699) — the main open issue. Reproduces on the whole v2 line, including v2.4.5.
- [anomalyco/opencode#64615](https://github.com/anomalyco/opencode/pull/64615) — open PR that restores the timeline scroll position after a tab switch.
- [anomalyco/opencode#66158](https://github.com/anomalyco/opencode/pull/66158) — related PR for narrow-screen view switches; it deliberately leaves session switches out.
- [anomalyco/opencode#67445](https://github.com/anomalyco/opencode/issues/67445) — duplicate feature request, closed in favour of #55699.
- [anomalyco/opencode#55114](https://github.com/anomalyco/opencode/issues/55114) and
  [#59493](https://github.com/anomalyco/opencode/issues/59493) — earlier reports of the same symptom.

## How it works

The Desktop timeline exposes the scroll viewport and the virtualized rows in the
DOM:

```text
[data-slot="session-timeline-scroll"] .scroll-view__viewport
[data-timeline-key]
```

For each session the keeper saves:

- the viewport `scrollTop`;
- whether the reader was at the bottom;
- the first visible row's `data-timeline-key` and its delta from the viewport
  top;
- the last mounted row, to detect content added while away;
- the content height, so a resized viewport does not look like new output;
- the time, for pruning.

On return it restores the offset and, when needed, refines it with the row
anchor. It then dispatches an upward `WheelEvent` on the viewport. That moves the
app's follow state from `following` to `detached`, so it does not immediately
scroll back to the newest content.

If the session was left at the bottom and received new output, the keeper
compares the last row and the scroll range with the saved values. With
`bottomPlacement: "keep"`, it restores the old position; with `"follow"`, it lets
the app follow the newest content. If no new output arrived, it stays at the end.

With `bottomPlacement: "last-turn"`, the keeper reads the newest prompt from the
session data, falling back to the last mounted row's `data-message-id` only when
the viewport is already at the end. When the prompt row is not mounted it uses
the app's `#message-<id>` permalink to reveal the turn, waits for the app's own
hash navigation before falling back to an incremental reveal, and then finds the
first assistant text row of that turn in the DOM. If the text row is not mounted
yet, it steps down from the start of the turn until it appears. It opens there
when the session is idle and the reply text is taller than the viewport. With
`"last-turn-on-new-output"`, it first checks whether the session gained output
while you were away; a changed last row, a grown content height or an assistant
row below a saved prompt is enough, so it does not jump to the end to read the
last row and a resized window does not invent output. The check runs once after
the measured content height settles. With no new output, it stays at the end.
The keeper starts the search from the prompt, and if the virtualizer recycles
the reply row it is aligning, it returns to the prompt and searches again
instead of waiting at the end. Once the reply text row is found, the keeper
aligns it below the sticky header. If it cannot reach the top, the reply is
shorter than the viewport and the keeper leaves the timeline at the end. A saved
prompt position is the start of the turn, not a mid-reply position; a saved
position inside an assistant reply is never replaced by this placement.

With `streamPlacement: "follow"`, `"start"` or `"reply-start"`, the keeper
listens for the active session's `session.inbox.enqueued` event. When a prompt
arrives, it cancels a restore in progress, releases the app's follow state with a
downward wheel and writes the viewport to the end. For `"start"` and
`"reply-start"`, it also listens for `session.inbox.delivered` to re-arm a queued
prompt after a brief idle gap. It keeps the end visible while the anchor is
shorter than the window. Once the anchor can fill it, the keeper dispatches an
upward wheel to detach the app's follow and writes the anchor's top below the
sticky header: the prompt for `"start"`, or the first assistant text row of the
reply for `"reply-start"`. The reply row is located the same way as the idle
last-turn placement, and if it is not mounted the keeper reveals the prompt and
steps down until it appears. It re-checks each frame and corrects row
re-measurement until the session goes idle and the final reply layout settles,
or the reader interacts. It holds a few pixels short of the end so a view that
is still following does not read the write as an end probe.

Saved positions live in a durable app store, keyed by session and shared by all
Desktop windows. Prune removes old entries by `savedAt`; **Remove all** clears
the store. A reload loads the store back when `restoreOnReopen` allows the
position to apply.

## Limitations

- **Desktop only.** There is no TUI command; the TUI already keeps its own
  per-tab transcript position. This deliberately overrides the plugin skill's
  TUI + Desktop rule for this feature.
- Built against the OpenCode **2.4.4** SDK. The base keeper is reported working
  on Desktop **2.5.1**; the DOM selectors are private, so an OpenCode update can
  break the keeper.
- **OpenCode 2.6.0+ is not supported yet.** Desktop 2.6.0 moved GUI plugins to
  Psychoscript and removed the legacy GUI plugin runtime. The settings RPC still
  loads, but the timeline keeper and settings page need a migration; see
  [#13](https://github.com/hugobatista/opencode-scroll-keeper/issues/13).
- The saved position must be inside the loaded history. A very old position in a
  paged session can fall back to the end.
- **Start of the last turn** aligns the first assistant text of the last turn,
  falling back to the last prompt before the reply text starts; the app has no
  separate anchor for the assistant text, so the keeper locates its row in the
  DOM. It applies when a session opens idle. While a reply is running,
  `streamPlacement` decides; `"start"` holds the last prompt once the turn is
  taller than the window, and `"reply-start"` holds the first assistant text
  once the reply is taller, following the end until that text exists.
  **Start of the last turn (new output)** also requires output to have arrived
  while you were away; otherwise it stays at the end. A saved prompt position is
  the turn start; a saved position inside an assistant reply restores exactly.
- The hold re-checks the viewport every frame while a reply streams. The cost is
  small next to the app's own token rendering, but it is continuous for the
  length of a turn.
- The hold is released by wheel, pointer, touch and key events on the timeline.
  A custom scrollbar that moves the viewport without those events is only
  detected when it jumps more than a viewport to the end; otherwise the hold
  keeps the start in place.
- The plugin does not add a message-navigation command; manual navigation remains
  with the app.
- `persistAcrossReload` controls new writes. Existing stored positions stay until
  you prune them; `restoreOnReopen` controls whether a reload applies them, and
  also whether a session opened mid-reply starts the stream hold.
- Positions are shared by all Desktop windows. A prune in one window affects
  every window, and the last writer wins for the same session.
- `streamPlacement: "follow"`, `"start"` and `"reply-start"` jump for a prompt
  accepted by the active session from any client, including another Desktop
  window or the TUI. It is not restricted to this window's composer.
- Reopening a closed tab while another session is routed is a direct switch to
  the app, so it restores regardless of `restoreOnReopen`.
- A fix upstream makes the plugin unnecessary. Prefer the upstream fix when it
  lands.

## Uninstall

```sh
opencode plugin remove opencode-scroll-keeper
```

Or remove the entry from `opencode.json(c)` and restart Desktop. Server-stored
settings and saved positions remain in the plugin's storage; reset or prune them
before removing the plugin if you want a clean slate.

## Development

```sh
bun install
bun run typecheck
bun test
bun run build
bun run check:package
bun run check:tarball
```

The build produces:

- `dist/index.js` — server entry with the settings RPC;
- `dist/rpc.js` — shared RPC contract;
- `dist/gui-experimental.cjs` — Desktop settings page and scroll keeper;
- declaration files for the exported entries.

`scripts/build.ts` builds into `.dist-build` and swaps the complete tree into
`dist`, so a running plugin service never observes missing entrypoints.

For the host toolchain check:

```sh
bun run check:host
```

It warns when the local Bun differs from the OpenCode host release. CI resolves
the host Bun version from the latest stable OpenCode tag and overlays the
matching SDK for lint and tests.

CI runs:

- `ci.yml` — `lint` (`bun run typecheck`) and `test` (build, tests and package
  checks);
- `create_draft_release.yml` — builds a draft release from `package.json`;
- `npm.yml` — publishes with npm trusted publishing after the first manual
  publish.

Dependency updates use Renovate (`renovate.json`). Labels expected by the config:
`dependencies`, `major-update`, `security`.

See [CONTRIBUTING.md](./CONTRIBUTING.md) for development guidelines and
[SECURITY.md](./SECURITY.md) for private vulnerability reporting.

## License

MIT — see [LICENSE](./LICENSE). Author: Hugo Batista
(<https://github.com/hugobatista>).
