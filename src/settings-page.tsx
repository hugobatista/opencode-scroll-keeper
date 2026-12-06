import { Show, type Accessor } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { PluginSettings } from "./settings"

const ISSUE = "https://github.com/anomalyco/opencode/issues/55699"

export type PluginSettingsPageProps = {
  readonly settings: Accessor<PluginSettings>
  readonly error: Accessor<string | undefined>
  readonly save: (next: PluginSettings) => void
  readonly reset: () => void
  readonly refresh: () => void
}

export function PluginSettingsPage(props: PluginSettingsPageProps) {
  const plugin = usePlugin()
  const ui = plugin.ui

  return (
    <ui.SettingsLayout
      title="Scroll Keeper"
      description="Keep the Desktop timeline position when you switch sessions. The TUI and Desktop edit the same settings; the scroll keeper runs in the Desktop window."
    >
      <Show when={props.error()}>
        {(message) => (
          <ui.SettingsSection title="Connection">
            <ui.SettingsRow title="Shared settings unavailable" description={message()}>
              <ui.Button size="small" onClick={props.refresh}>
                Retry
              </ui.Button>
            </ui.SettingsRow>
          </ui.SettingsSection>
        )}
      </Show>

      <ui.SettingsSection title="General">
        <ui.SettingsRow
          id="scroll-keeper-enabled"
          title="Enabled"
          description="Restore the previous timeline position when returning to a session."
        >
          <ui.Switch
            label="Enabled"
            hideLabel
            checked={props.settings().enabled}
            onChange={(enabled) => props.save({ ...props.settings(), enabled })}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          id="scroll-keeper-debug"
          title="Debug logging"
          description="Write [scroll-keeper] lines to the Desktop renderer log."
        >
          <ui.Switch
            label="Debug logging"
            hideLabel
            checked={props.settings().debug}
            onChange={(debug) => props.save({ ...props.settings(), debug })}
          />
        </ui.SettingsRow>
      </ui.SettingsSection>

      <ui.SettingsSection title="Upstream issue">
        <ui.SettingsRow
          id="scroll-keeper-issue"
          title="OpenCode #55699"
          description="Desktop: session scroll position is lost when switching sessions and back."
        >
          <ui.Button size="small" onClick={() => plugin.system.openExternal(ISSUE)}>
            Open issue
          </ui.Button>
        </ui.SettingsRow>
      </ui.SettingsSection>

      <ui.SettingsSection title="Reset">
        <ui.SettingsRow id="scroll-keeper-reset" title="Reset to defaults" description="Remove the stored settings.">
          <ui.Button size="small" onClick={props.reset}>
            Reset
          </ui.Button>
        </ui.SettingsRow>
      </ui.SettingsSection>
    </ui.SettingsLayout>
  )
}
