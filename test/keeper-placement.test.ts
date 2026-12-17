import { afterEach, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import type { Saved } from "../src/anchor"
import type { DebugClient } from "../src/debug-client"
import { createScrollKeeper, type ScrollKeeper } from "../src/keeper"
import type { BottomPlacement, StreamPlacement } from "../src/settings"
import { FakeDocument, FakeElement, installDom, type Rect } from "./fake-dom"

type LogEntry = { readonly event: string; readonly data?: Record<string, unknown> }

type ViewportModel = {
  height: number
  viewportHeight: number
  scrollTop: number
  follow: boolean
}

class FakeViewport extends FakeElement {
  readonly model: ViewportModel

  constructor(model: ViewportModel) {
    super("div")
    this.model = model
    this.dataset.slot = "session-timeline-scroll"
    this.className = "scroll-view__viewport"
    this.connected = true
    this.setEventHandler((event) => {
      if (event.type !== "wheel") return
      const delta = event.deltaY ?? 0
      if (delta > 0) this.model.follow = true
      else if (delta < 0) this.model.follow = false
    })
  }

  override get clientHeight(): number {
    return this.model.viewportHeight
  }

  override get scrollHeight(): number {
    return this.model.height
  }

  override get scrollTop(): number {
    return this.model.scrollTop
  }

  override set scrollTop(value: number) {
    const max = Math.max(0, this.model.height - this.model.viewportHeight)
    this.model.scrollTop = Math.min(max, Math.max(0, value))
  }

  override getBoundingClientRect(): Rect {
    const height = this.model.viewportHeight
    return { top: 0, left: 0, right: 800, bottom: height, width: 800, height }
  }

  override getClientRects(): Rect[] {
    return this.clientHeight > 0 ? [this.getBoundingClientRect()] : []
  }
}

type RowSpec = {
  readonly key: string
  readonly top: number
  readonly height?: number
  readonly index?: number
  readonly promptId?: string
  readonly prompt?: boolean
  readonly assistantText?: boolean
}

class Timeline {
  readonly document = new FakeDocument()
  readonly content = new FakeElement("div")
  readonly model: ViewportModel = { height: 1000, viewportHeight: 100, scrollTop: 0, follow: true }
  readonly viewport: FakeViewport

  constructor() {
    this.viewport = new FakeViewport(this.model)
    this.document.root = this.viewport
    this.content.dataset.timelineVirtualContent = ""
    this.viewport.appendChild(this.content)
    this.setHeight(this.model.height)
  }

  setViewportHeight(height: number): void {
    ;(this.model as { viewportHeight: number }).viewportHeight = height
    if (this.model.follow) this.scrollToEnd()
  }

  setHeight(height: number): void {
    ;(this.model as { height: number }).height = height
    this.content.setHeight(height)
    if (this.model.follow) this.scrollToEnd()
  }

  scrollToEnd(): void {
    this.viewport.scrollTop = this.model.height - this.model.viewportHeight
  }

  setScrollTop(top: number): void {
    this.viewport.scrollTop = top
  }

  private rowNodes: FakeElement[] = []

  mountRows(specs: readonly RowSpec[]): void {
    for (const node of this.rowNodes) node.remove()
    this.rowNodes = []
    for (const spec of specs) {
      const row = new FakeElement("div")
      row.dataset.timelineKey = spec.key
      if (spec.index !== undefined) row.dataset.index = String(spec.index)
      if (spec.promptId) row.dataset.messageId = spec.key.startsWith("user-message:") ? spec.promptId : undefined
      const height = spec.height ?? 40
      const rect = (): Rect => {
        const top = spec.top - this.model.scrollTop
        return { top, left: 0, right: 800, bottom: top + height, width: 800, height }
      }
      row.setRect(rect)
      if (spec.prompt && spec.promptId) row.id = `message-${spec.promptId}`
      if (spec.assistantText) {
        const frame = new FakeElement("div")
        frame.dataset.messageId = spec.promptId
        frame.dataset.timelineRow = "AssistantPart"
        frame.setRect(rect)
        row.appendChild(frame)
      }
      this.viewport.appendChild(row)
      this.rowNodes.push(row)
    }
  }
}

class Harness {
  readonly timeline = new Timeline()
  readonly logs: LogEntry[] = []
  readonly memory: { entries: Record<string, Saved> }
  readonly session = {
    key: "sidecar\nses_target",
    visit: {} as object,
    idle: true,
    lastUserMessageID: "p1" as string | undefined,
    hasReplyText: true,
  }
  private disposeRoot: (() => void) | undefined
  private restoreDom: (() => void) | undefined
  private frames = new Map<number, (time: number) => void>()
  private nextFrame = 0
  private restoreRaf: (() => void) | undefined
  readonly keeper: ScrollKeeper

  constructor(options: {
    readonly saved?: Record<string, Saved>
    readonly placement?: BottomPlacement
    readonly stream?: StreamPlacement
    readonly idle?: boolean
    readonly hasReplyText?: boolean
    readonly lastUserMessageID?: string
  } = {}) {
    this.memory = { entries: { ...(options.saved ?? {}) } }
    this.session.idle = options.idle ?? true
    this.session.hasReplyText = options.hasReplyText ?? true
    this.session.lastUserMessageID = options.lastUserMessageID ?? "p1"

    this.restoreDom = installDom(this.timeline.document)
    const target = globalThis as unknown as Record<string, unknown>
    const previousRaf = target.requestAnimationFrame
    const previousCancel = target.cancelAnimationFrame
    target.requestAnimationFrame = (callback: (time: number) => void) => {
      const id = ++this.nextFrame
      this.frames.set(id, callback)
      return id
    }
    target.cancelAnimationFrame = (id: number) => {
      this.frames.delete(id)
    }
    this.restoreRaf = () => {
      target.requestAnimationFrame = previousRaf
      target.cancelAnimationFrame = previousCancel
    }

    const logger: DebugClient = {
      debug: (_enabled, message, details) => {
        this.logs.push({ event: message, data: details })
      },
      warn: (message, details) => {
        this.logs.push({ event: `warn:${message}`, data: details })
      },
      error: (message, cause) => {
        this.logs.push({ event: `error:${message}`, data: { cause } })
      },
      info: async () => undefined,
      clear: async () => {},
    }

    const placement = options.placement ?? "last-turn-on-new-output"
    const stream = options.stream ?? "keep"
    const saved = this.memory

    this.keeper = createRoot((dispose) => {
      this.disposeRoot = dispose
      return createScrollKeeper({
        enabled: () => true,
        debug: () => true,
        bottomPlacement: () => placement,
        streamPlacement: () => stream,
        restoreOnReopen: () => true,
        persistAcrossReload: () => false,
        pruneRetention: () => "never",
        session: () => this.session,
        memory: {
          read: () => saved.entries,
          write: (entries) => {
            saved.entries = entries
          },
        },
        logger,
      })
    })
  }

  get viewport(): FakeViewport {
    return this.timeline.viewport
  }

  frame(): number {
    const callbacks = [...this.frames.entries()]
    this.frames.clear()
    for (const [, callback] of callbacks) callback(performance.now())
    return callbacks.length
  }

  drive(frames: number, before?: (index: number) => void): void {
    for (let index = 0; index < frames; index += 1) {
      before?.(index)
      if (this.frames.size === 0) return
      this.frame()
    }
  }

  pendingFrames(): number {
    return this.frames.size
  }

  events(event: string): LogEntry[] {
    return this.logs.filter((entry) => entry.event === event)
  }

  dispose(): void {
    this.disposeRoot?.()
    this.disposeRoot = undefined
    this.restoreDom?.()
    this.restoreDom = undefined
    this.restoreRaf?.()
    this.restoreRaf = undefined
  }
}

const harnesses: Harness[] = []

function createHarness(options?: ConstructorParameters<typeof Harness>[0]): Harness {
  const harness = new Harness(options)
  harnesses.push(harness)
  return harness
}

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.dispose()
})

