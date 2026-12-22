// @ts-nocheck
import { expect, test } from "bun:test"
import { errorMessage } from "../gui/lib/errors"
import { createSettingsSync } from "../gui/sync"
import { DEFAULT_SETTINGS, sanitizeSettings } from "../gui/lib/settings"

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
  }
}

function advance(ms) {
  const end = now + ms
  for (let guard = 0; guard < 1000; guard += 1) {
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

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function harness(initial = DEFAULT_SETTINGS) {
  setupTask()
  const settingsEvents = signal()
  const connected = signal()
  const calls = []
  const store = new Map()
  const state = {
    serverSettings: sanitizeSettings(initial),
    version: "0.4.0",
    failSet: false,
    failReset: false,
    emitOnSet: false,
    getOverride: undefined,
    setOverride: undefined,
    resetOverride: undefined,
  }
  const server = {
    async RpcAsync(id, method, input, options) {
      calls.push({ id, method, input, options })
      if (id === "scroll-keeper.debug") return { ok: true, status: 200, json: { output: {} } }
      if (method === "get") {
        if (state.getOverride) return state.getOverride(input, options)
        return { ok: true, status: 200, json: { output: { settings: state.serverSettings } } }
      }
      if (method === "set") {
        if (state.setOverride) return state.setOverride(input, options)
        if (state.failSet) return { ok: false, status: 500, error: "storage failed" }
        const value = sanitizeSettings(input.settings)
        state.serverSettings = value
        if (state.emitOnSet) settingsEvents.emit({ serverId: "local", data: { settings: value } })
        return { ok: true, status: 200, json: { output: { settings: value } } }
      }
      if (method === "reset") {
        if (state.resetOverride) return state.resetOverride(input, options)
        if (state.failReset) return { ok: false, status: 500, error: "reset failed" }
        state.serverSettings = sanitizeSettings(undefined)
        settingsEvents.emit({ serverId: "local", data: { settings: state.serverSettings } })
        return { ok: true, status: 200, json: { output: { settings: state.serverSettings } } }
      }
      if (method === "version") {
        return { ok: true, status: 200, json: { output: { version: state.version } } }
      }
      return { ok: false, status: 404, error: "unknown" }
    },
    OnEvent() {
      return settingsEvents
    },
    Connected: connected,
  }
  let currentServerKey = "local"
  const changes = []
  const errors = []
  const saveErrors = []
  const versions = []
  let loadedCount = 0
  const sync = createSettingsSync({
    server,
    serverKey: () => currentServerKey,
    onChange: (value) => changes.push(value),
    onError: (message) => errors.push(message),
    onSaveError: (message) => saveErrors.push(message),
    onVersion: (version) => versions.push(version),
    onLoaded: () => {
      loadedCount += 1
    },
  })
  return {
    sync,
    server,
    state,
    calls,
    changes,
    errors,
    saveErrors,
    versions,
    store,
    signals: { settingsEvents, connected },
    setServerKey(key) {
      currentServerKey = key
    },
    loadedCount: () => loadedCount,
    lastChange: () => changes.at(-1),
    countCalls: (method) => calls.filter((call) => call.method === method).length,
  }
}

test("loads initial settings and starts only after the first load", async () => {
  const h = harness({ enabled: false, bottomPlacement: "last-turn", streamPlacement: "start", debug: true })
  expect(h.sync.isLoaded()).toBe(false)
  h.sync.save({ debug: true })
  expect(h.changes).toEqual([])
  h.sync.connect()
  await settle()
  expect(h.sync.isLoaded()).toBe(true)
  expect(h.loadedCount()).toBe(1)
  expect(h.lastChange()).toEqual({
    enabled: false,
    bottomPlacement: "last-turn",
    streamPlacement: "start",
    debug: true,
  })
  expect(h.versions).toEqual(["0.4.0"])
})

test("save is optimistic, debounced, and its own echo does not trigger a refresh", async () => {
  const h = harness()
  h.sync.connect()
  await settle()
  const gets = h.countCalls("get")
  h.state.emitOnSet = true

  h.sync.save({ debug: true })
  expect(h.lastChange()).toEqual({ ...DEFAULT_SETTINGS, debug: true })
  advance(200)
  await settle()
  expect(h.countCalls("set")).toBe(0)
  advance(50)
  await settle()
  expect(h.countCalls("set")).toBe(1)
  expect(h.calls.find((call) => call.method === "set")?.input).toEqual({
    settings: { ...DEFAULT_SETTINGS, debug: true },
  })
  expect(h.lastChange()).toEqual({ ...DEFAULT_SETTINGS, debug: true })
  expect(h.countCalls("get")).toBe(gets)
})

test("reconnect refresh does not overwrite a pending optimistic edit", async () => {
  const h = harness()
  h.sync.connect()
  await settle()
  h.sync.save({ bottomPlacement: "last-turn" })
  h.signals.connected.emit(true)
  await settle()
  expect(h.lastChange()?.bottomPlacement).toBe("last-turn")
  advance(250)
  await settle()
  const setCall = h.calls.find((call) => call.method === "set")
  expect(setCall?.input.settings.bottomPlacement).toBe("last-turn")
  expect(h.state.serverSettings.bottomPlacement).toBe("last-turn")
})

test("events from another server are ignored", async () => {
  const h = harness()
  h.sync.connect()
  await settle()
  h.signals.settingsEvents.emit({
    serverId: "remote",
    data: { settings: { ...DEFAULT_SETTINGS, debug: true } },
  })
  expect(h.lastChange()?.debug).toBe(false)
  h.signals.settingsEvents.emit({
    serverId: "local",
    data: { settings: { ...DEFAULT_SETTINGS, debug: true } },
  })
  expect(h.lastChange()?.debug).toBe(true)
})

test("a stale GET response does not overwrite a newer event", async () => {
  const h = harness()
  h.sync.connect()
  await settle()
  const pending = deferred()
  h.state.getOverride = () => pending.promise
  h.signals.connected.emit(true)
  await settle()
  h.signals.settingsEvents.emit({
    serverId: "local",
    data: { settings: { ...DEFAULT_SETTINGS, debug: true } },
  })
  expect(h.lastChange()?.debug).toBe(true)
  pending.resolve({ ok: true, status: 200, json: { output: { settings: DEFAULT_SETTINGS } } })
  await settle()
  expect(h.lastChange()?.debug).toBe(true)
})

test("a failed reset returns false and does not report success state", async () => {
  const h = harness({ ...DEFAULT_SETTINGS, debug: true })
  h.sync.connect()
  await settle()
  h.state.failReset = true
  const ok = await h.sync.reset()
  await settle()
  expect(ok).toBe(false)
  expect(h.saveErrors.at(-1)).toBe("reset failed")
  expect(h.lastChange()?.debug).toBe(true)
})

test("edits made during a reset are preserved and flushed afterwards", async () => {
  const h = harness({ ...DEFAULT_SETTINGS, debug: true })
  h.sync.connect()
  await settle()
  const pending = deferred()
  h.state.resetOverride = () => pending.promise
  const reset = h.sync.reset()
  h.sync.save({ debug: true })
  pending.resolve({ ok: true, status: 200, json: { output: { settings: DEFAULT_SETTINGS } } })
  expect(await reset).toBe(true)
  expect(h.lastChange()).toEqual({ ...DEFAULT_SETTINGS, debug: true })
  advance(250)
  await settle()
  expect(h.state.serverSettings.debug).toBe(true)
})

test("server change resets stale state and ignores old server responses", async () => {
  const h = harness()
  h.sync.connect()
  await settle()
  const stale = deferred()
  let requests = 0
  h.state.getOverride = () => {
    requests += 1
    if (requests === 1) return stale.promise
    return Promise.resolve({ ok: true, status: 200, json: { output: { settings: h.state.serverSettings } } })
  }
  h.signals.connected.emit(true)
  await settle()
  expect(requests).toBe(1)

  h.state.serverSettings = { ...DEFAULT_SETTINGS, debug: true }
  h.setServerKey("remote")
  h.sync.serverChanged()
  await settle()
  expect(h.sync.isLoaded()).toBe(true)
  expect(h.lastChange()?.debug).toBe(true)

  stale.resolve({ ok: true, status: 200, json: { output: { settings: DEFAULT_SETTINGS } } })
  await settle()
  expect(h.lastChange()?.debug).toBe(true)
})

test("plain object RPC rejections surface their message", async () => {
  expect(errorMessage(new Error("real error"))).toBe("real error")
  expect(errorMessage({ type: "rpc", message: "object error" })).toBe("object error")
  expect(errorMessage("plain")).toBe("plain")

  const h = harness()
  h.state.getOverride = () => Promise.reject({ type: "rpc", message: "settings unavailable" })
  h.sync.connect()
  await settle()
  expect(h.errors).toContain("settings unavailable")
  expect(h.errors.some((message) => String(message).includes("[object Object]"))).toBe(false)
})
