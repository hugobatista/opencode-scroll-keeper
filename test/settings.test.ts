import { expect, test } from "bun:test"
import {
  BOTTOM_PLACEMENTS,
  BOTTOM_PLACEMENT_OPTIONS,
  DEFAULT_SETTINGS,
  STREAM_PLACEMENTS,
  STREAM_PLACEMENT_OPTIONS,
  holdsStreamPlacement,
  isLastTurnPlacement,
  sanitizeSettings,
  settingsFromEnvelope,
} from "../src/settings"

test("falls back to defaults", () => {
  expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS)
})

test("keeps valid values and drops unknown fields", () => {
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
    restoreOnReopen: false,
    persistAcrossReload: false,
    pruneRetention: "90d",
    debug: true,
  })
})

test("defaults to keeping the position while a reply streams", () => {
  expect(DEFAULT_SETTINGS.streamPlacement).toBe("keep")
})

test("defaults to keeping the position", () => {
  expect(DEFAULT_SETTINGS.bottomPlacement).toBe("keep")
})

test("accepts every bottom placement", () => {
  for (const placement of BOTTOM_PLACEMENTS) {
    expect(sanitizeSettings({ bottomPlacement: placement }).bottomPlacement).toBe(placement)
  }
})

test("accepts every stream placement", () => {
  for (const placement of STREAM_PLACEMENTS) {
    expect(sanitizeSettings({ streamPlacement: placement }).streamPlacement).toBe(placement)
  }
})

test("every placement has an option, in order", () => {
  expect(BOTTOM_PLACEMENT_OPTIONS.map((option) => option.value)).toEqual([...BOTTOM_PLACEMENTS])
  expect(STREAM_PLACEMENT_OPTIONS.map((option) => option.value)).toEqual([...STREAM_PLACEMENTS])
})

test("recognizes both last-turn placements", () => {
  expect(isLastTurnPlacement("last-turn")).toBe(true)
  expect(isLastTurnPlacement("last-turn-on-new-output")).toBe(true)
  expect(isLastTurnPlacement("keep")).toBe(false)
})

test("recognizes both stream hold placements", () => {
  expect(holdsStreamPlacement("start")).toBe(true)
  expect(holdsStreamPlacement("reply-start")).toBe(true)
  expect(holdsStreamPlacement("follow")).toBe(false)
  expect(holdsStreamPlacement("keep")).toBe(false)
})

test("offers a separate label for keeping the reply start in view", () => {
  expect(STREAM_PLACEMENT_OPTIONS.find((option) => option.value === "reply-start")?.label).toBe(
    "Keep the reply start in view",
  )
})

test("falls back for an unknown bottom placement", () => {
  expect(sanitizeSettings({ bottomPlacement: "bottom" }).bottomPlacement).toBe(DEFAULT_SETTINGS.bottomPlacement)
})

test("falls back for an unknown stream placement", () => {
  expect(sanitizeSettings({ streamPlacement: "bottom" }).streamPlacement).toBe(DEFAULT_SETTINGS.streamPlacement)
})

test("migrates the old preserve on new output setting", () => {
  expect(sanitizeSettings({ preserveOnNewOutput: true }).bottomPlacement).toBe("keep")
  expect(sanitizeSettings({ preserveOnNewOutput: false }).bottomPlacement).toBe("follow")
})

test("migrates the old follow on send setting", () => {
  expect(sanitizeSettings({ followOnSend: true }).streamPlacement).toBe("follow")
  expect(sanitizeSettings({ followOnSend: false }).streamPlacement).toBe("keep")
  expect(sanitizeSettings({ followOnSend: "yes" }).streamPlacement).toBe(DEFAULT_SETTINGS.streamPlacement)
  expect(sanitizeSettings({ streamPlacement: "bottom", followOnSend: true }).streamPlacement).toBe("follow")
})

test("prefers the new settings over the old ones", () => {
  expect(
    sanitizeSettings({ preserveOnNewOutput: true, bottomPlacement: "last-turn" }).bottomPlacement,
  ).toBe("last-turn")
  expect(
    sanitizeSettings({ preserveOnNewOutput: false, bottomPlacement: "keep" }).bottomPlacement,
  ).toBe("keep")
  expect(sanitizeSettings({ followOnSend: true, streamPlacement: "start" }).streamPlacement).toBe("start")
  expect(sanitizeSettings({ followOnSend: false, streamPlacement: "follow" }).streamPlacement).toBe("follow")
})

test("falls back for an unknown retention", () => {
  expect(sanitizeSettings({ pruneRetention: "2d" }).pruneRetention).toBe(DEFAULT_SETTINGS.pruneRetention)
})

test("reads the RPC envelope", () => {
  expect(
    settingsFromEnvelope({
      settings: {
        enabled: true,
        bottomPlacement: "follow",
        streamPlacement: "follow",
        restoreOnReopen: true,
        persistAcrossReload: true,
        pruneRetention: "1y",
        debug: true,
      },
    }),
  ).toEqual({
    enabled: true,
    bottomPlacement: "follow",
    streamPlacement: "follow",
    restoreOnReopen: true,
    persistAcrossReload: true,
    pruneRetention: "1y",
    debug: true,
  })
})

test("migrates the old settings from an RPC envelope", () => {
  const settings = settingsFromEnvelope({
    settings: {
      enabled: true,
      preserveOnNewOutput: false,
      followOnSend: true,
      restoreOnReopen: true,
      persistAcrossReload: true,
      pruneRetention: "30d",
      debug: false,
    },
  })

  expect(settings.bottomPlacement).toBe("follow")
  expect(settings.streamPlacement).toBe("follow")
})
