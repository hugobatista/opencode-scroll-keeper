import { Rpc } from "@opencode/plugin/rpc"
import { settingsContract } from "../gui/lib/contracts"

// The pure contract in gui/lib/contracts.ts declares get, set, reset and
// version: { input, output }, plus the `updated` event. Only this host binding
// uses Rpc.define, because the Desktop GUI cannot import @opencode/plugin/rpc.
export const PluginSettingsRpc = Rpc.define(settingsContract)
