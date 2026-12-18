import {
  DEBUG_RPC_ID,
  SETTINGS_RPC_ID,
  type DebugInfoOutput,
  type VersionOutput,
} from "./lib/contracts"

export type RpcResponse = {
  readonly ok: boolean
  readonly status: number
  readonly json?: unknown
  readonly text?: string
  readonly error?: string
}

export type RpcServer = {
  RpcAsync(
    rpcId: string,
    method: string,
    input?: unknown,
    options?: { readonly server?: string },
  ): Promise<RpcResponse>
}

export type DebugDetails = Record<string, unknown>

export type DebugInfo = {
  readonly path: string
  readonly bytes: number
}

export type DebugClient = {
  debug(enabled: boolean, message: string, details?: DebugDetails): void
  warn(message: string, details?: DebugDetails): void
  error(message: string, cause?: unknown): void
  info(): Promise<DebugInfo | undefined>
  clear(): Promise<void>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object"
}

function text(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  return String(cause)
}

function safeDetails(details: DebugDetails | undefined): string | undefined {
  if (details === undefined) return undefined
  try {
    return JSON.stringify(details)
  } catch {
    return "[unserializable details]"
  }
}

/** The RPC HTTP route answers `{ output }`; older wrappers may nest it under `data`. */
export function rpcOutput(json: unknown): unknown {
  if (!isRecord(json)) return undefined
  if ("output" in json) return json.output
  if (isRecord(json.data) && "output" in json.data) return json.data.output
  return json
}

function responseError(res: RpcResponse, id: string, method: string): string {
  if (typeof res.error === "string" && res.error.length > 0) return res.error
  if (isRecord(res.json)) {
    const error = res.json.error
    if (typeof error === "string") return error
    if (isRecord(error) && typeof error.message === "string") return error.message
    if (typeof res.json.message === "string") return res.json.message
  }
  return `RPC ${id}.${method} failed (${res.status || "no response"})`
}

export async function callRpc<T>(
  server: RpcServer,
  id: string,
  method: string,
  input: unknown,
  serverKey: string | null,
): Promise<T> {
  const options = serverKey === null ? undefined : { server: serverKey }
  const res = await server.RpcAsync(id, method, input, options)
  if (!res.ok) throw new Error(responseError(res, id, method))
  const output = rpcOutput(res.json)
  if (output === undefined) throw new Error(`RPC ${id}.${method} returned no output`)
  return output as T
}

export async function callSettings<T>(
  server: RpcServer,
  method: string,
  input: unknown,
  serverKey: string | null,
): Promise<T> {
  return callRpc<T>(server, SETTINGS_RPC_ID, method, input, serverKey)
}

export async function callVersion(server: RpcServer, serverKey: string | null): Promise<string> {
  const output = await callSettings<VersionOutput>(server, "version", {}, serverKey)
  if (typeof output.version !== "string" || output.version.length === 0) {
    throw new Error("RPC scroll-keeper.settings.version returned no version")
  }
  return output.version
}

export function createDebugClient(options: {
  server: RpcServer
  serverKey: () => string | null
  prefix?: string
}): DebugClient {
  const prefix = options.prefix ?? "[scroll-keeper]"

  function send(level: "debug" | "warn" | "error", message: string, details?: DebugDetails): void {
    const detailsText = safeDetails(details)
    try {
      void callRpc<unknown>(
        options.server,
        DEBUG_RPC_ID,
        "write",
        {
          level,
          message,
          ...(detailsText === undefined ? {} : { details: detailsText }),
        },
        options.serverKey(),
      ).catch(() => {})
    } catch {
      // The debug channel is optional.
    }
  }

  return {
    debug(enabled, message, details) {
      if (enabled) send("debug", message, details)
    },
    warn(message, details) {
      console.warn(`${prefix} ${message}`, details ?? "")
      send("warn", message, details)
    },
    error(message, cause) {
      console.error(`${prefix} ${message}`, cause ?? "")
      send("error", message, { error: text(cause) })
    },
    async info() {
      try {
        const output = await callRpc<DebugInfoOutput>(
          options.server,
          DEBUG_RPC_ID,
          "info",
          {},
          options.serverKey(),
        )
        if (typeof output.path === "string" && typeof output.bytes === "number") {
          return { path: output.path, bytes: output.bytes }
        }
        return undefined
      } catch {
        return undefined
      }
    },
    async clear() {
      await callRpc<unknown>(options.server, DEBUG_RPC_ID, "clear", {}, options.serverKey())
    },
  }
}

