/**
 * Package smoke check, run after `bun run build`.
 * Verifies exports and packaged files, the Psychoscript manifest/version sync,
 * and that the GUI folder has no legacy or forbidden imports.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const root = join(import.meta.dir, "..")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  version?: string
  files?: string[]
  exports?: Record<string, unknown>
  engines?: Record<string, string>
  peerDependencies?: Record<string, string>
}
const manifestPath = join(root, "gui", "plugin.toml")

function fail(message: string): never {
  console.error(`check:package FAIL ${message}`)
  process.exit(1)
}

function fileOf(entry: unknown): string | undefined {
  if (typeof entry === "string") return entry
  if (entry !== null && typeof entry === "object") {
    const record = entry as Record<string, unknown>
    for (const key of ["import", "default", "types"]) {
      const value = record[key]
      if (typeof value === "string") return value
    }
  }
  return undefined
}

for (const [name, entry] of Object.entries(pkg.exports ?? {})) {
  const file = fileOf(entry)
  if (file === undefined) fail(`export ${name} has no file`)
  if (!existsSync(join(root, file))) fail(`export ${name} points at missing ${file}`)
}

if (pkg.exports?.["./gui-experimental"] !== "./gui/plugin.toml") {
  fail("./gui-experimental must target ./gui/plugin.toml")
}

for (const file of [
  "dist/index.js",
  "dist/index.d.ts",
  "dist/server.js",
  "dist/rpc.js",
  "dist/rpc.d.ts",
  "dist/src/index.d.ts",
  "dist/src/rpc.d.ts",
  "dist/gui/lib/settings.d.ts",
  "dist/gui/lib/contracts.d.ts",
  "dist/gui/lib/policy.d.ts",
]) {
  if (!existsSync(join(root, file))) fail(`missing ${file}`)
}
for (const legacy of ["dist/gui-experimental.cjs", "src/gui.tsx", "src/keeper.ts", "vite.config.ts", "tsconfig.gui.json"]) {
  if (existsSync(join(root, legacy))) fail(`legacy artifact still present: ${legacy}`)
}

if (!existsSync(manifestPath)) fail("missing gui/plugin.toml")
const manifest = readFileSync(manifestPath, "utf8")
const value = (key: string): string | undefined => manifest.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, "m"))?.[1]

if (value("id") !== "scroll-keeper") fail("gui/plugin.toml id must be scroll-keeper")
if (value("name") === undefined) fail("gui/plugin.toml is missing name")
if (value("version") !== pkg.version) {
  fail(`gui/plugin.toml version (${value("version")}) does not match package.json (${pkg.version})`)
}
if (value("contract") !== "1.21") fail("gui/plugin.toml contract must be 1.21")
if (pkg.engines?.opencode !== ">=2.7.0") fail("package.json engines.opencode must be >=2.7.0")
if (pkg.peerDependencies?.["@opencode/plugin"] !== ">=2.7.0") {
  fail("package.json peerDependencies @opencode/plugin must be >=2.7.0")
}
const entry = value("entry")
if (entry === undefined) fail("gui/plugin.toml is missing entry")
if (!existsSync(join(root, "gui", entry))) fail(`gui entry ${entry} is missing`)
const capabilities = manifest.match(/^capabilities\s*=\s*\[(.*?)\]/m)?.[1] ?? ""
const capabilityList = [...capabilities.matchAll(/"([^"]+)"/g)].map((match) => match[1])
if (capabilityList.length !== 1 || capabilityList[0] !== "server-write") {
  fail(`expected only server-write capability, found: ${capabilityList.join(", ") || "none"}`)
}
if (!/\[\[stores\]\][\s\S]*?name\s*=\s*"seen"[\s\S]*?scope\s*=\s*"session"/.test(manifest)) {
  fail('gui/plugin.toml must declare the session store "seen"')
}
if (!["dist", "gui", "README.md", "LICENSE"].every((item) => (pkg.files ?? []).includes(item))) {
  fail("package.json files must include dist, gui, README.md and LICENSE")
}

for (const file of ["gui/init.tsx", "gui/tsconfig.json", "gui/locales/en.json"]) {
  if (!existsSync(join(root, file))) fail(`missing ${file}`)
}

const locales = JSON.parse(readFileSync(join(root, "gui", "locales", "en.json"), "utf8")) as Record<string, unknown>
if (locales === null || Array.isArray(locales) || typeof locales !== "object") fail("locales/en.json must be a flat object")
for (const [key, text] of Object.entries(locales)) {
  if (typeof text !== "string") fail(`locale ${key} is not a string`)
}

function walk(directory: string): string[] {
  const files: string[] = []
  for (const name of readdirSync(directory)) {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) files.push(...walk(path))
    else files.push(path)
  }
  return files
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")
}

const guiFiles = walk(join(root, "gui")).filter((file) => /\.(ts|tsx|js|jsx)$/.test(file))
const allowedImports = new Set(["@opencode/plugin", "@opencode/ui"])
const importPattern = /(?:from\s+|require\(\s*)["']([^"']+)["']/g
for (const file of guiFiles) {
  const source = stripComments(readFileSync(file, "utf8"))
  if (/\bserver\s*:\s*["']\*["']|\ballServers\s*:\s*true\b/.test(source)) {
    fail(`${relative(root, file)} uses server: "*" or allServers; omit the filter (a server-delivered plugin is pinned to its origin) and filter event.serverId`)
  }
  for (const match of source.matchAll(importPattern)) {
    const specifier = match[1]
    if (specifier === undefined) continue
    if (allowedImports.has(specifier)) continue
    if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
      fail(`${relative(root, file)} imports forbidden module ${specifier}`)
    }
    if (specifier.startsWith("../")) fail(`${relative(root, file)} imports outside the manifest folder: ${specifier}`)
  }
  if (/\b(?:document|window|HTMLElement|CSS\.escape|WheelEvent|requestAnimationFrame|localStorage|fetch)\b/.test(source)) {
    fail(`${relative(root, file)} uses a forbidden DOM/browser API`)
  }
}

const pureFiles = walk(join(root, "gui", "lib")).filter((file) => /\.(ts|tsx|js|jsx)$/.test(file))
for (const file of pureFiles) {
  const source = stripComments(readFileSync(file, "utf8"))
  for (const match of source.matchAll(importPattern)) {
    const specifier = match[1]
    if (specifier === undefined) continue
    if (!specifier.startsWith("./")) fail(`${relative(root, file)} pure library must use relative imports only: ${specifier}`)
  }
  if (/\b(?:process|Buffer|node:|bun:|@opencode\/|effect|solid-js)\b/.test(source)) {
    fail(`${relative(root, file)} pure library uses a forbidden host/node import or global`)
  }
}

console.log(
  `check:package ok · ${Object.keys(pkg.exports ?? {}).length} exports · manifest v${pkg.version} · ${guiFiles.length} GUI files`,
)
