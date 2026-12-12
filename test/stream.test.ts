import { expect, test } from "bun:test"
import { SCROLL_EPSILON } from "../src/anchor"
import {
  HOLD_END_GUARD,
  holdOffset,
  nextHoldTarget,
  resolveStreamAction,
  streamSettled,
} from "../src/stream"

test("only start holds", () => {
  for (const placement of ["follow", "keep"] as const) {
    expect(resolveStreamAction({ placement, targetTop: 10, max: 100 })).toBe("follow")
  }
})

test("start follows while the turn is shorter than the viewport", () => {
  expect(resolveStreamAction({ placement: "start", targetTop: 102, max: 100 })).toBe("follow")
})

test("start holds once the turn can reach the top", () => {
  expect(resolveStreamAction({ placement: "start", targetTop: 100, max: 100 })).toBe("hold")
  expect(resolveStreamAction({ placement: "start", targetTop: 40, max: 100 })).toBe("hold")
})

test("the tolerance boundary holds", () => {
  expect(resolveStreamAction({ placement: "start", targetTop: 100 + SCROLL_EPSILON, max: 100 })).toBe("hold")
  expect(resolveStreamAction({ placement: "start", targetTop: 100 + SCROLL_EPSILON + 0.5, max: 100 })).toBe(
    "follow",
  )
})

test("start follows while the target or the range is unknown", () => {
  expect(resolveStreamAction({ placement: "start", targetTop: undefined, max: 100 })).toBe("follow")
  expect(resolveStreamAction({ placement: "start", targetTop: 0, max: 0 })).toBe("follow")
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

test("an idle hold settles only after running or the grace", () => {
  const base = { idle: true, sawRunning: false, startedAt: 1_000, grace: 2_000 }

  expect(streamSettled({ ...base, idle: false, now: 1_100 })).toBe(false)
  expect(streamSettled({ ...base, sawRunning: true, now: 1_100 })).toBe(true)
  expect(streamSettled({ ...base, now: 2_999 })).toBe(false)
  expect(streamSettled({ ...base, now: 3_000 })).toBe(false)
  expect(streamSettled({ ...base, now: 3_001 })).toBe(true)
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
    source: "data",
  })
  expect(nextHoldTarget({ ...targetBase, current: undefined, newest: undefined })).toBeUndefined()
})

test("a data target refreshes to a newer prompt at the end", () => {
  expect(nextHoldTarget({ ...targetBase, newest: "p2" })).toEqual({
    id: "p2",
    awaiting: true,
    source: "data",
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
    source: "data",
  })
  expect(nextHoldTarget({ ...event, mounted: false, age: 1_500, newest: "p1" })).toBeUndefined()
  expect(nextHoldTarget({ ...event, mounted: false, age: 1_500, newest: undefined })).toBeUndefined()
})
