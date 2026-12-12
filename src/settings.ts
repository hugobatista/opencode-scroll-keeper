export const RETENTIONS = ["7d", "30d", "90d", "180d", "1y", "all", "never"] as const

export type Retention = (typeof RETENTIONS)[number]

export const BOTTOM_PLACEMENTS = ["follow", "keep", "last-turn", "last-turn-on-new-output"] as const

export type BottomPlacement = (typeof BOTTOM_PLACEMENTS)[number]

export const BOTTOM_PLACEMENT_OPTIONS: readonly { value: BottomPlacement; label: string }[] = [
  { value: "follow", label: "Follow newest" },
  { value: "keep", label: "Keep my position" },
  { value: "last-turn", label: "Start of the last turn (always)" },
  { value: "last-turn-on-new-output", label: "Start of the last turn (new output)" },
]

export const RETENTION_OPTIONS: readonly { value: Retention; label: string }[] = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "180d", label: "180 days" },
  { value: "1y", label: "1 year" },
  { value: "all", label: "Everything" },
  { value: "never", label: "Never" },
]

export type PluginSettings = {
  /** Keep the Desktop timeline position when returning to a session. */
  readonly enabled: boolean
  /**
   * Where to land when a session opens at the end or has no saved position.
   * `last-turn` always starts at the newest prompt when the turn is taller than
   * the viewport; `last-turn-on-new-output` only does so after new output
   * arrived while away. Mid-reply positions are always restored exactly.
   */
  readonly bottomPlacement: BottomPlacement
  /** When you send a prompt, jump to the newest content and follow the reply. */
  readonly followOnSend: boolean
  /** Apply on Home → Back, reload and a fresh open, not only on a direct switch. */
  readonly restoreOnReopen: boolean
  /** Save new positions in the app storage so they survive a reload. Shared by all Desktop windows. */
  readonly persistAcrossReload: boolean
  /** How old a saved position may be when the Prune button runs. */
  readonly pruneRetention: Retention
  /** Write `[scroll-keeper]` lines to the plugin log file on the server. */
  readonly debug: boolean
}

export const DEFAULT_SETTINGS: PluginSettings = {
  enabled: true,
  bottomPlacement: "keep",
  followOnSend: false,
  restoreOnReopen: true,
  persistAcrossReload: true,
  pruneRetention: "30d",
  debug: false,
}

const DAY_MS = 86_400_000

const RETENTION_DAYS: Record<Exclude<Retention, "all" | "never">, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "180d": 180,
  "1y": 365,
}

export function isRetention(value: unknown): value is Retention {
  return typeof value === "string" && (RETENTIONS as readonly string[]).includes(value)
}

export function isBottomPlacement(value: unknown): value is BottomPlacement {
  return typeof value === "string" && (BOTTOM_PLACEMENTS as readonly string[]).includes(value)
}

/** Both last-turn placements target the last prompt; only one requires new output. */
export function isLastTurnPlacement(value: BottomPlacement): boolean {
  return value === "last-turn" || value === "last-turn-on-new-output"
}

/** The setting that replaced the old `preserveOnNewOutput` boolean. */
function bottomPlacementFrom(record: Record<string, unknown>): BottomPlacement {
  if (isBottomPlacement(record.bottomPlacement)) return record.bottomPlacement
  if (typeof record.preserveOnNewOutput === "boolean") {
    return record.preserveOnNewOutput ? "keep" : "follow"
  }
  return DEFAULT_SETTINGS.bottomPlacement
}

/** The cutoff for the Prune button, or a special mode for everything/never. */
export function retentionCutoff(retention: Retention, now: number): number | "all" | "never" {
  if (retention === "all" || retention === "never") return retention
  return now - RETENTION_DAYS[retention] * DAY_MS
}

/** Normalize stored or received settings, falling back per field. */
export function sanitizeSettings(value: unknown): PluginSettings {
  const record = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {}
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : DEFAULT_SETTINGS.enabled,
    bottomPlacement: bottomPlacementFrom(record),
    followOnSend:
      typeof record.followOnSend === "boolean" ? record.followOnSend : DEFAULT_SETTINGS.followOnSend,
    restoreOnReopen:
      typeof record.restoreOnReopen === "boolean" ? record.restoreOnReopen : DEFAULT_SETTINGS.restoreOnReopen,
    persistAcrossReload:
      typeof record.persistAcrossReload === "boolean"
        ? record.persistAcrossReload
        : DEFAULT_SETTINGS.persistAcrossReload,
    pruneRetention: isRetention(record.pruneRetention) ? record.pruneRetention : DEFAULT_SETTINGS.pruneRetention,
    debug: typeof record.debug === "boolean" ? record.debug : DEFAULT_SETTINGS.debug,
  }
}

/** Read the `{ settings }` envelope used by the RPC methods and event. */
export function settingsFromEnvelope(value: unknown): PluginSettings {
  const record = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {}
  return sanitizeSettings(record.settings)
}
