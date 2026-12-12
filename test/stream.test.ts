import { expect, test } from "bun:test"
import { HOLD_END_GUARD, holdOffset, resolveStreamAction } from "../src/stream"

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
