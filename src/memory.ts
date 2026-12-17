import { Schema } from "effect"

export const SavedSchema = Schema.Struct({
  top: Schema.Finite,
  max: Schema.Finite,
  atBottom: Schema.Boolean,
  rowKey: Schema.optional(Schema.String),
  delta: Schema.optional(Schema.Finite),
  lastRowKey: Schema.optional(Schema.String),
  contentHeight: Schema.optional(Schema.Finite),
  savedAt: Schema.Finite,
})

export const ScrollMemorySchema = Schema.Struct({
  entries: Schema.Record(Schema.String, SavedSchema),
})

export type ScrollMemory = Schema.Schema.Type<typeof ScrollMemorySchema>
