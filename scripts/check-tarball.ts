/**
 * Package tarball smoke check.
 *
 * Runs `npm pack --dry-run --json` and verifies that the files npm would
 * publish include every `files` entry, every `exports` target and the GUI
 * manifest folder from package.json. This catches a manifest that points at
 * files the tarball does not contain.
 */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

type ExportEntry = string | { [key: string]: ExportEntry } | null

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
  files?: string[]
  exports?: Record<string, ExportEntry>
}

function fail(message: string): never {
  console.error(`check:tarball FAIL ${message}`)
  process.exit(1)
}

function exportTargets(entry: ExportEntry): string[] {
  if (typeof entry === "string") return [entry]
  if (entry === null || typeof entry !== "object") return []
  return Object.values(entry).flatMap(exportTargets)
}

const output = execFileSync("npm", ["pack", "--dry-run", "--json"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
})
const [pack] = JSON.parse(output) as Array<{ files: Array<{ path: string }> }>
if (!pack) fail("npm pack returned no package")

const published = new Set(pack.files.map((file) => file.path))

function normalize(path: string): string {
  return path.replace(/^\.\//, "")
}

function matchesFile(entry: string): boolean {
  const normalized = normalize(entry)
  if (published.has(normalized)) return true
  // `files` entries may be directories (e.g. "dist").
  return [...published].some((path) => path.startsWith(`${normalized}/`))
}

for (const entry of pkg.files ?? []) {
  if (!matchesFile(entry)) fail(`files entry is not in the tarball: ${entry}`)
}

for (const [name, entry] of Object.entries(pkg.exports ?? {})) {
  for (const target of exportTargets(entry)) {
    const normalized = normalize(target)
    if (!published.has(normalized)) {
      fail(`export ${name} points at a file missing from the tarball: ${normalized}`)
    }
  }
}

for (const file of [
  "gui/plugin.toml",
  "gui/init.tsx",
  "gui/tsconfig.json",
  "gui/lib/settings.ts",
  "gui/lib/contracts.ts",
  "gui/lib/policy.ts",
  "gui/locales/en.json",
  "dist/index.js",
  "dist/server.js",
  "dist/rpc.js",
]) {
  if (!published.has(file)) fail(`missing from tarball: ${file}`)
}
if (published.has("dist/gui-experimental.cjs")) fail("legacy GUI bundle must not be in the tarball")

console.log(
  `check:tarball ok · ${published.size} files · ${Object.keys(pkg.exports ?? {}).length} exports`,
)
