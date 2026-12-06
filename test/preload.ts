import { mock } from "bun:test"
import * as clientSolid from "solid-js/dist/solid.js"
import * as jsx from "solid-js/h/jsx-runtime"

/**
 * Test-only preload.
 *
 * Bun resolves the bare `solid-js` specifier to `dist/server.js`, where signals
 * do not track and render effects run once. The host resolves the client build,
 * so every module loaded by the tests must share that one instance.
 *
 * Bun's test JSX transform asks for `jsxDEV`, which the Solid browser build does
 * not export. The hyperscript runtime provides it; the tests do not render JSX,
 * they only need the module to evaluate.
 */
mock.module("solid-js", () => ({ ...clientSolid, ...jsx }))
mock.module("solid-js/dist/solid.js", () => ({ ...clientSolid, ...jsx }))
mock.module("solid-js/jsx-dev-runtime", () => jsx)
