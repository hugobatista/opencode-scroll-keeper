import { expect, test } from "bun:test"
import type { Saved } from "../src/anchor"
import { resolveOpenAction } from "../src/placement"
import type { BottomPlacement } from "../src/settings"

const saved = (atBottom: boolean): Saved => ({
  top: atBottom ? 100 : 40,
  max: 100,
  atBottom,
  rowKey: atBottom ? "last" : "middle",
  delta: 0,
  lastRowKey: "last",
  savedAt: 0,
})

const placements: readonly BottomPlacement[] = ["follow", "keep", "last-turn"]

test("restores a mid-reply position in every placement", () => {
  for (const placement of placements) {
    for (const idle of [true, false]) {
      expect(resolveOpenAction({ placement, saved: saved(false), idle })).toBe("restore-exact")
    }
  }
})

test("follow always ends at the bottom", () => {
  expect(resolveOpenAction({ placement: "follow", saved: saved(true), idle: true })).toBe("end")
  expect(resolveOpenAction({ placement: "follow", saved: undefined, idle: true })).toBe("end")
})

test("keep preserves a saved bottom position", () => {
  expect(resolveOpenAction({ placement: "keep", saved: saved(true), idle: true })).toBe("keep-saved")
  expect(resolveOpenAction({ placement: "keep", saved: undefined, idle: true })).toBe("end")
})

test("last-turn places only while idle", () => {
  expect(resolveOpenAction({ placement: "last-turn", saved: saved(true), idle: true })).toBe("place-last-turn")
  expect(resolveOpenAction({ placement: "last-turn", saved: undefined, idle: true })).toBe("place-last-turn")
  expect(resolveOpenAction({ placement: "last-turn", saved: saved(true), idle: false })).toBe("end")
  expect(resolveOpenAction({ placement: "last-turn", saved: undefined, idle: false })).toBe("end")
})

test("a mid-reply position wins over last-turn", () => {
  expect(resolveOpenAction({ placement: "last-turn", saved: saved(false), idle: true })).toBe("restore-exact")
})
