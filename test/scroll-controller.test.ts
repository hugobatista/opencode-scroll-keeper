// @ts-nocheck
import { beforeEach, expect, test } from "bun:test"
import { createScrollController } from "../gui/scroll-policy"

let now = 0
let timers = []
let nextTimer = 1

function setupTask() {
  now = 0
  timers = []
  nextTimer = 1
  globalThis.task = {
    delay(seconds, callback) {
      const timer = {
        id: nextTimer++,
        due: now + seconds * 1000,
        callback,
        cancelled: false,
        cancel() {
          this.cancelled = true
        },
      }
      timers.push(timer)
      return timer
    },
    cancel(timer) {
      timer?.cancel()
    },
    defer(callback) {
      const timer = {
        id: nextTimer++,
        due: now,
        callback,
        cancelled: false,
        cancel() {
          this.cancelled = true
        },
      }
      timers.push(timer)
      return timer
    },
    spawn(callback) {
      callback()
      return { cancel() {} }
    },
  }
}

function advance(ms) {
  const end = now + ms
  for (let guard = 0; guard < 10_000; guard += 1) {
    timers.sort((a, b) => a.due - b.due)
    const timer = timers.find((item) => !item.cancelled && item.due <= end)
    if (!timer) break
    timers = timers.filter((item) => item !== timer)
    now = timer.due
    timer.callback()
  }
  now = end
}

function signal() {
  const callbacks = []
  return {
    Connect(callback) {
      callbacks.push(callback)
      return {
        Connected: true,
        Disconnect() {
          const index = callbacks.indexOf(callback)
          if (index >= 0) callbacks.splice(index, 1)
        },
      }
    },
    emit(...args) {
      for (const callback of [...callbacks]) callback(...args)
    },
  }
}

function turn(id, role, text = "", messageId = id, completed = true) {
  return { id, messageId, role, text, timestamp: 0, steps: 1, completed }
}

function harness(options = {}) {
  setupTask()
  const routedChanged = signal()
  const sessionsChanged = signal()
  const timelineChanged = signal()
  const activeMessageChanged = signal()
  const inboxSignal = signal()
  const sessions = new Map()
  const turnsBySession = new Map()
  const seenMap = new Map()
  const scrolls = []
  const logs = []
  let routedId = options.sessionId ?? "s1"
  let activeMessage = null

  const session = (id = routedId) => {
    let value = sessions.get(id)
    if (!value) {
      value = { id, serverId: "local", directory: "/tmp", title: id, busy: false, version: 1, messagesVersion: 1, cost: 0 }
      sessions.set(id, value)
    }
    return value
  }
  if (routedId) session(routedId)

  const sessionsService = {
    Routed: () => (routedId ? session(routedId) : null),
    Get: (id) => sessions.get(id) ?? null,
    List: () => [...sessions.values()],
    Open: () => [...sessions.values()],
    Changed: sessionsChanged,
    RoutedChanged: routedChanged,
  }
  const timelineService = {
    Turns: (id) => turnsBySession.get(id ?? routedId) ?? [],
    ActiveMessage: () => activeMessage,
    ScrollToMessage: (sessionId, messageId) => {
      scrolls.push({ sessionId, messageId })
      const next = options.activeAfterScroll ? options.activeAfterScroll(messageId) : messageId
      if (next !== undefined) {
        activeMessage = next
        activeMessageChanged.emit(next)
      }
      return true
    },
    Changed: timelineChanged,
    ActiveMessageChanged: activeMessageChanged,
  }
  const serverService = {
    OnEvent: () => inboxSignal,
  }
  const seenService = {
    Get: (id) => seenMap.get(id) ?? { signature: "" },
    Set: (id, value) => seenMap.set(id, value),
  }
  const state = {
    enabled: options.enabled ?? true,
    bottomPlacement: options.bottom ?? "native",
    streamPlacement: options.stream ?? "native",
  }
  const controller = createScrollController({
    enabled: () => state.enabled,
    bottomPlacement: () => state.bottomPlacement,
    streamPlacement: () => state.streamPlacement,
    debug: () => true,
    timeline: timelineService,
    sessions: sessionsService,
    server: serverService,
    seen: seenService,
    serverKey: () => "local",
    now: () => now,
    logger: {
      debug: (_enabled, event, data) => logs.push({ event, data }),
      error: (message, cause) => logs.push({ event: `error:${message}`, data: cause }),
    },
  })
  return {
    controller,
    state,
    session,
    sessions,
    turnsBySession,
    seenMap,
    scrolls,
    logs,
    signals: { routedChanged, sessionsChanged, timelineChanged, activeMessageChanged, inboxSignal },
    setRouted(id) {
      routedId = id
      routedChanged.emit(id ? session(id) : undefined)
    },
    setTurns(id, turns) {
      turnsBySession.set(id, turns)
    },
    setActiveMessage(id) {
      activeMessage = id
      activeMessageChanged.emit(id)
    },
    emitInbox(type, data, serverId = "local") {
      inboxSignal.emit({ type, data, serverId })
    },
    start() {
      controller.start()
    },
  }
}

