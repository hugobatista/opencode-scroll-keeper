# opencode-scroll-keeper 📌

[![GitHub Tag](https://img.shields.io/github/v/tag/hugobatista/opencode-scroll-keeper?logo=github&label=latest)](https://go.hugobatista.com/gh/opencode-scroll-keeper/releases)
[![Lint](https://img.shields.io/github/actions/workflow/status/hugobatista/opencode-scroll-keeper/lint.yml?label=Lint)](https://go.hugobatista.com/gh/opencode-scroll-keeper/actions/workflows/lint.yml)
[![Test](https://img.shields.io/github/actions/workflow/status/hugobatista/opencode-scroll-keeper/test.yml?label=Test)](https://go.hugobatista.com/gh/opencode-scroll-keeper/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/opencode-scroll-keeper.svg)](https://www.npmjs.com/package/opencode-scroll-keeper)
[![Check my other OpenCode addons](https://img.shields.io/badge/Check_my_other-OpenCode_addons-1f6feb?logo=opencode&logoColor=white)](https://github.com/stars/hugobatista/lists/my-opencode-addons)

Keep the OpenCode Desktop timeline where you left it when you switch sessions.
It saves the row you were reading and restores it when you come back. Settings
are stored by the plugin's server and shared by the TUI and Desktop; changes
apply live.

> **Workaround, not a fix.** This plugin is a DOM shim for
> [anomalyco/opencode#55699](https://github.com/anomalyco/opencode/issues/55699).
> The real fix belongs in the app. Until it lands, this keeps the place you were
> reading.

## Features

- **Desktop:** remembers the viewport per session. Leaving a session at the
  bottom still follows new content; leaving it scrolled up restores the row and
  offset when you return.
- **Row anchor + delta:** stores the first visible timeline row and its offset,
  not only `scrollTop`, so rows that re-measure while you are away keep their
  place.
- **Stops the snap-back:** dispatches an upward wheel event so the app's follow
  state becomes `detached` instead of scrolling to the newest content.
- **Safe fallbacks:** if the loaded history is shorter than the saved position,
  the timeline returns to the end rather than an arbitrary place. Scrolling
  while a restore runs cancels it.
- **TUI:** the `/scroll-keeper` command edits the same settings as the Desktop
  page.
- **Shared settings:** the server owns `enabled` and `debug` in plugin storage
  and both surfaces read and write them over RPC.

## Requirements

- **OpenCode 2.4.4 or newer.** The TUI and Desktop use the V2 plugin API; the
  Desktop GUI API is experimental.
- **Bun** for development.

## Install

```sh
opencode plugin add opencode-scroll-keeper
```

This writes the package to the global `opencode.json(c)`, which both the TUI and
Desktop read.

Manual alternative:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-scroll-keeper"]
}
```

Keep the package in `opencode.json(c)`, not only `cli.json`: the TUI loads its
part from the connected server, and the shared settings need the plugin's server
part.

Settings are edited in the app, not in `opencode.json(c)`.

### Local checkout

```sh
bun install
bun run build
```

Add the absolute repository path to `opencode.json(c)`. A local directory with a
`name` and `exports` resolves the server, TUI and Desktop entries. Restart
Desktop after the first install; a rebuild usually reloads the plugin.

## Settings

Settings live on the server in the plugin's storage and are shared by every TUI
and Desktop window connected to that server. Changes apply live: a save in the
Desktop updates the TUI, and a save in the TUI updates the Desktop.

- **Desktop:** **Settings → Scroll Keeper**, or the Command Palette command
  “Scroll Keeper settings”.
- **TUI:** `/scroll-keeper`, or the Command Palette.

| Setting | Default | Description |
|---|---|---|
| `enabled` | `true` | Restore the previous timeline position when returning to a session. |
| `debug` | `false` | Write `[scroll-keeper]` lines to the Desktop renderer log. |

**Reset to defaults** restores this table for both surfaces. The Desktop page
links to the upstream issue. Settings are per server; removing the plugin leaves
the stored values behind until you reset them.

## The problem

OpenCode Desktop v2 loses the timeline position on every session switch:

1. Open a long session and scroll up, away from the bottom.
2. Switch to another session, for example to approve a permission.
3. Return to the first session.
4. The timeline opens at the newest content instead of the row you were reading.

The follow state starts fresh for each session, and the activation path scrolls
to the end. Nothing stores the viewport per session.

Upstream references:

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
  top.

On return it restores the offset and, when needed, refines it with the row
anchor. It then dispatches an upward `WheelEvent` on the viewport. That moves the
app's follow state from `following` to `detached`, so it does not immediately
scroll back to the newest content.

If the session was left at the bottom, the keeper does nothing and the app keeps
following new content. If the loaded history is shorter than the saved position,
it falls back to the end.

## Limitations

- Built for OpenCode **2.4.4** and still relevant on **2.4.5**. The DOM selectors
  are private; an OpenCode update can break the keeper.
- Positions are kept in memory per Desktop window. A window reload starts at the
  end again.
- The saved position must be inside the loaded history. A very old position in a
  paged session can fall back to the end.
- The TUI surface only edits settings. It does not need the DOM shim.
- A fix upstream makes the plugin unnecessary. Prefer the upstream fix when it
  lands.

## Uninstall

```sh
opencode plugin remove opencode-scroll-keeper
```

Or remove the entry from `opencode.json(c)` and restart Desktop. Server-stored
settings remain in the plugin's storage; reset them before removing the plugin
if you want a clean slate.

## Development

```sh
bun install
bun run typecheck
bun test
bun run build
bun run check:package
```

The build produces:

- `dist/index.js` — server entry with the settings RPC;
- `dist/rpc.js` — shared RPC contract;
- `dist/tui.js` — TUI settings command;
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

- `lint.yml` — `bun run typecheck`;
- `test.yml` — `bun test`;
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
