import { SCROLL_EPSILON, clamp } from "./anchor"
import { holdsStreamPlacement, type StreamPlacement } from "./settings"

/** How close to the end a held turn sits before the app's end probe could re-follow it. */
export const HOLD_END_GUARD = 4

export type StreamAction = "follow" | "hold"

/** Idle observation for a running hold, used to wait for the final reply layout. */
export type HoldIdle = {
  /** The first idle frame, so a continuously changing layout cannot hold forever. */
  readonly at: number
  /** The last idle frame where the content height was missing or changed. */
  readonly stableAt: number
  /** Content height on the previous idle frame, when the timeline was measurable. */
  readonly height?: number
}

/**
 * Observe one frame of an idle hold.
 *
 * `height` is the timeline content height, or undefined while the layout is
 * unavailable. A changed or unavailable layout restarts `stableAt`, so the hold
 * waits after the final rows land. `reset` starts a fresh observation after a
 * paused window returns.
 */
export function observeHoldIdle(input: {
  readonly state: HoldIdle | undefined
  readonly idle: boolean
  readonly now: number
  readonly height?: number
  readonly reset?: boolean
}): HoldIdle | undefined {
  if (!input.idle) return undefined

  const fresh = (): HoldIdle =>
    input.height === undefined
      ? { at: input.now, stableAt: input.now }
      : { at: input.now, stableAt: input.now, height: input.height }

  if (input.reset || !input.state) return fresh()
  if (input.height === undefined) return { at: input.state.at, stableAt: input.now }
  if (input.state.height === undefined || input.state.height !== input.height) {
    return { at: input.state.at, stableAt: input.now, height: input.height }
  }
  return { at: input.state.at, stableAt: input.state.stableAt, height: input.height }
}

/**
 * Whether an idle session should end a hold.
 *
 * An inbox event can arrive before the server reports the session running, so
 * idle alone is not enough: the hold ends after the session was seen running,
 * or after a short grace when it never started. After a running turn it waits
 * for the reply layout to settle and for a stable content height, bounded by
 * `maxIdle`, so the final rows can still pin the start before the hold ends.
 */
export function streamSettled(input: {
  readonly idle: boolean
  readonly sawRunning: boolean
  readonly startedAt: number
  readonly now: number
  readonly grace: number
  readonly idleState?: HoldIdle
  readonly settle: number
  readonly maxIdle: number
}): boolean {
  if (!input.idle) return false
  if (!input.sawRunning) return input.now - input.startedAt > input.grace
  const idle = input.idleState
  if (!idle) return false
  if (input.now - idle.at >= input.maxIdle) return true
  return input.now - idle.stableAt >= input.settle
}

/**
 * What to do while the active session runs.
 *
 * Only the start placements (`start` and `reply-start`) hold. Until the held
 * anchor is tall enough to reach the top of the viewport, following the end is
 * the only way to show the new content, so the caller keeps the end visible.
 * Once the anchor can reach the top, holding is seamless: at that moment the
 * anchor's top and the end of the content are the same offset.
 */
export function resolveStreamAction(input: {
  readonly placement: StreamPlacement
  readonly targetTop: number | undefined
  readonly max: number
}): StreamAction {
  if (!holdsStreamPlacement(input.placement)) return "follow"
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

/** The target a hold should switch to. The resolver only finds data targets. */
export type NextHoldTarget = {
  readonly id: string
  readonly awaiting: boolean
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
    return input.newest ? { id: input.newest, awaiting: false } : undefined
  }

  if (input.source === "data") {
    if (!input.newest || input.newest === input.current) return undefined
    return { id: input.newest, awaiting: true }
  }

  if (input.awaiting || input.mounted || input.age <= input.grace) return undefined
  if (!input.newest || input.newest === input.current) return undefined
  return { id: input.newest, awaiting: true }
}
