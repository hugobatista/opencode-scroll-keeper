import { SCROLL_EPSILON, clamp } from "./anchor"
import type { StreamPlacement } from "./settings"

/** How close to the end a held turn sits before the app's end probe could re-follow it. */
export const HOLD_END_GUARD = 4

export type StreamAction = "follow" | "hold"

/**
 * Whether an idle session should end a hold.
 *
 * An inbox event can arrive before the server reports the session running, so
 * idle alone is not enough: the hold ends after the session was seen running,
 * or after a short grace when it never started.
 */
export function streamSettled(input: {
  readonly idle: boolean
  readonly sawRunning: boolean
  readonly startedAt: number
  readonly now: number
  readonly grace: number
}): boolean {
  if (!input.idle) return false
  return input.sawRunning || input.now - input.startedAt > input.grace
}

/**
 * What to do while the active session runs.
 *
 * Only `start` holds. Until the last turn is taller than the viewport, following
 * the end is the only way to show the new content, so the caller keeps the end
 * visible. Once the turn can reach the top, holding is seamless: at that moment
 * the turn's top and the end of the content are the same offset.
 */
export function resolveStreamAction(input: {
  readonly placement: StreamPlacement
  readonly targetTop: number | undefined
  readonly max: number
}): StreamAction {
  if (input.placement !== "start") return "follow"
  if (input.targetTop === undefined) return "follow"
  if (input.max < 1) return "follow"
  return input.targetTop > input.max + SCROLL_EPSILON ? "follow" : "hold"
}

/**
 * The offset that keeps a turn's start at the top of the viewport. Near the
 * end, stop slightly short: a write to the exact end can read as an end probe
 * and re-engage the app's follow state.
 */
export function holdOffset(targetTop: number, max: number): number {
  return clamp(Math.min(targetTop, max - HOLD_END_GUARD), 0, max)
}

/** The target a hold should switch to, with where it came from. */
export type NextHoldTarget = {
  readonly id: string
  readonly awaiting: boolean
  readonly source: "event" | "data"
}

/**
 * Decide the next hold target.
 *
 * The first target comes from the session data and reveals the prompt, which
 * may sit above the mounted window on a reopen. A later data target is a newer
 * prompt and belongs at the end, so it awaits the mount instead of walking the
 * viewport. An event target is authoritative until it fails to mount past the
 * grace, then the data target replaces it.
 */
export function nextHoldTarget(input: {
  readonly current: string | undefined
  readonly source: "event" | "data" | undefined
  readonly awaiting: boolean
  readonly mounted: boolean
  readonly age: number
  readonly grace: number
  readonly newest: string | undefined
}): NextHoldTarget | undefined {
  if (!input.current) {
    return input.newest ? { id: input.newest, awaiting: false, source: "data" } : undefined
  }

  if (input.source === "data") {
    if (!input.newest || input.newest === input.current) return undefined
    return { id: input.newest, awaiting: true, source: "data" }
  }

  if (input.awaiting || input.mounted || input.age <= input.grace) return undefined
  if (!input.newest || input.newest === input.current) return undefined
  return { id: input.newest, awaiting: true, source: "data" }
}
