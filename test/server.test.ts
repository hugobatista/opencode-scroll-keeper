import { expect, test } from "bun:test"
import pkg from "../package.json"
import plugin from "../src/index"
import type { PluginSettings } from "../gui/lib/settings"

type Registered = {
  readonly id: string
  readonly handlers: Record<string, (input: unknown) => Promise<unknown>>
}

test("server RPC migrates old settings, exposes version and emits updates", async () => {
  const storage = new Map<string, unknown>()
  const registered = new Map<string, Registered>()
  const emitted: Array<{ name: string; data: unknown }> = []

  const ctx = {
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => {
        storage.set(key, value)
      },
      remove: async (key: string) => {
        storage.delete(key)
      },
    },
    rpc: {
      register: async (definition: { id: string; methods: Record<string, unknown> }, handlers: Record<string, (input: unknown) => Promise<unknown>>) => {
        registered.set(definition.id, { id: definition.id, handlers })
        return {
          events: {
            emit: async (name: string, data: unknown) => {
              emitted.push({ name, data })
            },
          },
        }
      },
    },
  }

  storage.set("settings", {
    enabled: false,
    bottomPlacement: "keep",
    streamPlacement: "follow",
    restoreOnReopen: false,
    persistAcrossReload: false,
    pruneRetention: "90d",
    debug: true,
  })

  await (plugin as unknown as { setup: (ctx: unknown) => Promise<void> }).setup(ctx)

  const settings = registered.get("scroll-keeper.settings")
  const debug = registered.get("scroll-keeper.debug")
  expect(settings).toBeDefined()
  expect(debug).toBeDefined()
  if (!settings || !debug) return

  const initial = (await settings.handlers.get?.({})) as { settings: PluginSettings }
  expect(initial.settings).toEqual({
    enabled: false,
    bottomPlacement: "native",
    streamPlacement: "native",
    debug: true,
  })

  const saved = (await settings.handlers.set?.({
    settings: { enabled: true, bottomPlacement: "last-turn", streamPlacement: "reply-start", debug: false },
  })) as { settings: PluginSettings }
  expect(saved.settings).toEqual({
    enabled: true,
    bottomPlacement: "last-turn",
    streamPlacement: "reply-start",
    debug: false,
  })
  expect(storage.get("settings")).toEqual(saved.settings)
  expect(emitted.at(-1)).toEqual({ name: "updated", data: { settings: saved.settings } })

  const version = (await settings.handlers.version?.({})) as { version: string }
  expect(version.version).toBe(pkg.version)

  const reset = (await settings.handlers.reset?.({})) as { settings: PluginSettings }
  expect(reset.settings).toEqual({
    enabled: true,
    bottomPlacement: "native",
    streamPlacement: "native",
    debug: false,
  })
  expect(storage.has("settings")).toBe(false)

  const info = (await debug.handlers.info?.({})) as { path: string; bytes: number }
  expect(typeof info.path).toBe("string")
  expect(typeof info.bytes).toBe("number")
})

test("a failed storage write leaves the in-memory settings unchanged", async () => {
  const stored: PluginSettings = {
    enabled: true,
    bottomPlacement: "last-turn",
    streamPlacement: "native",
    debug: false,
  }
  const registered = new Map<string, Registered>()
  const emitted: unknown[] = []
  const ctx = {
    storage: {
      get: async () => stored,
      set: async () => {
        throw new Error("storage failed")
      },
      remove: async () => {},
    },
    rpc: {
      register: async (definition: { id: string }, handlers: Record<string, (input: unknown) => Promise<unknown>>) => {
        registered.set(definition.id, { id: definition.id, handlers })
        return {
          events: {
            emit: async (name: string, data: unknown) => {
              emitted.push({ name, data })
            },
          },
        }
      },
    },
  }

  await (plugin as unknown as { setup: (ctx: unknown) => Promise<void> }).setup(ctx)
  const settings = registered.get("scroll-keeper.settings")
  expect(settings).toBeDefined()
  if (!settings) return

  await expect(
    settings.handlers.set?.({
      settings: { enabled: false, bottomPlacement: "native", streamPlacement: "start", debug: true },
    }),
  ).rejects.toThrow("storage failed")
  const current = (await settings.handlers.get?.({})) as { settings: PluginSettings }
  expect(current.settings).toEqual(stored)
  expect(emitted).toEqual([])
})
