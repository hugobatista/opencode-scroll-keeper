import { expect, test } from "bun:test"
import { DEFAULT_SETTINGS, sanitizeSettings, settingsFromEnvelope } from "../src/settings"

test("falls back to defaults", () => {
  expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS)
})

test("keeps valid values and drops unknown fields", () => {
  expect(sanitizeSettings({ enabled: false, debug: true, extra: true })).toEqual({
    enabled: false,
    debug: true,
  })
})

test("reads the RPC envelope", () => {
  expect(settingsFromEnvelope({ settings: { enabled: true, debug: true } })).toEqual({
    enabled: true,
    debug: true,
  })
})