const KEY = "sidecar\nses_target"
const PROMPT_ROW = "user-message:p1"
const REPLY_ROW = "assistant-part:part:part:msg-1:msg-1:text:0"
const LAST_ROW = "assistant-part:part:part:msg-last:msg-last:text:0"

const promptRow = (top: number): RowSpec => ({
  key: PROMPT_ROW,
  top,
  height: 30,
  index: 1,
  promptId: "p1",
  prompt: true,
})

const replyRow = (top: number, index = 5): RowSpec => ({
  key: REPLY_ROW,
  top,
  height: 40,
  index,
  promptId: "p1",
  assistantText: true,
})

const lastRow = (top: number): RowSpec => ({
  key: LAST_ROW,
  top,
  height: 40,
  index: 9,
  promptId: "p1",
  assistantText: true,
})

test("places at the first reply text row after walking down from the prompt", () => {
  const harness = createHarness({ placement: "last-turn" })
  const timeline = harness.timeline
  timeline.mountRows([promptRow(1000), replyRow(1200), lastRow(5000)])
  timeline.setHeight(6000)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(16)

  expect(harness.events("placement search")).toHaveLength(1)
  expect(harness.events("restore finished").at(-1)?.data?.reason).toBe("stable")
  expect(timeline.model.scrollTop).toBe(1200)
  expect(timeline.model.follow).toBe(false)
  expect(harness.events("remember").at(-1)?.data?.row).toBe(REPLY_ROW)
})