beforeEach(() => {
  setupTask()
})

test("native placement leaves the timeline alone", () => {
  const h = harness({ sessionId: "s1", bottom: "native" })
  h.setTurns("s1", [turn("u1", "user", "prompt"), turn("a1", "assistant", "reply")])
  h.start()
  advance(500)
  expect(h.scrolls).toEqual([])
  expect(h.seenMap.get("s1")?.signature).toBeTruthy()
})

test("last-turn places after the session opens idle", () => {
  const h = harness({ sessionId: "s1", bottom: "last-turn" })
  h.setTurns("s1", [turn("u1", "user", "prompt"), turn("a1", "assistant", "reply")])
  h.start()
  advance(200)
  expect(h.scrolls).toEqual([{ sessionId: "s1", messageId: "a1" }])
  advance(500)
  expect(h.scrolls).toEqual([{ sessionId: "s1", messageId: "a1" }])
})

test("last-turn waits for turns to load and skips busy sessions", () => {
  const h = harness({ sessionId: "s1", bottom: "last-turn" })
  h.start()
  advance(100)
  expect(h.scrolls).toEqual([])
  h.session().busy = true
  h.setTurns("s1", [turn("u1", "user", "prompt"), turn("a1", "assistant", "reply")])
  h.signals.timelineChanged.emit()
  advance(300)
  expect(h.scrolls).toEqual([])
})

test("last-turn-on-new-output places once, then only when output changed while away", () => {
  const h = harness({ sessionId: "s1", bottom: "last-turn-on-new-output" })
  h.setTurns("s1", [turn("u1", "user", "prompt"), turn("a1", "assistant", "reply")])
  h.start()
  advance(200)
  expect(h.scrolls).toEqual([{ sessionId: "s1", messageId: "a1" }])

  h.session("s2")
  h.setRouted("s2")
  advance(200)
  h.setRouted("s1")
  advance(200)
  expect(h.scrolls).toEqual([{ sessionId: "s1", messageId: "a1" }])

  h.setRouted("s2")
  h.setTurns("s1", [
    turn("u1", "user", "prompt"),
    turn("a1", "assistant", "reply"),
    turn("u2", "user", "next"),
    turn("a2", "assistant", "new reply"),
  ])
  h.setRouted("s1")
  advance(200)
  expect(h.scrolls).toEqual([
    { sessionId: "s1", messageId: "a1" },
    { sessionId: "s1", messageId: "a2" },
  ])
})

test("last-turn-on-new-output still places when turns load slowly", () => {
  const h = harness({ sessionId: "s1", bottom: "last-turn-on-new-output" })
  h.start()
  advance(500)
  expect(h.scrolls).toEqual([])
  h.setTurns("s1", [turn("u1", "user", "prompt"), turn("a1", "assistant", "reply")])
  advance(300)
  expect(h.scrolls).toEqual([{ sessionId: "s1", messageId: "a1" }])
})

test("last-turn re-checks busy after the settle window", () => {
  const h = harness({ sessionId: "s1", bottom: "last-turn" })
  h.setTurns("s1", [turn("u1", "user", "prompt"), turn("a1", "assistant", "reply")])
  h.start()
  advance(50)
  h.session().busy = true
  h.signals.timelineChanged.emit()
  advance(250)
  expect(h.scrolls).toEqual([])
})

