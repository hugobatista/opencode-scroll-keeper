/** Distance from the end that still counts as "the reader was at the bottom". */
export const AT_BOTTOM_EPSILON = 8

/** How many sessions keep a saved viewport. Older entries are dropped first. */
export const SAVE_LIMIT = 64

/** Tolerance for a restored scroll offset and a row's delta. */
export const SCROLL_EPSILON = 1

/** Frames a restored position must hold before the keeper stops writing. */
export const STABLE_FRAMES = 12

/** Where a session's timeline sat when its view went away. */
export type Saved = {
  /** The viewport's scrollTop. */
  top: number
  /** The viewport's scrollHeight minus clientHeight at save time. */
  max: number
  /** Whether the reader was at the bottom, so returning should keep following it. */
  atBottom: boolean
  /** The row at the viewport top, when one was mounted. */
  rowKey?: string
  /** The row's top relative to the viewport top. Negative when the row starts above the view. */
  delta?: number
  savedAt: number
}

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function isAtBottom(top: number, max: number, epsilon = AT_BOTTOM_EPSILON): boolean {
  return max - top <= epsilon
}

/** A saved position is restored only when the reader had scrolled away from the end. */
export function shouldRestore(entry: Saved | undefined): entry is Saved {
  return !!entry && !entry.atBottom
}

/** The saved position is reachable with the content currently loaded. */
export function reachable(entry: Saved, max: number): boolean {
  return max + SCROLL_EPSILON >= entry.top
}

/** Drop the oldest saved sessions, keeping an LRU order. */
export function trimSaved(saved: Map<string, Saved>, limit = SAVE_LIMIT): void {
  while (saved.size > limit) {
    const oldest = saved.keys().next().value
    if (oldest === undefined) return
    saved.delete(oldest)
  }
}
