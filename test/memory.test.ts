import { expect, test } from "bun:test"
import { Schema } from "effect"
import { ScrollMemorySchema } from "../src/memory"

test("decodes saved entries and keeps optional rows", () => {
  const value = Schema.decodeUnknownSync(ScrollMemorySchema)({
    entries: {
      "sidecar\nses_1": {
        top: 120,
        max: 400,
        atBottom: false,
        rowKey: "row-a",
        delta: -12,
        lastRowKey: "row-z",
        contentHeight: 520,
        savedAt: 1_700_000_000_000,
      },
      "sidecar\nses_2": { top: 0, max: 0, atBottom: true, savedAt: 1_700_000_000_000 },
    },
  })

  expect(value.entries["sidecar\nses_1"]?.rowKey).toBe("row-a")
  expect(value.entries["sidecar\nses_1"]?.contentHeight).toBe(520)
  expect(value.entries["sidecar\nses_2"]?.rowKey).toBeUndefined()
  expect(value.entries["sidecar\nses_2"]?.contentHeight).toBeUndefined()
})

test("rejects a malformed entry", () => {
  expect(() => Schema.decodeUnknownSync(ScrollMemorySchema)({ entries: { broken: { top: "nope" } } })).toThrow()
})
