import { Schema } from "effect"
import type { Saved } from "./anchor"

export const SavedSchema = Schema.Struct({
  top: Schema.Finite,
  max: Schema.Finite,
  atBottom: Schema.Boolean,
  rowKey: Schema.optional(Schema.String),
  delta: Schema.optional(Schema.Finite),
  lastRowKey: Schema.optional(Schema.String),
  savedAt: Schema.Finite,
})

export const ScrollMemorySchema = Schema.Struct({
  entries: Schema.Record(Schema.String, SavedSchema),
})

export type ScrollMemory = Schema.Schema.Type<typeof ScrollMemorySchema>

/** The store's entries are structurally the keeper's saved entries. */
export type ScrollEntries = Record<string, Saved>
