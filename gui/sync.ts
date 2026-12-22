import { errorMessage } from "./lib/errors"
import { SETTINGS_UPDATED_EVENT } from "./lib/contracts"
import {
  readSettingsEnvelope,
  sanitizeSettings,
  sameSettings,
  type PluginSettings,
} from "./lib/settings"
import { callSettings, callVersion, type RpcServer } from "./api"

const SAVE_DEBOUNCE_SECONDS = 0.25

type Connection = { Disconnect(): void }
type TaskHandle = { cancel(): void }
type HostSignal<T extends unknown[]> = { Connect(callback: (...args: T) => void): Connection }
type SettingsServerEvent = { readonly serverId?: string; readonly data: unknown }
type SettingsServer = RpcServer & {
  OnEvent(prefix: string, options?: { readonly server?: string }): HostSignal<[SettingsServerEvent]>
  readonly Connected: HostSignal<[boolean]>
}

declare const task: { delay(seconds: number, callback: () => void): TaskHandle }

export type SettingsSync = {
  connect(): void
  isLoaded(): boolean
  save(patch: Partial<PluginSettings>): void
  reset(): Promise<boolean>
  refresh(force?: boolean): Promise<void>
  refreshVersion(): Promise<void>
  retry(): Promise<void>
  serverChanged(): void
  stop(): void
}

export type SettingsSyncOptions = {
  readonly server: SettingsServer
  readonly serverKey: () => string | null
  readonly onChange: (settings: PluginSettings) => void
  readonly onError: (message: string | undefined) => void
  readonly onSaveError: (message: string) => void
  readonly onVersion: (version: string | undefined) => void
  readonly onLoaded?: () => void
}

function settingsError(cause: unknown): string {
  return errorMessage(cause)
}

/**
 * Settings live on the server and are shared by every window and client.
 * Writes are optimistic and debounced; one mutation runs at a time and the
 * server events update the page while idle. Incoming events are skipped while
 * an edit is pending and a refresh runs once the edit queue drains. Revision,
 * epoch and request ids guard stale responses across saves, resets, reconnects
 * and server switches.
 */
