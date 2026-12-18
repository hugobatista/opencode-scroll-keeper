import ui from "@opencode/ui"
import {
  BOTTOM_PLACEMENT_OPTIONS,
  STREAM_PLACEMENT_OPTIONS,
  isBottomPlacement,
  isStreamPlacement,
  type PlacementOption,
  type PluginSettings,
} from "./lib/settings"
import { formatBytes } from "./lib/policy"
import type { DebugInfo } from "./api"

export const ISSUE_STREAM_HOLD = "https://github.com/anomalyco/opencode/issues/64578"
export const ISSUE_LAST_TURN = "https://github.com/anomalyco/opencode/issues/54572"

export type SettingsPageSnapshot = {
  readonly settings: PluginSettings
  readonly loaded: boolean
  readonly error?: string
  readonly version?: string
  readonly debugInfo?: DebugInfo
  readonly debugError?: string
}

export type SettingsPageDeps = {
  readonly i18n: I18nService
  readonly version: () => number
  readonly snapshot: () => SettingsPageSnapshot
  readonly actions: {
    retry(): void
    save(patch: Partial<PluginSettings>): void
    copyPath(): void
    revealPath(): void
    clearLog(): void
    reset(): void
    openIssue(url: string): void
  }
}

function explanationBlock(
  key: string,
  options: readonly PlacementOption<string>[],
  t: (key: string, args?: Record<string, any>) => string,
  hint?: string,
): UiNode {
  const rows: UiNode[] = options.map((option, index) =>
    ui.rich(
      [
        { text: t(option.labelKey), weight: "medium", color: "text-base" },
        { text: " — ", color: "text-weak" },
        { text: t(option.descriptionKey), color: "text-weak" },
      ],
      {
        key: `${key}-help-${index}`,
        size: 13,
        lineHeight: 18,
        color: "text-weak",
        wrap: true,
      },
    ),
  )
  if (hint !== undefined) {
    rows.push(
      ui.text(hint, {
        key: `${key}-hint`,
        size: 12,
        lineHeight: 18,
        color: "text-weaker",
        wrap: true,
        mt: 2,
      }),
    )
  }
  return ui.col({ key: `${key}-help`, w: "full", py: 16, gap: 6 }, rows)
}

