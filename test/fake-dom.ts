/**
 * Minimal DOM used by the keeper placement tests.
 *
 * The keeper is a DOM shim over the Desktop timeline, so its frame loop is
 * tested through the same private hooks the app exposes. Only the selectors,
 * events and layout reads the keeper uses are implemented here.
 */

type Listener = (event: FakeEvent) => void

export type FakeEvent = {
  readonly type: string
  readonly deltaY?: number
  readonly isTrusted?: boolean
  readonly bubbles?: boolean
  readonly cancelable?: boolean
}

export type Rect = {
  readonly top: number
  readonly left: number
  readonly right: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

const emptyRect = (top: number, height: number): Rect => ({
  top,
  left: 0,
  right: 0,
  bottom: top + height,
  width: 0,
  height,
})

function attrValue(el: FakeElement, name: string): string | undefined {
  if (name === "id") return el.id || undefined
  if (name === "class") return el.className || undefined
  if (name.startsWith("data-")) {
    const key = name
      .slice(5)
      .replace(/-([a-z])/g, (_, char: string) => char.toUpperCase())
    return el.dataset[key]
  }
  return undefined
}

function matchesCompound(el: FakeElement, compound: string): boolean {
  let rest = compound.trim()
  if (!rest) return false

  const tag = /^[a-zA-Z][\w-]*/.exec(rest)
  if (tag) {
    if (el.tagName.toUpperCase() !== tag[0].toUpperCase()) return false
    rest = rest.slice(tag[0].length)
  }

  while (rest.length > 0) {
    if (rest.startsWith(".")) {
      const match = /^\.([\w-]+)/.exec(rest)
      if (!match) return false
      const classes = el.className.split(/\s+/).filter(Boolean)
      if (!classes.includes(match[1] ?? "")) return false
      rest = rest.slice(match[0].length)
      continue
    }
    if (rest.startsWith("#")) {
      const match = /^#([\w-]+)/.exec(rest)
      if (!match) return false
      if (el.id !== match[1]) return false
      rest = rest.slice(match[0].length)
      continue
    }
    if (rest.startsWith("[")) {
      const end = rest.indexOf("]")
      if (end < 0) return false
      const body = rest.slice(1, end).trim()
      const equal = body.indexOf("=")
      if (equal < 0) {
        if (attrValue(el, body) === undefined) return false
      } else {
        const name = body.slice(0, equal).trim()
        let expected = body.slice(equal + 1).trim()
        if (
          (expected.startsWith('"') && expected.endsWith('"')) ||
          (expected.startsWith("'") && expected.endsWith("'"))
        ) {
          expected = expected.slice(1, -1)
        }
        expected = expected.replace(/\\(.)/g, "$1")
        if (attrValue(el, name) !== expected) return false
      }
      rest = rest.slice(end + 1)
      continue
    }
    return false
  }

  return true
}

function matches(el: FakeElement, selector: string): boolean {
  const parts = selector.split(",").map((part) => part.trim()).filter(Boolean)
  return parts.some((part) => matchesCompound(el, part))
}

export class FakeElement {
  readonly tagName: string
  parentElement: FakeElement | null = null
  readonly children: FakeElement[] = []
  readonly dataset: Record<string, string | undefined> = {}
  readonly style: Record<string, string> = {}
  id = ""
  className = ""
  connected = false
  protected listeners = new Map<string, Set<Listener>>()
  private layout: (() => Rect) | undefined
  private height = 0

  constructor(tagName = "div") {
    this.tagName = tagName
  }

  setRect(layout: () => Rect): void {
    this.layout = layout
  }

  setHeight(height: number): void {
    this.height = height
  }

  get offsetHeight(): number {
    return (this.layout?.().height ?? this.height) | 0
  }

  get clientHeight(): number {
    return this.getBoundingClientRect().height
  }

  get scrollHeight(): number {
    return this.height
  }

  get scrollTop(): number {
    return 0
  }

  set scrollTop(_value: number) {
    // Scrolling is implemented by the timeline viewport subclass.
  }

  appendChild(child: FakeElement): FakeElement {
    child.remove()
    child.parentElement = this
    this.children.push(child)
    return child
  }

  remove(): void {
    const parent = this.parentElement
    if (!parent) return
    const index = parent.children.indexOf(this)
    if (index >= 0) parent.children.splice(index, 1)
    this.parentElement = null
  }

  get isConnected(): boolean {
    let current: FakeElement | null = this
    while (current) {
      if (current.connected) return true
      current = current.parentElement
    }
    return false
  }

  getClientRects(): Rect[] {
    return this.isConnected && this.clientHeight > 0 ? [this.getBoundingClientRect()] : []
  }

  getBoundingClientRect(): Rect {
    if (this.layout) return this.layout()
    return emptyRect(0, this.height)
  }

  contains(node: FakeElement | null | undefined): boolean {
    let current = node ?? null
    while (current) {
      if (current === this) return true
      current = current.parentElement
    }
    return false
  }

  matches(selector: string): boolean {
    return matches(this, selector)
  }

  closest(selector: string): FakeElement | null {
    let current: FakeElement | null = this
    while (current) {
      if (current.matches(selector)) return current
      current = current.parentElement
    }
    return null
  }

  querySelectorAll(selector: string): FakeElement[] {
    const found: FakeElement[] = []
    const walk = (node: FakeElement) => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child)
        walk(child)
      }
    }
    walk(this)
    return found
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  addEventListener(type: string, listener: (event: FakeEvent) => void): void {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(listener)
  }

  removeEventListener(type: string, listener: (event: FakeEvent) => void): void {
    this.listeners.get(type)?.delete(listener)
  }

  dispatchEvent(event: FakeEvent): boolean {
    this.handleEvent(event)
    return true
  }

  setEventHandler(handler: ((event: FakeEvent) => void) | undefined): void {
    this.eventHandler = handler
  }

  private eventHandler: ((event: FakeEvent) => void) | undefined

  protected handleEvent(event: FakeEvent): void {
    this.eventHandler?.(event)
    for (const listener of this.listeners.get(event.type) ?? []) listener(event)
  }
}

