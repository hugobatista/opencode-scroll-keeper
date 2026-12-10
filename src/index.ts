import { Plugin } from "@opencode/plugin"
import { ScrollKeeperDebugRpc } from "./debug-rpc"
import { clearDebug, debugPath, debugSize, writeDebug } from "./debug"
import { PluginSettingsRpc } from "./rpc"
import { sanitizeSettings, settingsFromEnvelope, type PluginSettings } from "./settings"

// The server owns the canonical settings. The Desktop app edits them through
// this RPC and receives the `updated` event.
export default Plugin.define({
  id: "scroll-keeper",
  async setup(ctx) {
    let current = sanitizeSettings(await ctx.storage.get("settings"))
    let notify: ((settings: PluginSettings) => Promise<void>) | undefined

    function debugLog(message: string, details?: Record<string, unknown>): void {
      if (!current.debug) return
      let text: string | undefined
      if (details !== undefined) {
        try {
          text = JSON.stringify(details)
        } catch {
          text = "[unserializable details]"
        }
      }
      writeDebug("debug", message, text)
    }

    const registration = await ctx.rpc.register(PluginSettingsRpc, {
      get: async () => ({ settings: current }),
      set: async (input) => {
        const settings = sanitizeSettings(settingsFromEnvelope(input))
        current = settings
        await ctx.storage.set("settings", settings)
        await notify?.(settings)
        debugLog("settings saved", { enabled: settings.enabled, persist: settings.persistAcrossReload })
        return { settings }
      },
      reset: async () => {
        await ctx.storage.remove("settings")
        const settings = sanitizeSettings(undefined)
        current = settings
        await notify?.(settings)
        debugLog("settings reset")
        return { settings }
      },
    })

    notify = (settings) => registration.events.emit("updated", { settings })

    await ctx.rpc.register(ScrollKeeperDebugRpc, {
      info: async () => ({ path: debugPath(), bytes: debugSize() }),
      write: async (input) => {
        const value = input as { level?: unknown; message?: unknown; details?: unknown }
        if (value.level === "debug" || value.level === "warn" || value.level === "error") {
          if (typeof value.message === "string") {
            writeDebug(value.level, value.message, typeof value.details === "string" ? value.details : undefined)
          }
        }
        return {}
      },
      clear: async () => {
        clearDebug()
        return {}
      },
    })
  },
})
