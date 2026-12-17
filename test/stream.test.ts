import { expect, test } from "bun:test"
import { SCROLL_EPSILON } from "../src/anchor"
import {
  HOLD_END_GUARD,
  holdOffset,
  nextHoldTarget,
  observeHoldIdle,
  resolveStreamAction,
  streamSettled,
} from "../src/stream"

test("follow and keep never hold", () => {
  for (const placement of ["follow", "keep"] as const) {
    expect(resolveStreamAction({ placement, targetTop: 10, max: 100 })).toBe("follow")
  }
})

test("start placements follow while the anchor is shorter than the viewport", () => {
  for (const placement of ["start", "reply-start"] as const) {
    expect(resolveStreamAction({ placement, targetTop: 102, max: 100 })).toBe("follow")
  }
})

test("start placements hold once the anchor can reach the top", () => {
  for (const placement of ["start", "reply-start"] as const) {
    expect(resolveStreamAction({ placement, targetTop: 100, max: 100 })).toBe("hold")
    expect(resolveStreamAction({ placement, targetTop: 40, max: 100 })).toBe("hold")
  }
})

test("the tolerance boundary holds", () => {
  for (const placement of ["start", "reply-start"] as const) {
    expect(resolveStreamAction({ placement, targetTop: 100 + SCROLL_EPSILON, max: 100 })).toBe("hold")
    expect(resolveStreamAction({ placement, targetTop: 100 + SCROLL_EPSILON + 0.5, max: 100 })).toBe(
      "follow",
    )
  }
})

test("start placements follow while the target or the range is unknown", () => {
  for (const placement of ["start", "reply-start"] as const) {
    expect(resolveStreamAction({ placement, targetTop: undefined, max: 100 })).toBe("follow")
    expect(resolveStreamAction({ placement, targetTop: 0, max: 0 })).toBe("follow")
  }
})

test("the hold stops short of the end", () => {
  expect(holdOffset(100, 100)).toBe(100 - HOLD_END_GUARD)
  expect(holdOffset(40, 100)).toBe(40)
  expect(holdOffset(0, 0)).toBe(0)
  expect(holdOffset(1, 2)).toBe(0)
})

test("holdOffset clamps values outside the range", () => {
  expect(holdOffset(200, 100)).toBe(100 - HOLD_END_GUARD)
  expect(holdOffset(-5, 100)).toBe(0)
})

test("a hold that never ran settles after the grace", () => {
  const base = {
    idle: true,
    sawRunning: false,
    startedAt: 1_000,
    now: 1_100,
    grace: 2_000,
    settle: 300,
    maxIdle: 1_000,
  }

  expect(streamSettled({ ...base, idle: false })).toBe(false)
  expect(streamSettled({ ...base, now: 2_999 })).toBe(false)
  expect(streamSettled({ ...base, now: 3_000 })).toBe(false)
  expect(streamSettled({ ...base, now: 3_001 })).toBe(true)
})

test("a running hold settles only after the idle layout is stable", () => {
  const idleState = { at: 1_000, stableAt: 1_000, height: 100 }
  const base = {
    idle: true,
    sawRunning: true,
    startedAt: 900,
    now: 1_100,
    grace: 2_000,
    settle: 300,
    maxIdle: 1_000,
  }

  expect(streamSettled(base)).toBe(false)
  expect(streamSettled({ ...base, idleState })).toBe(false)
  expect(streamSettled({ ...base, idleState, now: 1_299 })).toBe(false)
  expect(streamSettled({ ...base, idleState, now: 1_300 })).toBe(true)
  expect(streamSettled({ ...base, idleState: { ...idleState, stableAt: 1_250 }, now: 1_400 })).toBe(false)
  expect(streamSettled({ ...base, idleState: { ...idleState, stableAt: 1_250 }, now: 1_550 })).toBe(true)
  expect(streamSettled({ ...base, idleState: { ...idleState, stableAt: 1_500 }, now: 2_000 })).toBe(true)
  expect(streamSettled({ ...base, idle: false, idleState })).toBe(false)
})

test("idle observation waits for a stable content height", () => {
  const first = observeHoldIdle({ state: undefined, idle: true, now: 1_000, height: 100 })

  expect(first).toEqual({ at: 1_000, stableAt: 1_000, height: 100 })
  expect(observeHoldIdle({ state: first, idle: false, now: 1_100, height: 100 })).toBeUndefined()
  expect(observeHoldIdle({ state: first, idle: true, now: 1_100, height: 100 })).toEqual({
    at: 1_000,
    stableAt: 1_000,
    height: 100,
  })
  expect(observeHoldIdle({ state: first, idle: true, now: 1_200, height: 140 })).toEqual({
    at: 1_000,
    stableAt: 1_200,
    height: 140,
  })
  expect(observeHoldIdle({ state: first, idle: true, now: 1_150 })).toEqual({ at: 1_000, stableAt: 1_150 })
  expect(observeHoldIdle({ state: first, idle: true, now: 2_000, height: 100, reset: true })).toEqual({
    at: 2_000,
    stableAt: 2_000,
    height: 100,
  })
})

const targetBase = {
  current: "p1",
  source: "data" as const,
  awaiting: false,
  mounted: true,
  age: 0,
  grace: 1_000,
  newest: "p1",
}

test("an initial target comes from the session data and reveals", () => {
  expect(nextHoldTarget({ ...targetBase, current: undefined })).toEqual({
    id: "p1",
    awaiting: false,
  })
  expect(nextHoldTarget({ ...targetBase, current: undefined, newest: undefined })).toBeUndefined()
})

test("a data target refreshes to a newer prompt at the end", () => {
  expect(nextHoldTarget({ ...targetBase, newest: "p2" })).toEqual({
    id: "p2",
    awaiting: true,
  })
  expect(nextHoldTarget(targetBase)).toBeUndefined()
  expect(nextHoldTarget({ ...targetBase, newest: undefined })).toBeUndefined()
})

test("an event target stays until it is missing past the grace", () => {
  const event = { ...targetBase, source: "event" as const, newest: "p2" }

  expect(nextHoldTarget(event)).toBeUndefined()
  expect(nextHoldTarget({ ...event, mounted: false, awaiting: true, age: 2_000 })).toBeUndefined()
  expect(nextHoldTarget({ ...event, mounted: false, age: 500 })).toBeUndefined()
  expect(nextHoldTarget({ ...event, mounted: false, age: 1_500 })).toEqual({
    id: "p2",
    awaiting: true,
  })
  expect(nextHoldTarget({ ...event, mounted: false, age: 1_500, newest: "p1" })).toBeUndefined()
  expect(nextHoldTarget({ ...event, mounted: false, age: 1_500, newest: undefined })).toBeUndefined()
})
