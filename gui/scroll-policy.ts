import {
  holdsStreamPlacement,
  isLastTurnPlacement,
  type BottomPlacement,
  type StreamPlacement,
} from "./lib/settings"
import {
  lastTurnTarget,
  shouldPlaceLastTurn,
  streamAnchorFor,
  streamHoldTarget,
  turnSignature,
  type StreamAnchor,
  type TurnInfo,
} from "./lib/policy"

type TaskHandle = { cancel(): void }
type Connection = { Disconnect(): void }
type HostSignal<T extends unknown[]> = { Connect(callback: (...args: T) => void): Connection }
type SessionLike = {
  readonly id: string
  readonly serverId?: string
  readonly busy?: boolean
  readonly status?: string
}
type ServerEventLike = { readonly type: string; readonly data: any; readonly serverId?: string }
type TimelineLike = {
  Turns(sessionId?: string): readonly TurnInfo[]
  ActiveMessage(): string | null
  ScrollToMessage(sessionId: string, messageId: string, opts?: { highlight?: boolean }): boolean
  readonly Changed: HostSignal<[]>
  readonly ActiveMessageChanged: HostSignal<[string | undefined]>
}
type SessionsLike = {
  Routed(): SessionLike | null
  Get(sessionId: string, server?: string): SessionLike | null
  readonly Changed: HostSignal<[SessionLike]>
  readonly RoutedChanged: HostSignal<[SessionLike | undefined]>
}
type ServerLike = {
  OnEvent(prefix: string, options?: { server?: string }): HostSignal<[ServerEventLike]>
}
type SeenStoreLike = {
  Get(sessionId: string): SeenState
  Set(sessionId: string, value: SeenState): void
}

declare const task: { delay(seconds: number, callback: () => void): TaskHandle }

const OPEN_POLL_SECONDS = 0.05
const OPEN_SETTLE_SECONDS = 0.12
const OPEN_DEADLINE_MS = 4_000
const HOLD_IDLE_GRACE_MS = 2_000
const HOLD_IDLE_SETTLE_MS = 300
const HOLD_IDLE_MAX_MS = 1_000
const HOLD_POLL_SECONDS = 0.25
const HOLD_RETRY_SECONDS = 0.15
const HOLD_MIN_ATTEMPT_GAP_MS = 200
const HOLD_ACTIVE_WARMUP_MS = 120
const HOLD_USER_CHECK_SECONDS = 0.05
const SEEN_DEBOUNCE_SECONDS = 0.4
const MAX_QUEUED_IDS = 20
const MAX_TRACKED_IDS = 50

export type ScrollLogger = {
  debug(enabled: boolean, message: string, details?: Record<string, unknown>): void
  error(message: string, cause?: unknown): void
}

export type SeenState = { readonly signature: string }

export type ScrollControllerOptions = {
  readonly enabled: () => boolean
  readonly bottomPlacement: () => BottomPlacement
  readonly streamPlacement: () => StreamPlacement
  readonly debug: () => boolean
  readonly timeline: TimelineLike
  readonly sessions: SessionsLike
  readonly server: ServerLike
  readonly seen: SeenStoreLike
  readonly serverKey: () => string | null
  readonly now: () => number
  readonly logger: ScrollLogger
}

export type ScrollController = {
  start(): void
  settingsChanged(): void
  serverChanged(): void
  stop(): void
}

type Hold = {
  readonly token: number
  readonly sessionId: string
  promptId?: string
  anchor: StreamAnchor
  startedAt: number
  sawBusy: boolean
  placed: boolean
  targetId?: string
  placedAt?: number
  baselineActive?: string | null
  baselineCaptured?: boolean
  lastAttemptAt: number
  logged: boolean
  timer?: TaskHandle
  idleStart?: number
  idleAt?: number
  idleSignature?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object"
}

function textField(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === "string" && value.length > 0) return value
  }
  return undefined
}

function isBusy(session: SessionLike | null | undefined): boolean {
  if (!session) return false
  if (session.busy === true) return true
  return (
    session.status === "busy" ||
    session.status === "waiting-permission" ||
    session.status === "waiting-question"
  )
}

