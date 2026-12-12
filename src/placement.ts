import type { Saved } from "./anchor"
import type { BottomPlacement } from "./settings"

/**
 * What the keeper should do when a session becomes active.
 *
 * - `restore-exact`: the reader left mid-reply; the saved row and offset win
 *   regardless of the bottom placement.
 * - `keep-saved`: the reader left at the bottom; keep the old position when new
 *   output arrived. The caller still checks whether output actually arrived.
 * - `place-last-turn`: open at the last prompt when the session is idle.
 *   `last-turn` does it even without new output; `last-turn-on-new-output`
 *   only when output arrived while away, or when there is no saved position.
 * - `end`: let the app keep following the newest content.
 */
export type OpenAction = "restore-exact" | "keep-saved" | "place-last-turn" | "end"

/** Decide the opening action from the saved state and the configured placement. */
export function resolveOpenAction(input: {
  readonly placement: BottomPlacement
  readonly saved: Saved | undefined
  readonly idle: boolean
  /** New output arrived while away; undefined until the viewport can measure it. */
  readonly hasNewOutput?: boolean
}): OpenAction {
  if (input.saved && !input.saved.atBottom) return "restore-exact"
  if (input.placement === "follow") return "end"
  if (input.placement === "keep") return input.saved ? "keep-saved" : "end"
  if (!input.idle) return "end"
  if (input.placement === "last-turn") return "place-last-turn"
  if (input.saved && input.hasNewOutput === false) return "end"
  return "place-last-turn"
}
