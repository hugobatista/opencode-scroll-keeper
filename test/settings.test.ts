import { expect, test } from "bun:test"
import en from "../gui/locales/en.json"
import {
  BOTTOM_PLACEMENTS,
  BOTTOM_PLACEMENT_OPTIONS,
  DEFAULT_SETTINGS,
  STREAM_PLACEMENTS,
  STREAM_PLACEMENT_OPTIONS,
  holdsStreamPlacement,
  isLastTurnPlacement,
  readSettingsEnvelope,
  sameSettings,
  sanitizeSettings,
  settingsFromEnvelope,
} from "../gui/lib/settings"

test("falls back to defaults", () => {
  expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS)
})

test("defaults to native placement in both directions", () => {
  expect(DEFAULT_SETTINGS.bottomPlacement).toBe("native")
  expect(DEFAULT_SETTINGS.streamPlacement).toBe("native")
})

test("keeps valid values and drops removed fields", () => {
  expect(
    sanitizeSettings({
      enabled: false,
      bottomPlacement: "last-turn",
      streamPlacement: "start",
      restoreOnReopen: false,
      persistAcrossReload: false,
      pruneRetention: "90d",
      debug: true,
      extra: true,
    }),
  ).toEqual({
    enabled: false,
    bottomPlacement: "last-turn",
    streamPlacement: "start",
    debug: true,
  })
})

test("accepts every bottom and stream placement", () => {
  for (const placement of BOTTOM_PLACEMENTS) {
    expect(sanitizeSettings({ bottomPlacement: placement }).bottomPlacement).toBe(placement)
  }
  for (const placement of STREAM_PLACEMENTS) {
    expect(sanitizeSettings({ streamPlacement: placement }).streamPlacement).toBe(placement)
  }
})

test("every placement has an option, in order", () => {
  expect(BOTTOM_PLACEMENT_OPTIONS.map((option) => option.value)).toEqual([...BOTTOM_PLACEMENTS])
  expect(STREAM_PLACEMENT_OPTIONS.map((option) => option.value)).toEqual([...STREAM_PLACEMENTS])
})

test("every placement option has label and explanation copy", () => {
  const catalog: Record<string, string> = en
  for (const option of [...BOTTOM_PLACEMENT_OPTIONS, ...STREAM_PLACEMENT_OPTIONS]) {
    expect(option.labelKey.length).toBeGreaterThan(0)
    expect(option.descriptionKey.length).toBeGreaterThan(0)
    expect(Object.hasOwn(catalog, option.labelKey)).toBe(true)
    expect(Object.hasOwn(catalog, option.descriptionKey)).toBe(true)
    expect(catalog[option.labelKey]?.length).toBeGreaterThan(0)
    expect(catalog[option.descriptionKey]?.length).toBeGreaterThan(0)
  }
  expect(catalog["settings.bottom.rowTitle"]).toBeTruthy()
  expect(catalog["settings.stream.rowTitle"]).toBeTruthy()
  expect(catalog["settings.stream.hint"]).toBeTruthy()
})

test("recognizes last-turn and hold placements", () => {
  expect(isLastTurnPlacement("last-turn")).toBe(true)
  expect(isLastTurnPlacement("last-turn-on-new-output")).toBe(true)
  expect(isLastTurnPlacement("native")).toBe(false)
  expect(holdsStreamPlacement("start")).toBe(true)
  expect(holdsStreamPlacement("reply-start")).toBe(true)
  expect(holdsStreamPlacement("native")).toBe(false)
})

test("migrates old end placement values to native", () => {
  expect(sanitizeSettings({ bottomPlacement: "follow" }).bottomPlacement).toBe("native")
  expect(sanitizeSettings({ bottomPlacement: "keep" }).bottomPlacement).toBe("native")
  expect(sanitizeSettings({ bottomPlacement: "last-turn" }).bottomPlacement).toBe("last-turn")
  expect(sanitizeSettings({ bottomPlacement: "last-turn-on-new-output" }).bottomPlacement).toBe(
    "last-turn-on-new-output",
  )
})

test("migrates old stream placement values to native but keeps hold modes", () => {
  expect(sanitizeSettings({ streamPlacement: "follow" }).streamPlacement).toBe("native")
  expect(sanitizeSettings({ streamPlacement: "keep" }).streamPlacement).toBe("native")
  expect(sanitizeSettings({ streamPlacement: "start" }).streamPlacement).toBe("start")
  expect(sanitizeSettings({ streamPlacement: "reply-start" }).streamPlacement).toBe("reply-start")
})

test("drops the oldest migration fields", () => {
  expect(sanitizeSettings({ preserveOnNewOutput: true }).bottomPlacement).toBe("native")
  expect(sanitizeSettings({ followOnSend: true }).streamPlacement).toBe("native")
  expect(sanitizeSettings({ bottomPlacement: "last-turn", preserveOnNewOutput: true }).bottomPlacement).toBe(
    "last-turn",
  )
  expect(sanitizeSettings({ streamPlacement: "start", followOnSend: false }).streamPlacement).toBe("start")
})

test("falls back for unknown values", () => {
  expect(sanitizeSettings({ bottomPlacement: "bottom" }).bottomPlacement).toBe(DEFAULT_SETTINGS.bottomPlacement)
  expect(sanitizeSettings({ streamPlacement: "bottom" }).streamPlacement).toBe(DEFAULT_SETTINGS.streamPlacement)
})

test("reads the RPC envelope", () => {
  expect(
    settingsFromEnvelope({
      settings: {
        enabled: true,
        bottomPlacement: "last-turn",
        streamPlacement: "reply-start",
        debug: true,
      },
    }),
  ).toEqual({
    enabled: true,
    bottomPlacement: "last-turn",
    streamPlacement: "reply-start",
    debug: true,
  })
})

test("reads a nested event envelope defensively", () => {
  expect(
    settingsFromEnvelope({
      data: { settings: { enabled: false, bottomPlacement: "last-turn", debug: true } },
    }),
  ).toEqual({
    enabled: false,
    bottomPlacement: "last-turn",
    streamPlacement: "native",
    debug: true,
  })
})

test("rejects malformed event envelopes without inventing defaults", () => {
  expect(readSettingsEnvelope({})).toBeUndefined()
  expect(readSettingsEnvelope({ settings: null })).toBeUndefined()
  expect(readSettingsEnvelope({ data: { settings: [] } })).toBeUndefined()
  expect(readSettingsEnvelope({ settings: { enabled: false, bottomPlacement: "last-turn" } })).toEqual({
    enabled: false,
    bottomPlacement: "last-turn",
    streamPlacement: "native",
    debug: false,
  })
})

test("migrates old settings found in storage", () => {
  const settings = settingsFromEnvelope({
    settings: {
      enabled: true,
      bottomPlacement: "keep",
      streamPlacement: "follow",
      restoreOnReopen: true,
      persistAcrossReload: true,
      pruneRetention: "30d",
      debug: false,
    },
  })
  expect(settings).toEqual({
    enabled: true,
    bottomPlacement: "native",
    streamPlacement: "native",
    debug: false,
  })
})

test("compares normalized settings", () => {
  expect(sameSettings(DEFAULT_SETTINGS, sanitizeSettings(undefined))).toBe(true)
  expect(sameSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, debug: true })).toBe(false)
})
