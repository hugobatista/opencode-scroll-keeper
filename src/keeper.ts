import { createEffect, on, onCleanup, type Accessor } from "solid-js"
import {
  SCROLL_EPSILON,
  STABLE_FRAMES,
  clamp,
  hasNewOutput,
  isAtBottom,
  pruneBefore,
  reachable,
  type Saved,
} from "./anchor"
import { resolveOpenAction } from "./placement"
import { startRevealWait, stepRevealWait, type RevealWait } from "./reveal"
import {
  holdOffset,
  nextHoldTarget,
  observeHoldIdle,
  resolveStreamAction,
  streamSettled,
  type HoldIdle,
} from "./stream"
import {
  holdsStreamPlacement,
  isLastTurnPlacement,
  retentionCutoff,
  type BottomPlacement,
  type Retention,
  type StreamPlacement,
} from "./settings"
import type { DebugClient } from "./debug-client"

const TICK_MS = 200
const RESTORE_DEADLINE_MS = 2_000
const PLACEMENT_DEADLINE_MS = 4_000
const SHORT_STABLE_FRAMES = 60
/** Equal-height observations before the new-output check trusts the timeline measurement. */
const CHECK_STABLE_FRAMES = 2
const PERSIST_DEBOUNCE_MS = 500
/** How long a hold trusts a prompt id from the inbox event before falling back to the session data. */
const HOLD_TARGET_GRACE_MS = 1_000
/** How long a hold waits for a just-sent prompt to start before treating the session as idle. */
const HOLD_IDLE_GRACE_MS = 2_000
/** How long an idle hold waits for a stable reply layout before releasing. */
const HOLD_IDLE_SETTLE_MS = 300
/** Upper bound on that wait when the reply layout keeps changing. */
const HOLD_IDLE_MAX_MS = 1_000
/** A longer gap between hold frames means the window paused; start a fresh idle wait. */
const HOLD_FRAME_GAP_MS = 500
/** How long a hold survives a timeline that is unmounted, so a layout change can bring it back. */
const HOLD_VIEWPORT_GRACE_MS = 2_000
/** Frames a hold walks the viewport looking for an unmounted prompt before it stops. */
const HOLD_REVEAL_FRAMES = 120
/** Frames a pinned reply row may be missing from the mounted timeline before searching again. */
const HOLD_ROW_MISSING_FRAMES = 30

export type ScrollMemoryAdapter = {
  read: () => Record<string, Saved>
  write: (entries: Record<string, Saved>) => void
}

export type ScrollKeeperOptions = {
  readonly enabled: Accessor<boolean>
  readonly debug: Accessor<boolean>
  readonly bottomPlacement: Accessor<BottomPlacement>
  readonly streamPlacement: Accessor<StreamPlacement>
  readonly restoreOnReopen: Accessor<boolean>
  readonly persistAcrossReload: Accessor<boolean>
  readonly pruneRetention: Accessor<Retention>
  /** The routed session, or undefined on Home and drafts. */
  readonly session: () => {
    readonly key: string
    readonly visit: object
    readonly idle: boolean
    /** The newest prompt in the loaded transcript, when the session data has it. */
    readonly lastUserMessageID: string | undefined
    /** The last turn has non-empty assistant text to align after its prompt. */
    readonly hasReplyText: boolean
  } | undefined
  readonly memory: ScrollMemoryAdapter
  readonly logger: DebugClient
}

export type ScrollKeeper = {
  prune(): number
  /** A prompt was accepted in the active session; follow or hold the reply when the setting allows. */
  promptSent(key: string, messageID?: string): void
  /** A queued prompt was delivered; re-arm a hold that a brief idle gap may have released. */
  promptDelivered(key: string, messageID?: string): void
  /** Settings that change the opening action were loaded or edited. */
  reconsider(): void
  /** The routed session changed; re-evaluate without waiting for the poll. */
  sessionChanged(): void
}

type Restore = {
  key: string
  deadline: number
  stable: number
  frame?: number
  mode: "saved" | "placement"
  /** The last turn's user message, used to reveal the turn and find its reply text. */
  target?: string
  /** The hash route was already tried for this placement. */
  hashTried?: boolean
  /** The wait for the app's own hash navigation. */
  reveal?: RevealWait
  /** The upward wheel that detaches the app's follow state was already sent. */
  wheelSent?: boolean
  /** Which way the fallback reveal walks when the target is not mounted. */
  direction?: "up" | "down"
  /** Searching down from the prompt for the first mounted assistant text row. */
  replySearching?: boolean
  /** Bring the prompt into view again before searching for a lost reply row. */
  replyPromptPending?: boolean
  /** The timeline row key of the first assistant text row once found. */
  replyKey?: string
  /** Frames waited at the end for a reply text row that never mounted. */
  replyEndStable?: number
  /** The last-turn-on-new-output check already decided this placement may run. */
  outputChecked?: boolean
  /** Content height observed while the placement waits for rows to settle. */
  checkHeight?: number
  /** Frames the content height stayed unchanged before the check decides. */
  checkStable?: number
  /** Frames the content height stayed stable while the turn was too short to align. */
  shortStable?: number
  /** The content height seen on the previous short-turn frame. */
  shortHeight?: number
}

/**
 * A running turn whose start the keeper holds in view.
 *
 * `start` holds the turn's prompt; `reply-start` holds the first assistant text
 * of the reply. The hold follows the end until the anchor can fill the viewport,
 * then detaches the app's follow state and pins the anchor's top. It lives until
 * the session goes idle, the reader interacts, the session changes or the
 * setting changes.
 */
type Hold = {
  key: string
  /** When the hold started, to bound the wait for a just-sent prompt to run. */
  startedAt: number
  /** The session was seen running; only then does idle end the hold. */
  sawRunning: boolean
  /** The last turn's user message. */
  target?: string
  /** Which start placement the hold currently honors. */
  anchor?: "prompt" | "reply"
  /** Where the target came from: the prompt event wins until it proves wrong. */
  targetSource?: "event" | "data"
  /** When the target was set, so a mismatched id can fall back to the session data. */
  targetAt?: number
  /** The target came from a prompt event, so it mounts at the end rather than above the viewport. */
  awaiting?: boolean
  /** The hash route was already tried for this target. */
  hashTried?: boolean
  /** The wait for the app's own hash navigation. */
  reveal?: RevealWait
  /** The upward wheel that detached the app's follow state was sent. */
  wheelSent?: boolean
  /** Which way the fallback reveal walks when the target is not mounted. */
  direction?: "up" | "down"
  /** Frames spent walking the viewport for the target. */
  revealTries?: number
  /** The timeline row key of the first assistant reply text row once found. */
  replyKey?: string
  /** Walking down from the prompt to find the first mounted reply text row. */
  replySearching?: boolean
  /** Frames the pinned reply row has been missing from the mounted timeline. */
  replyMissing?: number
  /** Frames waited at the end for a reply text row that never mounted. */
  replyEndStable?: number
  /** The reply text row never mounted; keep following the end until idle. */
  replyUnavailable?: boolean
  /** The held position was saved as `atBottom: false` once. */
  held?: boolean
  /** The offset the hold last wrote, to tell a manual jump to the end from growth. */
  offset?: number
  /** The last large correction, so a fighting app does not flood the log. */
  correctedAt?: number
  /** When the viewport disappeared, so a transient layout change has time to return. */
  viewportGoneAt?: number
  /** Idle observation used to wait for the final reply layout before releasing. */
  idle?: HoldIdle
  /** Last frame time, so a paused window starts a fresh idle observation on return. */
  lastFrameAt?: number
  /** The last action logged, so a steady hold does not flood the log. */
  logged?: "follow" | "hold"
  frame?: number
}

