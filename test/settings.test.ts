import { expect, test } from "bun:test"
import {
  BOTTOM_PLACEMENTS,
  DEFAULT_SETTINGS,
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
      followOnSend: true,
      restoreOnReopen: false,
      persistAcrossReload: false,
      pruneRetention: "90d",
      debug: true,
      extra: true,
    }),
  ).toEqual({
    enabled: false,
    bottomPlacement: "last-turn",
    followOnSend: true,
    restoreOnReopen: false,
    persistAcrossReload: false,
    pruneRetention: "90d",
    debug: true,
  })
})

test("defaults follow on send off", () => {
  expect(DEFAULT_SETTINGS.followOnSend).toBe(false)
})

test("defaults to keeping the position", () => {
  expect(DEFAULT_SETTINGS.bottomPlacement).toBe("keep")
})

test("accepts every bottom placement", () => {
  for (const placement of BOTTOM_PLACEMENTS) {
    expect(sanitizeSettings({ bottomPlacement: placement }).bottomPlacement).toBe(placement)
  }
})

test("recognizes both last-turn placements", () => {
  expect(isLastTurnPlacement("last-turn")).toBe(true)
  expect(isLastTurnPlacement("last-turn-on-new-output")).toBe(true)
  expect(isLastTurnPlacement("keep")).toBe(false)
})

test("falls back for an unknown bottom placement", () => {
  expect(sanitizeSettings({ bottomPlacement: "bottom" }).bottomPlacement).toBe(DEFAULT_SETTINGS.bottomPlacement)
})

test("migrates the old preserve on new output setting", () => {
  expect(sanitizeSettings({ preserveOnNewOutput: true }).bottomPlacement).toBe("keep")
  expect(sanitizeSettings({ preserveOnNewOutput: false }).bottomPlacement).toBe("follow")
})

test("prefers the new setting over the old one", () => {
  expect(
    sanitizeSettings({ preserveOnNewOutput: true, bottomPlacement: "last-turn" }).bottomPlacement,
  ).toBe("last-turn")
  expect(
    sanitizeSettings({ preserveOnNewOutput: false, bottomPlacement: "keep" }).bottomPlacement,
  ).toBe("keep")
})

test("falls back for a non-boolean follow on send", () => {
  expect(sanitizeSettings({ followOnSend: "yes" }).followOnSend).toBe(false)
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
        followOnSend: true,
        restoreOnReopen: true,
        persistAcrossReload: true,
        pruneRetention: "1y",
        debug: true,
      },
    }),
  ).toEqual({
    enabled: true,
    bottomPlacement: "follow",
    followOnSend: true,
    restoreOnReopen: true,
    persistAcrossReload: true,
    pruneRetention: "1y",
    debug: true,
  })
})

test("migrates the old setting from an RPC envelope", () => {
  expect(
    settingsFromEnvelope({
      settings: {
        enabled: true,
        preserveOnNewOutput: false,
        followOnSend: false,
        restoreOnReopen: true,
        persistAcrossReload: true,
        pruneRetention: "30d",
        debug: false,
      },
    }).bottomPlacement,
  ).toBe("follow")
})
