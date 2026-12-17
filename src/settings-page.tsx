import { Show, createSignal, type Accessor } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import { createDebugClient, type DebugInfo } from "./debug-client"
import { DebugSection } from "./debug-section"
import {
  BOTTOM_PLACEMENT_OPTIONS,
  RETENTION_OPTIONS,
  STREAM_PLACEMENT_OPTIONS,
  type PluginSettings,
  type Retention,
} from "./settings"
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
      description="Keep the Desktop timeline position when you switch sessions, and choose what happens when a session opens at the end or while a reply streams. Settings are stored on the server and shared by the Desktop. Changes apply live."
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
          description="Keep the Desktop timeline position when you switch sessions. Turning this off stops all automatic placement and saving."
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
            id="scroll-keeper-bottom-placement"
            title="When at the bottom"
            description={
              <div>
                <div>
                  Where to land when a session opens at the end or has no saved position. A position inside an
                  assistant reply is always restored exactly; a position inside the prompt is the start of the turn.
                </div>
                <div style={{ "margin-top": "6px" }}>
                  <div>
                    <strong>Follow newest</strong> — show the latest content.
                  </div>
                  <div>
                    <strong>Keep my position</strong> — stay where you were when new output arrived; with no new output,
                    open at the end.
                  </div>
                  <div>
                    <strong>Start of the last turn (always)</strong> — align the first assistant text of the last turn
                    whenever the reply is taller than the window, even when nothing new arrived; shorter replies open
                    at the end. Falls back to the last prompt before the reply text exists.
                  </div>
                  <div>
                    <strong>Start of the last turn (new output)</strong> — align the first assistant text of the last
                    turn after new output arrived while you were away; with no new output, open at the end. A session
                    with no saved position still opens at the reply text when the reply is taller.
                  </div>
                  <div>While a reply is running, <strong>While a reply streams</strong> below decides what happens.</div>
                </div>
              </div>
            }
          >
            <div class="scroll-keeper-placement">
              <ui.Select
                options={BOTTOM_PLACEMENT_OPTIONS}
                value={props.settings().bottomPlacement}
                onChange={(bottomPlacement) => props.save({ ...props.settings(), bottomPlacement })}
                label="When at the bottom"
              />
            </div>
          </ui.SettingsRow>
          <ui.SettingsRow
            id="scroll-keeper-stream-placement"
            title="While a reply streams"
            description={
              <div>
                <div>
                  What sending a prompt does while its reply streams. It also applies when a session opens while a
                  reply is running; a mid-reply position is still restored exactly. With either <strong>Keep the
                  start in view</strong> mode, short replies still follow to the end.
                </div>
                <div style={{ "margin-top": "6px" }}>
                  <div>
                    <strong>Follow the reply</strong> — jump to the new turn and follow the whole reply.
                  </div>
                  <div>
                    <strong>Keep my position</strong> — leave the view where it is; follow only when it was already at
                    the end.
                  </div>
                  <div>
                    <strong>Keep the start in view</strong> — jump to the new turn, follow until it fills the window,
                    then hold the start of the last turn (the prompt). The app's <strong>Jump to latest</strong>{" "}
                    button resumes following.
                  </div>
                  <div>
                    <strong>Keep the reply start in view</strong> — jump to the new turn, follow until it fills the
                    window, then hold the first assistant text of the reply instead of the prompt. Before that text
                    exists, keep following the end. The app's <strong>Jump to latest</strong> button resumes
                    following.
                  </div>
                </div>
              </div>
            }
          >
            <div class="scroll-keeper-placement">
              <ui.Select
                options={STREAM_PLACEMENT_OPTIONS}
                value={props.settings().streamPlacement}
                onChange={(streamPlacement) => props.save({ ...props.settings(), streamPlacement })}
                label="While a reply streams"
              />
            </div>
          </ui.SettingsRow>
          <ui.SettingsRow
            id="scroll-keeper-restore-on-reopen"
            title="Apply on reopen"
            description="Also apply the position on Home → Back, reload and a fresh open, including the stream hold. Off applies only when switching directly between sessions."
          >
            <ui.Switch
              label="Apply on reopen"
              hideLabel
              checked={props.settings().restoreOnReopen}
              onChange={(restoreOnReopen) => props.save({ ...props.settings(), restoreOnReopen })}
            />
          </ui.SettingsRow>
        </Show>
      </ui.SettingsSection>

      <Show when={props.settings().enabled}>
        <>
      <ui.SettingsSection title="Saved positions">
        <ui.SettingsRow
          id="scroll-keeper-persist"
          title="Save across reloads"
          description="Save new positions in the app storage so they survive a reload. Shared by all Desktop windows. Turning this off stops new saves; existing positions stay until you prune them."
        >
          <ui.Switch
            label="Save across reloads"
            hideLabel
            checked={props.settings().persistAcrossReload}
            onChange={(persistAcrossReload) => props.save({ ...props.settings(), persistAcrossReload })}
          />
        </ui.SettingsRow>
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
          <ui.Select
            options={RETENTION_OPTIONS}
            value={retention()}
            onChange={(value) => props.save({ ...props.settings(), pruneRetention: value })}
            label="Prune older than"
          />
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
