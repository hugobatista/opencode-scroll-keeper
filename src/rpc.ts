import { Rpc } from "@opencode/plugin/rpc"

const Settings = {
  type: "object",
  properties: {
    enabled: { type: "boolean" },
    debug: { type: "boolean" },
  },
  additionalProperties: false,
} as const

const Envelope = {
  type: "object",
  properties: { settings: Settings },
  required: ["settings"],
  additionalProperties: false,
} as const

const Empty = { type: "object", additionalProperties: false } as const

export const PluginSettingsRpc = Rpc.define({
  id: "scroll-keeper.settings",
  methods: {
    get: { input: Empty, output: Envelope },
    set: { input: Envelope, output: Envelope },
    reset: { input: Empty, output: Envelope },
  },
  events: {
    updated: { schema: Envelope },
  },
})
