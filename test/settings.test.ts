import { expect, test } from "bun:test"
import { DEFAULT_SETTINGS, sanitizeSettings, settingsFromEnvelope } from "../src/settings"

test("falls back to defaults", () => {
  expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS)
})

test("keeps valid values and drops unknown fields", () => {
  expect(
    sanitizeSettings({
      enabled: false,
      preserveOnNewOutput: false,
      restoreOnReopen: false,
      persistAcrossReload: false,
      pruneRetention: "90d",
      debug: true,
      extra: true,
    }),
  ).toEqual({
    enabled: false,
    preserveOnNewOutput: false,
    restoreOnReopen: false,
    persistAcrossReload: false,
    pruneRetention: "90d",
    debug: true,
  })
})

test("falls back for an unknown retention", () => {
  expect(sanitizeSettings({ pruneRetention: "2d" }).pruneRetention).toBe(DEFAULT_SETTINGS.pruneRetention)
})

test("reads the RPC envelope", () => {
  expect(
    settingsFromEnvelope({
      settings: {
        enabled: true,
        preserveOnNewOutput: true,
        restoreOnReopen: true,
        persistAcrossReload: true,
        pruneRetention: "1y",
        debug: true,
      },
    }),
  ).toEqual({
    enabled: true,
    preserveOnNewOutput: true,
    restoreOnReopen: true,
    persistAcrossReload: true,
    pruneRetention: "1y",
    debug: true,
  })
})
