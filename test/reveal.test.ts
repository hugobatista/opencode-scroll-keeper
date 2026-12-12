import { expect, test } from "bun:test"
import { REVEAL_IDLE_FRAMES, REVEAL_WAIT_MS, startRevealWait, stepRevealWait } from "../src/reveal"

const FRAME_MS = 16

test("waits for the app while the viewport is still", () => {
  const start = startRevealWait(100, 1_000)
  let wait = start

  for (let frame = 1; frame < REVEAL_IDLE_FRAMES; frame++) {
    const step = stepRevealWait(wait, { now: 1_000 + frame * FRAME_MS, top: 100 })
    expect(step.action).toBe("wait")
    wait = step.wait
  }

  const step = stepRevealWait(wait, { now: 1_000 + REVEAL_IDLE_FRAMES * FRAME_MS, top: 100 })
  expect(step.action).toBe("fallback")
  if (step.action === "fallback") expect(step.reason).toBe("idle")
})

test("keeps waiting while the app moves the viewport", () => {
  let step = stepRevealWait(startRevealWait(100, 1_000), { now: 1_016, top: 40 })
  expect(step.action).toBe("wait")
  expect(step.wait.moved).toBe(true)

  for (let frame = 2; frame <= REVEAL_IDLE_FRAMES + 2; frame++) {
    step = stepRevealWait(step.wait, { now: 1_000 + frame * FRAME_MS, top: 40 })
    expect(step.action).toBe("wait")
  }

  step = stepRevealWait(step.wait, { now: 1_000 + REVEAL_WAIT_MS, top: 40 })
  expect(step.action).toBe("fallback")
  if (step.action === "fallback") expect(step.reason).toBe("deadline")
})

test("the deadline ends a still wait even before the idle frame count", () => {
  const step = stepRevealWait(startRevealWait(100, 1_000), { now: 1_000 + REVEAL_WAIT_MS, top: 100 })
  expect(step.action).toBe("fallback")
  if (step.action === "fallback") expect(step.reason).toBe("deadline")
})

test("a one-pixel rounding change is not app movement", () => {
  const step = stepRevealWait(startRevealWait(100, 1_000), { now: 1_016, top: 101 })
  expect(step.wait.moved).toBe(false)
})
