import { BOTTOM_PLACEMENTS, STREAM_PLACEMENTS } from "./settings"

const Settings = {
  type: "object",
  properties: {
    enabled: { type: "boolean" },
    bottomPlacement: { type: "string", enum: [...BOTTOM_PLACEMENTS] },
    streamPlacement: { type: "string", enum: [...STREAM_PLACEMENTS] },
    debug: { type: "boolean" },
  },
  required: ["enabled", "bottomPlacement", "streamPlacement", "debug"],
  additionalProperties: false,
} as const

export const settingsEnvelopeSchema = {
  type: "object",
  properties: { settings: Settings },
  required: ["settings"],
  additionalProperties: false,
} as const

export const versionOutputSchema = {
  type: "object",
  properties: { version: { type: "string" } },
  required: ["version"],
  additionalProperties: false,
} as const

export const emptySchema = { type: "object", additionalProperties: false } as const

export const SETTINGS_RPC_ID = "scroll-keeper.settings"
export const DEBUG_RPC_ID = "scroll-keeper.debug"
export const SETTINGS_EVENT_PREFIX = `rpc.${SETTINGS_RPC_ID}`
export const SETTINGS_UPDATED_EVENT = `${SETTINGS_EVENT_PREFIX}.updated`

export const settingsContract = {
  id: SETTINGS_RPC_ID,
  methods: {
    get: { input: emptySchema, output: settingsEnvelopeSchema },
    set: { input: settingsEnvelopeSchema, output: settingsEnvelopeSchema },
    reset: { input: emptySchema, output: settingsEnvelopeSchema },
    version: { input: emptySchema, output: versionOutputSchema },
  },
  events: {
    updated: { schema: settingsEnvelopeSchema },
  },
} as const

const DebugWrite = {
  type: "object",
  properties: {
    level: { type: "string", enum: ["debug", "warn", "error"] },
    message: { type: "string" },
    details: { type: "string" },
  },
  required: ["level", "message"],
  additionalProperties: false,
} as const

export const debugInfoSchema = {
  type: "object",
  properties: {
    path: { type: "string" },
    bytes: { type: "number" },
  },
  required: ["path", "bytes"],
  additionalProperties: false,
} as const

export const debugContract = {
  id: DEBUG_RPC_ID,
  methods: {
    info: { input: emptySchema, output: debugInfoSchema },
    write: { input: DebugWrite, output: emptySchema },
    clear: { input: emptySchema, output: emptySchema },
  },
  events: {},
} as const

export type VersionOutput = { readonly version: string }
export type DebugInfoOutput = { readonly path: string; readonly bytes: number }
