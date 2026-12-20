import { For, Show, createSignal } from "solid-js";
import { Check, FolderPlus, LoaderCircle, RefreshCw, Settings2 } from "lucide-solid";
import { api } from "../lib/api";
import {
  applyBridgeStatus,
  catalog,
  effectiveDefaultModel,
  loadCatalog,
  opencode,
  patchSettings,
  projects,
  settings,
  setNewProjectOpen,
  setProjectSettingsId,
  setSettingsOpen,
  settingsOpen,
} from "../stores/app";
import { reconnectOpenCode } from "../stores/stream";
import { toast, toastError } from "../stores/toasts";
import { Modal } from "./Modal";
import { AccessPicker, AgentPicker, ModelPicker } from "./Pickers";

function Row(props: { label: string; hint?: string; children: any }) {
  return (
    <div class="flex items-start justify-between gap-4 py-2.5">
      <div class="min-w-0 pt-0.5">
        <p class="text-[12.5px] font-medium text-ink">{props.label}</p>
        <Show when={props.hint}>
          <p class="mt-0.5 max-w-[300px] text-[11.5px] leading-relaxed text-ink-faint">{props.hint}</p>
        </Show>
      </div>
      <div class="shrink-0">{props.children}</div>
    </div>
  );
}

export function SettingsModal() {
  const [reconnecting, setReconnecting] = createSignal(false);

  const status = () => opencode();
  const connected = () => status().state === "connected";

  const handleReconnect = async () => {
    setReconnecting(true);
    try {
      await reconnectOpenCode();
      await loadCatalog(undefined, true);
      const fresh = await api.catalog().catch(() => null);
      if (fresh) {
        // Catalog is cached by loadCatalog; this just confirms reachability.
        void fresh;
      }
      if (connected()) toast("success", "Connected to OpenCode");
      else toast("info", "Reconnect requested", "OpenCode is still starting — check again in a moment.");
    } catch (error) {
      toastError(error, "Could not reconnect");
    } finally {
      setReconnecting(false);
    }
  };

  const refreshHealth = async () => {
    try {
      const health = await api.bootstrap();
      applyBridgeStatus(health.opencode);
    } catch {
      /* stream will report */
    }
  };
  void refreshHealth;

  return (
    <Modal
      open={settingsOpen()}
      onClose={() => setSettingsOpen(false)}
      title="Settings"
      subtitle="Defaults apply to new threads. Per-thread model, agent, and access can be changed in the composer."
      width="max-w-xl"
      bodyClass="p-5 overflow-visible"
    >
      <div class="space-y-5">
        {/* Connection */}
        <section>
          <h3 class="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink-ghost">Connection</h3>
          <div class="mt-1 divide-y divide-line-soft/70 rounded-xl border border-line-soft bg-app-900/40 px-3.5">
            <Row label="OpenCode server" hint={connected() ? "Streaming is live." : "Threads need OpenCode to run."}>
              <span
                class={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] font-medium ${
                  connected()
                    ? "border-green/25 bg-green/10 text-green"
                    : status().state === "connecting"
                      ? "border-amber/25 bg-amber/10 text-amber"
                      : "border-red/25 bg-red/10 text-red"
                }`}
              >
                <span class="h-1.5 w-1.5 rounded-full bg-current" />
                {connected()
                  ? `Connected${status().version ? ` · v${status().version}` : ""}`
                  : status().state === "connecting"
                    ? "Connecting…"
                    : "Disconnected"}
              </span>
            </Row>
            <Row label="Endpoint" hint={status().url ?? "Discovered from your local OpenCode service registration"}>
              <span class="max-w-[190px] truncate font-mono text-[11.5px] text-ink-faint" title={status().url ?? ""}>
                {status().url ?? "—"}
              </span>
            </Row>
            <Show when={status().error}>
              <Row label="Last error">
                <span class="max-w-[250px] break-words text-right text-[11.5px] leading-relaxed text-red">
                  {status().error}
                </span>
              </Row>
            </Show>
          </div>
          <button
            type="button"
            class="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-app-800 px-3 text-[12.5px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink disabled:opacity-50"
            disabled={reconnecting()}
            onClick={() => void handleReconnect()}
          >
            <Show when={reconnecting()} fallback={<RefreshCw size={13} />}>
              <LoaderCircle size={13} class="animate-spin" />
            </Show>
            Reconnect to OpenCode
          </button>
          <span class="ml-2.5 text-[11px] text-ink-ghost">
            {catalog().models.length} models · {catalog().agents.length} agents · {catalog().commands.length} commands
            available
          </span>
        </section>

        {/* Defaults */}
        <section>
          <h3 class="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink-ghost">New thread defaults</h3>
          <div class="mt-1 divide-y divide-line-soft/70 rounded-xl border border-line-soft bg-app-900/40 px-3.5">
            <Row label="Default model" hint="Used when a thread doesn't specify one.">
              <div class="flex items-center gap-1.5">
                <ModelPicker
                  value={settings().defaultModel ?? effectiveDefaultModel()}
                  onChange={(model) => void patchSettings({ defaultModel: model })}
                  placement="bottom"
                  align="right"
                />
                <Show when={settings().defaultModel}>
                  <button
                    type="button"
                    class="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11px] text-ink-faint transition hover:bg-white/5 hover:text-ink"
                    title="Use OpenCode's configured default instead"
                    onClick={() => void patchSettings({ defaultModel: null })}
                  >
                    <Check size={12} class="text-green" />
                    Use OpenCode default
                  </button>
                </Show>
              </div>
            </Row>
            <Row label="Default agent" hint="Build edits and runs tools; Plan is read-only exploration.">
              <AgentPicker
                value={settings().defaultAgent}
                onChange={(agent) => void patchSettings({ defaultAgent: agent })}
                placement="bottom"
                align="right"
              />
            </Row>
            <Row label="Access mode" hint="Full access runs tools without extra prompts (OpenCode rules still apply).">
              <AccessPicker
                value={settings().defaultAccessMode}
                onChange={(mode) => void patchSettings({ defaultAccessMode: mode })}
                placement="bottom"
                align="right"
              />
            </Row>
          </div>
        </section>

        {/* Projects */}
        <section>
          <div class="flex items-center justify-between">
            <h3 class="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink-ghost">Projects</h3>
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] font-medium text-ink-dim transition hover:bg-white/5 hover:text-ink"
              onClick={() => {
                setSettingsOpen(false);
                setNewProjectOpen(true);
              }}
            >
              <FolderPlus size={12} /> Add project
            </button>
          </div>
          <Show
            when={projects().length > 0}
            fallback={
              <p class="mt-1.5 rounded-xl border border-dashed border-line-soft px-3 py-4 text-center text-[12px] text-ink-faint">
                No projects yet. Threads without a project run in a scratch folder.
              </p>
            }
          >
            <div class="mt-1 divide-y divide-line-soft/70 overflow-hidden rounded-xl border border-line-soft bg-app-900/40">
              <For each={projects()}>
                {(project) => (
                  <div class="flex items-center gap-2.5 px-3.5 py-2.5">
                    <span
                      class="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                      style={{ "background-color": project.color ?? "#60a5fa" }}
                    />
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-[12.5px] font-medium text-ink">{project.name}</span>
                      <span class="block truncate font-mono text-[10.5px] text-ink-faint" title={project.path}>
                        {project.path}
                      </span>
                    </span>
                    <span class="shrink-0 text-[11px] tabular-nums text-ink-ghost">
                      {project.threadCount} thread{project.threadCount === 1 ? "" : "s"}
                    </span>
                    <button
                      type="button"
                      class="icon-btn !h-7 !w-7"
                      title={`${project.name} settings & scripts`}
                      aria-label={`Settings for ${project.name}`}
                      onClick={() => {
                        setSettingsOpen(false);
                        setProjectSettingsId(project.id);
                      }}
                    >
                      <Settings2 size={13.5} />
                    </button>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </section>
      </div>
    </Modal>
  );
}