test("last-turn also places without new output", () => {
  const harness = createHarness({
    placement: "last-turn",
    saved: {
      [KEY]: {
        top: 7900,
        max: 7900,
        atBottom: true,
        rowKey: "assistant-part:part:part:msg-old:msg-old:text:0",
        delta: 0,
        lastRowKey: "assistant-part:part:part:msg-old:msg-old:text:0",
        contentHeight: 8000,
        savedAt: 1,
      },
    },
  })
  const timeline = harness.timeline
  timeline.mountRows([promptRow(1000), replyRow(1200), lastRow(5000)])
  timeline.setHeight(8000)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(18)

  expect(harness.events("placement check")).toHaveLength(0)
  expect(harness.events("restore finished").at(-1)?.data?.reason).toBe("stable")
  expect(timeline.model.scrollTop).toBe(1200)
})

test("last-turn falls back to the prompt when the turn has no reply text", () => {
  const harness = createHarness({
    placement: "last-turn",
    hasReplyText: false,
  })
  const timeline = harness.timeline
  timeline.mountRows([promptRow(300)])
  timeline.setHeight(500)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(16)

  expect(harness.events("placement search")).toHaveLength(0)
  expect(harness.events("restore finished").at(-1)?.data?.reason).toBe("stable")
  expect(timeline.model.scrollTop).toBe(300)
  expect(harness.events("remember").at(-1)?.data?.row).toBe(PROMPT_ROW)
})

test("last-turn on new output detects output that grew within the same row", () => {
  const savedRow = "assistant-part:part:part:msg-1:msg-1:text:0"
  const harness = createHarness({
    placement: "last-turn-on-new-output",
    saved: {
      [KEY]: {
        top: 3900,
        max: 3900,
        atBottom: true,
        rowKey: savedRow,
        delta: 0,
        lastRowKey: savedRow,
        contentHeight: 4000,
        savedAt: 1,
      },
    },
  })
  const timeline = harness.timeline
  timeline.mountRows([promptRow(2000), replyRow(3500)])
  timeline.setViewportHeight(500)
  timeline.setHeight(4300)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(45)

  expect(harness.events("placement check")).toHaveLength(1)
  expect(harness.events("placement check")[0]?.data?.newOutput).toBe(true)
  expect(timeline.model.scrollTop).toBe(3500)
  expect(harness.events("remember").at(-1)?.data?.row).toBe(REPLY_ROW)
  expect(harness.events("remember").at(-1)?.data?.atBottom).toBe(false)
})

test("reveals an unmounted prompt and walks the viewport to it", () => {
  const harness = createHarness({
    placement: "last-turn",
    hasReplyText: false,
  })
  const timeline = harness.timeline
  timeline.mountRows([lastRow(4900)])
  timeline.setHeight(5000)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(45, (index) => {
    if (index >= 12 && timeline.model.scrollTop <= 3000) {
      timeline.mountRows([promptRow(2500)])
    }
  })

  expect(harness.events("placement reveal")).toHaveLength(1)
  expect(harness.events("restore finished").at(-1)?.data?.reason).toBe("stable")
  expect(timeline.model.scrollTop).toBe(2500)
  expect(harness.events("remember").at(-1)?.data?.row).toBe(PROMPT_ROW)
})

test("recovers from a recycled reply row instead of staying at the bottom", () => {
  const harness = createHarness({
    placement: "last-turn-on-new-output",
    saved: {
      [KEY]: {
        top: 3900,
        max: 3900,
        atBottom: true,
        rowKey: PROMPT_ROW,
        delta: 0,
        lastRowKey: PROMPT_ROW,
        contentHeight: 4000,
        savedAt: 1,
      },
    },
  })
  const timeline = harness.timeline

  timeline.mountRows([promptRow(4200), replyRow(4300), lastRow(8000)])
  timeline.setHeight(4335)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(24, (index) => {
    if (index === 3) {
      // The app finishes measuring the reply and follows to the new end; the
      // virtualizer recycles the first reply row because it is far above.
      timeline.setHeight(8498)
      timeline.model.follow = true
      timeline.scrollToEnd()
      timeline.mountRows([promptRow(4200), lastRow(8300)])
      return
    }
    if (index >= 4) {
      const atEnd = timeline.model.scrollTop > 5000
      timeline.mountRows(
        atEnd ? [promptRow(4200), lastRow(8300)] : [promptRow(4200), replyRow(4300), lastRow(8300)],
      )
    }
  })

  expect(harness.events("placement check")).toHaveLength(1)
  expect(harness.events("placement check")[0]?.data?.newOutput).toBe(true)
  expect(harness.events("placement reply lost")).toHaveLength(1)
  expect(harness.events("restore finished").at(-1)?.data?.reason).toBe("stable")
  expect(harness.events("restore finished").at(-1)?.data?.top).toBe(4300)
  expect(timeline.model.scrollTop).toBe(4300)
  expect(timeline.model.follow).toBe(false)
  expect(harness.events("remember").at(-1)?.data).toMatchObject({
    top: 4300,
    max: 8398,
    atBottom: false,
    row: REPLY_ROW,
  })
})