export function createSettingsSync(options: SettingsSyncOptions): SettingsSync {
  let started = false
  let stopped = false
  let local = sanitizeSettings(undefined)
  let eventConnection: Connection | undefined
  let connectedConnection: Connection | undefined
  let debounce: TaskHandle | undefined
  let queued: Partial<PluginSettings> = {}
  let hasQueued = false
  let inFlightId: number | undefined
  let nextSaveId = 0
  let resetting = false
  let skippedEvent = false
  let epoch = 0
  let saveSeq = 0
  let loadSeq = 0
  let versionSeq = 0
  let revision = 0
  let loaded = false
  let initialized = false
  let mutationTail: Promise<void> = Promise.resolve()

  const markLoaded = () => {
    loaded = true
    if (initialized) return
    initialized = true
    options.onLoaded?.()
  }

  const pending = () => hasQueued || inFlightId !== undefined || resetting

  const serialize = <T>(task: () => Promise<T>): Promise<T> => {
    const run = mutationTail.then(task, task)
    mutationTail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  const cancelDebounce = () => {
    if (debounce !== undefined) {
      debounce.cancel()
      debounce = undefined
    }
  }

  const apply = (next: PluginSettings) => {
    local = next
    revision += 1
    options.onChange(local)
  }

  async function flush(): Promise<void> {
    if (stopped || resetting || inFlightId !== undefined || !hasQueued) return
    const id = ++nextSaveId
    const value = sanitizeSettings(local)
    queued = {}
    hasQueued = false
    inFlightId = id
    const ep = epoch
    const seq = saveSeq
    const serverKey = options.serverKey()
    try {
      const output = await serialize(async () => {
        if (stopped || ep !== epoch || seq !== saveSeq) return undefined
        return callSettings<unknown>(options.server, "set", { settings: value }, serverKey)
      })
      if (output === undefined) return
      if (stopped || ep !== epoch || seq !== saveSeq || inFlightId !== id) return
      const saved = readSettingsEnvelope(output)
      if (!saved) throw new Error("scroll-keeper.settings.set returned an invalid envelope")
      if (!hasQueued) {
        apply(saved)
        options.onError(undefined)
        markLoaded()
      } else {
        // Keep newer optimistic edits queued while this older save lands.
        apply(sanitizeSettings({ ...saved, ...queued }))
      }
    } catch (cause) {
      if (stopped || ep !== epoch || seq !== saveSeq || inFlightId !== id) return
      queued = {}
      hasQueued = false
      cancelDebounce()
      const message = settingsError(cause)
      options.onError(message)
      options.onSaveError(message)
      if (inFlightId === id) inFlightId = undefined
      await refresh(true)
      return
    } finally {
      if (inFlightId === id) inFlightId = undefined
    }
    if (stopped || ep !== epoch || seq !== saveSeq) return
    if (hasQueued) {
      schedule()
    } else if (skippedEvent) {
      skippedEvent = false
      void refresh(true)
    }
  }

  const schedule = () => {
    cancelDebounce()
    debounce = task.delay(SAVE_DEBOUNCE_SECONDS, () => {
      debounce = undefined
      void flush()
    })
  }

  async function refresh(_force = false): Promise<void> {
    if (stopped) return
    if (pending()) {
      skippedEvent = true
      return
    }
    const ep = epoch
    const seq = ++loadSeq
    const rev = revision
    const serverKey = options.serverKey()
    try {
      const output = await callSettings<unknown>(options.server, "get", {}, serverKey)
      if (stopped || ep !== epoch || seq !== loadSeq) return
      if (pending() || revision !== rev) {
        if (pending()) skippedEvent = true
        return
      }
      const next = readSettingsEnvelope(output)
      if (!next) throw new Error("scroll-keeper.settings.get returned an invalid envelope")
      apply(next)
      options.onError(undefined)
      markLoaded()
    } catch (cause) {
      if (stopped || ep !== epoch || seq !== loadSeq) return
      if (pending() || revision !== rev) {
        if (pending()) skippedEvent = true
        return
      }
      options.onError(settingsError(cause))
    }
  }

  async function refreshVersion(): Promise<void> {
    if (stopped) return
    const ep = epoch
    const seq = ++versionSeq
    const serverKey = options.serverKey()
    try {
      const version = await callVersion(options.server, serverKey)
      if (stopped || ep !== epoch || seq !== versionSeq) return
      options.onVersion(version)
    } catch {
      if (stopped || ep !== epoch || seq !== versionSeq) return
      options.onVersion(undefined)
    }
  }

  function connectEvents(): void {
    eventConnection?.Disconnect()
    eventConnection = undefined
    // One host subscription per client lifetime. The host follows the active
    // window server for local plugins and pins server-delivered plugins to
    // their origin; the callback filters by the active/origin serverId.
    const signal = options.server.OnEvent(SETTINGS_UPDATED_EVENT)
    eventConnection = signal.Connect((event) => {
      if (stopped) return
      const serverKey = options.serverKey()
      if (serverKey === null || event.serverId !== serverKey) return
      const next = readSettingsEnvelope(event.data)
      if (!next || sameSettings(next, local)) return
      if (pending()) {
        skippedEvent = true
        return
      }
      apply(next)
      options.onError(undefined)
      markLoaded()
    })
  }

  function connect(): void {
    started = true
    stopped = false
    connectEvents()
    connectedConnection = options.server.Connected.Connect((up) => {
      if (stopped || !up) return
      void refresh()
      void refreshVersion()
    })
    void refresh()
    void refreshVersion()
  }

  function serverChanged(): void {
    if (!started || stopped) return
    epoch += 1
    saveSeq += 1
    loadSeq += 1
    versionSeq += 1
    inFlightId = undefined
    resetting = false
    hasQueued = false
    queued = {}
    skippedEvent = false
    loaded = false
    cancelDebounce()
    options.onVersion(undefined)
    options.onError(undefined)
    apply(sanitizeSettings(undefined))
    void refresh()
    void refreshVersion()
  }

  function save(patch: Partial<PluginSettings>): void {
    if (stopped || !loaded) return
    apply(sanitizeSettings({ ...local, ...patch }))
    options.onError(undefined)
    queued = { ...queued, ...patch }
    hasQueued = true
    schedule()
  }

  async function reset(): Promise<boolean> {
    if (stopped || !loaded || resetting) return false
    cancelDebounce()
    queued = {}
    hasQueued = false
    saveSeq += 1
    loadSeq += 1
    inFlightId = undefined
    resetting = true
    skippedEvent = false
    apply(sanitizeSettings(undefined))
    options.onError(undefined)
    const ep = epoch
    const serverKey = options.serverKey()
    try {
      const output = await serialize(async () => {
        if (stopped || ep !== epoch) return undefined
        return callSettings<unknown>(options.server, "reset", {}, serverKey)
      })
      if (output === undefined || stopped || ep !== epoch) {
        if (ep === epoch) resetting = false
        return false
      }
      const next = readSettingsEnvelope(output)
      if (!next) throw new Error("scroll-keeper.settings.reset returned an invalid envelope")
      if (!hasQueued) {
        apply(next)
        options.onError(undefined)
      } else {
        // Keep edits made while reset was in flight; the next flush saves them.
        apply(sanitizeSettings({ ...next, ...queued }))
      }
      markLoaded()
      resetting = false
      if (hasQueued) {
        schedule()
      } else if (skippedEvent) {
        skippedEvent = false
        void refresh(true)
      }
      return true
    } catch (cause) {
      if (stopped || ep !== epoch) {
        if (ep === epoch) resetting = false
        return false
      }
      queued = {}
      hasQueued = false
      cancelDebounce()
      resetting = false
      const message = settingsError(cause)
      options.onError(message)
      options.onSaveError(message)
      await refresh(true)
      return false
    }
  }

  return {
    connect,
    isLoaded: () => loaded,
    save,
    reset,
    refresh,
    refreshVersion,
    retry: async () => {
      await refresh(true)
      await refreshVersion()
    },
    serverChanged,
    stop: () => {
      stopped = true
      cancelDebounce()
      eventConnection?.Disconnect()
      eventConnection = undefined
      connectedConnection?.Disconnect()
      connectedConnection = undefined
      epoch += 1
      saveSeq += 1
      loadSeq += 1
      versionSeq += 1
      inFlightId = undefined
      resetting = false
    },
  }
}