/**
 * Applies Scroll Keeper's extra placements through the host Timeline service.
 * The native app owns saved positions and follow state; this controller only
 * scrolls to message anchors on open (last-turn) and while a prompt streams
 * (start / reply-start).
 */
export function createScrollController(options: ScrollControllerOptions): ScrollController {
  const connections: Connection[] = []
  let inboxConnection: Connection | undefined
  let started = false
  let stopped = false

  let currentSessionId: string | undefined
  let openToken = 0
  let openTimer: TaskHandle | undefined
  let openPending = false
  let openSessionId: string | undefined
  let openDeadline = 0
  let openSignature: string | undefined
  let openTarget: string | undefined

  let hold: Hold | undefined
  let holdSeq = 0
  let activeCheckToken = 0
  const queuedPrompts: string[] = []
  const knownPrompts: string[] = []
  const dismissedPrompts: string[] = []
  let seenTimer: TaskHandle | undefined
  let pendingSeen: { readonly sessionId: string; readonly signature: string } | undefined

  let previousEnabled = options.enabled()
  let previousBottom = options.bottomPlacement()
  let previousStream = options.streamPlacement()

  const log = (event: string, data?: Record<string, unknown>) => {
    options.logger.debug(options.debug(), event, data)
  }

  const cancelOpenTimer = () => {
    if (openTimer !== undefined) {
      openTimer.cancel()
      openTimer = undefined
    }
  }

  const cancelOpen = () => {
    openToken += 1
    cancelOpenTimer()
    openPending = false
    openSessionId = undefined
    openSignature = undefined
    openTarget = undefined
  }

  const promptKey = (sessionId: string, promptId: string) => `${sessionId}\n${promptId}`

  const rememberBounded = (list: string[], value: string) => {
    const index = list.indexOf(value)
    if (index >= 0) list.splice(index, 1)
    list.push(value)
    if (list.length > MAX_TRACKED_IDS) list.shift()
  }

  const rememberKnown = (sessionId: string, promptId: string) => {
    rememberBounded(knownPrompts, promptKey(sessionId, promptId))
  }

  const isKnownPrompt = (sessionId: string, promptId: string) =>
    knownPrompts.includes(promptKey(sessionId, promptId))

  const rememberDismissed = (sessionId: string, promptId: string) => {
    rememberBounded(dismissedPrompts, promptKey(sessionId, promptId))
  }

  const isDismissedPrompt = (sessionId: string, promptId: string) =>
    dismissedPrompts.includes(promptKey(sessionId, promptId))

  const cancelHold = (reason: string, writeLog = true) => {
    const current = hold
    if (!current) return
    if (current.timer !== undefined) {
      current.timer.cancel()
      current.timer = undefined
    }
    if (current.promptId !== undefined) rememberDismissed(current.sessionId, current.promptId)
    hold = undefined
    activeCheckToken += 1
    if (writeLog) log("hold released", { session: current.sessionId, reason })
  }

  const rememberQueued = (id: string) => {
    if (queuedPrompts.includes(id)) return
    queuedPrompts.push(id)
    if (queuedPrompts.length > MAX_QUEUED_IDS) queuedPrompts.shift()
  }

  const forgetQueued = (id: string): boolean => {
    const index = queuedPrompts.indexOf(id)
    if (index < 0) return false
    queuedPrompts.splice(index, 1)
    return true
  }

  const flushSeen = () => {
    if (seenTimer !== undefined) {
      seenTimer.cancel()
      seenTimer = undefined
    }
    const pending = pendingSeen
    pendingSeen = undefined
    if (!pending) return
    const previous = options.seen.Get(pending.sessionId)
    if (!previous || previous.signature !== pending.signature) {
      options.seen.Set(pending.sessionId, { signature: pending.signature })
    }
  }

  const recordSeenNow = (sessionId: string, turns: readonly TurnInfo[]) => {
    if (!options.enabled()) return
    if (turns.length === 0) return
    const signature = turnSignature(turns)
    if (!signature) return
    if (pendingSeen?.sessionId === sessionId) {
      pendingSeen = undefined
      if (seenTimer !== undefined) {
        seenTimer.cancel()
        seenTimer = undefined
      }
    }
    const previous = options.seen.Get(sessionId)
    if (!previous || previous.signature !== signature) {
      options.seen.Set(sessionId, { signature })
    }
  }

  const recordSeen = (sessionId: string, turns: readonly TurnInfo[]) => {
    if (!options.enabled()) return
    if (turns.length === 0) return
    const signature = turnSignature(turns)
    if (!signature) return
    if (pendingSeen && pendingSeen.sessionId === sessionId && pendingSeen.signature === signature) return
    const previous = options.seen.Get(sessionId)
    if (previous && previous.signature === signature) {
      if (pendingSeen?.sessionId === sessionId) {
        pendingSeen = undefined
        if (seenTimer !== undefined) {
          seenTimer.cancel()
          seenTimer = undefined
        }
      }
      return
    }
    if (pendingSeen && pendingSeen.sessionId !== sessionId) flushSeen()
    pendingSeen = { sessionId, signature }
    if (seenTimer !== undefined) seenTimer.cancel()
    seenTimer = task.delay(SEEN_DEBOUNCE_SECONDS, () => {
      seenTimer = undefined
      flushSeen()
    })
  }

  const recordSeenActive = () => {
    if (!options.enabled()) return
    const routed = options.sessions.Routed()
    if (!routed) return
    if (openPending && openSessionId === routed.id) return
    const turns = options.timeline.Turns(routed.id)
    if (turns.length > 0) recordSeen(routed.id, turns)
  }

  function placeOpen(token: number, sessionId: string, expectedSignature: string): void {
    if (stopped || token !== openToken || currentSessionId !== sessionId) return
    if (!options.enabled() || !isLastTurnPlacement(options.bottomPlacement())) return
    if (options.now() > openDeadline) {
      log("open placement timeout", { session: sessionId })
      cancelOpen()
      return
    }
    const routed = options.sessions.Routed()
    if (!routed || routed.id !== sessionId) return
    const session = options.sessions.Get(sessionId) ?? routed
    const turns = options.timeline.Turns(sessionId)
    if (turns.length === 0) return
    if (isBusy(session)) {
      log("open placement skipped", { session: sessionId, reason: "busy" })
      openPending = false
      recordSeenNow(sessionId, turns)
      return
    }
    if (turnSignature(turns) !== expectedSignature) {
      // New turns arrived while settling; decide once more against the latest state.
      openSignature = undefined
      pollOpen(token, sessionId)
      return
    }
    const target = lastTurnTarget(turns)
    const seen = options.seen.Get(sessionId)?.signature || undefined
    const stay = !shouldPlaceLastTurn({
      placement: options.bottomPlacement(),
      idle: true,
      turns: turns,
      seenSignature: seen,
      signature: expectedSignature,
    })
    if (!target || stay) {
      openPending = false
      recordSeenNow(sessionId, turns)
      return
    }
    let placed = false
    try {
      placed = options.timeline.ScrollToMessage(sessionId, target.messageId, { highlight: false })
    } catch (cause) {
      options.logger.error("open placement failed", cause)
    }
    openPending = false
    if (placed) recordSeenNow(sessionId, turns)
    log("open placement", {
      session: sessionId,
      placement: options.bottomPlacement(),
      target: target.messageId,
      role: target.role,
      placed,
    })
  }

  function pollOpen(token: number, sessionId: string): void {
    if (stopped || token !== openToken || currentSessionId !== sessionId) return
    if (!options.enabled() || !isLastTurnPlacement(options.bottomPlacement())) {
      cancelOpen()
      return
    }
    const routed = options.sessions.Routed()
    if (!routed || routed.id !== sessionId) {
      cancelOpen()
      return
    }
    const turns = options.timeline.Turns(sessionId)
    if (turns.length === 0) {
      if (options.now() > openDeadline) {
        log("open placement timeout", { session: sessionId })
        cancelOpen()
        return
      }
      openTimer = task.delay(OPEN_POLL_SECONDS, () => {
        openTimer = undefined
        pollOpen(token, sessionId)
      })
      return
    }
    const session = options.sessions.Get(sessionId) ?? routed
    if (isBusy(session)) {
      log("open placement skipped", { session: sessionId, reason: "busy" })
      openPending = false
      recordSeenNow(sessionId, turns)
      return
    }
    const signature = turnSignature(turns)
    const previous = options.seen.Get(sessionId)?.signature || undefined
    const place = shouldPlaceLastTurn({
      placement: options.bottomPlacement(),
      idle: true,
      turns: turns,
      seenSignature: previous,
      signature,
    })
    if (!place) {
      openPending = false
      recordSeenNow(sessionId, turns)
      return
    }
    const target = lastTurnTarget(turns)
    if (!target) {
      openPending = false
      recordSeenNow(sessionId, turns)
      return
    }
    if (openSignature === signature && openTarget === target.messageId) {
      // Already settling for this snapshot.
      return
    }
    if (options.now() > openDeadline) {
      log("open placement timeout", { session: sessionId })
      cancelOpen()
      return
    }
    openSignature = signature
    openTarget = target.messageId
    openTimer = task.delay(OPEN_SETTLE_SECONDS, () => {
      openTimer = undefined
      placeOpen(token, sessionId, signature)
    })
  }

  function scheduleOpen(sessionId: string): void {
    cancelOpen()
    const token = openToken
    openPending = true
    openSessionId = sessionId
    openDeadline = options.now() + OPEN_DEADLINE_MS
    pollOpen(token, sessionId)
  }

  function scheduleHold(current: Hold, seconds: number): void {
    if (hold !== current || stopped) return
    if (current.timer !== undefined) current.timer.cancel()
    current.timer = task.delay(seconds, () => {
      current.timer = undefined
      evaluateHold(current)
    })
  }

  function resetBaseline(current: Hold): void {
    current.placedAt = undefined
    current.baselineActive = undefined
    current.baselineCaptured = false
    activeCheckToken += 1
  }

  function movedByUser(current: Hold, active: string | null): boolean {
    if (!current.baselineCaptured) return false
    if (!active) return false
    if (active === current.targetId) return false
    if (current.baselineActive !== null && current.baselineActive !== undefined && active === current.baselineActive) {
      return false
    }
    return true
  }

  function cancelHoldByUser(current: Hold, active: string | null): void {
    log("hold user move", {
      session: current.sessionId,
      target: current.targetId,
      active,
      baseline: current.baselineActive,
    })
    cancelHold("user")
  }

  /**
   * Before re-applying a placed hold, wait for the native alignment to settle
   * and capture its anchor. Assistant rows sit below the sticky header, so the
   * visible top message can legitimately differ from the target id. Only a
   * later anchor change away from that baseline is treated as user scrolling.
   */
  function checkPlacedAnchor(current: Hold, now: number): "ok" | "wait" | "moved" {
    if (!current.placed) return "ok"
    if (!current.baselineCaptured) {
      if (now - (current.placedAt ?? now) < HOLD_ACTIVE_WARMUP_MS) return "wait"
      current.baselineActive = options.timeline.ActiveMessage()
      current.baselineCaptured = true
      log("hold baseline", {
        session: current.sessionId,
        target: current.targetId,
        active: current.baselineActive,
      })
      return "wait"
    }
    const active = options.timeline.ActiveMessage()
    return movedByUser(current, active) ? "moved" : "ok"
  }

  function placeHold(current: Hold, target: string, now: number): void {
    current.lastAttemptAt = now
    let placed = false
    try {
      placed = options.timeline.ScrollToMessage(current.sessionId, target, { highlight: false })
    } catch (cause) {
      options.logger.error("hold placement failed", cause)
      return
    }
    if (placed) {
      if (!current.placed) {
        current.placed = true
        current.placedAt = now
        current.baselineActive = undefined
        current.baselineCaptured = false
      }
      current.targetId = target
      if (!current.logged) {
        current.logged = true
        log("hold placed", {
          session: current.sessionId,
          prompt: current.promptId,
          target,
          anchor: current.anchor,
        })
      }
    }
  }

  function evaluateHold(current: Hold): void {
    if (hold !== current || stopped) return
    if (!options.enabled() || !holdsStreamPlacement(options.streamPlacement())) {
      cancelHold("setting")
      return
    }
    const routed = options.sessions.Routed()
    if (!routed || routed.id !== current.sessionId) {
      cancelHold("session")
      return
    }
    const anchor = streamAnchorFor(options.streamPlacement())
    if (!anchor) {
      cancelHold("setting")
      return
    }
    if (anchor !== current.anchor) {
      current.anchor = anchor
      current.placed = false
      current.targetId = undefined
      current.logged = false
      current.idleStart = undefined
      current.idleAt = undefined
      current.idleSignature = undefined
      resetBaseline(current)
    }

    const session = options.sessions.Get(current.sessionId) ?? routed
    const now = options.now()
    const busy = isBusy(session)
    if (busy) {
      current.sawBusy = true
      current.idleStart = undefined
      current.idleAt = undefined
      current.idleSignature = undefined
    }
    if (!busy && !current.sawBusy && now - current.startedAt > HOLD_IDLE_GRACE_MS) {
      log("hold ended", { session: current.sessionId, reason: "never ran" })
      cancelHold("idle", false)
      return
    }

    const turns = options.timeline.Turns(current.sessionId)
    if (turns.length === 0) {
      if (busy || !current.sawBusy) {
        scheduleHold(current, HOLD_RETRY_SECONDS)
        return
      }
      if (current.idleStart === undefined) {
        current.idleStart = now
        current.idleAt = now
        current.idleSignature = ""
      }
      const idleAt = current.idleAt ?? now
      const idleStart = current.idleStart ?? now
      if (now - idleAt >= HOLD_IDLE_SETTLE_MS || now - idleStart >= HOLD_IDLE_MAX_MS) {
        log("hold ended", { session: current.sessionId, reason: "no turns" })
        cancelHold("idle", false)
        return
      }
      scheduleHold(current, 0.1)
      return
    }
    const target = streamHoldTarget(turns, current.promptId, current.anchor)
    if (target === undefined) {
      if (busy || !current.sawBusy) {
        scheduleHold(current, HOLD_RETRY_SECONDS)
        return
      }
      // Idle after running before the reply text appeared: wait for the final layout, then release.
      const signature = turnSignature(turns)
      if (current.idleStart === undefined) {
        current.idleStart = now
        current.idleAt = now
        current.idleSignature = signature
      }
      if (current.idleSignature !== signature) {
        current.idleSignature = signature
        current.idleAt = now
      }
      const idleAt = current.idleAt ?? now
      const idleStart = current.idleStart ?? now
      if (now - idleAt >= HOLD_IDLE_SETTLE_MS || now - idleStart >= HOLD_IDLE_MAX_MS) {
        log("hold ended", { session: current.sessionId, reason: "no reply text" })
        cancelHold("idle", false)
        return
      }
      scheduleHold(current, 0.1)
      return
    }

    if (current.targetId !== target) {
      current.targetId = target
      current.placed = false
      current.logged = false
      resetBaseline(current)
    }

    if (busy) {
      if (!current.placed || now - current.lastAttemptAt >= HOLD_MIN_ATTEMPT_GAP_MS) {
        const check = checkPlacedAnchor(current, now)
        if (check === "moved") {
          cancelHoldByUser(current, options.timeline.ActiveMessage())
          return
        }
        if (check === "wait") {
          scheduleHold(current, HOLD_POLL_SECONDS)
          return
        }
        placeHold(current, target, now)
      }
      scheduleHold(current, HOLD_POLL_SECONDS)
      return
    }

    if (!current.sawBusy) {
      if (!current.placed || now - current.lastAttemptAt >= HOLD_MIN_ATTEMPT_GAP_MS) {
        const check = checkPlacedAnchor(current, now)
        if (check === "moved") {
          cancelHoldByUser(current, options.timeline.ActiveMessage())
          return
        }
        if (check === "wait") {
          scheduleHold(current, 0.1)
          return
        }
        placeHold(current, target, now)
      }
      scheduleHold(current, 0.1)
      return
    }

    const signature = turnSignature(turns)
    if (current.idleStart === undefined) {
      current.idleStart = now
      current.idleAt = now
      current.idleSignature = signature
    }
    if (current.idleSignature !== signature) {
      current.idleSignature = signature
      current.idleAt = now
    }
    const idleAt = current.idleAt ?? now
    const idleStart = current.idleStart ?? now
    if (now - idleAt >= HOLD_IDLE_SETTLE_MS || now - idleStart >= HOLD_IDLE_MAX_MS) {
      placeHold(current, target, now)
      log("hold settled", { session: current.sessionId, target })
      cancelHold("idle", false)
      return
    }
    scheduleHold(current, 0.1)
  }

  function armHold(sessionId: string, promptId: string | undefined): void {
    if (!options.enabled() || !holdsStreamPlacement(options.streamPlacement())) return
    const anchor = streamAnchorFor(options.streamPlacement())
    if (!anchor) return
    if (promptId !== undefined && isDismissedPrompt(sessionId, promptId)) return
    const now = options.now()
    if (hold && hold.sessionId === sessionId && hold.promptId === promptId) {
      hold.anchor = anchor
      hold.startedAt = now
      hold.sawBusy = false
      hold.placed = false
      hold.targetId = undefined
      hold.logged = false
      hold.idleStart = undefined
      hold.idleAt = undefined
      hold.idleSignature = undefined
      resetBaseline(hold)
      scheduleHold(hold, 0)
      return
    }
    cancelHold("new prompt", false)
    const current: Hold = {
      token: ++holdSeq,
      sessionId,
      ...(promptId === undefined ? {} : { promptId }),
      anchor,
      startedAt: now,
      sawBusy: false,
      placed: false,
      lastAttemptAt: 0,
      logged: false,
    }
    hold = current
    activeCheckToken += 1
    log("hold armed", { session: sessionId, prompt: promptId, anchor })
    scheduleHold(current, 0)
  }

  function onInboxEvent(event: ServerEventLike): void {
    if (stopped) return
    if (!options.enabled() || !holdsStreamPlacement(options.streamPlacement())) return
    const key = options.serverKey()
    if (key === null || event.serverId !== key) return
    const routed = options.sessions.Routed()
    if (!routed) return
    const data = isRecord(event.data) ? event.data : {}
    const sessionId = textField(data, "sessionID", "sessionId", "session")
    if (sessionId !== routed.id) return
    const inboxId = textField(data, "inboxID", "messageID", "messageId", "id")
    if (event.type === "session.inbox.enqueued") {
      const item = isRecord(data.item) ? data.item : undefined
      if (!item || item.type !== "user") return
      if (inboxId !== undefined) rememberKnown(routed.id, inboxId)
      if (item.delivery === "queue") {
        if (inboxId !== undefined) rememberQueued(inboxId)
        return
      }
      armHold(routed.id, inboxId)
      return
    }
    if (event.type === "session.inbox.cancelled") {
      if (inboxId !== undefined) {
        forgetQueued(inboxId)
        rememberDismissed(routed.id, inboxId)
      }
      return
    }
    if (event.type === "session.inbox.delivered") {
      if (inboxId === undefined) return
      const wasQueued = forgetQueued(inboxId)
      if (!wasQueued && !isKnownPrompt(routed.id, inboxId)) return
      if (isDismissedPrompt(routed.id, inboxId)) return
      if (hold && hold.sessionId === routed.id && hold.promptId === inboxId) {
        if (!hold.sawBusy) hold.startedAt = options.now()
        scheduleHold(hold, 0)
        return
      }
      armHold(routed.id, inboxId)
    }
  }

  function connectInbox(): void {
    inboxConnection?.Disconnect()
    inboxConnection = options.server.OnEvent("session.inbox", { server: "*" }).Connect(onInboxEvent)
  }

  function onActiveMessageChanged(): void {
    const current = hold
    if (!current || !current.placed || current.targetId === undefined) return
    if (!current.baselineCaptured) return
    const token = ++activeCheckToken
    // Let our own recent placement settle first; then inspect the anchor.
    const wait = Math.max(
      HOLD_USER_CHECK_SECONDS,
      (HOLD_MIN_ATTEMPT_GAP_MS - (options.now() - current.lastAttemptAt)) / 1000 + 0.01,
    )
    task.delay(wait, () => {
      if (stopped || hold !== current || token !== activeCheckToken) return
      if (!current.placed || current.targetId === undefined) return
      if (!current.baselineCaptured) return
      const active = options.timeline.ActiveMessage()
      if (movedByUser(current, active)) cancelHoldByUser(current, active)
    })
  }

  function onTimelineChanged(): void {
    if (stopped) return
    recordSeenActive()
    if (hold) scheduleHold(hold, 0)
  }

  function routedChanged(): void {
    if (stopped) return
    const routed = options.sessions.Routed()
    const id = routed?.id
    if (id !== currentSessionId) {
      flushSeen()
      currentSessionId = id
    }
    cancelHold("session")
    cancelOpen()
    if (!id) return
    if (!options.enabled()) return
    if (isLastTurnPlacement(options.bottomPlacement())) {
      scheduleOpen(id)
    } else {
      recordSeenActive()
    }
  }

  return {
    start: () => {
      if (started || stopped) return
      started = true
      previousEnabled = options.enabled()
      previousBottom = options.bottomPlacement()
      previousStream = options.streamPlacement()
      connections.push(
        options.sessions.RoutedChanged.Connect(() => routedChanged()),
        options.sessions.Changed.Connect((session) => {
          if (stopped) return
          if (session.id === currentSessionId) {
            recordSeenActive()
          }
          if (hold && session.id === hold.sessionId) scheduleHold(hold, 0)
        }),
        options.timeline.Changed.Connect(() => onTimelineChanged()),
        options.timeline.ActiveMessageChanged.Connect(() => onActiveMessageChanged()),
      )
      connectInbox()
      routedChanged()
    },
    settingsChanged: () => {
      if (stopped) return
      const enabled = options.enabled()
      const bottom = options.bottomPlacement()
      const stream = options.streamPlacement()
      if (!started) {
        previousEnabled = enabled
        previousBottom = bottom
        previousStream = stream
        return
      }
      if (!enabled) {
        cancelOpen()
        cancelHold("disabled")
        previousEnabled = enabled
        previousBottom = bottom
        previousStream = stream
        return
      }
      if (!holdsStreamPlacement(stream)) {
        cancelHold("setting")
      } else if (hold && (stream !== previousStream || !previousEnabled)) {
        hold.anchor = streamAnchorFor(stream) ?? hold.anchor
        hold.placed = false
        hold.targetId = undefined
        hold.logged = false
        resetBaseline(hold)
        scheduleHold(hold, 0)
      }
      if (!isLastTurnPlacement(bottom)) {
        cancelOpen()
      } else if (
        currentSessionId !== undefined &&
        !openPending &&
        (bottom !== previousBottom || !previousEnabled)
      ) {
        cancelHold("placement")
        scheduleOpen(currentSessionId)
      }
      previousEnabled = enabled
      previousBottom = bottom
      previousStream = stream
    },
    serverChanged: () => {
      if (!started || stopped) return
      flushSeen()
      cancelOpen()
      cancelHold("server")
    },
    stop: () => {
      if (stopped) return
      stopped = true
      flushSeen()
      cancelOpen()
      cancelHold("stop", false)
      inboxConnection?.Disconnect()
      inboxConnection = undefined
      for (const connection of connections) connection.Disconnect()
      connections.length = 0
    },
  }
}
