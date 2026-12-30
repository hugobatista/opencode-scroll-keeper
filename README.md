# opencode-scroll-keeper 📌

[![GitHub Tag](https://img.shields.io/github/v/tag/hugobatista/opencode-scroll-keeper?logo=github&label=latest)](https://go.hugobatista.com/gh/opencode-scroll-keeper/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/hugobatista/opencode-scroll-keeper/ci.yml?label=CI)](https://go.hugobatista.com/gh/opencode-scroll-keeper/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/opencode-scroll-keeper.svg)](https://www.npmjs.com/package/opencode-scroll-keeper)
[![Check my other OpenCode addons](https://img.shields.io/badge/Check_my_other-OpenCode_addons-1f6feb?logo=opencode&logoColor=white)](https://github.com/stars/hugobatista/lists/my-opencode-addons)

OpenCode Desktop 2.7 plugin that opens sessions at the start of the last turn
and can hold the start of a streaming reply in view.

> **OpenCode 2.7 is the supported baseline.** The Rune desktop timeline already
> remembers and restores each session's reading position across session
> switches and relaunches, and follows the end while streaming. Scroll Keeper
> fills the remaining gaps: the opt-in last-turn placement and best-effort
> stream holds. It does not ship a DOM scroll shim, saved position store or
> prune UI.

## Requirements

- **OpenCode `>=2.7.0`**, Desktop 2.7+ for the GUI (Psychoscript, contract 1.21).
- **Bun** for development.

### Compatibility

| OpenCode | Plugin | Notes |
|---|---|---|
| `<2.6` | `opencode-scroll-keeper@0.3.1` | Last legacy GUI release (Solid/Vite CJS bundle). Frozen; pin this exact version. |
| `2.6.x` | `opencode-scroll-keeper@0.4.2` | Last release compatible with OpenCode 2.6. Pin this version for 2.6.x. |
| `>=2.7.0` | `opencode-scroll-keeper@0.4.3` | Psychoscript zero-build GUI, native scroll memory plus optional last-turn and stream holds. Requires OpenCode 2.7.0+. |

There is no dual GUI in one package version: `./gui-experimental` resolves to
`gui/plugin.toml` instead of the old `dist/gui-experimental.cjs`.

```sh
# OpenCode <2.6
opencode plugin add opencode-scroll-keeper@0.3.1

# OpenCode 2.6.x
opencode plugin add opencode-scroll-keeper@0.4.2

# OpenCode >=2.7.0
opencode plugin add opencode-scroll-keeper
```

## Release notes — 0.4.0 (breaking GUI migration)

- Desktop GUI rewritten from Solid/Vite `@opencode/plugin/gui` to
  **Psychoscript** (`gui/plugin.toml`, zero-build TS/TSX). OpenCode 2.5 ignores
  the new GUI; stay on `0.3.1` there.
- **Native scroll memory replaces the plugin store.** OpenCode 2.6 Desktop
  remembers each session's place, restores it on switch/reopen/relaunch for open
  tabs and the active session, keeps detached positions while output arrives,
  and follows the end when the reader was following.
- **Removed:** DOM scroll keeper, per-session position store and prune UI,
  `persistAcrossReload`, `restoreOnReopen`, `pruneRetention`, the `follow`/`keep`
  end-placement modes, and the `follow`/`keep` stream modes (now native behavior
  plus the app's own **Settings → Preferences → Timeline → Scroll to bottom on
  submit** setting).
- **Kept and adapted:** `last-turn` and `last-turn-on-new-output` through the
  host `Timeline` service; `start` and `reply-start` stream holds (best effort);
  `enabled`; server-stored shared settings; debug logging; version display.
- **Settings migration:** stored `bottomPlacement`/`streamPlacement` values
  `follow`/`keep` map to `native`; `last-turn`, `last-turn-on-new-output`,
  `start` and `reply-start` keep their meaning; removed fields are dropped.
- **No position migration:** positions saved by `0.3.x` lived in the old
  Electron/Web app store and are not read or deleted by this version. They have
  no effect in 2.6.
- **Capabilities:** requests only `server-write` (see Permissions and trust).

### Upgrade note: restart the background service

OpenCode's background service caches package entrypoints from `package.json` at
startup. After installing or updating a release that changes `exports` or the
GUI target — especially `0.3.x`'s `dist/gui-experimental.cjs` → `gui/plugin.toml`
— restart the background service:

```sh
opencode service restart
```

or stop/start the service or app. Restarting only the Desktop window keeps the
stale target in memory. If the logs show
`Unsupported ./gui-experimental target: .../dist/gui-experimental.cjs` or
`ignoring invalid ./gui-experimental export`, the service is still using the
old cache; restart it again from a fresh process.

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

On OpenCode **2.7.0+** the GUI is served by the active server: Desktop reads
local-path plugins from its local sidecar and server-delivered plugins from the
active remote `opencode serve` server, and OpenCode Web loads the page server's
copy.

Server-delivered GUI plugins are isolated per originating server: trust,
settings, the session `seen` store, RPC/HTTP calls, sessions/servers/tabs and
events stay on that server. The GUI subscribes without a `{ server: "*" }`
filter (the host rejects wildcard subscriptions for server-delivered plugins)
and filters `event.serverId` instead. A plugin from the hub/page
server stays mounted while another server is active but is confined to the hub
(`Sessions.Routed()` and `Servers.Current()` are `null`), so it cannot read or
observe that server; install the plugin on each server for its sessions.
Local-path plugins configured in Desktop's local `opencode.json(c)` keep access
across the window's servers. Cross-server live data is not supported in 2.6.7
(`anomalyco/opencode#74029`).

### Local checkout

```sh
bun install
bun run build
```

Add the absolute repository path to `opencode.json(c)`. A local directory with
`name` and `exports` resolves the server and Desktop entries. For GUI-only
development, load the manifest folder directly:

```sh
opencode-desktop --plugin-dir gui --plugin-hot
opencode-desktop --plugin-index
```

Keep `package.json` and `gui/plugin.toml` versions in sync; `bun run
check:package` fails when they drift. Restart the background service after
changing `exports` (see the upgrade note above).

## Features

- **Native memory stays untouched by default.** Session switches, reopen/back,
  reload/relaunch (for open tabs and the active session), detached reading while
  new output arrives, and Jump to latest are handled by OpenCode 2.6.
- **Start of the last turn (always / new output).** Opt-in placement that scrolls
  a session to the first assistant text of its last turn when the reply has
  text, falling back to the last prompt. **New output** only does so when the
  transcript changed while you were away, or on the first open (no stored
  record). Short replies naturally stay at the bottom.
- **Stream hold (prompt / reply start).** Keep a new prompt or the first
  assistant text at the top while the reply streams, so the answer grows below
  instead of following the newest token. The prompt and reply target are both
  accepted as valid top anchors; the hold re-applies while busy and through a
  short post-idle settle grace so final layout changes do not leave the view at
  the bottom. A sustained move to another message (for example scrolling up to
  an earlier turn) releases the hold and native follow/scrolling takes over.
  **Jump to latest** works as usual.
- **Shared settings.** Stored on the server in plugin storage and shared across
  Desktop windows; edits apply live to the settings page and are read/written
  over RPC.
- **Debug log.** Server-owned file with path/size, copy, reveal and clear.
- **Version row.** Read from the server RPC; the GUI never imports `package.json`.

## Settings

Settings are edited in **Settings → Scroll Keeper** or the command palette
command “Scroll Keeper settings”. They live in the server's plugin storage and
are shared by every window. When the plugin is disabled, only **General →
Enabled** and **About** remain.

| Setting | Default | Description |
|---|---|---|
| `enabled` | `true` | Apply the plugin's extra last-turn and stream-hold actions. Native scroll memory and restore keep working when this is off. |
| `bottomPlacement` | `"native"` | `native`: leave the app's saved place and end behavior alone. `last-turn`: open idle sessions at the start of the last turn (first assistant text, else last prompt); this can replace a native saved place. `last-turn-on-new-output`: the same only when the last turn changed while you were away, or on the first open. |
| `streamPlacement` | `"native"` | `native`: leave the app's **Scroll to bottom on submit** setting and follow behavior alone. `start`: hold the new prompt at the top while the reply streams. `reply-start`: hold the first assistant text of the reply at the top once it exists. |
| `debug` | `false` | Write `[scroll-keeper]` diagnostic lines to the plugin log file on the server. |

**Reset settings** restores this table; the plugin stores no timeline positions.

### Opening a session

- `native` does nothing: OpenCode restores a detached place, or opens at the end
  and follows it.
- `last-turn` waits until the routed session's timeline turns are loaded and the
  session is idle, lets the native restore settle, then calls
  `Timeline.ScrollToMessage(sessionId, target, { highlight: false })`. It runs
  once per open and skips sessions that are busy when opened. Targeting the
  first assistant turn message aligns the start of the reply (or its turn row);
  short replies clamp to the end.
- `last-turn-on-new-output` also records a small transcript signature per
  session in the session store (`seen`). On open it places only when there is no
  record or the current signature differs from the last seen one. The seen
  signature updates while the session is active, not while it is in the
  background, so a reply that completed while away counts as new output.
- **Tradeoff:** the Timeline API does not expose whether the native app restored
  a detached place. `last-turn` therefore overrides any native saved place when
  it fires; use `native` or `last-turn-on-new-output` to preserve native places
  when there is no new output.

### While a reply streams

Stream holds are **best effort**, built on `Timeline.ScrollToMessage` and
`Timeline.Turns`; Psychoscript has no DOM height/offset or gesture hooks.

- The plugin listens for `session.inbox.enqueued` / `session.inbox.delivered`
  user prompts on the active session. Queued prompts are held when delivered;
  prompts from another client on the active session are included.
- `start` waits for the user prompt message to appear and calls
  `ScrollToMessage` for it. `reply-start` waits for the first assistant turn
  with non-empty text after that prompt and calls `ScrollToMessage` for its
  message id. While the session is busy, the controller re-applies the anchor
  on `Timeline.Changed` and at a bounded poll interval so a short turn can
  start at the end and still become anchored as it grows. After the session goes
  idle it waits for the transcript signature to settle and keeps re-applying
  through a short settle grace, so final layout changes do not drop the anchor.
- The hold releases when the routed session or settings change, the plugin is
  disabled, or the visible top anchor moves to another message for a short
  confirmation window (for example after scrolling up to an earlier turn).
  The prompt of the current turn and the held reply target are always accepted
  as anchors: the host collapses every row of an assistant turn onto its first
  assistant message id, and can briefly report the previous turn while layout
  settles. Until the reply target has been seen at the top, anchors on another
  message are treated as layout lag and the hold keeps re-applying. After the
  target has been seen, a single layout frame on another message is ignored but
  a sustained move releases the hold. **Jump to latest** works as usual. The
  Timeline anchor is message-level, so scrolling within the same assistant turn
  may not clear the active message id immediately and can be re-anchored while
  the hold is active.
- Disable the native **Settings → Preferences → Timeline → Scroll to bottom on
  submit** setting when using a hold mode, otherwise the app jumps to the end on
  submit before the plugin moves to the anchor. Native follow, scroll-up detach
  and Jump to latest remain available; upstream request
  [#64578](https://github.com/anomalyco/opencode/issues/64578) asks for a native
  setting.

## Permissions and trust

`gui/plugin.toml` requests one capability:

| Capability | What it grants | Why Scroll Keeper needs it |
|---|---|---|
| `server-write` | Send mutating requests to OpenCode servers: `Server.RequestAsync` non-GET/HEAD, `Server.PairAsync`, `Server.RpcAsync`. | The settings page reads and writes the server-stored shared settings (`scroll-keeper.settings` get/set/reset/version), and the Debug section calls the server log RPC (`scroll-keeper.debug` info/write/clear). |

No other privileged capabilities are requested. `Timeline`, `Sessions`, `Store`,
`Dialog`, `Toast`, `System` clipboard/reveal/URL and UI contributions are not
capability-gated.

On first run of an installed or package plugin, OpenCode Desktop asks **Enable
plugin "Scroll Keeper"?** and shows the manifest folder provenance and the
requested capability. The answer is tied to the **SHA-256 hash of the files in
the manifest folder (`gui/`)**: editing or reloading GUI files changes the hash
and asks again. Turning the plugin off in **Settings → Extensions → Plugins**
forgets the approval; turning it back on asks again. Remove the plugin with
`opencode plugin remove opencode-scroll-keeper`.

## Debug log

**Debug logging** writes scroll decisions, hold transitions, RPC/storage
failures and errors to a per-user file on the server. It never includes prompt
text, session content, tokens or credentials.

- Linux: `$XDG_STATE_HOME/opencode/scroll-keeper/debug.log`, falling back to
  `~/.local/state/opencode/scroll-keeper/debug.log`.
- macOS: `~/Library/Application Support/opencode/scroll-keeper/debug.log`.
- Windows: `%LOCALAPPDATA%\opencode\scroll-keeper\debug.log`.

The file is capped at 1 MiB and rotated to `debug.log.1`. The Desktop **Debug**
section shows its server-side path and can copy, reveal or clear it. Errors are
written even when debug logging is off.

## Upstream context

OpenCode 2.6 replaced the Electron/Web Desktop with the Rune native app, which
implements per-session place memory (`session-view/src/recall.rs`, `jump.rs`,
`returning.rs`) and window persistence (`features/restore/src/places.rs`,
`rune.timeline`). The old issue
[#55699](https://github.com/anomalyco/opencode/issues/55699) was closed on
2026-12-18 as outdated by that rewrite. Native behavior covers:

- restoring a detached place on session switch, Home → Back and relaunch (open
  tabs plus the active session; rows are paged back up to 3 s if not loaded);
- keeping a detached place while new output arrives below it;
- following the end when the reader was following, and **Jump to latest**;
- paging history and clearing the sticky header through `Timeline`.
- **Scroll to bottom on submit** (Settings → Preferences → Timeline), default on.

The plugin's remaining targets are still open upstream:

- [anomalyco/opencode#54572](https://github.com/anomalyco/opencode/issues/54572) —
  open a session at the start of the last message; Scroll Keeper approximates
  it with `bottomPlacement: "last-turn"` and `"last-turn-on-new-output"`.
- [anomalyco/opencode#64578](https://github.com/anomalyco/opencode/issues/64578) —
  setting to stop the timeline following streamed output; Scroll Keeper
  approximates it with `streamPlacement: "start"` and `"reply-start"`.

## How it works

The package has three parts from one npm package:

```text
gui/
  plugin.toml          # Psychoscript manifest: id, version, contract 1.21,
                       # entry init.tsx, capability server-write, session store seen
  init.tsx             # defineWindow: settings page, command, Timeline controller
  settings-page.ts     # ui.* nodes, semantic tokens
  api.ts               # Server.RpcAsync/OnEvent, debug client, response unwrapping
  sync.ts              # optimistic debounced settings sync + reconnect + server switches
  scroll-policy.ts     # last-turn + stream hold controller over Timeline/Sessions/Store
  lib/                 # pure kernel shared with the server (settings, contracts, policy)
  locales/en.json      # flat UI catalog
src/
  index.ts             # server Plugin.define: settings/debug RPC implementations, storage
  rpc.ts               # Rpc.define(settingsContract) host binding
  debug-rpc.ts         # Rpc.define(debugContract) host binding
  debug.ts             # server-owned debug log file
  version.ts           # installed version, returned by the version RPC
scripts/               # Bun build, package and tarball checks
test/                  # policy, settings migration, contracts, debug path, version
```

**Shared pure kernel.** Psychoscript loads only files inside the folder that
contains `plugin.toml` (plus `@opencode/plugin` and `@opencode/ui`); it cannot
import npm packages, `effect`, `solid-js`, Node/Bun or DOM. `gui/lib/` is
therefore the single source for pure settings normalization, RPC JSON Schemas
and placement policy, and the server imports those same files with relative
paths (`../gui/lib/...`). `bun run check:package` enforces that `gui/lib` has
only relative imports and no host/Node/DOM globals. Host-bound `Rpc.define(...)`
calls live only in `src/rpc.ts` and `src/debug-rpc.ts`, because the GUI cannot
import `@opencode/plugin/rpc`.

Settings live in the server's `ctx.storage` under `settings`. The GUI sync
updates optimistically, debounces writes, ignores its own echo, skips incoming
events while an edit is queued or in flight and refreshes after the queue
drains, reconnects on `Server.Connected`, and isolates state per server with
generation tokens. The per-session `seen` store holds only a small transcript
signature; no positions or scroll offsets are stored by the plugin.

## Limitations

- **Desktop GUI only.** No TUI part. The GUI works on the local sidecar and,
  from OpenCode 2.6.7, when served by a remote server in Desktop or by the page
  server in OpenCode Web, scoped to that server.
- **OpenCode 2.7+ only.** OpenCode 2.6.x must use `0.4.2`; OpenCode `<2.6` must
  use the frozen `0.3.1` release.
- **Last-turn overrides native restore** when it fires; the API cannot tell
  whether a native detached place exists. It skips busy sessions and runs once
  per open. Anchor granularity is a message/turn, not a pixel; short replies
  clamp to the end.
- **Stream hold is best effort.** No DOM height/offset or gesture events are
  available; it re-applies `ScrollToMessage` while busy and through a short
  post-idle settle grace, and may briefly compete with the native
  scroll-on-submit setting if that stays enabled. The Timeline anchor is
  message-level, so scrolling within the same assistant turn (including down
  into a reply) may not cancel the hold immediately. While the reply is still
  shorter than the viewport and its target has not reached the top, scrolling
  to an older message may keep retrying instead of cancelling; once the target
  has been seen, scrolling up to another message releases it after a short
  confirmation window.
- **Native place persistence scope is the app's own:** open tabs plus the active
  session per window survive relaunch; closed sessions reopened after a relaunch
  may start at the end. The plugin does not persist scroll positions.
- The plugin adds no message-navigation command; manual navigation and Jump to
  latest remain with the app.
- No screenshots are bundled in this repository.

## Uninstall

```sh
opencode plugin remove opencode-scroll-keeper
```

Or remove the entry from `opencode.json(c)` and restart the service/app. Server
settings remain in the plugin's server storage; reset them before removing the
plugin for a clean slate. Old `0.3.x` position entries and native `rune.timeline`
places are managed by the old/new Desktop apps, not by this plugin.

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

- `dist/index.js` — server entry with settings/debug/version RPCs;
- `dist/rpc.js` — RPC contract binding;
- `dist/server.js` — compatibility shim re-exporting the server entry;
- declarations under `dist/` (`dist/index.d.ts`, `dist/rpc.d.ts`, `dist/src/`,
  `dist/gui/lib/`).

The GUI is source-only under `gui/` and is not bundled. `scripts/build.ts` builds
server outputs into `.dist-build` and swaps the complete tree into `dist`, so a
running plugin service never observes missing entrypoints.

For the host toolchain check:

```sh
bun run check:host
```

OpenCode 2.7.0 uses Bun 1.4.4 (local Bun 1.4.5 warns). CI resolves the host Bun
from the latest stable OpenCode tag, tests the current stable SDK and the
minimum 2.7.0 SDK, and keeps `bun install --frozen-lockfile`.

CI runs:

- `ci.yml` — `lint` (`bun run typecheck`, actionlint) and `test` (build, tests,
  package and tarball checks) on minimum SDK 2.7.0 and latest stable;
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