test("disabled plugin does not write seen store entries", () => {
  const h = harness({ sessionId: "s1", bottom: "native", enabled: false })
  h.setTurns("s1", [turn("u1", "user", "prompt"), turn("a1", "assistant", "reply")])
  h.start()
  h.signals.timelineChanged.emit()
  advance(800)
  expect(h.seenMap.size).toBe(0)
})

test("synthetic deliveries and deliveries after a dismissed hold do not re-arm", () => {
  const h = harness({ sessionId: "s1", stream: "start" })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)

  // Synthetic/compaction delivery not preceded by a user enqueue is ignored.
  h.session().busy = true
  h.emitInbox("session.inbox.delivered", { sessionID: "s1", inboxID: "synthetic-1" })
  advance(300)
  expect(h.scrolls).toEqual([])

  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "steer" } })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old"), turn("u2", "user", "second")])
  h.signals.timelineChanged.emit()
  advance(300)
  expect(h.scrolls.at(-1)).toEqual({ sessionId: "s1", messageId: "u2" })
  const afterPlace = h.scrolls.length

  // The reader scrolls away and cancels the hold.
  h.setActiveMessage("u1")
  advance(300)
  expect(h.scrolls.length).toBe(afterPlace)

  // A late delivery event for the dismissed prompt must not re-arm the hold.
  h.emitInbox("session.inbox.delivered", { sessionID: "s1", inboxID: "u2" })
  advance(400)
  expect(h.scrolls.length).toBe(afterPlace)
})

test("stream start holds the prompt while the session runs and finishes after the settle grace", () => {
  const h = harness({ sessionId: "s1", stream: "start" })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)

  h.session().busy = true
  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "steer" } })
  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "streaming"),
  ])
  h.signals.timelineChanged.emit()
  advance(300)
  expect(h.scrolls.length).toBeGreaterThanOrEqual(1)
  expect(h.scrolls.every((item) => item.sessionId === "s1" && item.messageId === "u2")).toBe(true)

  h.session().busy = false
  h.signals.timelineChanged.emit()
  advance(500)
  const during = h.scrolls.length
  advance(400)
  expect(h.scrolls.length).toBeGreaterThan(during)

  advance(1000)
  expect(h.logs.some((entry) => entry.event === "hold ended" && entry.data?.reason === "settled")).toBe(true)
  const count = h.scrolls.length
  advance(800)
  expect(h.scrolls.length).toBe(count)
})

test("stream reply-start waits for assistant text and cancels when the anchor moves away", () => {
  const h = harness({ sessionId: "s1", stream: "reply-start" })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)

  h.session().busy = true
  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "steer" } })
  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", ""),
  ])
  h.signals.timelineChanged.emit()
  advance(300)
  expect(h.scrolls).toEqual([])

  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "new reply"),
  ])
  h.signals.timelineChanged.emit()
  advance(300)
  expect(h.scrolls.at(-1)).toEqual({ sessionId: "s1", messageId: "a2" })

  // Simulate the reader scrolling up to an earlier message; the hold stops.
  h.setActiveMessage("u1")
  advance(400)
  const count = h.scrolls.length
  h.signals.timelineChanged.emit()
  advance(600)
  expect(h.scrolls.length).toBe(count)
})

test("reply-start keeps holding when the reply target becomes the top anchor", () => {
  let placements = 0
  const h = harness({
    sessionId: "s1",
    stream: "reply-start",
    activeAfterScroll: () => (placements++ === 0 ? "u2" : "a2"),
  })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)

  h.session().busy = true
  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "steer" } })
  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "new reply"),
  ])
  h.signals.timelineChanged.emit()
  advance(700)
  expect(h.scrolls.at(-1)).toEqual({ sessionId: "s1", messageId: "a2" })
  expect(h.logs.some((entry) => entry.event === "hold target active")).toBe(true)
  const before = h.scrolls.length

  // The host reports the target while the reply is held (and while native
  // follow sits lower inside the same reply); it must not release the hold.
  h.setActiveMessage("a2")
  advance(500)
  expect(h.scrolls.length).toBeGreaterThan(before)
  expect(h.logs.some((entry) => entry.event === "hold released")).toBe(false)

  // Only an anchor on another message releases the hold.
  h.setActiveMessage("u1")
  advance(400)
  expect(h.logs.some((entry) => entry.event === "hold released" && entry.data?.reason === "user")).toBe(true)
  const count = h.scrolls.length
  h.signals.timelineChanged.emit()
  advance(600)
  expect(h.scrolls.length).toBe(count)
})

