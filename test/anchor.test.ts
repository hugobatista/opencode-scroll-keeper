import { expect, test } from "bun:test"
import {
  clamp,
  hasNewOutput,
  isAtBottom,
  pruneBefore,
  reachable,
  shouldRestore,
  type Saved,
} from "../src/anchor"

const saved = (top: number, max = top, atBottom = false, extra: Partial<Saved> = {}): Saved => ({
  top,
  max,
  atBottom,
  savedAt: 0,
  ...extra,
})

test("clamps a saved offset into the current scroll range", () => {
  expect(clamp(-10, 0, 100)).toBe(0)
  expect(clamp(40, 0, 100)).toBe(40)
  expect(clamp(120, 0, 100)).toBe(100)
})

test("recognizes the bottom within the epsilon", () => {
  expect(isAtBottom(92, 100)).toBe(true)
  expect(isAtBottom(91, 100)).toBe(false)
  expect(isAtBottom(100, 100)).toBe(true)
})

test("restores a position the reader had scrolled away from", () => {
  expect(shouldRestore(saved(0, 100, false))).toBe(true)
  expect(shouldRestore(saved(100, 100, true))).toBe(false)
  expect(shouldRestore(undefined)).toBe(false)
})

test("requires the loaded content to reach the saved offset", () => {
  expect(reachable(saved(100, 200), 100)).toBe(true)
  expect(reachable(saved(100, 200), 99)).toBe(true)
  expect(reachable(saved(100, 200), 98)).toBe(false)
})

test("detects new output from a new last row or grown content", () => {
  const base = saved(100, 200, false, { lastRowKey: "row-a" })

  expect(hasNewOutput(base, "row-a", 200)).toBe(false)
  expect(hasNewOutput(base, "row-b", 200)).toBe(true)
  expect(hasNewOutput(base, "row-a", 250)).toBe(true)
  expect(hasNewOutput(saved(100, 200), "row-b", 200)).toBe(false)
  expect(hasNewOutput(saved(100, 200), undefined, 250)).toBe(true)
})

test("an unknown last row is not treated as new output", () => {
  const base = saved(100, 200, false, { lastRowKey: "row-a" })

  expect(hasNewOutput(base, undefined, 200)).toBe(false)
  expect(hasNewOutput(base, undefined, 202)).toBe(true)
})

test("an assistant row below a saved prompt is new output", () => {
  const base = saved(40, 100, false, { rowKey: "user-message:prompt-1" })

  expect(hasNewOutput(base, "assistant-part:part:part:msg-1:msg-1:text:0", 100)).toBe(true)
  expect(hasNewOutput(base, "turn-gap:prompt-2", 100)).toBe(false)
})

test("new output compares measured content height across viewport resizes", () => {
  const base = saved(100, 200, true, { lastRowKey: "row-a", contentHeight: 300 })

  // A shorter viewport grows the scroll range without adding output.
  expect(hasNewOutput(base, "row-a", 250, 300)).toBe(false)
  // A taller viewport hides the scroll-range growth, but content still grew.
  expect(hasNewOutput(base, "row-a", 150, 302)).toBe(true)
  expect(hasNewOutput(base, "row-a", 250, 300.5)).toBe(false)
  expect(hasNewOutput(base, "row-a", 250, 302)).toBe(true)
})

test("entries without a saved content height fall back to the scroll range", () => {
  const base = saved(100, 200, true, { lastRowKey: "row-a" })

  expect(hasNewOutput(base, "row-a", 250)).toBe(true)
  expect(hasNewOutput(base, "row-a", 150)).toBe(false)
})

test("prunes entries before the cutoff", () => {
  const map = new Map<string, Saved>([
    ["old", saved(10, 10, false, { savedAt: 100 })],
    ["new", saved(20, 20, false, { savedAt: 200 })],
  ])

  expect(pruneBefore(map, 150)).toBe(1)
  expect([...map.keys()]).toEqual(["new"])
})
