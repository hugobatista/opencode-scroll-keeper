/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import type { Context } from "@opencode/plugin/tui/context"
import { createSignal } from "solid-js"
import { createSettingsSync } from "./settings-client"
import { sanitizeSettings, type PluginSettings } from "./settings"

export default Plugin.define({
  id: "scroll-keeper",
  setup(ctx: Context) {
    const [settings, setSettings] = createSignal<PluginSettings>(sanitizeSettings(undefined))

    const sync = createSettingsSync({
      client: () => ctx.client,
      set: setSettings,
      onSaveError: (message) => ctx.ui.toast.show({ variant: "error", message }),
    })
    sync.connect()

    async function edit(): Promise<void> {
      const current = settings()
      const choice = await ctx.ui.dialog.select<"enabled" | "debug" | "reset" | "done">({
        title: "Scroll Keeper settings",
        options: [
          { title: "Enabled", value: "enabled", description: current.enabled ? "on" : "off" },
          { title: "Debug logging", value: "debug", description: current.debug ? "on" : "off" },
          { title: "Reset to defaults", value: "reset" },
          { title: "Done", value: "done" },
        ],
      })

      if (choice === "enabled") {
        await sync.save({ ...current, enabled: !current.enabled })
        if (!current.enabled) ctx.ui.toast.show({ message: "Scroll Keeper applies in the Desktop app." })
      } else if (choice === "debug") {
        await sync.save({ ...current, debug: !current.debug })
      } else if (choice === "reset") {
        await sync.reset()
      }
    }

    // `mode: "global"` exposes the command in the palette and as a slash command.
    ctx.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "scroll-keeper.settings",
          title: "Scroll Keeper settings",
          description: "Desktop timeline scroll keeper settings",
          group: "Scroll Keeper",
          bind: false,
          palette: true,
          slash: { name: "scroll-keeper" },
          run: () => void edit(),
        },
      ],
    }))

    return () => sync.stop()
  },
})
