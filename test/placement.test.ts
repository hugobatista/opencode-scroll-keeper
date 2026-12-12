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

const placements: readonly BottomPlacement[] = ["follow", "keep", "last-turn", "last-turn-on-new-output"]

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
  for (const placement of ["last-turn", "last-turn-on-new-output"] as const) {
    expect(resolveOpenAction({ placement, saved: saved(true), idle: true, hasNewOutput: true })).toBe(
      "place-last-turn",
    )
    expect(resolveOpenAction({ placement, saved: undefined, idle: true, hasNewOutput: false })).toBe(
      "place-last-turn",
    )
    expect(resolveOpenAction({ placement, saved: saved(true), idle: false, hasNewOutput: true })).toBe("end")
    expect(resolveOpenAction({ placement, saved: undefined, idle: false, hasNewOutput: false })).toBe("end")
  }
})

test("last-turn always ignores new output", () => {
  expect(resolveOpenAction({ placement: "last-turn", saved: saved(true), idle: true, hasNewOutput: false })).toBe(
    "place-last-turn",
  )
})

test("last-turn on new output stays at the end without new output", () => {
  expect(
    resolveOpenAction({
      placement: "last-turn-on-new-output",
      saved: saved(true),
      idle: true,
      hasNewOutput: false,
    }),
  ).toBe("end")
  expect(
    resolveOpenAction({
      placement: "last-turn-on-new-output",
      saved: saved(true),
      idle: true,
      hasNewOutput: true,
    }),
  ).toBe("place-last-turn")
  expect(
    resolveOpenAction({
      placement: "last-turn-on-new-output",
      saved: saved(true),
      idle: true,
    }),
  ).toBe("place-last-turn")
})

test("a mid-reply position wins over last-turn", () => {
  expect(resolveOpenAction({ placement: "last-turn", saved: saved(false), idle: true })).toBe("restore-exact")
})