test("reply-start accepts the current prompt after a stale baseline", () => {
  let placements = 0
  const h = harness({
    sessionId: "s1",
    stream: "reply-start",
    activeAfterScroll: () => (placements++ === 0 ? "a1" : "u2"),
  })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)

  h.session().busy = true
  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "steer" } })
  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "new reply"),
  ])
  h.signals.timelineChanged.emit()
  advance(700)
  expect(h.logs.some((entry) => entry.event === "hold baseline" && entry.data?.active === "a1")).toBe(true)

  // The short reply clamped at the end reported the previous turn as baseline;
  // when layout settles on the current prompt, the hold must continue.
  h.setActiveMessage("u2")
  advance(400)
  expect(h.logs.some((entry) => entry.event === "hold released" && entry.data?.reason === "user")).toBe(false)

  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "new reply grew"),
  ])
  h.signals.timelineChanged.emit()
  advance(600)
  expect(h.scrolls.at(-1)).toEqual({ sessionId: "s1", messageId: "a2" })

  // Target stays accepted as the held reply anchor.
  h.setActiveMessage("a2")
  advance(400)
  expect(h.logs.some((entry) => entry.event === "hold released")).toBe(false)

  // An anchor on another message still releases it.
  h.setActiveMessage("u1")
  advance(400)
  expect(h.logs.some((entry) => entry.event === "hold released" && entry.data?.reason === "user")).toBe(true)
})

test("reply-start ignores a brief away anchor and releases on a sustained move", () => {
  const h = harness({
    sessionId: "s1",
    stream: "reply-start",
    activeAfterScroll: () => "u2",
  })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)

  h.session().busy = true
  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "steer" } })
  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "new reply"),
  ])
  h.signals.timelineChanged.emit()
  advance(600)
  expect(h.logs.some((entry) => entry.event === "hold placed")).toBe(true)

  // The hold has landed on the reply start; a brief layout frame on another
  // message does not cancel it.
  h.setActiveMessage("a2")
  advance(300)
  expect(h.logs.some((entry) => entry.event === "hold target active")).toBe(true)
  h.setActiveMessage("msg-old")
  advance(80)
  expect(h.logs.some((entry) => entry.event === "hold released")).toBe(false)
  h.setActiveMessage("u2")
  advance(250)
  expect(h.logs.some((entry) => entry.event === "hold released")).toBe(false)

  // A sustained anchor on another message does.
  h.setActiveMessage("msg-old")
  advance(500)
  expect(h.logs.some((entry) => entry.event === "hold released" && entry.data?.reason === "user")).toBe(true)
})

test("reply-start keeps retrying when layout reports the previous prompt before the target lands", () => {
  const h = harness({
    sessionId: "s1",
    stream: "reply-start",
    activeAfterScroll: () => "a1",
  })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)

  h.session().busy = true
  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "steer" } })
  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u0", "user", "previous prompt"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "new reply"),
  ])
  h.signals.timelineChanged.emit()
  advance(700)
  expect(h.logs.some((entry) => entry.event === "hold baseline" && entry.data?.active === "a1")).toBe(true)
  const before = h.scrolls.length

  // While the reply is still short/growing the host reports the previous
  // prompt as the top anchor. The target has never been seen yet, so keep
  // re-applying instead of cancelling as a user scroll.
  h.setActiveMessage("u0")
  advance(700)
  expect(h.logs.some((entry) => entry.event === "hold away deferred")).toBe(true)
  expect(h.logs.some((entry) => entry.event === "hold released")).toBe(false)
  expect(h.scrolls.length).toBeGreaterThan(before)

  // Once the reply reaches the top the hold is established.
  h.setActiveMessage("a2")
  advance(300)
  expect(h.logs.some((entry) => entry.event === "hold target active")).toBe(true)

  // A later sustained move to another message is a real user scroll.
  h.setActiveMessage("u0")
  advance(400)
  expect(h.logs.some((entry) => entry.event === "hold released" && entry.data?.reason === "user")).toBe(true)
  const count = h.scrolls.length
  h.signals.timelineChanged.emit()
  advance(600)
  expect(h.scrolls.length).toBe(count)
})

