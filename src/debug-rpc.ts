import { Rpc } from "@opencode/plugin/rpc"
import { debugContract } from "../gui/lib/contracts"

/**
 * The shared debug contract: every surface reports lines to the server, which
 * owns the log file, and the settings page reads its path and clears it.
 */
export const ScrollKeeperDebugRpc = Rpc.define(debugContract)