test("reveals the prompt again when a recycled reply row is lost at the end", () => {
  const harness = createHarness({
    placement: "last-turn-on-new-output",
    saved: {
      [KEY]: {
        top: 3900,
        max: 3900,
        atBottom: true,
        rowKey: PROMPT_ROW,
        delta: 0,
        lastRowKey: PROMPT_ROW,
        contentHeight: 4000,
        savedAt: 1,
      },
    },
  })
  const timeline = harness.timeline
  timeline.mountRows([promptRow(4200), replyRow(4300), lastRow(8000)])
  timeline.setHeight(4335)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(90, (index) => {
    if (index === 3) {
      timeline.setHeight(8498)
      timeline.model.follow = true
      timeline.scrollToEnd()
      timeline.mountRows([lastRow(8300)])
      return
    }
    if (index >= 4 && timeline.model.scrollTop <= 5000) {
      timeline.mountRows([promptRow(4200), replyRow(4300), lastRow(8300)])
    }
  })

  expect(harness.events("placement reply lost")).toHaveLength(1)
  expect(harness.events("placement reveal")).toHaveLength(1)
  expect(harness.events("placement search")).toHaveLength(1)
  expect(harness.events("restore finished").at(-1)?.data?.reason).toBe("stable")
  expect(timeline.model.scrollTop).toBe(4300)
})

test("does not pick a later reply row when the prompt is far above the end", () => {
  const harness = createHarness({
    placement: "last-turn-on-new-output",
    saved: {
      [KEY]: {
        top: 7900,
        max: 7900,
        atBottom: true,
        rowKey: "assistant-part:part:part:msg-old:msg-old:text:0",
        delta: 0,
        lastRowKey: "assistant-part:part:part:msg-old:msg-old:text:0",
        contentHeight: 8000,
        savedAt: 1,
      },
    },
  })
  const timeline = harness.timeline
  timeline.mountRows([promptRow(4200), lastRow(8300)])
  timeline.setHeight(8498)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(28, (index) => {
    if (index >= 2) {
      const atEnd = timeline.model.scrollTop > 5000
      timeline.mountRows(
        atEnd ? [promptRow(4200), lastRow(8300)] : [promptRow(4200), replyRow(4300), lastRow(8300)],
      )
    }
  })

  expect(harness.events("restore finished").at(-1)?.data?.reason).toBe("stable")
  expect(timeline.model.scrollTop).toBe(4300)
  expect(harness.events("remember").at(-1)?.data?.row).toBe(REPLY_ROW)
})

test("stays at the end when there is no new output despite a larger scroll range", () => {
  const savedRow = "assistant-part:part:part:msg-last:msg-last:text:0"
  const harness = createHarness({
    placement: "last-turn-on-new-output",
    saved: {
      [KEY]: {
        top: 3900,
        max: 3900,
        atBottom: true,
        rowKey: savedRow,
        delta: 0,
        lastRowKey: savedRow,
        contentHeight: 4000,
        savedAt: 1,
      },
    },
  })
  const timeline = harness.timeline
  timeline.mountRows([promptRow(2000), lastRow(3900)])
  timeline.setViewportHeight(20)
  timeline.setHeight(4000)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(8)

  expect(harness.events("placement check")).toHaveLength(1)
  expect(harness.events("placement check")[0]?.data?.newOutput).toBe(false)
  expect(harness.events("placement skipped")).toHaveLength(1)
  expect(harness.events("restore finished").at(-1)?.data?.reason).toBe("no new output")
  expect(timeline.model.scrollTop).toBe(timeline.model.height - timeline.model.viewportHeight)
})

test("a short reply still settles at the end", () => {
  const harness = createHarness({ placement: "last-turn" })
  const timeline = harness.timeline
  timeline.mountRows([promptRow(850), replyRow(920)])
  timeline.setHeight(1000)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(70)

  expect(harness.events("restore finished").at(-1)?.data?.reason).toBe("short reply")
  expect(timeline.model.scrollTop).toBe(900)
  expect(harness.events("remember").at(-1)?.data?.atBottom).toBe(true)
})

test("a reply text row that never mounts settles at the end", () => {
  const harness = createHarness({ placement: "last-turn", hasReplyText: true })
  const timeline = harness.timeline
  timeline.mountRows([promptRow(0)])
  timeline.setHeight(500)
  timeline.model.follow = true
  timeline.scrollToEnd()

  harness.drive(30)

  expect(harness.events("restore finished").at(-1)?.data?.reason).toBe("no reply text")
  expect(timeline.model.scrollTop).toBe(400)
  expect(harness.events("remember").at(-1)?.data?.atBottom).toBe(true)
})