/** How a hold's target was found. */
type HoldTargetFlags = {
  readonly awaiting?: boolean
  readonly source?: "event" | "data"
}

/**
 * Keep the Desktop timeline's reading position across session switches.
 *
 * This is a DOM shim: it observes the timeline's private `data-slot` and
 * `data-timeline-key` hooks, saves the viewport, and restores it on return. An
 * upward wheel event moves the app's follow machine from `following` to
 * `detached`, so it does not scroll back to the newest content.
 */
export function createScrollKeeper(options: ScrollKeeperOptions): ScrollKeeper {
  const saved = new Map<string, Saved>()
  const pending = new Set<string>()
  let running: Started | undefined
  let persistTimer: ReturnType<typeof setTimeout> | undefined

  // The store is app-wide; the map is this window's cache. A write keeps the
  // other windows' entries and overlays this window's pending ones.
  const read = (): Record<string, Saved> => {
    try {
      return options.memory.read()
    } catch (cause) {
      options.logger.error("storage read failed", cause)
      return {}
    }
  }

  const write = (entries: Record<string, Saved>): boolean => {
    try {
      options.memory.write(entries)
      return true
    } catch (cause) {
      options.logger.error("storage write failed", cause)
      return false
    }
  }

  const merge = () => {
    const entries = new Map(Object.entries(read()))
    for (const key of pending) {
      const entry = saved.get(key)
      if (entry) entries.set(key, entry)
    }
    return entries
  }

  const writeNow = (entries: Map<string, Saved> = merge()) => {
    if (persistTimer !== undefined) {
      clearTimeout(persistTimer)
      persistTimer = undefined
    }
    if (write(Object.fromEntries(entries))) pending.clear()
  }

  const flush = () => {
    if (persistTimer !== undefined) {
      clearTimeout(persistTimer)
      persistTimer = undefined
    }
    if (options.persistAcrossReload()) writeNow()
  }

  const schedule = () => {
    if (!options.persistAcrossReload()) return
    if (persistTimer !== undefined) return
    persistTimer = setTimeout(() => {
      persistTimer = undefined
      if (options.persistAcrossReload()) writeNow()
    }, PERSIST_DEBOUNCE_MS)
  }

  // Another window's write updates the cache. Entries removed from the store go
  // too, unless this window still has a pending write for them.
  createEffect(() => {
    const entries = read()
    for (const key of [...saved.keys()]) {
      if (!(key in entries) && !pending.has(key)) saved.delete(key)
    }
    for (const [key, entry] of Object.entries(entries)) {
      const current = saved.get(key)
      if (!current || entry.savedAt > current.savedAt) saved.set(key, entry)
    }
  })

  const prune = () => {
    const entries = merge()
    const cutoff = retentionCutoff(options.pruneRetention(), Date.now())
    let removed = 0

    if (cutoff === "all") {
      removed = entries.size
      entries.clear()
    } else if (cutoff !== "never") {
      removed = pruneBefore(entries, cutoff)
    }

    if (removed > 0) {
      saved.clear()
      for (const [key, entry] of entries) saved.set(key, entry)
      writeNow(entries)
    }

    return removed
  }

  createEffect(
    on(
      () => options.enabled(),
      (enabled) => {
        if (enabled) {
          if (!running) running = start(options, saved, pending, schedule, flush)
          return
        }

        running?.stop()
        running = undefined
      },
    ),
  )

  createEffect(
    on(
      () => options.bottomPlacement(),
      () => running?.reconsider(),
      { defer: true },
    ),
  )

  createEffect(
    on(
      () => options.streamPlacement(),
      () => running?.streamChanged(),
      { defer: true },
    ),
  )

  onCleanup(() => {
    running?.stop()
    running = undefined
    flush()
    saved.clear()
    pending.clear()
  })

  return {
    prune,
    promptSent: (key, messageID) => running?.prompt(key, messageID),
    promptDelivered: (key, messageID) => running?.delivered(key, messageID),
    reconsider: () => running?.reconsider(),
    sessionChanged: () => running?.nudge(),
  }
}

const WRITE_EPSILON = 0.5

/** Write an offset only when it changes, so a steady restore does not churn the scroll position. */
function writeScrollTop(el: HTMLElement, top: number): void {
  if (Math.abs(el.scrollTop - top) > WRITE_EPSILON) el.scrollTop = top
}

type Started = {
  /** The opening setting changed; re-evaluate the active session. */
  readonly reconsider: () => void
  /** The streaming setting changed; re-evaluate the active hold. */
  readonly streamChanged: () => void
  /** The routed session changed; re-evaluate the active session. */
  readonly nudge: () => void
  /** A prompt was accepted in the active session. */
  readonly prompt: (key: string, messageID?: string) => void
  /** A queued prompt was delivered to the active session. */
  readonly delivered: (key: string, messageID?: string) => void
  readonly stop: () => void
}

function visibleTimelineViewport(): HTMLElement | undefined {
  for (const root of document.querySelectorAll<HTMLElement>('[data-slot="session-timeline-scroll"]')) {
    const viewport = root.matches(".scroll-view__viewport, [data-scrollable]")
      ? root
      : (root.querySelector<HTMLElement>(".scroll-view__viewport") ??
        root.querySelector<HTMLElement>("[data-scrollable]"))
    if (!viewport?.isConnected) continue
    if (viewport.getClientRects().length === 0 || viewport.clientHeight === 0) continue
    return viewport
  }
  return undefined
}

function lastTimelineRowKey(el: HTMLElement): string | undefined {
  const rows = el.querySelectorAll<HTMLElement>("[data-timeline-key]")
  return rows.length > 0 ? rows[rows.length - 1]?.dataset.timelineKey : undefined
}

/** The app hides the virtual content while a cold, pinned mount measures its rows. */
function timelineContentHidden(el: HTMLElement): boolean {
  const content = el.querySelector<HTMLElement>("[data-timeline-virtual-content]")
  return content?.style.visibility === "hidden"
}

/** The timeline content height, excluding the composer inset spacer. */
function timelineContentHeight(el: HTMLElement): number | undefined {
  const content = el.querySelector<HTMLElement>("[data-timeline-virtual-content]")
  return content ? content.offsetHeight : el.scrollHeight
}

/** The last turn's user message, shared by every row in that turn. */
function lastMessageID(el: HTMLElement): string | undefined {
  const rows = el.querySelectorAll<HTMLElement>("[data-message-id]")
  return rows.length > 0 ? rows[rows.length - 1]?.dataset.messageId : undefined
}

/**
 * The sticky header the app subtracts when it scrolls a message into view.
 *
 * In the current Desktop layout the header is an absolute overlay beside the
 * ScrollView root, outside the scroll viewport. Older layouts keep it inside.
 */
function stickyInset(el: HTMLElement): number {
  const scroll = el.closest<HTMLElement>('[data-slot="session-timeline-scroll"]')
  const header =
    el.querySelector<HTMLElement>("[data-session-title]") ??
    scroll?.querySelector<HTMLElement>("[data-session-title]") ??
    scroll?.parentElement?.querySelector<HTMLElement>("[data-session-title]") ??
    undefined
  if (header && header.offsetHeight > 0) return header.offsetHeight
  const inset =
    el.querySelector<HTMLElement>('[data-slot="session-header-inset"]') ??
    scroll?.querySelector<HTMLElement>('[data-slot="session-header-inset"]')
  return inset?.offsetHeight ?? 0
}

function messageElement(id: string): HTMLElement | undefined {
  return document.getElementById(`message-${id}`) ?? undefined
}

