#!/usr/bin/env bash
set -euo pipefail

repo="${OPENCODE_REPO:-sst/opencode}"

# Newest OpenCode release that still ships the legacy `@opencode/plugin/gui`
# API this Desktop plugin builds against. OpenCode 2.6.0 moved GUI plugins to
# Psychoscript; bump this pin once the plugin migrates.
version="${OPENCODE_HOST_VERSION:-2.5.1}"
version="${version#v}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "invalid OpenCode version: $version" >&2; exit 1; }
tag="v$version"

pkg=$(curl -fsSL --retry 3 --max-time 30 --max-filesize 1048576 "https://raw.githubusercontent.com/$repo/$tag/package.json")
pkg_version=$(jq -er '.version // empty' <<<"$pkg" 2>/dev/null) || { echo "could not read package.json for $tag" >&2; exit 1; }
if [ "$pkg_version" != "$version" ]; then
  echo "tag $tag package.json version $pkg_version does not match $version" >&2
  exit 1
fi

bun_version=$(printf '%s' "$pkg" | jq -r '.packageManager // empty' | sed -n 's/^bun@//p')
[[ "$bun_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "could not resolve Bun for $tag" >&2; exit 1; }

echo "OpenCode $tag -> Bun $bun_version" >&2

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  printf 'opencode=%s\nbun=%s\n' "$version" "$bun_version" >> "$GITHUB_OUTPUT"
else
  printf 'opencode=%s\nbun=%s\n' "$version" "$bun_version"
fi
