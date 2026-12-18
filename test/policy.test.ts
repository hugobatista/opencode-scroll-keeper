import { expect, test } from "bun:test"
import {
  formatBytes,
  lastTurnTarget,
  shouldPlaceLastTurn,
  streamAnchorFor,
  streamHoldTarget,
  turnSignature,
  type TurnInfo,
} from "../gui/lib/policy"

const turn = (
  id: string,
  role: "user" | "assistant",
  text = "",
  messageId = id,
): TurnInfo => ({
  id,
  messageId,
  role,
  text,
  timestamp: 0,
  steps: 1,
  completed: true,
})

test("last turn targets the first assistant text after the last prompt", () => {
  const turns = [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old reply"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "new reply"),
  ]
  expect(lastTurnTarget(turns)).toEqual({ messageId: "a2", role: "assistant" })
})

test("last turn skips an empty assistant summary and uses the first text after the prompt", () => {
  const turns = [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old reply"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", "  "),
    turn("a3", "assistant", "new reply"),
  ]
  expect(lastTurnTarget(turns)).toEqual({ messageId: "a3", role: "assistant" })
})

test("last turn falls back to the last prompt before reply text exists", () => {
  const turns = [
    turn("u1", "user", "first"),
    turn("a1", "assistant", "old reply"),
    turn("u2", "user", "second"),
    turn("a2", "assistant", ""),
  ]
  expect(lastTurnTarget(turns)).toEqual({ messageId: "u2", role: "user" })
})

test("last turn handles a session without a user prompt", () => {
  expect(lastTurnTarget([turn("a1", "assistant", "one"), turn("a2", "assistant", "two")])).toEqual({
    messageId: "a2",
    role: "assistant",
  })
  expect(lastTurnTarget([turn("a1", "assistant", "")])).toEqual({ messageId: "a1", role: "assistant" })
  expect(lastTurnTarget([])).toBeUndefined()
})

test("turn signature is stable and changes when output arrives", () => {
  const base = [turn("u1", "user", "prompt"), turn("a1", "assistant", "short")]
  expect(turnSignature(base)).toBe(turnSignature([...base]))
  expect(turnSignature(base)).not.toBe(turnSignature([turn("u1", "user", "prompt"), turn("a1", "assistant", "short and longer")]))
  expect(turnSignature(base)).not.toBe(turnSignature([...base, turn("a2", "assistant", "more")]))
  expect(turnSignature([])).toBe("")
  expect(turnSignature(base)).not.toContain("short")
})

test("last-turn placement only runs while idle with turns", () => {
  const turns = [turn("u1", "user", "prompt"), turn("a1", "assistant", "reply")]
  const signature = turnSignature(turns)
  expect(
    shouldPlaceLastTurn({
      placement: "last-turn",
      idle: true,
      turns,
      seenSignature: signature,
      signature,
    }),
  ).toBe(true)
  expect(
    shouldPlaceLastTurn({
      placement: "last-turn",
      idle: false,
      turns,
      seenSignature: undefined,
      signature,
    }),
  ).toBe(false)
  expect(
    shouldPlaceLastTurn({
      placement: "last-turn",
      idle: true,
      turns: [],
      seenSignature: undefined,
      signature: "",
    }),
  ).toBe(false)
  expect(
    shouldPlaceLastTurn({
      placement: "native",
      idle: true,
      turns,
      seenSignature: undefined,
      signature,
    }),
  ).toBe(false)
})

test("last-turn-on-new-output places on first open and only when the signature changed", () => {
  const turns = [turn("u1", "user", "prompt"), turn("a1", "assistant", "reply")]
  const signature = turnSignature(turns)
  expect(
    shouldPlaceLastTurn({
      placement: "last-turn-on-new-output",
      idle: true,
      turns,
      seenSignature: undefined,
      signature,
    }),
  ).toBe(true)
  expect(
    shouldPlaceLastTurn({
      placement: "last-turn-on-new-output",
      idle: true,
      turns,
      seenSignature: "",
      signature,
    }),
  ).toBe(true)
  expect(
    shouldPlaceLastTurn({
      placement: "last-turn-on-new-output",
      idle: true,
      turns,
      seenSignature: signature,
      signature,
    }),
  ).toBe(false)
  expect(
    shouldPlaceLastTurn({
      placement: "last-turn-on-new-output",
      idle: true,
      turns,
      seenSignature: "older",
      signature,
    }),
  ).toBe(true)
})

test("stream anchors map hold placements only", () => {
  expect(streamAnchorFor("start")).toBe("prompt")
  expect(streamAnchorFor("reply-start")).toBe("reply")
  expect(streamAnchorFor("native")).toBeUndefined()
})

test("stream hold targets the prompt once it appears", () => {
  const turns = [turn("u1", "user", "first"), turn("a1", "assistant", "old"), turn("u2", "user", "second")]
  expect(streamHoldTarget(turns, "u2", "prompt")).toBe("u2")
  expect(streamHoldTarget(turns, undefined, "prompt")).toBe("u2")
  expect(streamHoldTarget(turns, "missing", "prompt")).toBeUndefined()
  expect(streamHoldTarget([], "u2", "prompt")).toBeUndefined()
})

test("stream reply hold waits for the first assistant text after the prompt", () => {
  const prompt = turn("u2", "user", "second")
  const prior = [turn("u1", "user", "first"), turn("a1", "assistant", "old reply")]
  expect(streamHoldTarget([...prior, prompt], "u2", "reply")).toBeUndefined()
  expect(streamHoldTarget([...prior, prompt, turn("a2", "assistant", "  ")], "u2", "reply")).toBeUndefined()
  expect(streamHoldTarget([...prior, prompt, turn("a2", "assistant", "new reply")], "u2", "reply")).toBe("a2")
  expect(streamHoldTarget([...prior, prompt, turn("a2", "assistant", "")], undefined, "reply")).toBeUndefined()
})

test("formats debug log sizes", () => {
  expect(formatBytes(0)).toBe("0 B")
  expect(formatBytes(512)).toBe("512 B")
  expect(formatBytes(1536)).toBe("1.5 KB")
  expect(formatBytes(1024 * 1024 - 1)).toBe("1.0 MB")
  expect(formatBytes(2 * 1024 * 1024)).toBe("2.0 MB")
})
