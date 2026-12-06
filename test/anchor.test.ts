import { expect, test } from "bun:test"
import {
  SAVE_LIMIT,
  clamp,
  isAtBottom,
  reachable,
  shouldRestore,
  trimSaved,
  type Saved,
} from "../src/anchor"

const saved = (top: number, max = top, atBottom = false): Saved => ({
  top,
  max,
  atBottom,
  savedAt: 0,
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

test("restores only a position the reader had scrolled away from", () => {
  expect(shouldRestore(saved(0, 100, false))).toBe(true)
  expect(shouldRestore(saved(100, 100, true))).toBe(false)
  expect(shouldRestore(undefined)).toBe(false)
})

test("requires the loaded content to reach the saved offset", () => {
  expect(reachable(saved(100, 200), 100)).toBe(true)
  expect(reachable(saved(100, 200), 99)).toBe(true)
  expect(reachable(saved(100, 200), 98)).toBe(false)
})

test("keeps only the newest saved sessions", () => {
  const map = new Map<string, Saved>()
  for (let index = 0; index < 5; index++) map.set(`s${index}`, saved(index))

  trimSaved(map, 2)

  expect([...map.keys()]).toEqual(["s3", "s4"])
  expect(SAVE_LIMIT).toBeGreaterThan(2)
})