export class FakeDocument {
  root: FakeElement | undefined

  querySelectorAll(selector: string): FakeElement[] {
    const root = this.root
    if (!root) return []
    const found: FakeElement[] = []
    if (root.matches(selector)) found.push(root)
    found.push(...root.querySelectorAll(selector))
    return found
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  getElementById(id: string): FakeElement | null {
    const root = this.root
    if (!root) return null
    if (root.id === id) return root
    const stack = [...root.children]
    while (stack.length > 0) {
      const node = stack.pop()
      if (!node) continue
      if (node.id === id) return node
      stack.push(...node.children)
    }
    return null
  }
}

export class FakeWheelEvent implements FakeEvent {
  readonly type = "wheel"
  readonly deltaY: number
  readonly isTrusted = false
  readonly bubbles: boolean
  readonly cancelable: boolean

  constructor(_type: string, init: { readonly deltaY?: number; readonly bubbles?: boolean; readonly cancelable?: boolean } = {}) {
    this.deltaY = init.deltaY ?? 0
    this.bubbles = init.bubbles ?? false
    this.cancelable = init.cancelable ?? false
  }
}

export class FakePopStateEvent implements FakeEvent {
  readonly type = "popstate"
  readonly isTrusted = false
}

export function installDom(document: FakeDocument): () => void {
  const target = globalThis as unknown as Record<string, unknown>
  const previous = new Map<string, unknown>()
  const remember = (key: string) => {
    if (!previous.has(key)) previous.set(key, target[key])
  }

  const location = { pathname: "/", search: "", hash: "" }
  const window = {
    location,
    history: {
      state: null,
      replaceState: (_state: unknown, _title: string, url: string) => {
        const hash = url.indexOf("#")
        location.hash = hash >= 0 ? url.slice(hash) : ""
      },
    },
    dispatchEvent: () => true,
  }

  for (const [key, value] of [
    ["document", document],
    ["window", window],
    ["CSS", { escape: (value: string) => value }],
    ["WheelEvent", FakeWheelEvent],
    ["PopStateEvent", FakePopStateEvent],
  ] as const) {
    remember(key)
    target[key] = value
  }

  return () => {
    for (const [key, value] of previous) target[key] = value
  }
}
