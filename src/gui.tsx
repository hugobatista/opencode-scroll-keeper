import { Command, Plugin, SettingsPage } from "@opencode/plugin/gui"
import { createSignal, onCleanup } from "solid-js"
import { createScrollKeeper } from "./keeper"
import { createSettingsSync } from "./settings-client"
import { sanitizeSettings } from "./settings"
import { PluginSettingsPage } from "./settings-page"

export default Plugin.define({
  setup(ctx) {
    const [settings, setSettings] = createSignal(sanitizeSettings(undefined))
    const [error, setError] = createSignal<string>()

    const sync = createSettingsSync({
      client: () => ctx.client,
      set: (next) => {
        setSettings(next)
        setError(undefined)
      },
      onLoadError: setError,
      onSaveError: (message) => {
        setError(message)
        ctx.toast.show({
          title: "Scroll Keeper",
          description: "Could not save the shared settings.",
          variant: "error",
        })
      },
    })
    sync.connect()

    // The keeper reads the shared settings. The TUI edits the same object, but the
    // DOM shim only has something to do in the Desktop window.
    createScrollKeeper({
      enabled: () => settings().enabled,
      debug: () => settings().debug,
      session: () => ctx.sessions.current(),
    })

    ctx.add(SettingsPage, {
      id: "scroll-keeper",
      title: "Scroll Keeper",
      render: () => (
        <PluginSettingsPage
          settings={settings}
          error={error}
          save={(next) => void sync.save(next)}
          reset={() => void sync.reset()}
          refresh={() => void sync.refresh(true)}
        />
      ),
    })

    ctx.add(Command, () => ({
      id: "scroll-keeper.settings",
      title: "Scroll Keeper settings",
      description: "Keep the Desktop timeline position across session switches",
      group: "Scroll Keeper",
      run: () => ctx.layout.settings("scroll-keeper"),
    }))

    onCleanup(() => sync.stop())
  },
})
