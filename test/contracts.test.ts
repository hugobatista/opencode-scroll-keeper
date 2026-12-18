import { expect, test } from "bun:test"
import {
  DEBUG_RPC_ID,
  SETTINGS_RPC_ID,
  SETTINGS_UPDATED_EVENT,
  debugContract,
  settingsContract,
} from "../gui/lib/contracts"

test("settings contract exposes the new closed settings shape and version method", () => {
  expect(SETTINGS_RPC_ID).toBe("scroll-keeper.settings")
  expect(SETTINGS_UPDATED_EVENT).toBe("rpc.scroll-keeper.settings.updated")
  expect(settingsContract.id).toBe(SETTINGS_RPC_ID)
  expect(Object.keys(settingsContract.methods)).toEqual(["get", "set", "reset", "version"])
  expect(settingsContract.methods.version.output.required).toEqual(["version"])
  const schema = settingsContract.methods.set.input.properties.settings
  expect(schema.additionalProperties).toBe(false)
  expect(schema.properties.bottomPlacement.enum).toEqual(["native", "last-turn", "last-turn-on-new-output"])
  expect(schema.properties.streamPlacement.enum).toEqual(["native", "start", "reply-start"])
  expect(Object.keys(schema.properties)).toEqual(["enabled", "bottomPlacement", "streamPlacement", "debug"])
  expect(schema.required).toEqual(["enabled", "bottomPlacement", "streamPlacement", "debug"])
})

test("debug contract keeps info, write and clear", () => {
  expect(DEBUG_RPC_ID).toBe("scroll-keeper.debug")
  expect(debugContract.id).toBe(DEBUG_RPC_ID)
  expect(Object.keys(debugContract.methods)).toEqual(["info", "write", "clear"])
})