/** The part of the timeline not covered by the composer region. */
function visibleTimelineHeight(el: HTMLElement): number {
  const scroll = el.closest<HTMLElement>('[data-slot="session-timeline-scroll"]')
  const visible = scroll?.parentElement?.querySelector<HTMLElement>('[data-slot="session-timeline-visible"]')
  const height = visible?.clientHeight ?? 0
  return height > 0 ? height : Math.max(1, Math.floor(el.clientHeight / 2))
}

function replyRowKey(frame: HTMLElement): string | undefined {
  return frame.closest<HTMLElement>("[data-timeline-key]")?.dataset.timelineKey
}

/**
 * The first mounted assistant text part of a turn. The app puts the prompt id
 * on every row of its turn, and a standalone text part keeps `:text:` in its
 * virtual row key. The first row by virtual index is the start of the answer.
 */
function replyTextElement(el: HTMLElement, promptID: string): HTMLElement | undefined {
  let first: HTMLElement | undefined
  let firstIndex = Number.POSITIVE_INFINITY
  const box = el.getBoundingClientRect()
  const margin = el.clientHeight
  const frames = el.querySelectorAll<HTMLElement>(
    `[data-message-id="${CSS.escape(promptID)}"][data-timeline-row="AssistantPart"]`,
  )

  for (const frame of frames) {
    if (!replyRowKey(frame)?.includes(":text:")) continue
    // The active turn's last row stays mounted even when it is several screens
    // away. Ignore those extra rows until the search reaches them.
    const rect = frame.getBoundingClientRect()
    if (rect.bottom < box.top - margin || rect.top > box.bottom + margin) continue
    const index = Number(frame.closest<HTMLElement>("[data-index]")?.dataset.index)
    if (!first) {
      first = frame
      firstIndex = Number.isFinite(index) ? index : Number.POSITIVE_INFINITY
      continue
    }
    if (index < firstIndex) {
      first = frame
      firstIndex = index
    }
  }

  return first
}

/** The mounted assistant text frame for a virtual row already chosen. */
function replyElementByKey(el: HTMLElement, key: string): HTMLElement | undefined {
  const row = el.querySelector<HTMLElement>(`[data-timeline-key="${CSS.escape(key)}"]`)
  return row?.querySelector<HTMLElement>('[data-message-id][data-timeline-row="AssistantPart"]') ?? undefined
}

/**
 * The app owns the `#message-<id>` permalink. Writing it and asking the router
 * to read the new location reveals an unmounted prompt through its virtualizer;
 * the viewport loop below remains the fallback when the router ignores it.
 */
function revealByHash(id: string): void {
  try {
    const hash = `#message-${id}`
    const url = `${window.location.pathname}${window.location.search}${hash}`
    window.history.replaceState(window.history.state, "", url)
    window.dispatchEvent(new PopStateEvent("popstate"))
    window.dispatchEvent(new Event("hashchange"))
  } catch {
    // The viewport's incremental reveal is the fallback.
  }
}

function timelineRowAdjustment(el: HTMLElement, entry: Saved): number | undefined {
  if (!entry.rowKey || entry.delta === undefined) return undefined
  const row = el.querySelector<HTMLElement>(`[data-timeline-key="${CSS.escape(entry.rowKey)}"]`)
  if (!row) return undefined
  const box = el.getBoundingClientRect()
  return row.getBoundingClientRect().top - box.top - entry.delta
}

function applyTimelineRestore(el: HTMLElement, entry: Saved): void {
  const max = el.scrollHeight - el.clientHeight
  if (max < 1) return
  if (!reachable(entry, max)) return

  // An upward wheel sets the app's follow machine to detached. Without it the
  // activation effect keeps scrolling back to the end.
  el.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true, cancelable: true }))

  const target = clamp(entry.top, 0, max)
  writeScrollTop(el, target)

  const adjust = timelineRowAdjustment(el, entry)
  if (adjust !== undefined && Math.abs(adjust) > WRITE_EPSILON) el.scrollTop += adjust
}

