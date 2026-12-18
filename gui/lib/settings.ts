export const BOTTOM_PLACEMENTS = ["native", "last-turn", "last-turn-on-new-output"] as const

export type BottomPlacement = (typeof BOTTOM_PLACEMENTS)[number]

export type PlacementOption<T extends string> = {
  readonly value: T
  readonly labelKey: string
  readonly descriptionKey: string
}

export const BOTTOM_PLACEMENT_OPTIONS: readonly PlacementOption<BottomPlacement>[] = [
  {
    value: "native",
    labelKey: "placement.bottom.native",
    descriptionKey: "placement.bottom.native.description",
  },
  {
    value: "last-turn",
    labelKey: "placement.bottom.lastTurn",
    descriptionKey: "placement.bottom.lastTurn.description",
  },
  {
    value: "last-turn-on-new-output",
    labelKey: "placement.bottom.lastTurnOnNewOutput",
    descriptionKey: "placement.bottom.lastTurnOnNewOutput.description",
  },
]

export const STREAM_PLACEMENTS = ["native", "start", "reply-start"] as const

export type StreamPlacement = (typeof STREAM_PLACEMENTS)[number]

export const STREAM_PLACEMENT_OPTIONS: readonly PlacementOption<StreamPlacement>[] = [
  {
    value: "native",
    labelKey: "placement.stream.native",
    descriptionKey: "placement.stream.native.description",
  },
  {
    value: "start",
    labelKey: "placement.stream.start",
    descriptionKey: "placement.stream.start.description",
  },
  {
    value: "reply-start",
    labelKey: "placement.stream.replyStart",
    descriptionKey: "placement.stream.replyStart.description",
  },
]

export type PluginSettings = {
  /** Apply the plugin's extra placements. Native scrolling keeps working when this is off. */
  readonly enabled: boolean
  /**
   * What to do when a session opens at its end or without a native saved place.
   * `native` leaves the native restore and end-follow behavior alone.
   * The last-turn modes scroll to the start of the last turn (the first assistant
   * text when present, else the last prompt) once the session is idle.
   */
  readonly bottomPlacement: BottomPlacement
  /**
   * What sending a prompt does while its reply streams. `native` leaves the
   * native behavior and the app's "Scroll to bottom on submit" setting alone.
   */
  readonly streamPlacement: StreamPlacement
  /** Write `[scroll-keeper]` lines to the plugin log file on the server. */
  readonly debug: boolean
}

export const DEFAULT_SETTINGS: PluginSettings = {
  enabled: true,
  bottomPlacement: "native",
  streamPlacement: "native",
  debug: false,
}

export function isBottomPlacement(value: unknown): value is BottomPlacement {
  return typeof value === "string" && (BOTTOM_PLACEMENTS as readonly string[]).includes(value)
}

export function isStreamPlacement(value: unknown): value is StreamPlacement {
  return typeof value === "string" && (STREAM_PLACEMENTS as readonly string[]).includes(value)
}

/** Both last-turn placements align the first assistant text of the last turn; only one requires new output. */
export function isLastTurnPlacement(value: BottomPlacement): boolean {
  return value === "last-turn" || value === "last-turn-on-new-output"
}

/** Both start placements follow a short turn and hold its anchor once it can fill the window. */
export function holdsStreamPlacement(value: StreamPlacement): boolean {
  return value === "start" || value === "reply-start"
}

/** Old end-placement values are native behavior in OpenCode 2.6; last-turn values keep their meaning. */
function bottomPlacementFrom(record: Record<string, unknown>): BottomPlacement {
  if (isBottomPlacement(record.bottomPlacement)) return record.bottomPlacement
  return DEFAULT_SETTINGS.bottomPlacement
}

/** Old follow/keep values are native behavior in OpenCode 2.6; hold values keep their meaning. */
function streamPlacementFrom(record: Record<string, unknown>): StreamPlacement {
  if (isStreamPlacement(record.streamPlacement)) return record.streamPlacement
  return DEFAULT_SETTINGS.streamPlacement
}

/** Normalize stored or received settings, falling back per field and dropping removed fields. */
export function sanitizeSettings(value: unknown): PluginSettings {
  const record = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {}
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : DEFAULT_SETTINGS.enabled,
    bottomPlacement: bottomPlacementFrom(record),
    streamPlacement: streamPlacementFrom(record),
    debug: typeof record.debug === "boolean" ? record.debug : DEFAULT_SETTINGS.debug,
  }
}

function envelopeCandidate(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  if (record.settings !== undefined) return record
  const data = record.data
  if (data !== null && typeof data === "object") {
    const nested = data as Record<string, unknown>
    if (nested.settings !== undefined) return nested
  }
  return undefined
}

/** Read a valid `{ settings }` envelope, or undefined when the value is not one. */
export function readSettingsEnvelope(value: unknown): PluginSettings | undefined {
  const envelope = envelopeCandidate(value)
  if (!envelope) return undefined
  const raw = envelope.settings
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined
  return sanitizeSettings(raw)
}

/** Read the `{ settings }` envelope used by the RPC methods and event, falling back to defaults. */
export function settingsFromEnvelope(value: unknown): PluginSettings {
  return readSettingsEnvelope(value) ?? sanitizeSettings(undefined)
}

export function sameSettings(a: PluginSettings, b: PluginSettings): boolean {
  return (
    a.enabled === b.enabled &&
    a.bottomPlacement === b.bottomPlacement &&
    a.streamPlacement === b.streamPlacement &&
    a.debug === b.debug
  )
}
