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
import { isLastTurnPlacement, retentionCutoff, type BottomPlacement, type Retention } from "./settings"
import type { DebugClient } from "./debug-client"

const TICK_MS = 200
const RESTORE_DEADLINE_MS = 2_000
const PLACEMENT_DEADLINE_MS = 4_000
const SHORT_STABLE_FRAMES = 60
const PERSIST_DEBOUNCE_MS = 500

export type ScrollMemoryAdapter = {
  read: () => Record<string, Saved>
  write: (entries: Record<string, Saved>) => void
}

export type ScrollKeeperOptions = {
  readonly enabled: Accessor<boolean>
  readonly debug: Accessor<boolean>
  readonly bottomPlacement: Accessor<BottomPlacement>
  readonly followOnSend: Accessor<boolean>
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
  } | undefined
  readonly memory: ScrollMemoryAdapter
  readonly logger: DebugClient
}

export type ScrollKeeper = {
  prune(): number
  /** A prompt was accepted in the active session; follow the newest content when the setting allows. */
  promptSent(key: string): void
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
  /** The last turn's user message for a placement. */
  target?: string
  /** The hash route was already tried for this placement. */
  hashTried?: boolean
  /** The wait for the app's own hash navigation. */
  reveal?: RevealWait
  /** The upward wheel that detaches the app's follow state was already sent. */
  wheelSent?: boolean
  /** Which way the fallback reveal walks when the target is not mounted. */
  direction?: "up" | "down"
  /** Frames the content height stayed stable while the turn was too short to align. */
  shortStable?: number
  /** The content height seen on the previous short-turn frame. */
  shortHeight?: number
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

  onCleanup(() => {
    running?.stop()
    running = undefined
    flush()
    saved.clear()
    pending.clear()
  })

  return {
    prune,
    promptSent: (key) => running?.prompt(key),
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
  /** The routed session changed; re-evaluate the active session. */
  readonly nudge: () => void
  /** A prompt was accepted in the active session. */
  readonly prompt: (key: string) => void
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

/** The last turn's user message, shared by every row in that turn. */
function lastMessageID(el: HTMLElement): string | undefined {
  const rows = el.querySelectorAll<HTMLElement>("[data-message-id]")
  return rows.length > 0 ? rows[rows.length - 1]?.dataset.messageId : undefined
}

/** The sticky header the app subtracts when it scrolls a message into view. */
function stickyInset(el: HTMLElement): number {
  const sticky = el.querySelector<HTMLElement>("[data-session-title]")
  return sticky instanceof HTMLElement ? sticky.offsetHeight : 0
}

function messageElement(id: string): HTMLElement | undefined {
  return document.getElementById(`message-${id}`) ?? undefined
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
  let tick: ReturnType<typeof setInterval> | undefined
  let lastSaveLog: { key: string; rowKey?: string; atBottom: boolean } | undefined

  const log = (event: string, data?: Record<string, unknown>) => {
    options.logger.debug(options.debug(), event, data)
  }

  const remember = (key: string, el: HTMLElement) => {
    const max = el.scrollHeight - el.clientHeight
    if (max < 1) return

    const top = el.scrollTop
    const box = el.getBoundingClientRect()
    let row: HTMLElement | undefined
    for (const candidate of el.querySelectorAll<HTMLElement>("[data-timeline-key]")) {
      if (candidate.getBoundingClientRect().bottom > box.top) {
        row = candidate
        break
      }
    }

    const entry: Saved = {
      top,
      max,
      atBottom: isAtBottom(top, max),
      rowKey: row?.dataset.timelineKey,
      delta: row ? row.getBoundingClientRect().top - box.top : undefined,
      lastRowKey: lastTimelineRowKey(el),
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
  const detachFollow = (el: HTMLElement, current: Restore) => {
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
        if (!target) writeScrollTop(el, el.scrollHeight - el.clientHeight)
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
      const max = el.scrollHeight - el.clientHeight
      if (max >= 1) {
        el.dispatchEvent(new WheelEvent("wheel", { deltaY: 1, bubbles: true, cancelable: true }))
        writeScrollTop(el, max)
        remember(current.key, el)
      }
      return finishRestore("session running")
    }

    const entry = saved.get(current.key)
    if (placement === "last-turn-on-new-output" && entry) {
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

      // New rows grow the scroll range as soon as they exist, so the decision
      // does not need the viewport at the end. The last mounted row is a second
      // signal only when the view is already there.
      const atEnd = isAtBottom(el.scrollTop, max)
      const currentLast = atEnd ? lastTimelineRowKey(el) : undefined
      const newOutput = hasNewOutput(entry, currentLast, max)
      log("placement check", {
        key: current.key,
        atEnd,
        max: Math.round(max),
        savedMax: Math.round(entry.max),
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

    const target = messageElement(current.target)
    if (!target || !el.contains(target)) {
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
          max: Math.round(el.scrollHeight - el.clientHeight),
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
      const max = el.scrollHeight - el.clientHeight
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

    const max = el.scrollHeight - el.clientHeight
    if (max < 1) {
      current.frame = requestAnimationFrame(() => runPlacement(current))
      return
    }

    const inset = stickyInset(el)
    const box = el.getBoundingClientRect()
    const targetTop = Math.max(0, target.getBoundingClientRect().top - box.top + el.scrollTop - inset)

    if (targetTop > max + SCROLL_EPSILON) {
      // The turn is shorter than the viewport, or its rows are still measuring.
      // Keep the end visible; finish once the height stops growing.
      writeScrollTop(el, max)
      current.stable = 0
      const height = el.scrollHeight
      current.shortStable = current.shortHeight === height ? (current.shortStable ?? 0) + 1 : 0
      current.shortHeight = height
      if ((current.shortStable ?? 0) >= SHORT_STABLE_FRAMES) {
        remember(current.key, el)
        return finishRestore("short turn")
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

  const scheduleRestore = (key: string) => {
    cancelRestore("reschedule")

    const entry = saved.get(key)
    const idle = options.session()?.idle ?? true
    const placement = options.bottomPlacement()
    const action = resolveOpenAction({ placement, saved: entry, idle })

    log("open action", {
      key,
      placement,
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
    remember(activeKey, viewport)
  }

  const onUserIntent = (event: Event) => {
    // The plugin's own synthetic wheel has isTrusted === false.
    if (!event.isTrusted) return
    cancelRestore("user")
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
    const directSwitch = previousKey !== undefined && key !== undefined && key !== previousKey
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
      scheduleRestore(activeKey)
    },
    nudge: () => sync(),
    prompt: (key) => {
      if (!options.followOnSend()) return

      // Adopt a route change the sync tick has not seen yet, so the prompt's session is the
      // one being scrolled and a restore scheduled by sync is cancelled below.
      sync()
      if (key !== activeKey) return
      const el = viewport
      if (!el || !el.isConnected || el.clientHeight === 0) return

      cancelRestore("prompt sent")

      // A downward wheel releases an anchored reveal; on detached and following it changes nothing.
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: 1, bubbles: true, cancelable: true }))

      const max = el.scrollHeight - el.clientHeight
      if (max < 1) return
      writeScrollTop(el, max)

      // Save the end now, so a switch before the scroll event cannot restore the old position.
      remember(key, el)
      log("follow on send", { key, top: Math.round(max) })
    },
    stop: () => {
      if (tick !== undefined) clearInterval(tick)
      tick = undefined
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