function build(view: View, deps: SettingsPageDeps): UiNode {
  const t = (key: string, args?: Record<string, any>) => deps.i18n.T(key, args)
  const state = deps.snapshot()
  const settings = state.settings
  const cards: UiNode[] = []

  if (state.error) {
    cards.push(
      ui.settingsList({ key: "connection", title: t("section.connection") }, [
        ui.settingsRow(
          {
            key: "connection-error",
            id: "scroll-keeper-connection",
            title: t("connection.title"),
            description: state.error,
          },
          ui.button({
            key: "connection-retry",
            text: t("connection.retry"),
            size: "small",
            variant: "neutral",
            onPress: view.Handler(() => deps.actions.retry()),
          }),
        ),
      ]),
    )
  }

  cards.push(
    ui.settingsList({ key: "general", title: t("section.general") }, [
      ui.settingsRow(
        {
          key: "enabled",
          id: "scroll-keeper-enabled",
          title: t("settings.enabled.title"),
          description: t("settings.enabled.description"),
        },
        ui.switch({
          key: "enabled-switch",
          checked: settings.enabled,
          disabled: !state.loaded,
          onChange: view.Handler((event) => {
            deps.actions.save({ enabled: event.checked === true })
          }),
        }),
      ),
    ]),
  )

  if (settings.enabled) {
    cards.push(
      ui.settingsList({ key: "bottom-placement", title: t("settings.bottom.title") }, [
        ui.settingsRow(
          {
            key: "bottom-placement-row",
            id: "scroll-keeper-bottom-placement",
            title: t("settings.bottom.rowTitle"),
            description: t("settings.bottom.description"),
          },
          ui.select({
            key: "bottom-placement-select",
            value: settings.bottomPlacement,
            disabled: !state.loaded,
            options: BOTTOM_PLACEMENT_OPTIONS.map((option) => ({
              value: option.value,
              label: t(option.labelKey),
            })),
            onChange: view.Handler((event) => {
              if (isBottomPlacement(event.value)) {
                deps.actions.save({ bottomPlacement: event.value })
              }
            }),
          }),
        ),
        explanationBlock("bottom-placement", BOTTOM_PLACEMENT_OPTIONS, t),
      ]),
      ui.settingsList({ key: "stream-placement", title: t("settings.stream.title") }, [
        ui.settingsRow(
          {
            key: "stream-placement-row",
            id: "scroll-keeper-stream-placement",
            title: t("settings.stream.rowTitle"),
            description: t("settings.stream.description"),
          },
          ui.select({
            key: "stream-placement-select",
            value: settings.streamPlacement,
            disabled: !state.loaded,
            options: STREAM_PLACEMENT_OPTIONS.map((option) => ({
              value: option.value,
              label: t(option.labelKey),
            })),
            onChange: view.Handler((event) => {
              if (isStreamPlacement(event.value)) {
                deps.actions.save({ streamPlacement: event.value })
              }
            }),
          }),
        ),
        explanationBlock("stream-placement", STREAM_PLACEMENT_OPTIONS, t, t("settings.stream.hint")),
      ]),
    )
  }

  if (settings.enabled) {
    const debugInfo = state.debugInfo
    const debugDescription = debugInfo
      ? `${debugInfo.path} · ${formatBytes(debugInfo.bytes)}`
      : state.debugError
        ? state.debugError
        : t("debug.loading")
    cards.push(
      ui.settingsList({ key: "debug", title: t("section.debug") }, [
        ui.settingsRow(
          {
            key: "debug-logging",
            id: "scroll-keeper-debug",
            title: t("settings.debug.title"),
            description: t("settings.debug.description"),
          },
          ui.switch({
            key: "debug-switch",
            checked: settings.debug,
            disabled: !state.loaded,
            onChange: view.Handler((event) => {
              deps.actions.save({ debug: event.checked === true })
            }),
          }),
        ),
        ui.settingsRow(
          {
            key: "debug-path",
            id: "scroll-keeper-debug-path",
            title: t("debug.file.title"),
            description: debugDescription,
          },
          ui.row({ key: "debug-actions", gap: 6 }, [
            ui.button({
              key: "debug-copy",
              text: t("debug.copy"),
              size: "small",
              variant: "ghost",
              disabled: debugInfo === undefined,
              onPress: view.Handler(() => deps.actions.copyPath()),
            }),
            ui.button({
              key: "debug-reveal",
              text: t("debug.reveal"),
              size: "small",
              variant: "ghost",
              disabled: debugInfo === undefined,
              onPress: view.Handler(() => deps.actions.revealPath()),
            }),
          ]),
        ),
        ui.settingsRow(
          {
            key: "debug-clear",
            id: "scroll-keeper-debug-clear",
            title: t("debug.clear.title"),
            description: t("debug.clear.description"),
          },
          ui.button({
            key: "debug-clear-button",
            text: t("debug.clear.button"),
            size: "small",
            variant: "danger",
            onPress: view.Handler(() => deps.actions.clearLog()),
          }),
        ),
      ]),
    )

    cards.push(
      ui.settingsList({ key: "upstream", title: t("section.upstream") }, [
        ui.settingsRow(
          {
            key: "issue-stream",
            id: "scroll-keeper-issue-stream",
            title: t("upstream.stream.title"),
            description: t("upstream.stream.description"),
          },
          ui.button({
            key: "issue-stream-open",
            text: t("upstream.open"),
            size: "small",
            variant: "neutral",
            onPress: view.Handler(() => deps.actions.openIssue(ISSUE_STREAM_HOLD)),
          }),
        ),
        ui.settingsRow(
          {
            key: "issue-last-turn",
            id: "scroll-keeper-issue-last-turn",
            title: t("upstream.lastTurn.title"),
            description: t("upstream.lastTurn.description"),
          },
          ui.button({
            key: "issue-last-turn-open",
            text: t("upstream.open"),
            size: "small",
            variant: "neutral",
            onPress: view.Handler(() => deps.actions.openIssue(ISSUE_LAST_TURN)),
          }),
        ),
      ]),
    )

    cards.push(
      ui.settingsList({ key: "reset", title: t("section.reset") }, [
        ui.settingsRow(
          {
            key: "reset-settings",
            id: "scroll-keeper-reset",
            title: t("reset.title"),
            description: t("reset.description"),
          },
          ui.button({
            key: "reset-button",
            text: t("reset.button"),
            size: "small",
            variant: "danger",
            disabled: !state.loaded,
            onPress: view.Handler(() => deps.actions.reset()),
          }),
        ),
      ]),
    )
  }

  cards.push(
    ui.settingsList({ key: "about", title: t("section.about") }, [
      ui.settingsRow(
        {
          key: "version",
          id: "scroll-keeper-version",
          title: t("about.version.title"),
          description: t("about.version.description"),
        },
        ui.text(state.version ? `v${state.version}` : t("about.version.unavailable"), {
          key: "version-text",
          size: 13,
          color: "text-weak",
        }),
      ),
    ]),
  )

  return ui.col({ key: "scroll-keeper-settings", w: "full", gap: 20 }, cards)
}

export function renderSettingsPage(view: View, deps: SettingsPageDeps): UiNode | null {
  const locale = deps.i18n.Locale().id
  return view.Memo("scroll-keeper-settings", `${deps.version()}:${locale}:${view.dark}`, () =>
    build(view, deps),
  )
}
