import type { BottomPlacement, StreamPlacement } from "./settings"

/** The subset of a Timeline turn used by the placement policies. */
export type TurnInfo = {
  readonly id: string
  readonly messageId: string
  readonly role: "user" | "assistant"
  readonly text: string
  readonly timestamp: number
  readonly steps: number
  readonly completed: boolean
}

export type LastTurnTarget = {
  readonly messageId: string
  readonly role: "assistant" | "user"
}

function hasText(turn: TurnInfo): boolean {
  return turn.text.trim().length > 0
}

/**
 * The start of the last turn: the first assistant text after the last user
 * prompt, falling back to the last prompt before that text exists. A session
 * with no user prompt uses its last assistant text, or its last turn.
 */
export function lastTurnTarget(turns: readonly TurnInfo[]): LastTurnTarget | undefined {
  if (turns.length === 0) return undefined

  let lastUser = -1
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    if (turns[index]?.role === "user") {
      lastUser = index
      break
    }
  }

  if (lastUser >= 0) {
    for (let index = lastUser + 1; index < turns.length; index += 1) {
      const turn = turns[index]
      if (turn?.role === "assistant" && hasText(turn)) {
        return { messageId: turn.messageId, role: "assistant" }
      }
    }
    const prompt = turns[lastUser]
    return prompt ? { messageId: prompt.messageId, role: "user" } : undefined
  }

  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index]
    if (turn?.role === "assistant" && hasText(turn)) {
      return { messageId: turn.messageId, role: "assistant" }
    }
  }
  const last = turns[turns.length - 1]
  return last ? { messageId: last.messageId, role: last.role } : undefined
}

function hashText(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16)
}

/**
 * A small stable signature of the visible transcript. It changes when a turn
 * is added or an assistant reply grows, without storing the reply text.
 */
export function turnSignature(turns: readonly TurnInfo[]): string {
  const last = turns[turns.length - 1]
  if (!last) return ""
  const lastUser = [...turns].reverse().find((turn) => turn.role === "user")
  const replies = turns.filter((turn) => turn.role === "assistant")
  const lastReply = replies[replies.length - 1]
  const text = lastReply?.text ?? ""
  return [
    turns.length,
    lastUser?.id ?? "",
    lastUser?.messageId ?? "",
    last.role,
    last.id,
    last.messageId,
    last.completed ? "1" : "0",
    last.steps,
    text.length,
    hashText(text),
  ].join("|")
}

export function shouldPlaceLastTurn(input: {
  readonly placement: BottomPlacement
  readonly idle: boolean
  readonly turns: readonly TurnInfo[]
  readonly seenSignature: string | undefined
  readonly signature: string
}): boolean {
  if (input.placement === "native") return false
  if (!input.idle) return false
  if (input.turns.length === 0) return false
  if (input.placement === "last-turn") return true
  // last-turn-on-new-output: place on the first open (no record) or when the
  // transcript changed since the last time the reader saw this session.
  if (!input.seenSignature) return true
  return input.seenSignature !== input.signature
}

export type StreamAnchor = "prompt" | "reply"

export function streamAnchorFor(placement: StreamPlacement): StreamAnchor | undefined {
  if (placement === "start") return "prompt"
  if (placement === "reply-start") return "reply"
  return undefined
}

function promptIndex(turns: readonly TurnInfo[], promptId: string | undefined): number {
  if (promptId) {
    for (let index = turns.length - 1; index >= 0; index -= 1) {
      const turn = turns[index]
      if (turn?.role === "user" && turn.messageId === promptId) return index
    }
    return -1
  }
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    if (turns[index]?.role === "user") return index
  }
  return -1
}

/**
 * The message to hold for a running stream. `prompt` waits for the prompt to
 * appear (matching `promptId` when one is known); `reply` waits for the first
 * assistant text after that prompt. Undefined means keep following the end.
 */
export function streamHoldTarget(
  turns: readonly TurnInfo[],
  promptId: string | undefined,
  anchor: StreamAnchor,
): string | undefined {
  const index = promptIndex(turns, promptId)
  if (index < 0) return undefined
  const prompt = turns[index]
  if (!prompt) return undefined
  if (anchor === "prompt") return prompt.messageId
  for (let cursor = index + 1; cursor < turns.length; cursor += 1) {
    const turn = turns[cursor]
    if (turn?.role === "assistant" && hasText(turn)) return turn.messageId
  }
  return undefined
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kilobytes = bytes / 1024
  if (Math.round(kilobytes * 10) / 10 < 1024) return `${kilobytes.toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
