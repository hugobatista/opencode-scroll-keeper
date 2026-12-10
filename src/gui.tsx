import { Command, Plugin, SettingsPage, Store } from "@opencode/plugin/gui"
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { createScrollKeeper } from "./keeper"
import { ScrollMemorySchema } from "./memory"
import { createSettingsSync } from "./settings-client"
import { sanitizeSettings } from "./settings"
import { createDebugClient } from "./debug-client"
import { PluginSettingsPage } from "./settings-page"

export default Plugin.define({
  stores: {
    memory: Store.global(ScrollMemorySchema, { entries: {} }),
  },
  setup(ctx) {
    const [settings, setSettings] = createSignal(sanitizeSettings(undefined))
    const [error, setError] = createSignal<string>()
    const savedCount = createMemo(() => Object.keys(ctx.stores.memory.value.entries).length)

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

    const debug = createDebugClient(() => ctx.client)

    const keeper = createScrollKeeper({
      enabled: () => settings().enabled,
      debug: () => settings().debug,
      preserveOnNewOutput: () => settings().preserveOnNewOutput,
      followOnSend: () => settings().followOnSend,
      restoreOnReopen: () => settings().restoreOnReopen,
      persistAcrossReload: () => settings().persistAcrossReload,
      pruneRetention: () => settings().pruneRetention,
      session: () => ctx.sessions.current(),
      memory: {
        read: () => ctx.stores.memory.value.entries,
        write: (entries) =>
          ctx.stores.memory.update((draft) => {
            draft.entries = entries
          }),
      },
      logger: debug,
    })

    // A prompt accepted by the active session's server is the one signal that covers Enter, the send
    // button, the touch bar and queued follow-ups without reading the composer's private DOM.
    createEffect(() => {
      if (!settings().enabled || !settings().followOnSend) return

      const current = ctx.sessions.current()
      if (!current) return

      try {
        const stop = current.server.data.on("session.inbox.enqueued", (event) => {
          if (event.data.sessionID !== current.id) return
          keeper.promptSent(current.key)
        })
        onCleanup(stop)
      } catch (cause) {
        debug.error("prompt subscription failed", cause)
      }
    })

    ctx.add(SettingsPage, {
      id: "scroll-keeper",
      title: "Scroll Keeper",
      render: () => (
        <PluginSettingsPage
          settings={settings}
          error={error}
          savedCount={savedCount}
          save={(next) => void sync.save(next)}
          prune={keeper.prune}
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
