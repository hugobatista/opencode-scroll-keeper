export const RETENTIONS = ["7d", "30d", "90d", "180d", "1y", "all", "never"] as const

export type Retention = (typeof RETENTIONS)[number]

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
  /** When you left at the bottom and new output arrived, keep the old position. */
  readonly preserveOnNewOutput: boolean
  /** When you send a prompt, jump to the newest content and follow the reply. */
  readonly followOnSend: boolean
  /** Restore on Home → Back, reload and a fresh open, not only on a direct switch. */
  readonly restoreOnReopen: boolean
  /** Save new positions in the app storage so they survive a reload. Shared by all Desktop windows. */
  readonly persistAcrossReload: boolean
  /** How old a saved position may be when the Prune button runs. */
  readonly pruneRetention: Retention
  /** Write `[scroll-keeper]` lines to the Desktop renderer log. */
  readonly debug: boolean
}

export const DEFAULT_SETTINGS: PluginSettings = {
  enabled: true,
  preserveOnNewOutput: true,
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
    preserveOnNewOutput:
      typeof record.preserveOnNewOutput === "boolean"
        ? record.preserveOnNewOutput
        : DEFAULT_SETTINGS.preserveOnNewOutput,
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