function start(
  options: ScrollKeeperOptions,
  saved: Map<string, Saved>,
  pending: Set<string>,
  schedule: () => void,
  flush: () => void,
): Started {
  let viewport: HTMLElement | undefined
  let activeKey: string | undefined
  let activeVisit: object | undefined
  let restore: Restore | undefined
  let hold: Hold | undefined
  let tick: ReturnType<typeof setInterval> | undefined
  let lastSaveLog: { key: string; rowKey?: string; atBottom: boolean } | undefined

  const log = (event: string, data?: Record<string, unknown>) => {
    options.logger.debug(options.debug(), event, data)
  }

  const remember = (key: string, el: HTMLElement, flags?: { readonly held?: boolean }) => {
    const max = el.scrollHeight - el.clientHeight
    if (max < 1) return

    const top = el.scrollTop
    const box = el.getBoundingClientRect()
    const contentTop = box.top + stickyInset(el)
    let row: HTMLElement | undefined
    let rowTop: number | undefined
    for (const candidate of el.querySelectorAll<HTMLElement>("[data-timeline-key]")) {
      const rect = candidate.getBoundingClientRect()
      // Rows hidden under the sticky header are not the reader's position. Skip
      // them so a target placed below the header is saved as its own row.
      if (rect.bottom > contentTop + SCROLL_EPSILON) {
        row = candidate
        rowTop = rect.top
        break
      }
    }

    const contentHeight = timelineContentHeight(el)
    const entry: Saved = {
      top,
      max,
      atBottom: flags?.held ? false : isAtBottom(top, max),
      rowKey: row?.dataset.timelineKey,
      delta: rowTop === undefined ? undefined : rowTop - box.top,
      lastRowKey: lastTimelineRowKey(el),
      contentHeight: contentHeight !== undefined && contentHeight > 0 ? contentHeight : undefined,
      savedAt: Date.now(),
    }

    saved.set(key, entry)
    pending.add(key)
    schedule()

    if (
      !lastSaveLog ||
      lastSaveLog.key !== key ||
      lastSaveLog.rowKey !== entry.rowKey ||
      lastSaveLog.atBottom !== entry.atBottom
    ) {
      lastSaveLog = { key, rowKey: entry.rowKey, atBottom: entry.atBottom }
      log("remember", {
        key,
        top: Math.round(top),
        max: Math.round(max),
        atBottom: entry.atBottom,
        row: entry.rowKey,
        last: entry.lastRowKey,
        delta: entry.delta === undefined ? undefined : Math.round(entry.delta),
      })
    }
  }

  const finishRestore = (reason: string) => {
    const current = restore
    if (!current) return
    if (current.frame !== undefined) cancelAnimationFrame(current.frame)
    restore = undefined
    log("restore finished", {
      key: current.key,
      mode: current.mode,
      target: current.target,
      reason,
      top: viewport ? Math.round(viewport.scrollTop) : undefined,
      height: viewport ? Math.round(viewport.scrollHeight - viewport.clientHeight) : undefined,
    })
  }

  const cancelRestore = (reason: string) => {
    if (!restore) return
    log("restore cancelled", { key: restore.key, reason })
    finishRestore(reason)
  }

  /** An upward wheel moves the app's follow state from `following` to `detached`. */
  const detachFollow = (el: HTMLElement, current: Restore | Hold) => {
    if (current.wheelSent) return
    current.wheelSent = true
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true, cancelable: true }))
  }

  const runPlacement = (current: Restore) => {
    if (restore !== current) return

    if (!viewport || !viewport.isConnected) {
      const next = visibleTimelineViewport()
      if (next) setViewport(next)
    }

    const el = viewport
    if (!el || activeKey !== current.key) return finishRestore("gone")
    const placement = options.bottomPlacement()
    if (!isLastTurnPlacement(placement)) return finishRestore("placement changed")

    if (performance.now() > current.deadline) {
      if (el.isConnected && el.clientHeight > 0) {
        const target = current.target ? messageElement(current.target) : undefined
        if (!current.replyKey && (current.replySearching || !target)) {
          writeScrollTop(el, el.scrollHeight - el.clientHeight)
        }
        remember(current.key, el)
      }
      return finishRestore("timeout")
    }

    if (!el.isConnected || el.clientHeight === 0) {
      current.frame = requestAnimationFrame(() => runPlacement(current))
      return
    }

    const session = options.session()
    if (!session) return finishRestore("gone")
    if (!session.idle) {
      if (holdsStreamPlacement(options.streamPlacement())) {
        // The session started while the placement was pending: hold the start
        // of the new turn instead of following it to the end.
        finishRestore("stream hold")
        startHold(current.key)
        return
      }
      const max = el.scrollHeight - el.clientHeight
      if (max >= 1) {
        el.dispatchEvent(new WheelEvent("wheel", { deltaY: 1, bubbles: true, cancelable: true }))
        writeScrollTop(el, max)
        remember(current.key, el)
      }
      return finishRestore("session running")
    }

    const entry = saved.get(current.key)
    if (placement === "last-turn-on-new-output" && entry && !current.outputChecked) {
      // A cold mount hides the rows until they are measured. Deciding new
      // output from estimated sizes can invent a turn that does not exist.
      if (timelineContentHidden(el)) {
        current.frame = requestAnimationFrame(() => runPlacement(current))
        return
      }

      const max = el.scrollHeight - el.clientHeight
      // A saved overflowing session with no range yet is still loading. A
      // taller viewport can legitimately make the new range smaller.
      if (max < 1 && entry.max >= 1) {
        current.frame = requestAnimationFrame(() => runPlacement(current))
        return
      }

      // Wait for the measured content height to settle before trusting the
      // decision. A single early estimate can look like output that is not there.
      const height = timelineContentHeight(el) ?? el.scrollHeight
      if (current.checkHeight !== height) {
        current.checkHeight = height
        current.checkStable = 0
        current.frame = requestAnimationFrame(() => runPlacement(current))
        return
      }
      current.checkStable = (current.checkStable ?? 0) + 1
      if ((current.checkStable ?? 0) < CHECK_STABLE_FRAMES) {
        current.frame = requestAnimationFrame(() => runPlacement(current))
        return
      }

      // Decide once. Scrolling to the placement changes the viewport and can
      // remeasure the content, so re-checking would cancel the placement itself.
      current.outputChecked = true
      const atEnd = isAtBottom(el.scrollTop, max)
      const currentLast = atEnd ? lastTimelineRowKey(el) : undefined
      const newOutput = hasNewOutput(entry, currentLast, max, height)
      log("placement check", {
        key: current.key,
        atEnd,
        max: Math.round(max),
        savedMax: Math.round(entry.max),
        height: Math.round(height),
        savedHeight: entry.contentHeight === undefined ? undefined : Math.round(entry.contentHeight),
        currentLast,
        savedLast: entry.lastRowKey,
        newOutput,
      })
      const action = resolveOpenAction({
        placement,
        saved: entry,
        idle: session.idle,
        hasNewOutput: newOutput,
      })
      if (action !== "place-last-turn") {
        // Save the settled end. Mid-scroll work belongs to the scroll listener
        // once the placement finishes.
        if (atEnd) remember(current.key, el)
        log("placement skipped", {
          key: current.key,
          reason: "no new output",
          top: Math.round(el.scrollTop),
          max: Math.round(max),
          atEnd,
          savedMax: Math.round(entry.max),
          savedLast: entry.lastRowKey,
          currentLast,
          newOutput,
        })
        return finishRestore("no new output")
      }
    }

    if (!current.target) {
      const max = el.scrollHeight - el.clientHeight
      const fromData = session.lastUserMessageID
      current.target = fromData ?? (isAtBottom(el.scrollTop, max) ? lastMessageID(el) : undefined)
      if (!current.target) {
        current.frame = requestAnimationFrame(() => runPlacement(current))
        return
      }
      log("placement target", {
        key: current.key,
        target: current.target,
        source: fromData ? "data" : "dom",
        top: Math.round(el.scrollTop),
        max: Math.round(max),
      })
    }

    const max = el.scrollHeight - el.clientHeight
    if (max < 1) {
      current.frame = requestAnimationFrame(() => runPlacement(current))
      return
    }

    let target: HTMLElement | undefined

    if (current.replyKey) {
      target = replyElementByKey(el, current.replyKey)
      if (!target) {
        // The virtualizer recycled the pinned row while the layout re-measured.
        // Forget the row and find the turn again from its prompt instead of
        // waiting forever for a row that may not mount where the view sits.
        log("placement reply lost", {
          key: current.key,
          row: current.replyKey,
          top: Math.round(el.scrollTop),
          max: Math.round(max),
        })
        current.replyKey = undefined
        current.replySearching = false
        current.replyPromptPending = true
        current.replyEndStable = 0
      }
    }

    if (!target && (current.replyPromptPending || !current.replySearching)) {
      const prompt = messageElement(current.target)
      if (!prompt || !el.contains(prompt)) {
        if (!current.hashTried) {
          current.hashTried = true
          // Move the app's follow state before the hash seek so it cannot pull
          // the viewport back to the end while the app reveals the target.
          detachFollow(el, current)
          current.reveal = startRevealWait(el.scrollTop, performance.now())
          log("placement reveal", {
            key: current.key,
            target: current.target,
            method: "hash",
            top: Math.round(el.scrollTop),
            max: Math.round(max),
          })
          revealByHash(current.target)
        } else if (current.reveal) {
          const step = stepRevealWait(current.reveal, { now: performance.now(), top: el.scrollTop })
          current.reveal = step.action === "wait" ? step.wait : undefined
          if (step.action === "wait") {
            current.frame = requestAnimationFrame(() => runPlacement(current))
            return
          }
          log("placement wait over", {
            key: current.key,
            reason: step.reason,
            frames: step.wait.frames,
            moved: step.wait.moved,
            top: Math.round(el.scrollTop),
          })
        }

        if (current.reveal) {
          // The app is still handling the hash route; let it move the view.
          current.stable = 0
          current.frame = requestAnimationFrame(() => runPlacement(current))
          return
        }

        detachFollow(el, current)
        current.direction ??= el.scrollTop <= 1 ? "down" : "up"
        const before = el.scrollTop
        writeScrollTop(
          el,
          current.direction === "down"
            ? Math.min(max, before + el.clientHeight)
            : Math.max(0, before - el.clientHeight),
        )
        if (Math.abs(el.scrollTop - before) < 1) {
          current.direction = current.direction === "down" ? "up" : "down"
        }
        current.stable = 0
        current.frame = requestAnimationFrame(() => runPlacement(current))
        return
      }

      if (!session.hasReplyText) {
        current.replyPromptPending = false
        target = prompt
      } else if (!current.replyPromptPending) {
        // Fast path: the prompt and the first assistant text row are already
        // mounted near the current viewport, so no reveal walk is needed.
        const box = el.getBoundingClientRect()
        const promptRect = prompt.getBoundingClientRect()
        const promptNear =
          promptRect.bottom >= box.top - el.clientHeight && promptRect.top <= box.bottom + el.clientHeight
        const reply = promptNear ? replyTextElement(el, current.target) : undefined
        if (reply) {
          target = reply
          const key = replyRowKey(reply)
          if (key) {
            current.replyKey = key
            log("placement align", {
              key: current.key,
              target: current.target,
              row: key,
              top: Math.round(el.scrollTop),
              max: Math.round(max),
            })
          }
        }
      }

      if (!target && session.hasReplyText && !current.replySearching) {
        // Start from the turn's prompt like the stream hold, then step down
        // until the first assistant text row mounts. A recycled reply row
        // takes this path too, so it is found again from the turn start.
        current.replyPromptPending = false
        current.replySearching = true
        current.replyEndStable = 0
        log("placement search", {
          key: current.key,
          target: current.target,
          top: Math.round(el.scrollTop),
          max: Math.round(max),
        })
        const inset = stickyInset(el)
        const box = el.getBoundingClientRect()
        const promptTop = Math.max(0, prompt.getBoundingClientRect().top - box.top + el.scrollTop - inset)
        detachFollow(el, current)
        writeScrollTop(el, clamp(promptTop, 0, max))
        current.stable = 0
        current.frame = requestAnimationFrame(() => runPlacement(current))
        return
      }
    }

    if (!target && current.replySearching) {
      const reply = replyTextElement(el, current.target)
      if (reply) {
        target = reply
        const key = replyRowKey(reply)
        if (key) {
          current.replyKey = key
          log("placement align", {
            key: current.key,
            target: current.target,
            row: key,
            top: Math.round(el.scrollTop),
            max: Math.round(max),
          })
        }
      } else if (el.scrollTop >= max - SCROLL_EPSILON) {
        // The reply text row never mounted. Leave the settled end visible.
        current.replyEndStable = (current.replyEndStable ?? 0) + 1
        current.stable = 0
        if ((current.replyEndStable ?? 0) >= STABLE_FRAMES) {
          remember(current.key, el)
          return finishRestore("no reply text")
        }
        current.frame = requestAnimationFrame(() => runPlacement(current))
        return
      } else {
        current.replyEndStable = 0
        detachFollow(el, current)
        const step = Math.max(80, Math.floor(visibleTimelineHeight(el) * 0.6))
        writeScrollTop(el, Math.min(max, el.scrollTop + step))
        current.stable = 0
        current.frame = requestAnimationFrame(() => runPlacement(current))
        return
      }
    }

    if (!target) {
      current.frame = requestAnimationFrame(() => runPlacement(current))
      return
    }

    const inset = stickyInset(el)
    const box = el.getBoundingClientRect()
    const targetTop = Math.max(0, target.getBoundingClientRect().top - box.top + el.scrollTop - inset)

    if (targetTop > max + SCROLL_EPSILON) {
      // The reply is shorter than the viewport, or its rows are still measuring.
      // Keep the end visible; finish once the height stops growing.
      writeScrollTop(el, max)
      current.stable = 0
      const height = el.scrollHeight
      current.shortStable = current.shortHeight === height ? (current.shortStable ?? 0) + 1 : 0
      current.shortHeight = height
      if ((current.shortStable ?? 0) >= SHORT_STABLE_FRAMES) {
        remember(current.key, el)
        return finishRestore("short reply")
      }
      current.frame = requestAnimationFrame(() => runPlacement(current))
      return
    }

    detachFollow(el, current)

    writeScrollTop(el, targetTop)

    const messageTop = target.getBoundingClientRect().top - el.getBoundingClientRect().top - inset
    const aligned =
      Math.abs(el.scrollTop - targetTop) <= SCROLL_EPSILON && Math.abs(messageTop) <= SCROLL_EPSILON

    current.stable = aligned ? current.stable + 1 : 0
    if (current.stable >= STABLE_FRAMES) {
      remember(current.key, el)
      return finishRestore("stable")
    }

    current.frame = requestAnimationFrame(() => runPlacement(current))
  }

  const runRestore = () => {
    const current = restore
    if (!current) return
    if (current.mode === "placement") return runPlacement(current)

    if (!viewport || !viewport.isConnected) {
      const next = visibleTimelineViewport()
      if (next) setViewport(next)
    }

    const el = viewport
    const entry = saved.get(current.key)
    if (!el || !entry || activeKey !== current.key) return finishRestore("gone")
    if (performance.now() > current.deadline) {
      const max = el.scrollHeight - el.clientHeight
      if (!reachable(entry, max)) {
        el.scrollTop = el.scrollHeight
        log("restore fallback to end", {
          key: current.key,
          target: Math.round(entry.top),
          max: Math.round(max),
        })
      }
      return finishRestore("timeout")
    }

    if (!el.isConnected || el.clientHeight === 0) {
      current.frame = requestAnimationFrame(runRestore)
      return
    }

    const max = el.scrollHeight - el.clientHeight
    if (!reachable(entry, max)) {
      current.frame = requestAnimationFrame(runRestore)
      return
    }

    if (entry.atBottom) {
      const placement = options.bottomPlacement()
      if (placement === "follow") return finishRestore("follow new output")
      if (placement === "keep") {
        if (!hasNewOutput(entry, lastTimelineRowKey(el), max)) return finishRestore("no new output")
      } else {
        return finishRestore("placement")
      }
    }

    applyTimelineRestore(el, entry)

    const topAligned = Math.abs(el.scrollTop - clamp(entry.top, 0, max)) <= SCROLL_EPSILON
    const adjust = timelineRowAdjustment(el, entry)
    const rowAligned = adjust === undefined || Math.abs(adjust) <= SCROLL_EPSILON
    const stable = topAligned && rowAligned

    current.stable = stable ? current.stable + 1 : 0
    if (current.stable >= STABLE_FRAMES) return finishRestore("stable")
    current.frame = requestAnimationFrame(runRestore)
  }

  const cancelHold = (reason: string) => {
    const current = hold
    if (!current) return
    if (current.frame !== undefined) cancelAnimationFrame(current.frame)
    hold = undefined
    log("hold released", {
      key: current.key,
      reason,
      top: viewport ? Math.round(viewport.scrollTop) : undefined,
      max: viewport ? Math.round(viewport.scrollHeight - viewport.clientHeight) : undefined,
    })
  }

  /** Keep the end visible. A downward wheel re-engages the app's follow after a reveal. */
  const followEnd = (el: HTMLElement, current: Hold) => {
    if (current.wheelSent) {
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: 1, bubbles: true, cancelable: true }))
      current.wheelSent = false
    }
    writeScrollTop(el, el.scrollHeight - el.clientHeight)
  }

  const setHoldTarget = (current: Hold, target: string, flags: HoldTargetFlags = {}) => {
    const awaiting = flags.awaiting ?? false
    const source = flags.source ?? "data"
    if (target === current.target) {
      current.awaiting = awaiting
      if (source === "event") current.targetSource = "event"
      return
    }
    if (current.target !== undefined) {
      log("hold target changed", { key: current.key, from: current.target, to: target, source })
    }
    current.target = target
    current.targetSource = source
    current.targetAt = performance.now()
    current.awaiting = awaiting
    current.hashTried = false
    current.reveal = undefined
    current.direction = undefined
    current.revealTries = 0
    current.replyKey = undefined
    current.replySearching = false
    current.replyMissing = 0
    current.replyEndStable = 0
    current.replyUnavailable = false
    current.held = false
    current.offset = undefined
    current.logged = undefined
  }

  const scheduleHold = (current: Hold) => {
    current.frame = requestAnimationFrame(() => runHold(current))
  }

  /**
   * Return the mounted prompt row, or advance the reveal by one frame. When it
   * returns undefined the caller only returns: the hold was rescheduled or
   * settled here.
   */
  const revealHoldPrompt = (
    current: Hold,
    el: HTMLElement,
    targetId: string,
    candidate: HTMLElement | undefined,
    max: number,
    session: { readonly idle: boolean },
    isSettled: () => boolean,
  ): HTMLElement | undefined => {
    const prompt = candidate && el.contains(candidate) ? candidate : messageElement(targetId)
    if (prompt && el.contains(prompt)) return prompt

    if (isSettled()) {
      followEnd(el, current)
      remember(current.key, el)
      cancelHold("idle")
      return undefined
    }

    if (current.awaiting || session.idle) {
      // The target belongs to the newest turn and mounts at the end. Do not
      // walk the viewport up to look for it while the app is still placing it
      // or after the session went idle for the final layout.
      followEnd(el, current)
      if (current.logged !== "follow") {
        current.logged = "follow"
        log("hold follow", {
          key: current.key,
          target: targetId,
          reason: current.awaiting ? "awaiting target" : "idle target",
        })
      }
      if (!session.idle && performance.now() - (current.targetAt ?? 0) > HOLD_TARGET_GRACE_MS) {
        current.awaiting = false
      }
      scheduleHold(current)
      return undefined
    }

    if (!current.hashTried) {
      current.hashTried = true
      detachFollow(el, current)
      current.reveal = startRevealWait(el.scrollTop, performance.now())
      log("hold reveal", { key: current.key, target: targetId, method: "hash" })
      revealByHash(targetId)
      scheduleHold(current)
      return undefined
    }

    if (current.reveal) {
      const step = stepRevealWait(current.reveal, { now: performance.now(), top: el.scrollTop })
      current.reveal = step.action === "wait" ? step.wait : undefined
      if (step.action === "wait") {
        scheduleHold(current)
        return undefined
      }
      log("hold wait over", { key: current.key, reason: step.reason })
    }

    current.revealTries = (current.revealTries ?? 0) + 1
    if (current.revealTries > HOLD_REVEAL_FRAMES) {
      // The target never mounts. Stop walking and keep the end visible until
      // it appears; a permanent walk would fight the stream.
      followEnd(el, current)
      if (current.logged !== "follow") {
        current.logged = "follow"
        log("hold reveal gave up", {
          key: current.key,
          target: targetId,
          tries: current.revealTries,
        })
      }
      scheduleHold(current)
      return undefined
    }

    detachFollow(el, current)
    current.direction ??= el.scrollTop <= 1 ? "down" : "up"
    const before = el.scrollTop
    writeScrollTop(
      el,
      current.direction === "down"
        ? Math.min(max, before + el.clientHeight)
        : Math.max(0, before - el.clientHeight),
    )
    if (Math.abs(el.scrollTop - before) < 1) {
      current.direction = current.direction === "down" ? "up" : "down"
    }

    if (current.logged !== "follow") {
      current.logged = "follow"
      log("hold follow", { key: current.key, target: targetId, reason: "target not mounted" })
    }
    scheduleHold(current)
    return undefined
  }

  const runHold = (current: Hold) => {
    if (hold !== current) return

    if (!viewport || !viewport.isConnected) {
      const next = visibleTimelineViewport()
      if (next) setViewport(next)
    }

    if (activeKey !== current.key) return cancelHold("gone")
    const placement = options.streamPlacement()
    if (!holdsStreamPlacement(placement)) return cancelHold("setting changed")

    const session = options.session()
    if (!session || session.key !== current.key) return cancelHold("session changed")

    const anchor = placement === "reply-start" ? "reply" : "prompt"
    if (current.anchor !== anchor) {
      // A placement change between start and reply-start retargets the hold.
      current.anchor = anchor
      current.hashTried = false
      current.reveal = undefined
      current.direction = undefined
      current.revealTries = 0
      current.replyKey = undefined
      current.replySearching = false
      current.replyMissing = 0
      current.replyEndStable = 0
      current.replyUnavailable = false
      current.held = false
      current.offset = undefined
      current.logged = undefined
    }

    const now = performance.now()
    const gap = current.lastFrameAt === undefined ? 0 : now - current.lastFrameAt
    current.lastFrameAt = now
    const reset = gap > HOLD_FRAME_GAP_MS
    if (!session.idle) {
      current.sawRunning = true
      current.idle = undefined
    }

    const isSettled = () =>
      streamSettled({
        idle: session.idle,
        sawRunning: current.sawRunning,
        startedAt: current.startedAt,
        now,
        grace: HOLD_IDLE_GRACE_MS,
        idleState: current.idle,
        settle: HOLD_IDLE_SETTLE_MS,
        maxIdle: HOLD_IDLE_MAX_MS,
      })
    const observeUnavailable = () => {
      if (!session.idle) return
      current.idle = observeHoldIdle({ state: current.idle, idle: true, now, reset })
    }

    // The inbox event can arrive before the server reports the session running,
    // so an idle status only ends the hold once it has actually run. After a
    // running turn it waits for the final reply layout to settle first.
    const el = viewport
    if (!el || !el.isConnected) {
      observeUnavailable()
      // A layout change can unmount the timeline for a moment. Keep the hold
      // through it, but not forever.
      current.viewportGoneAt ??= now
      if (isSettled()) return cancelHold("idle")
      if (now - current.viewportGoneAt > HOLD_VIEWPORT_GRACE_MS) return cancelHold("gone")
      scheduleHold(current)
      return
    }
    current.viewportGoneAt = undefined

    if (el.clientHeight === 0) {
      observeUnavailable()
      if (isSettled()) return cancelHold("idle")
      scheduleHold(current)
      return
    }

    const max = el.scrollHeight - el.clientHeight
    if (max < 1) {
      observeUnavailable()
      if (isSettled()) return cancelHold("idle")
      scheduleHold(current)
      return
    }

    if (timelineContentHidden(el)) {
      observeUnavailable()
      // A cold mount hides the rows until they are measured. A rect read or a
      // reveal move now would work on estimates.
      if (isSettled()) return cancelHold("idle")
      scheduleHold(current)
      return
    }

    if (session.idle) {
      current.idle = observeHoldIdle({
        state: current.idle,
        idle: true,
        now,
        height: timelineContentHeight(el),
        reset,
      })
    }

    // The inbox event gives the prompt id before the session data catches up.
    // Resolve the target without guessing from the DOM at the end of the
    // previous turn: the last message there belongs to that turn.
    const previousTarget = current.target
    const mounted = previousTarget ? messageElement(previousTarget) : undefined
    const nextTarget = nextHoldTarget({
      current: previousTarget,
      source: current.targetSource,
      awaiting: current.awaiting ?? false,
      mounted: mounted !== undefined && el.contains(mounted),
      age: performance.now() - (current.targetAt ?? 0),
      grace: HOLD_TARGET_GRACE_MS,
      newest: session.lastUserMessageID,
    })
    if (nextTarget) {
      setHoldTarget(current, nextTarget.id, { awaiting: nextTarget.awaiting, source: "data" })
    }

    const targetId = current.target
    if (!targetId) {
      // Nothing to anchor yet: keep the end visible until the prompt mounts.
      followEnd(el, current)
      if (current.logged !== "follow") {
        current.logged = "follow"
        log("hold follow", {
          key: current.key,
          reason: "no target",
          top: Math.round(el.scrollTop),
          max: Math.round(max),
        })
      }
      if (isSettled()) {
        remember(current.key, el)
        return cancelHold("idle")
      }
      scheduleHold(current)
      return
    }

    const promptCandidate = targetId === previousTarget ? mounted : undefined
    let target: HTMLElement | undefined
    let targetRow: string | undefined

    if (anchor === "prompt") {
      target = revealHoldPrompt(current, el, targetId, promptCandidate, max, session, isSettled)
      if (!target) return
      current.awaiting = false
    } else {
      if (current.replyUnavailable) {
        followEnd(el, current)
        if (current.logged !== "follow") {
          current.logged = "follow"
          log("hold follow", {
            key: current.key,
            target: targetId,
            reason: "reply text unavailable",
            top: Math.round(el.scrollTop),
            max: Math.round(max),
          })
        }
        if (isSettled()) {
          remember(current.key, el)
          return cancelHold("idle")
        }
        scheduleHold(current)
        return
      }

      if (current.replyKey) {
        const reply = replyElementByKey(el, current.replyKey)
        if (reply && el.contains(reply)) {
          target = reply
          targetRow = current.replyKey
          current.replyMissing = 0
        } else if (current.held) {
          current.replyMissing = (current.replyMissing ?? 0) + 1
          if (current.replyMissing <= HOLD_ROW_MISSING_FRAMES) {
            if (isSettled()) {
              remember(current.key, el, { held: true })
              return cancelHold("idle")
            }
            scheduleHold(current)
            return
          }
          current.replyKey = undefined
          current.replyMissing = 0
          current.held = false
          current.offset = undefined
          current.logged = undefined
        } else {
          current.replyKey = undefined
        }
      }

      if (!target && current.replySearching) {
        const reply = replyTextElement(el, targetId)
        if (reply) {
          target = reply
          const key = replyRowKey(reply)
          if (key) current.replyKey = key
          targetRow = key ?? current.replyKey
          current.replySearching = false
          current.replyEndStable = 0
          current.awaiting = false
          log("hold reply", {
            key: current.key,
            target: targetId,
            row: targetRow,
            top: Math.round(el.scrollTop),
            max: Math.round(max),
          })
        } else if (el.scrollTop >= max - SCROLL_EPSILON) {
          current.replyEndStable = (current.replyEndStable ?? 0) + 1
          if ((current.replyEndStable ?? 0) >= STABLE_FRAMES) {
            current.replySearching = false
            current.replyUnavailable = true
          }
          followEnd(el, current)
          if (current.logged !== "follow") {
            current.logged = "follow"
            log("hold follow", {
              key: current.key,
              target: targetId,
              reason: "searching reply text",
              top: Math.round(el.scrollTop),
              max: Math.round(max),
            })
          }
          if (isSettled()) {
            remember(current.key, el)
            return cancelHold("idle")
          }
          scheduleHold(current)
          return
        } else {
          current.replyEndStable = 0
          detachFollow(el, current)
          const step = Math.max(80, Math.floor(visibleTimelineHeight(el) * 0.6))
          writeScrollTop(el, Math.min(max, el.scrollTop + step))
          if (isSettled()) {
            remember(current.key, el)
            return cancelHold("idle")
          }
          scheduleHold(current)
          return
        }
      }

      if (!target && !current.replyKey && !current.replySearching) {
        const reply = replyTextElement(el, targetId)
        if (reply) {
          target = reply
          const key = replyRowKey(reply)
          if (key) current.replyKey = key
          targetRow = key ?? current.replyKey
          current.replyEndStable = 0
          current.awaiting = false
          if (key) {
            log("hold reply", {
              key: current.key,
              target: targetId,
              row: key,
              top: Math.round(el.scrollTop),
              max: Math.round(max),
            })
          }
        } else if (!session.hasReplyText) {
          // The reply has not produced text yet: follow the end until it does.
          current.held = false
          current.offset = undefined
          followEnd(el, current)
          if (current.logged !== "follow") {
            current.logged = "follow"
            log("hold follow", {
              key: current.key,
              target: targetId,
              reason: "awaiting reply text",
              top: Math.round(el.scrollTop),
              max: Math.round(max),
            })
          }
          if (isSettled()) {
            remember(current.key, el)
            return cancelHold("idle")
          }
          scheduleHold(current)
          return
        } else {
          // The reply text exists but is not mounted near the viewport. Reveal
          // the prompt, then step down from the turn start to find its first
          // text row, as an idle last-turn placement does.
          const prompt = revealHoldPrompt(current, el, targetId, promptCandidate, max, session, isSettled)
          if (!prompt) return
          current.awaiting = false
          const inset = stickyInset(el)
          const box = el.getBoundingClientRect()
          const promptTop = Math.max(0, prompt.getBoundingClientRect().top - box.top + el.scrollTop - inset)
          detachFollow(el, current)
          writeScrollTop(el, clamp(promptTop, 0, max))
          current.replySearching = true
          current.replyEndStable = 0
          current.held = false
          current.offset = undefined
          current.logged = undefined
          log("hold search", {
            key: current.key,
            target: targetId,
            top: Math.round(el.scrollTop),
            max: Math.round(max),
          })
          if (isSettled()) {
            remember(current.key, el)
            return cancelHold("idle")
          }
          scheduleHold(current)
          return
        }
      }
    }

    if (!target) {
      // Waiting for a pinned reply row that is temporarily unmounted.
      if (isSettled()) {
        remember(current.key, el, { held: true })
        return cancelHold("idle")
      }
      scheduleHold(current)
      return
    }

    current.awaiting = false

    const inset = stickyInset(el)
    const box = el.getBoundingClientRect()
    const targetTop = Math.max(0, target.getBoundingClientRect().top - box.top + el.scrollTop - inset)
    const action = resolveStreamAction({ placement, targetTop, max })

    if (action === "follow") {
      current.held = false
      current.offset = undefined
      followEnd(el, current)
      if (current.logged !== "follow") {
        current.logged = "follow"
        log("hold follow", {
          key: current.key,
          target: current.target,
          anchor,
          row: targetRow,
          targetTop: Math.round(targetTop),
          top: Math.round(el.scrollTop),
          max: Math.round(max),
        })
      }
      if (isSettled()) {
        remember(current.key, el)
        return cancelHold("idle")
      }
      scheduleHold(current)
      return
    }

    detachFollow(el, current)
    const offset = holdOffset(targetTop, max)
    const drift = el.scrollTop - offset
    writeScrollTop(el, offset)
    current.offset = offset

    if (
      Math.abs(drift) > el.clientHeight / 2 &&
      (current.correctedAt === undefined || performance.now() - current.correctedAt > 1_000)
    ) {
      current.correctedAt = performance.now()
      log("hold correction", {
        key: current.key,
        drift: Math.round(drift),
        top: Math.round(el.scrollTop),
        offset: Math.round(offset),
        max: Math.round(max),
      })
    }

    if (!current.held) {
      current.held = true
      remember(current.key, el, { held: true })
    }

    if (current.logged !== "hold") {
      current.logged = "hold"
      log("hold active", {
        key: current.key,
        target: current.target,
        anchor,
        row: targetRow,
        offset: Math.round(offset),
        targetTop: Math.round(targetTop),
        top: Math.round(el.scrollTop),
        max: Math.round(max),
      })
    }

    if (isSettled()) {
      remember(current.key, el, { held: true })
      return cancelHold("idle")
    }

    scheduleHold(current)
  }

  const startHold = (key: string, target?: string) => {
    if (!holdsStreamPlacement(options.streamPlacement())) return
    // A live hold wins over a pending restore; the two loops must never write
    // the viewport at the same time.
    cancelRestore("hold")

    const active = hold?.key === key ? hold : undefined
    if (active) {
      if (target) setHoldTarget(active, target, { awaiting: true, source: "event" })
      // A new prompt starts a new wait. The status can still say idle for a
      // moment after enqueue or delivery, so do not end the hold on it.
      active.startedAt = performance.now()
      active.sawRunning = false
      active.idle = undefined
      active.lastFrameAt = undefined
      return
    }

    cancelHold("restart")
    const current: Hold = {
      key,
      startedAt: performance.now(),
      sawRunning: !(options.session()?.idle ?? true),
    }
    hold = current
    if (target) setHoldTarget(current, target, { awaiting: true, source: "event" })
    log("hold started", { key, target })
    scheduleHold(current)
  }

  const scheduleRestore = (key: string, allowHold = true) => {
    // An opening action and a live stream hold must not write the viewport together.
    if (!holdsStreamPlacement(options.streamPlacement())) cancelHold("placement")
    if (hold?.key === key && holdsStreamPlacement(options.streamPlacement())) return

    cancelRestore("reschedule")

    const entry = saved.get(key)
    const idle = options.session()?.idle ?? true
    const placement = options.bottomPlacement()
    const stream = options.streamPlacement()

    // A running session the reader was following holds the start of the new
    // turn. A saved mid-reply position still wins and is restored exactly.
    if (allowHold && !idle && holdsStreamPlacement(stream) && (!entry || entry.atBottom)) {
      cancelHold("open hold")
      log("open action", { key, placement, stream, idle, action: "stream-hold", atBottom: entry?.atBottom })
      startHold(key)
      return
    }

    const action = resolveOpenAction({ placement, saved: entry, idle })

    log("open action", {
      key,
      placement,
      stream,
      idle,
      action,
      atBottom: entry?.atBottom,
    })

    if (action === "end") return

    if (action === "place-last-turn") {
      const current: Restore = {
        key,
        deadline: performance.now() + PLACEMENT_DEADLINE_MS,
        stable: 0,
        mode: "placement",
      }
      restore = current
      current.frame = requestAnimationFrame(() => runPlacement(current))
      log("placement scheduled", { key })
      return
    }

    if (!entry) return

    restore = {
      key,
      deadline: performance.now() + RESTORE_DEADLINE_MS,
      stable: 0,
      mode: "saved",
    }
    restore.frame = requestAnimationFrame(runRestore)
    log("restore scheduled", {
      key,
      top: Math.round(entry.top),
      row: entry.rowKey,
      last: entry.lastRowKey,
      delta: entry.delta === undefined ? undefined : Math.round(entry.delta),
      savedAt: entry.savedAt,
      action,
    })
  }

  const onScroll = () => {
    if (restore) return
    if (!activeKey || !viewport) return
    // The app can mount a new visit of the same session before the sync tick
    // adopts it; saving then would overwrite the held position with the new one.
    const current = options.session()
    if (!current || current.key !== activeKey || current.visit !== activeVisit) return
    // A cold mount hides the virtual rows while it measures them; their rects
    // are estimates and would save a bogus row and delta.
    if (timelineContentHidden(viewport)) return

    if (hold?.key === activeKey && hold.held) {
      const max = viewport.scrollHeight - viewport.clientHeight
      // A jump to the end more than a viewport below the held start is the
      // app's Jump to latest, even when its pointer or key intent did not reach
      // the viewport. A full viewport avoids mistaking one fast frame of
      // streamed growth for that jump.
      if (
        hold.offset !== undefined &&
        isAtBottom(viewport.scrollTop, max) &&
        viewport.scrollTop > hold.offset + viewport.clientHeight
      ) {
        cancelHold("end")
        remember(activeKey, viewport)
        return
      }
      remember(activeKey, viewport, { held: true })
      return
    }

    remember(activeKey, viewport)
  }

  const onUserIntent = (event: Event) => {
    // The plugin's own synthetic wheel has isTrusted === false.
    if (!event.isTrusted) return
    cancelRestore("user")
    cancelHold("user")
  }

  const detachViewport = (target: HTMLElement | undefined) => {
    if (!target) return
    target.removeEventListener("scroll", onScroll)
    target.removeEventListener("wheel", onUserIntent)
    target.removeEventListener("pointerdown", onUserIntent)
    target.removeEventListener("touchstart", onUserIntent)
    target.removeEventListener("keydown", onUserIntent)
  }

  function setViewport(next: HTMLElement | undefined) {
    if (next === viewport) return
    detachViewport(viewport)
    viewport = next
    if (!viewport) return

    // A new timeline element starts with the app's follow state fresh. The
    // hold must detach and reveal again on it.
    if (hold) {
      hold.wheelSent = false
      hold.hashTried = false
      hold.reveal = undefined
      hold.revealTries = 0
      hold.offset = undefined
      hold.idle = undefined
    }

    viewport.addEventListener("scroll", onScroll, { passive: true })
    viewport.addEventListener("wheel", onUserIntent, { passive: true })
    viewport.addEventListener("pointerdown", onUserIntent, { passive: true })
    viewport.addEventListener("touchstart", onUserIntent, { passive: true })
    viewport.addEventListener("keydown", onUserIntent)
    log("viewport attached", {
      top: Math.round(viewport.scrollTop),
      height: Math.round(viewport.scrollHeight - viewport.clientHeight),
    })
  }

  const sync = () => {
    const next = visibleTimelineViewport()
    if (next !== viewport) setViewport(next)

    const current = options.session()
    const key = current?.key
    const visit = current?.visit

    if (key === activeKey && visit === activeVisit) return

    const previousKey = activeKey
    const previousVisit = activeVisit
    const directSwitch = previousKey !== undefined && key !== undefined && key !== previousKey
    if (hold && (hold.key !== key || visit !== previousVisit)) cancelHold("session")
    activeKey = key
    activeVisit = visit
    log("session", { from: previousKey, to: key, visit: visit ? "new" : undefined })

    if (!key) {
      cancelRestore("left session")
      return
    }

    if (!directSwitch && !options.restoreOnReopen()) {
      cancelRestore("reopen")
      log("restore skipped", { key, reason: "reopen" })
      return
    }

    scheduleRestore(key)
  }

  log("started")
  sync()
  tick = setInterval(sync, TICK_MS)

  return {
    reconsider: () => {
      if (!activeKey) return
      // A setting change re-evaluates the opening action; it does not start a
      // hold in a session the reader is already watching.
      scheduleRestore(activeKey, false)
    },
    streamChanged: () => {
      const placement = options.streamPlacement()
      if (!holdsStreamPlacement(placement)) {
        cancelHold("setting changed")
        return
      }

      if (!activeKey) return
      const session = options.session()
      const el = viewport
      if (!session || session.idle || !el || !el.isConnected) return
      const max = el.scrollHeight - el.clientHeight
      if (max < 1 || !isAtBottom(el.scrollTop, max)) return

      // The setting now asks for a hold and the reader is following: start
      // here, without moving a reader who is mid-reply.
      cancelRestore("stream setting")
      startHold(activeKey)
    },
    nudge: () => sync(),
    delivered: (key, messageID) => {
      if (!holdsStreamPlacement(options.streamPlacement())) return
      sync()
      if (key !== activeKey) return
      cancelRestore("prompt delivered")
      startHold(key, messageID)
    },
    prompt: (key, messageID) => {
      const stream = options.streamPlacement()
      if (stream === "keep") return

      // Adopt a route change the sync tick has not seen yet, so the prompt's session is the
      // one being scrolled and a restore scheduled by sync is cancelled below.
      sync()
      if (key !== activeKey) return
      const el = viewport
      if (!el || !el.isConnected || el.clientHeight === 0) return

      cancelRestore("prompt sent")
      if (holdsStreamPlacement(stream)) startHold(key, messageID)

      // A downward wheel releases an anchored reveal; on detached and following it changes nothing.
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: 1, bubbles: true, cancelable: true }))

      const max = el.scrollHeight - el.clientHeight
      if (max < 1) return
      writeScrollTop(el, max)

      // Save the end now, so a switch before the scroll event cannot restore the old position.
      remember(key, el)
      log("follow on send", { key, top: Math.round(max), stream })
    },
    stop: () => {
      if (tick !== undefined) clearInterval(tick)
      tick = undefined
      cancelHold("stop")
      cancelRestore("stop")
      detachViewport(viewport)
      viewport = undefined
      activeKey = undefined
      activeVisit = undefined
      lastSaveLog = undefined
      flush()
      log("stopped")
    },
  }
}
