import { Plugin } from "@opencode/plugin"
import { ScrollKeeperDebugRpc } from "./debug-rpc"
import { clearDebug, debugPath, debugSize, writeDebug } from "./debug"
import { PluginSettingsRpc } from "./rpc"
import { PLUGIN_VERSION } from "./version"
import { sanitizeSettings, settingsFromEnvelope, type PluginSettings } from "../gui/lib/settings"

// The server owns the canonical settings. The Desktop app edits them through
// this RPC and receives the `updated` event.
export default Plugin.define({
  id: "scroll-keeper",
  async setup(ctx) {
    let current = sanitizeSettings(await ctx.storage.get("settings"))
    let notify: ((settings: PluginSettings) => Promise<void>) | undefined
    let mutationQueue: Promise<unknown> = Promise.resolve()

    function serialize<T>(task: () => Promise<T>): Promise<T> {
      const run = mutationQueue.then(task, task)
      mutationQueue = run.then(
        () => undefined,
        () => undefined,
      )
      return run
    }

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
      get: async () => {
        await mutationQueue
        return { settings: current }
      },
      set: (input) =>
        serialize(async () => {
          const settings = sanitizeSettings(settingsFromEnvelope(input))
          await ctx.storage.set("settings", settings)
          current = settings
          await notify?.(settings)
          debugLog("settings saved", { enabled: settings.enabled, debug: settings.debug })
          return { settings }
        }),
      reset: () =>
        serialize(async () => {
          await ctx.storage.remove("settings")
          const settings = sanitizeSettings(undefined)
          current = settings
          await notify?.(settings)
          debugLog("settings reset")
          return { settings }
        }),
      version: async () => ({ version: PLUGIN_VERSION }),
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
