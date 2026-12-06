import { createEffect, onCleanup, type Accessor } from "solid-js"
import {
  SCROLL_EPSILON,
  STABLE_FRAMES,
  clamp,
  isAtBottom,
  reachable,
  shouldRestore,
  trimSaved,
  type Saved,
} from "./anchor"

const TICK_MS = 200
const RESTORE_DEADLINE_MS = 2_000

export type ScrollKeeperOptions = {
  readonly enabled: Accessor<boolean>
  readonly debug: Accessor<boolean>
  /** The routed session, or undefined on Home and drafts. */
  readonly session: () => { readonly key: string; readonly visit: object } | undefined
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
 *
 * It is gated by the shared `enabled` setting and logs only when `debug` is on.
 */
export function createScrollKeeper(options: ScrollKeeperOptions): void {
  const saved = new Map<string, Saved>()
  let stop: (() => void) | undefined

  createEffect(() => {
    if (options.enabled()) {
      if (!stop) stop = start(options, saved)
      return
    }
    stop?.()
    stop = undefined
  })

  onCleanup(() => {
    stop?.()
    stop = undefined
  })
}

function start(options: ScrollKeeperOptions, saved: Map<string, Saved>): () => void {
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

  const visibleTimelineViewport = (): HTMLElement | undefined => {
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
      savedAt: Date.now(),
    }

    // Re-insert so the map keeps an LRU order.
    saved.delete(key)
    saved.set(key, entry)
    trimSaved(saved)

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
        delta: entry.delta === undefined ? undefined : Math.round(entry.delta),
      })
    }
  }

  const rowAdjustment = (el: HTMLElement, entry: Saved) => {
    if (!entry.rowKey || entry.delta === undefined) return undefined
    const row = el.querySelector<HTMLElement>(`[data-timeline-key="${CSS.escape(entry.rowKey)}"]`)
    if (!row) return undefined
    const box = el.getBoundingClientRect()
    return row.getBoundingClientRect().top - box.top - entry.delta
  }

  const applyRestore = (el: HTMLElement, entry: Saved) => {
    const max = el.scrollHeight - el.clientHeight
    if (max < 1) return
    // Wait for the timeline to grow tall enough to hold the saved position. Setting
    // scrollTop earlier would clamp it to the current, shorter content.
    if (!reachable(entry, max)) return

    // An upward wheel sets the app's follow machine to detached. Without it the
    // activation effect keeps scrolling back to the end.
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true, cancelable: true }))

    const target = clamp(entry.top, 0, max)
    if (Math.abs(el.scrollTop - target) > 0.5) el.scrollTop = target

    const adjust = rowAdjustment(el, entry)
    if (adjust !== undefined && Math.abs(adjust) > 0.5) el.scrollTop += adjust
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
    if (!el || !entry || !shouldRestore(entry) || activeKey !== current.key) return finishRestore("gone")
    if (performance.now() > current.deadline) {
      // If the history is shorter than the saved position, the timeline cannot reach
      // it. Fall back to the end rather than leaving the reader in an arbitrary place.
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

    applyRestore(el, entry)

    const max = el.scrollHeight - el.clientHeight
    const topAligned = Math.abs(el.scrollTop - clamp(entry.top, 0, max)) <= SCROLL_EPSILON
    const adjust = rowAdjustment(el, entry)
    const rowAligned = adjust === undefined || Math.abs(adjust) <= SCROLL_EPSILON
    const stable = reachable(entry, max) && topAligned && rowAligned

    current.stable = stable ? current.stable + 1 : 0
    if (current.stable >= STABLE_FRAMES) return finishRestore("stable")
    current.frame = requestAnimationFrame(runRestore)
  }

  const scheduleRestore = (key: string) => {
    const entry = saved.get(key)
    if (!shouldRestore(entry)) {
      log("restore skipped", { key, reason: entry ? "at bottom" : "no saved position" })
      return
    }
    cancelRestore("reschedule")
    restore = { key, deadline: performance.now() + RESTORE_DEADLINE_MS, stable: 0 }
    restore.frame = requestAnimationFrame(runRestore)
    log("restore scheduled", {
      key,
      top: Math.round(entry.top),
      row: entry.rowKey,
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
    activeKey = key
    activeVisit = visit
    log("session", { from: previousKey, to: key, visit: visit ? "new" : undefined })

    if (!key) {
      cancelRestore("left session")
      return
    }

    scheduleRestore(key)
  }

  log("started")
  sync()
  tick = setInterval(sync, TICK_MS)

  return () => {
    if (tick !== undefined) clearInterval(tick)
    tick = undefined
    cancelRestore("stop")
    detachViewport(viewport)
    viewport = undefined
    activeKey = undefined
    activeVisit = undefined
    lastSaveLog = undefined
    log("stopped")
  }
}
