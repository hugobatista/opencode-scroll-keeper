import { Show, createSignal, type Accessor } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { createDebugClient, type DebugInfo } from "./debug-client"
import { DebugSection } from "./debug-section"
import { RETENTION_OPTIONS, type PluginSettings, type Retention } from "./settings"
import { PLUGIN_VERSION } from "./version"

const ISSUE = "https://github.com/anomalyco/opencode/issues/55699"

const retentionLabel = (retention: Retention) =>
  RETENTION_OPTIONS.find((option) => option.value === retention)?.label ?? "30 days"

export type PluginSettingsPageProps = {
  readonly settings: Accessor<PluginSettings>
  readonly error: Accessor<string | undefined>
  readonly savedCount: Accessor<number>
  readonly save: (next: PluginSettings) => void
  readonly prune: () => number
  readonly reset: () => void
  readonly refresh: () => void
}

export function PluginSettingsPage(props: PluginSettingsPageProps) {
  const plugin = usePlugin()
  const ui = plugin.ui
  const debug = createDebugClient(() => plugin.client)
  const [debugInfo, setDebugInfo] = createSignal<DebugInfo>()
  void debug.info().then(setDebugInfo)

  const retention = () => props.settings().pruneRetention
  const pruneLabel = () => (retention() === "all" ? "Remove all" : "Prune")
  const pruneDisabled = () => retention() === "never" || props.savedCount() === 0

  const runPrune = async () => {
    const value = retention()
    if (value === "never" || props.savedCount() === 0) return

    const all = value === "all"
    const confirmed = await plugin.dialogs.confirm({
      title: all ? "Remove all saved positions" : "Prune saved positions",
      description: all
        ? "This removes every saved timeline position for this app."
        : `Remove positions older than ${retentionLabel(value)}.`,
      confirm: all ? "Remove all" : "Prune",
      danger: true,
    })
    if (!confirmed) return

    try {
      const removed = props.prune()
      plugin.toast.show({
        title: "Scroll Keeper",
        description: `${removed} saved position${removed === 1 ? "" : "s"} removed.`,
      })
    } catch {
      plugin.toast.show({
        title: "Scroll Keeper",
        description: "Could not prune saved positions.",
        variant: "error",
      })
    }
  }

  return (
    <ui.SettingsLayout
      title="Scroll Keeper"
      description="Keep the Desktop timeline position when you switch sessions. Settings are stored on the server and shared by the Desktop. Changes apply live."
    >
      <Show when={props.error()}>
        {(message) => (
          <ui.SettingsSection title="Connection">
            <ui.SettingsRow title="Server unavailable" description={message()}>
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
        <Show when={props.settings().enabled}>
        <ui.SettingsRow
          id="scroll-keeper-preserve-new-output"
          title="Preserve on new output"
          description="When you left at the bottom and the session received new output, return to where you were instead of jumping to the newest content. Scrolled-up positions are always preserved."
        >
          <ui.Switch
            label="Preserve on new output"
            hideLabel
            checked={props.settings().preserveOnNewOutput}
            onChange={(preserveOnNewOutput) => props.save({ ...props.settings(), preserveOnNewOutput })}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          id="scroll-keeper-follow-on-send"
          title="Follow on send"
          description="When you send a prompt while scrolled up, jump to the newest content and follow the reply. Off leaves the app's own behavior unchanged."
        >
          <ui.Switch
            label="Follow on send"
            hideLabel
            checked={props.settings().followOnSend}
            onChange={(followOnSend) => props.save({ ...props.settings(), followOnSend })}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          id="scroll-keeper-restore-on-reopen"
          title="Restore on reopen"
          description="Also restore on Home → Back, reload and a fresh open. Off restores only on a direct switch between sessions."
        >
          <ui.Switch
            label="Restore on reopen"
            hideLabel
            checked={props.settings().restoreOnReopen}
            onChange={(restoreOnReopen) => props.save({ ...props.settings(), restoreOnReopen })}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          id="scroll-keeper-persist"
          title="Persist across reloads"
          description="Save new positions in the app storage so they survive a reload. Positions are shared by all Desktop windows; existing ones stay until you prune them."
        >
          <ui.Switch
            label="Persist across reloads"
            hideLabel
            checked={props.settings().persistAcrossReload}
            onChange={(persistAcrossReload) => props.save({ ...props.settings(), persistAcrossReload })}
          />
        </ui.SettingsRow>
        </Show>
      </ui.SettingsSection>

      <Show when={props.settings().enabled}>
        <>
      <ui.SettingsSection title="Saved positions">
        <ui.SettingsRow
          id="scroll-keeper-count"
          title="Saved sessions"
          description="Timeline positions kept for this app. Shared by all Desktop windows."
        >
          <span>{props.savedCount()}</span>
        </ui.SettingsRow>
        <ui.SettingsRow
          id="scroll-keeper-retention"
          title="Prune older than"
          description="Positions older than this are removed when you press Prune. Everything removes all; Never disables pruning."
        >
          <div style={{ width: "200px" }}>
            <ui.Select
              options={RETENTION_OPTIONS}
              value={retention()}
              onChange={(value) => props.save({ ...props.settings(), pruneRetention: value })}
              label="Prune older than"
            />
          </div>
        </ui.SettingsRow>
        <ui.SettingsRow
          id="scroll-keeper-prune"
          title={pruneLabel()}
          description={
            retention() === "never"
              ? "Retention is set to Never; nothing is pruned."
              : retention() === "all"
                ? "Removes every saved position for this app."
                : `Removes positions older than ${retentionLabel(retention())}.`
          }
        >
          <ui.Button
            size="small"
            variant={retention() === "all" ? "danger" : "neutral"}
            disabled={pruneDisabled()}
            onClick={() => void runPrune()}
          >
            {pruneLabel()}
          </ui.Button>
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

      <DebugSection
        debug={() => props.settings().debug}
        onToggle={(debug) => props.save({ ...props.settings(), debug })}
        info={debugInfo}
        onClear={async () => {
          await debug.clear()
          setDebugInfo(await debug.info())
        }}
      />

      <ui.SettingsSection title="Reset">
        <ui.SettingsRow
          id="scroll-keeper-reset"
          title="Reset settings"
          description="Restore the built-in settings. Saved positions are kept."
        >
          <ui.Button
            size="small"
            onClick={() => {
              void plugin.dialogs
                .confirm({
                  title: "Reset settings?",
                  description: "Restore the built-in settings. Saved positions are kept.",
                  confirm: "Reset",
                  danger: true,
                })
                .then((confirmed) => {
                  if (confirmed) props.reset()
                })
            }}
          >
            Reset
          </ui.Button>
        </ui.SettingsRow>
      </ui.SettingsSection>
        </>
      </Show>

      <ui.SettingsSection title="About">
        <ui.SettingsRow
          id="scroll-keeper-version"
          title="Version"
          description="Installed Scroll Keeper plugin version."
        >
          <span>{`v${PLUGIN_VERSION}`}</span>
        </ui.SettingsRow>
      </ui.SettingsSection>
    </ui.SettingsLayout>
  )
}
