export type PluginSettings = {
  /** Keep the Desktop timeline position when returning to a session. */
  readonly enabled: boolean
  /** Write `[scroll-keeper]` lines to the Desktop renderer log. */
  readonly debug: boolean
}

export const DEFAULT_SETTINGS: PluginSettings = {
  enabled: true,
  debug: false,
}

/** Normalize stored or received settings, falling back per field. */
export function sanitizeSettings(value: unknown): PluginSettings {
  const record = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {}
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : DEFAULT_SETTINGS.enabled,
    debug: typeof record.debug === "boolean" ? record.debug : DEFAULT_SETTINGS.debug,
  }
}

/** Read the `{ settings }` envelope used by the RPC methods and event. */
export function settingsFromEnvelope(value: unknown): PluginSettings {
  const record = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {}
  return sanitizeSettings(record.settings)
}
