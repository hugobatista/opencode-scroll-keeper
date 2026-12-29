# Contributing to opencode-scroll-keeper

Thank you for considering contributing to opencode-scroll-keeper! Before diving in, please read these guidelines carefully.

## Before You Write Any Code

**Open an issue first.** For anything beyond a small bug fix, typo, or documentation improvement, please open an issue and wait for a response before writing code. This can save you hours of work on something that won't be merged.

If an issue already exists, comment on it to signal your intent so work isn't duplicated.

## Pull Request Size

**Keep PRs small and focused on a single concern.**

- **Target under ~300 lines changed** (excluding lock files and generated code)
- **One PR = one thing.** Don't bundle a bug fix with a refactor with a new feature
- If your change is naturally large, break it into a chain of smaller PRs

PRs that are too large to review efficiently will be asked to be split.

## Prerequisites

- **Bun** (installed globally) — see [bun.sh](https://bun.sh)
- **Node.js >= 18** for the migration/static verification scripts
- **OpenCode 2.7.x** for host validation (`opencode-desktop` for GUI checks)

CI does not pin Bun. It reads the Bun version embedded in the latest stable
OpenCode release and uses it for install, build and tests. The lint and test
jobs run against both the minimum supported host SDK (`2.7.0`) and the latest
stable SDK on top of the locked baseline. Run `bun run check:host` to compare your
local Bun with the host.

## Getting Started

1. **Fork the repository** on GitHub
2. **Clone your fork** locally:
   ```sh
   git clone https://github.com/YOUR_USERNAME/opencode-scroll-keeper.git
   ```
3. **Create a branch** with a descriptive name:
   ```sh
   git checkout -b fix/description-of-fix
   # or
   git checkout -b feat/description-of-feature
   ```
4. Install dependencies:
   ```sh
   bun install
   ```
5. **Make your changes** and validate before pushing:
   ```sh
   bun run typecheck && bun run build && bun test && bun run check:package && bun run check:tarball
   ```
6. **Push and open a PR** against the `main` branch, filling in the PR template completely.

## Plugin-specific notes

- **No dual GUI.** The `0.3.1` release is frozen for OpenCode `<2.6`; `0.4.2`
  is the last release for OpenCode 2.6.x, and `main` targets OpenCode
  `>=2.7.0` with a Psychoscript GUI (`gui/plugin.toml`, zero-build TS/TSX). Do
  not reintroduce Vite, Solid, `effect` or `@opencode/plugin/gui` into the GUI.
- **GUI confinement.** `gui/` may import only files inside that folder plus
  `@opencode/plugin` and `@opencode/ui`; no DOM, CSS, Node/Bun, npm packages,
  `@opencode/client` or `effect`. The host reads and hashes every file in `gui/`
  for the trust prompt.
- **Shared pure kernel.** Pure settings normalization, RPC contract schemas and
  placement policy live under `gui/lib/` and are imported by the server with
  relative paths. `bun run check:package` enforces the purity rule (relative
  imports only, no host/Node/DOM globals). Keep host-bound `Rpc.define(...)`
  calls in `src/` only.
- **Native scroll memory belongs to OpenCode.** Do not add a DOM shim,
  saved-position store or prune UI back. The plugin only uses host services
  (`Timeline`, `Sessions`, `Store`, `Server`) and its own `seen` session store
  signature for `last-turn-on-new-output`.
- **Settings live in the server's plugin storage** and are edited through the
  shared settings page; do not add a separate config file for user-changeable
  settings.
- **Host validation.** OpenCode Desktop 2.7.x is required for visual, trust
  prompt and stream-hold checks (`opencode-desktop --plugin-dir gui
  --plugin-hot`, `--plugin-index`). Remember to restart the background service
  (`opencode service restart`) after changing `exports`/the GUI target;
  restarting only the Desktop window keeps stale entrypoints cached.
- **Upstream requests.** The remaining plugin behavior covers
  [anomalyco/opencode#54572](https://github.com/anomalyco/opencode/issues/54572)
  and [#64578](https://github.com/anomalyco/opencode/issues/64578). If a request
  belongs in OpenCode itself, say so and consider opening it upstream.

## Issue reports

- For bug reports, include the plugin and OpenCode Desktop versions, the
  relevant README/known-limitations check, and the session/scroll steps that
  reproduce the issue. Include whether the native `Scroll to bottom on submit`
  setting is on when reporting stream-hold behavior.
- For GUI issues after upgrading from `0.3.x`, confirm the background service
  was restarted and the log does not still mention `dist/gui-experimental.cjs`.

## Pre-release checklist

```sh
bun install
bun run typecheck
bun run build
bun test
bun run check:package
bun run check:tarball
npm pack --dry-run
```

Inspect the pack list (`dist/`, `gui/`, `README.md`, `LICENSE` only). Scan for
secrets before `npm publish`. Do not publish, tag or create a release without
explicit authorization; `create_draft_release.yml` prepares a draft only.

## Response Time Expectations

Reviews may take a few days depending on availability. A PR sitting without a response is not a rejection. Please feel free to leave a polite ping after a week if there's been no activity.

## Thank You

Every contribution makes a real difference. Thank you for taking the time to improve opencode-scroll-keeper!
