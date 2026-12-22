import plugin from "@opencode/plugin"
import { createDebugClient, type DebugInfo } from "./api"
import { createScrollController, type SeenState } from "./scroll-policy"
import { renderSettingsPage, type SettingsPageSnapshot } from "./settings-page"
import { sanitizeSettings, type PluginSettings } from "./lib/settings"
import { createSettingsSync } from "./sync"

const PLUGIN_NAME = "Scroll Keeper"

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Servers = ctx.GetService("Servers")
  const Sessions = ctx.GetService("Sessions")
  const Store = ctx.GetService("Store")
  const Timeline = ctx.GetService("Timeline")
  const Layout = ctx.GetService("Layout")
  const Dialog = ctx.GetService("Dialog")
  const Toast = ctx.GetService("Toast")
  const System = ctx.GetService("System")
  const I18n = ctx.GetService("I18n")

  const changed = ctx.CreateSignal()
  let settings = sanitizeSettings(undefined)
  let settingsError: string | undefined
  let version: string | undefined
  let debugInfo: DebugInfo | undefined
  let debugError: string | undefined

  const resolveServerKey = () => Sessions.Routed()?.serverId ?? Servers.Current() ?? null
  let currentServerKey = resolveServerKey()
  const serverKey = () => currentServerKey

  const debug = createDebugClient({ server: Server, serverKey })
  const toastTitle = () => I18n.T("plugin.name")

  const seen = Store.SessionValue<SeenState>("seen", { signature: "" })
  const scroll = createScrollController({
    enabled: () => settings.enabled,
    bottomPlacement: () => settings.bottomPlacement,
    streamPlacement: () => settings.streamPlacement,
    debug: () => settings.debug,
    timeline: Timeline,
    sessions: Sessions,
    server: Server,
    seen,
    serverKey,
    now: () => System.Now(),
    logger: debug,
  })

  let debugToken = 0
  async function refreshDebug(): Promise<void> {
    const token = ++debugToken
    const info = await debug.info()
    if (token !== debugToken) return
    debugInfo = info
    debugError = info === undefined ? I18n.T("debug.unavailable") : undefined
    changed.Fire()
  }

  let scrollStarted = false
  function ensureScrollStarted(): void {
    if (scrollStarted) return
    scrollStarted = true
    scroll.start()
  }

  const sync = createSettingsSync({
    server: Server,
    serverKey,
    onChange: (next) => {
      settings = next
      changed.Fire()
      scroll.settingsChanged()
    },
    onLoaded: () => ensureScrollStarted(),
    onError: (message) => {
      settingsError = message
      changed.Fire()
    },
    onSaveError: (message) => {
      Toast.Error(toastTitle(), I18n.T("toast.savedFailed.description"))
      debug.warn("settings save failed", { error: message })
    },
    onVersion: (next) => {
      version = next
      changed.Fire()
    },
  })

  function onServerChanged(): void {
    const next = resolveServerKey()
    if (next === currentServerKey) return
    currentServerKey = next
    debugInfo = undefined
    debugError = undefined
    changed.Fire()
    sync.serverChanged()
    scroll.serverChanged()
    void refreshDebug()
  }

  function retry(): void {
    void sync.retry()
    void refreshDebug()
  }

  async function copyPath(): Promise<void> {
    const value = debugInfo?.path
    if (value === undefined) return
    try {
      System.CopyText(value)
      Toast.Info(toastTitle(), I18n.T("toast.copied.description"))
    } catch {
      Toast.Error(toastTitle(), I18n.T("toast.copyFailed.description"))
    }
  }

  async function revealPath(): Promise<void> {
    const value = debugInfo?.path
    if (value === undefined) return
    try {
      System.Reveal(value)
    } catch {
      await copyPath()
    }
  }

  async function clearLog(): Promise<void> {
    try {
      await debug.clear()
      await refreshDebug()
      Toast.Info(toastTitle(), I18n.T("toast.cleared.description"))
    } catch {
      Toast.Error(toastTitle(), I18n.T("toast.clearFailed.description"))
    }
  }

  async function resetSettings(): Promise<void> {
    const confirmed = await Dialog.ConfirmAsync({
      title: I18n.T("toast.resetTitle"),
      body: I18n.T("toast.resetBody"),
      confirmLabel: I18n.T("toast.resetConfirm"),
      destructive: true,
    })
    if (!confirmed) return
    if (await sync.reset()) {
      Toast.Info(toastTitle(), I18n.T("toast.resetDone.description"))
    }
  }

  const snapshot = (): SettingsPageSnapshot => ({
    settings,
    loaded: sync.isLoaded(),
    ...(settingsError === undefined ? {} : { error: settingsError }),
    ...(version === undefined ? {} : { version }),
    ...(debugInfo === undefined ? {} : { debugInfo }),
    ...(debugError === undefined ? {} : { debugError }),
  })

  const actions = {
    retry,
    save: (patch: Partial<PluginSettings>) => sync.save(patch),
    copyPath: () => void copyPath(),
    revealPath: () => void revealPath(),
    clearLog: () => void clearLog(),
    reset: () => void resetSettings(),
    openIssue: (url: string) => {
      try {
        System.OpenExternal(url)
      } catch {
        // Server-delivered plugins cannot open links while another server is active.
      }
    },
  }

  ctx.AddSettingsPage({
    id: "scroll-keeper",
    title: PLUGIN_NAME,
    description: I18n.T("page.description"),
    entries: [
      { id: "scroll-keeper-enabled", title: I18n.T("settings.enabled.title") },
      { id: "scroll-keeper-bottom-placement", title: I18n.T("settings.bottom.title") },
      { id: "scroll-keeper-stream-placement", title: I18n.T("settings.stream.title") },
      { id: "scroll-keeper-debug", title: I18n.T("settings.debug.title") },
      { id: "scroll-keeper-debug-path", title: I18n.T("debug.file.title") },
      { id: "scroll-keeper-reset", title: I18n.T("reset.title") },
      { id: "scroll-keeper-version", title: I18n.T("about.version.title") },
    ],
    render: (view) =>
      renderSettingsPage(view, {
        i18n: I18n,
        version: () => changed.Version(),
        snapshot,
        actions,
      }),
  })

  ctx.AddCommand({
    id: "settings",
    title: I18n.T("command.settings.title"),
    description: I18n.T("command.settings.description"),
    group: PLUGIN_NAME,
    run: () => Layout.OpenSettings("scroll-keeper"),
  })

  Servers.Changed.Connect(() => onServerChanged())
  Sessions.RoutedChanged.Connect(() => onServerChanged())
  Server.Connected.Connect((up) => {
    if (!up) return
    onServerChanged()
    void refreshDebug()
  })
  ctx.Disposing.Connect(() => {
    sync.stop()
    scroll.stop()
  })

  sync.connect()
  void refreshDebug()
})
