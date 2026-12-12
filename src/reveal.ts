import { SCROLL_EPSILON } from "./anchor"

/** How long a placement waits for the app's own hash navigation before its fallback. */
export const REVEAL_WAIT_MS = 300

/** Frames without movement that mean the app ignored the hash. */
export const REVEAL_IDLE_FRAMES = 10

/** The wait for the app to bring a `#message-<id>` target into view. */
export type RevealWait = {
  /** The viewport offset when the hash was written. */
  readonly origin: number
  /** The moment the fallback may start regardless of movement. */
  readonly until: number
  /** Frames observed since the hash. */
  readonly frames: number
  /** The app moved the viewport at least once. */
  readonly moved: boolean
}

export type RevealStep =
  | { readonly action: "wait"; readonly wait: RevealWait }
  | { readonly action: "fallback"; readonly wait: RevealWait; readonly reason: "idle" | "deadline" }

export function startRevealWait(top: number, now: number): RevealWait {
  return { origin: top, until: now + REVEAL_WAIT_MS, frames: 0, moved: false }
}

/**
 * The app owns the `#message-<id>` permalink and seeks a virtualized prompt on
 * its own. Moving the viewport before it lands makes the two scroll writes
 * fight, so wait while the app may still be navigating, then let the caller
 * reveal incrementally.
 */
export function stepRevealWait(wait: RevealWait, input: { readonly now: number; readonly top: number }): RevealStep {
  const next: RevealWait = {
    ...wait,
    frames: wait.frames + 1,
    moved: wait.moved || Math.abs(input.top - wait.origin) > SCROLL_EPSILON,
  }

  if (input.now >= next.until) return { action: "fallback", wait: next, reason: "deadline" }
  if (!next.moved && next.frames >= REVEAL_IDLE_FRAMES) return { action: "fallback", wait: next, reason: "idle" }
  return { action: "wait", wait: next }
}