test("stream hold re-applies through the post-idle settle grace then releases", () => {
  const h = harness({
    sessionId: "s1",
    stream: "start",
    activeAfterScroll: () => "u2",
  })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)

  h.session().busy = true
  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "steer" } })
  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "streaming"),
  ])
  h.signals.timelineChanged.emit()
  advance(400)
  expect(h.logs.some((entry) => entry.event === "hold placed")).toBe(true)

  h.session().busy = false
  h.signals.timelineChanged.emit()
  advance(500)
  // A late message update still gets a fresh placement during the grace.
  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "streaming final text"),
  ])
  const beforeLate = h.scrolls.length
  h.signals.timelineChanged.emit()
  advance(400)
  expect(h.scrolls.length).toBeGreaterThan(beforeLate)
  expect(h.logs.some((entry) => entry.event === "hold released")).toBe(false)

  advance(1000)
  expect(h.logs.some((entry) => entry.event === "hold ended" && entry.data?.reason === "settled")).toBe(true)
  const count = h.scrolls.length
  advance(800)
  expect(h.scrolls.length).toBe(count)
})

test("a hold ends when turns disappear after the session goes idle", () => {
  const h = harness({ sessionId: "s1", stream: "start" })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)
  h.session().busy = true
  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "steer" } })
  advance(100)
  h.session().busy = false
  h.setTurns("s1", [])
  h.signals.timelineChanged.emit()
  advance(1500)
  expect(h.logs.some((entry) => entry.event === "hold ended" && entry.data?.reason === "no turns")).toBe(true)
  expect(h.scrolls).toEqual([])
})

test("reply-start hold tolerates the visible prompt above the assistant row", () => {
  const h = harness({
    sessionId: "s1",
    stream: "reply-start",
    activeAfterScroll: () => "u1",
  })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)

  h.session().busy = true
  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "steer" } })
  h.setTurns("s1", [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "new reply"),
  ])
  h.signals.timelineChanged.emit()
  advance(600)
  expect(h.scrolls.some((item) => item.messageId === "a2")).toBe(true)
  expect(h.logs.some((entry) => entry.event === "hold released" && entry.data?.reason === "user")).toBe(false)

  // Once the reply target is the top anchor, a real scroll to another message
  // releases the hold.
  h.setActiveMessage("a2")
  advance(300)
  expect(h.logs.some((entry) => entry.event === "hold target active")).toBe(true)
  h.setActiveMessage("msg-old")
  advance(400)
  expect(h.logs.some((entry) => entry.event === "hold released" && entry.data?.reason === "user")).toBe(true)
})

test("queued prompts wait for delivery and route changes cancel a hold", () => {
  const h = harness({ sessionId: "s1", stream: "start" })
  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old")])
  h.start()
  advance(50)
  h.session().busy = true
  h.emitInbox("session.inbox.enqueued", { sessionID: "s1", inboxID: "u2", item: { type: "user", delivery: "queue" } })
  advance(100)
  expect(h.scrolls).toEqual([])

  h.setTurns("s1", [turn("u1", "user", "first"), turn("a1", "assistant", "old"), turn("u2", "user", "second")])
  h.emitInbox("session.inbox.delivered", { sessionID: "s1", inboxID: "u2" })
  advance(250)
  expect(h.scrolls.at(-1)).toEqual({ sessionId: "s1", messageId: "u2" })

  h.session("s2")
  h.setRouted("s2")
  const count = h.scrolls.length
  advance(600)
  expect(h.scrolls.length).toBe(count)
})
