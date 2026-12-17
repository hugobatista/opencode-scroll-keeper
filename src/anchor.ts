/** Distance from the end that still counts as "the reader was at the bottom". */
export const AT_BOTTOM_EPSILON = 8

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
  /** Whether the reader was at the bottom, so returning may keep following it. */
  atBottom: boolean
  /** The row at the viewport top, when one was mounted. */
  rowKey?: string
  /** The row's top relative to the viewport top. Negative when the row starts above the view. */
  delta?: number
  /** The last mounted row at save time, used to detect content added while away. */
  lastRowKey?: string
  /** The timeline content height at save time, independent of the viewport size. */
  contentHeight?: number
  savedAt: number
}

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function isAtBottom(top: number, max: number, epsilon = AT_BOTTOM_EPSILON): boolean {
  return max - top <= epsilon
}

/** A saved position is always restored when the reader had scrolled away from the end. */
export function shouldRestore(entry: Saved | undefined): entry is Saved {
  return !!entry && !entry.atBottom
}

/** The saved position is reachable with the content currently loaded. */
export function reachable(entry: Saved, max: number): boolean {
  return max + SCROLL_EPSILON >= entry.top
}

/** A row key at the turn start: the prompt or the gap before it. */
export function isUserRow(key: string | undefined): boolean {
  return key?.startsWith("user-message:") === true || key?.startsWith("turn-gap:") === true
}

/** A row key inside an assistant reply. */
export function isAssistantRow(key: string | undefined): boolean {
  return key?.startsWith("assistant-part:") === true
}

/** Whether the session gained output while the reader was away. */
export function hasNewOutput(
  entry: Saved,
  lastRowKey: string | undefined,
  max: number,
  contentHeight?: number,
): boolean {
  if (entry.lastRowKey !== undefined && lastRowKey !== undefined && entry.lastRowKey !== lastRowKey) return true
  // The reader was at the prompt and an assistant reply now exists below it.
  if (isUserRow(entry.rowKey) && isAssistantRow(lastRowKey)) return true
  // Compare the content itself when both sides measured it, so a resized window
  // does not invent or hide new output through the scroll range alone.
  if (entry.contentHeight !== undefined && contentHeight !== undefined) {
    return contentHeight > entry.contentHeight + SCROLL_EPSILON
  }
  return max > entry.max + SCROLL_EPSILON
}

/** Remove entries saved before the cutoff. Returns how many were removed. */
export function pruneBefore(saved: Map<string, Saved>, cutoff: number): number {
  let removed = 0
  for (const [key, entry] of saved) {
    if (entry.savedAt >= cutoff) continue
    saved.delete(key)
    removed += 1
  }
  return removed
}
