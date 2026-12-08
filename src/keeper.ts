import { createEffect, onCleanup, type Accessor } from "solid-js"
import {
  SCROLL_EPSILON,
  STABLE_FRAMES,
  clamp,
  hasNewOutput,
  isAtBottom,
  pruneBefore,
  reachable,
  shouldRestore,
  type Saved,
} from "./anchor"
import { retentionCutoff, type Retention } from "./settings"

const TICK_MS = 200
const RESTORE_DEADLINE_MS = 2_000
const PERSIST_DEBOUNCE_MS = 500

export type ScrollMemoryAdapter = {
  read: () => Record<string, Saved>
  write: (entries: Record<string, Saved>) => void
}

export type ScrollKeeperOptions = {
  readonly enabled: Accessor<boolean>
  readonly debug: Accessor<boolean>
  readonly preserveOnNewOutput: Accessor<boolean>
  readonly followOnSend: Accessor<boolean>
  readonly restoreOnReopen: Accessor<boolean>
  readonly persistAcrossReload: Accessor<boolean>
  readonly pruneRetention: Accessor<Retention>
  /** The routed session, or undefined on Home and drafts. */
  readonly session: () => { readonly key: string; readonly visit: object } | undefined
  readonly memory: ScrollMemoryAdapter
}

export type ScrollKeeper = {
  prune(): number
  /** A prompt was accepted in the active session; follow the newest content when the setting allows. */
  promptSent(key: string): void
}

type Restore = {
  key: string
  deadline: number
  stable: number
  frame?: number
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
      if (options.debug()) console.error("[scroll-keeper] storage read failed", cause)
      return {}
    }
  }

  const write = (entries: Record<string, Saved>): boolean => {
    try {
      options.memory.write(entries)
      return true
    } catch (cause) {
      if (options.debug()) console.error("[scroll-keeper] storage write failed", cause)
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

  createEffect(() => {
    if (options.enabled()) {
      if (!running) running = start(options, saved, pending, schedule, flush)
      return
    }

    running?.stop()
    running = undefined
  })

  onCleanup(() => {
    running?.stop()
    running = undefined
    flush()
    saved.clear()
    pending.clear()
  })

  return { prune, promptSent: (key) => running?.prompt(key) }
}

const WRITE_EPSILON = 0.5

/** Write an offset only when it changes, so a steady restore does not churn the scroll position. */
function writeScrollTop(el: HTMLElement, top: number): void {
  if (Math.abs(el.scrollTop - top) > WRITE_EPSILON) el.scrollTop = top
}

type Started = {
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
    if (!options.debug()) return
    console.debug(`[scroll-keeper] ${event}${data ? " " + JSON.stringify(data) : ""}`)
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

  const runRestore = () => {
    const current = restore
    if (!current) return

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
      if (!options.preserveOnNewOutput()) return finishRestore("follow new output")
      if (!hasNewOutput(entry, lastTimelineRowKey(el), max)) return finishRestore("no new output")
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
    const entry = saved.get(key)
    if (!entry) {
      log("restore skipped", { key, reason: "no saved position" })
      return
    }
    if (!shouldRestore(entry) && !options.preserveOnNewOutput()) {
      log("restore skipped", { key, reason: "at bottom" })
      return
    }

    cancelRestore("reschedule")
    restore = { key, deadline: performance.now() + RESTORE_DEADLINE_MS, stable: 0 }
    restore.frame = requestAnimationFrame(runRestore)
    log("restore scheduled", {
      key,
      top: Math.round(entry.top),
      row: entry.rowKey,
      last: entry.lastRowKey,
      delta: entry.delta === undefined ? undefined : Math.round(entry.delta),
      savedAt: entry.savedAt,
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
      log("restore skipped", { key, reason: "reopen" })
      return
    }

    scheduleRestore(key)
  }

  log("started")
  sync()
  tick = setInterval(sync, TICK_MS)

  return {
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
