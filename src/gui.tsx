import { Command, Plugin, SettingsPage, Store, Style } from "@opencode/plugin/gui"
import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { createScrollKeeper } from "./keeper"
import { ScrollMemorySchema } from "./memory"
import { createSettingsSync } from "./settings-client"
import { holdsStreamPlacement, sanitizeSettings } from "./settings"
import { createDebugClient } from "./debug-client"
import { PluginSettingsPage } from "./settings-page"

// The placement row carries a long explanation, so its control would otherwise
// sit in the vertical middle of the row. Match the controls of the other rows
// and keep the select at the top, next to its title.
const SETTINGS_CSS = `
[data-component="settings-row"]:has(.scroll-keeper-placement) {
  align-items: flex-start;
}
[data-component="settings-row"]:has(.scroll-keeper-placement) [data-slot="settings-row-control"] {
  padding-top: 1px;
}
[data-slot="settings-row-control"] [data-component="select-v2"] {
  max-width: 100%;
}
`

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
      bottomPlacement: () => settings().bottomPlacement,
      streamPlacement: () => settings().streamPlacement,
      restoreOnReopen: () => settings().restoreOnReopen,
      persistAcrossReload: () => settings().persistAcrossReload,
      pruneRetention: () => settings().pruneRetention,
      session: () => {
        const current = ctx.sessions.current()
        if (!current) return undefined
        const messages = current.server.data.session.message.list(current.id)
        const lastUserIndex = messages.findLastIndex((message) => message.type === "user")
        const lastUser = lastUserIndex >= 0 ? messages[lastUserIndex] : undefined
        const hasReplyText =
          lastUserIndex >= 0 &&
          messages.slice(lastUserIndex + 1).some(
            (message) =>
              message.type === "assistant" &&
              message.content.some((part) => part.type === "text" && part.text.trim().length > 0),
          )
        return {
          key: current.key,
          visit: current.visit,
          idle: current.server.data.session.status(current.id) === "idle",
          lastUserMessageID: lastUser?.id,
          hasReplyText,
        }
      },
      memory: {
        read: () => ctx.stores.memory.value.entries,
        write: (entries) =>
          ctx.stores.memory.update((draft) => {
            draft.entries = entries
          }),
      },
      logger: debug,
    })

    // The polling tick keeps the keeper self-contained, but the routed session
    // is known here first. Re-evaluate before the next paint so the app's own
    // end position is not visible for a whole tick.
    createEffect(
      on(
        () => ctx.sessions.current()?.visit,
        () => keeper.sessionChanged(),
        { defer: true },
      ),
    )

    // A prompt accepted by the active session's server is the one signal that covers Enter, the send
    // button, the touch bar and queued follow-ups without reading the composer's private DOM.
    createEffect(() => {
      if (!settings().enabled || settings().streamPlacement === "keep") return

      const current = ctx.sessions.current()
      if (!current) return

      try {
        const stopEnqueued = current.server.data.on("session.inbox.enqueued", (event) => {
          if (event.data.sessionID !== current.id) return
          if (event.data.item.type !== "user") return
          keeper.promptSent(current.key, event.data.inboxID)
        })
        onCleanup(stopEnqueued)

        const stopDelivered =
          holdsStreamPlacement(settings().streamPlacement)
            ? current.server.data.on("session.inbox.delivered", (event) => {
                if (event.data.sessionID !== current.id) return
                keeper.promptDelivered(current.key, event.data.inboxID)
              })
            : undefined
        if (stopDelivered) onCleanup(stopDelivered)
      } catch (cause) {
        debug.error("prompt subscription failed", cause)
      }
    })

    ctx.add(Style, SETTINGS_CSS)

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
