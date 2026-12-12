import { SCROLL_EPSILON, clamp } from "./anchor"
import type { StreamPlacement } from "./settings"

/** How close to the end a held turn sits before the app's end probe could re-follow it. */
export const HOLD_END_GUARD = 4

export type StreamAction = "follow" | "hold"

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
