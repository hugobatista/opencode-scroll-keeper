import { expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"

GlobalRegistrator.register()

import { createRoot } from "solid-js"
import gui from "../src/gui"

// The GUI setup must run without throwing. It has no id: the host assigns the
// server plugin's id to this bundle.
test("the Desktop setup registers its settings surface", async () => {
  const added: unknown[] = []
  const ctx = {
    client: {
      rpc: () => ({
        get: async () => ({ settings: { enabled: true, debug: false } }),
        set: async (input: unknown) => input,
        reset: async () => ({ settings: { enabled: true, debug: false } }),
        events: { on: () => () => {} },
      }),
    },
    sessions: { current: () => undefined },
    toast: { show() {} },
    add: (token: unknown) => void added.push(token),
    layout: { settings() {} },
    system: { openExternal() {} },
  }

  await new Promise<void>((resolve, reject) => {
    createRoot((dispose) => {
      try {
        gui.setup?.(ctx as never)
        dispose()
        resolve()
      } catch (cause) {
        dispose()
        reject(cause)
      }
    })
  })

  expect(added.length).toBeGreaterThan(0)
})
