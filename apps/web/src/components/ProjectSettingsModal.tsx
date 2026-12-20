import { For, Show, createEffect, createMemo, createSignal, on, untrack } from "solid-js";
import { CodeXml, GitBranch, LoaderCircle, Play, Plus, SquareTerminal, Trash2 } from "lucide-solid";
import { api, type ProjectScript } from "../lib/api";
import { cn } from "../lib/cn";
import {
  deleteProject,
  projects,
  projectSettingsId,
  projectSettingsSection,
  renameProject,
  setComposerProject,
  setProjectSettingsId,
  setProjectSettingsSection,
  setProjects,
} from "../stores/app";
import { requestConfirm } from "../stores/dialogs";
import { toast, toastError } from "../stores/toasts";
import { Modal } from "./Modal";

const COLORS = ["#60a5fa", "#4ade80", "#fbbf24", "#f87171", "#a78bfa", "#f472b6", "#22d3ee", "#fb923c"];

export function ProjectSettingsModal() {
  const project = createMemo(() => {
    const id = projectSettingsId();
    return id ? projects().find((p) => p.id === id) ?? null : null;
  });

  const [nameDraft, setNameDraft] = createSignal("");
  const [savingName, setSavingName] = createSignal(false);
  const [scripts, setScripts] = createSignal<ProjectScript[]>([]);
  const [scriptsLoading, setScriptsLoading] = createSignal(false);
  const [newName, setNewName] = createSignal("");
  const [newCommand, setNewCommand] = createSignal("");
  const [adding, setAdding] = createSignal(false);
  const [runningId, setRunningId] = createSignal<string | null>(null);
  const [runOutput, setRunOutput] = createSignal<Record<string, { output: string; exitCode: number | null; timedOut: boolean }>>({});
  const [initing, setIniting] = createSignal(false);
  const [openingEditor, setOpeningEditor] = createSignal(false);
  let scriptsSection: HTMLElement | undefined;
  let newNameInput: HTMLInputElement | undefined;

  createEffect(
    on(projectSettingsId, (id) => {
      if (!id) setProjectSettingsSection(null);
    }),
  );

  createEffect(
    on(
      () => project()?.id ?? null,
      (id) => {
        setNewName("");
        setNewCommand("");
        setRunOutput({});
        const p = project();
        setNameDraft(p?.name ?? "");
        if (!id) return;
        void loadScripts();
        if (untrack(projectSettingsSection) === "scripts") {
          setProjectSettingsSection(null);
          queueMicrotask(() => {
            scriptsSection?.scrollIntoView({ block: "start" });
            newNameInput?.focus();
          });
        }
      },
    ),
  );

  const loadScripts = async () => {
    const p = project();
    if (!p) return;
    setScriptsLoading(true);
    try {
      setScripts((await api.scripts(p.id)).scripts ?? []);
    } catch (e) {
      toastError(e, "Could not load scripts");
    } finally {
      setScriptsLoading(false);
    }
  };

  const saveName = async () => {
    const p = project();
    const name = nameDraft().trim();
    if (!p || !name || name === p.name || savingName()) return;
    setSavingName(true);
    try {
      await renameProject(p.id, name);
    } finally {
      setSavingName(false);
    }
  };

  const setColor = async (color: string) => {
    const p = project();
    if (!p || p.color === color) return;
    const previous = projects();
    setProjects((list) => list.map((item) => (item.id === p.id ? { ...item, color } : item)));
    try {
      const { project: updated } = await api.updateProject(p.id, { color });
      setProjects((list) => list.map((item) => (item.id === p.id ? { ...item, ...updated } : item)));
    } catch (e) {
      setProjects(previous);
      toastError(e, "Could not change color");
    }
  };

  const openEditor = async () => {
    const p = project();
    if (!p || openingEditor()) return;
    setOpeningEditor(true);
    try {
      const result = await api.openEditor(p.id);
      toast("info", `Opening ${p.name}`, `Launching ${result.editor}…`);
    } catch (e) {
      toastError(e, "Could not open editor");
    } finally {
      setOpeningEditor(false);
    }
  };

  const initVcs = async () => {
    const p = project();
    if (!p || initing()) return;
    setIniting(true);
    try {
      await api.initVcs(p.id);
      toast("success", "Git repository initialized");
    } catch (e) {
      toastError(e, "Could not initialize Git");
    } finally {
      setIniting(false);
    }
  };

  const addScript = async () => {
    const p = project();
    if (!p) return;
    const name = newName().trim();
    const command = newCommand().trim();
    if (!name || !command || adding()) return;
    setAdding(true);
    try {
      const res = await api.addScript(p.id, { name, command });
      setScripts((list) => [...list, res.script]);
      setNewName("");
      setNewCommand("");
    } catch (e) {
      toastError(e, "Could not add script");
    } finally {
      setAdding(false);
    }
  };

  const runScript = async (script: ProjectScript) => {
    const p = project();
    if (!p || runningId()) return;
    setRunningId(script.id);
    try {
      const res = await api.runScript(p.id, script.id);
      setRunOutput((prev) => ({ ...prev, [script.id]: res }));
    } catch (e) {
      toastError(e, `Script “${script.name}” failed`);
    } finally {
      setRunningId(null);
    }
  };

  const deleteScript = async (script: ProjectScript) => {
    const p = project();
    if (!p) return;
    try {
      await api.deleteScript(p.id, script.id);
      setScripts((list) => list.filter((s) => s.id !== script.id));
    } catch (e) {
      toastError(e, "Could not remove script");
    }
  };

  const confirmDeleteProject = () => {
    const p = project();
    if (!p) return;
    requestConfirm({
      title: `Remove “${p.name}”?`,
      message:
        "The project folder itself won't be touched. Its threads are kept and become no-project threads.",
      confirmLabel: "Remove project",
      danger: true,
      onConfirm: async () => {
        setProjectSettingsId(null);
        await deleteProject(p.id);
      },
    });
  };

  const inputCls =
    "h-8.5 rounded-lg border border-line bg-app-950/70 px-2.5 text-[12.5px] text-ink outline-none placeholder:text-ink-ghost focus:border-line-strong";

  return (
    <Modal
      open={Boolean(projectSettingsId())}
      onClose={() => setProjectSettingsId(null)}
      title={project() ? `Project: ${project()!.name}` : "Project settings"}
      subtitle={project()?.path}
      width="max-w-xl"
    >
      <Show
        when={project()}
        fallback={<p class="py-8 text-center text-[12.5px] text-ink-faint">Project not found.</p>}
      >
        {(p) => (
          <div class="space-y-5">
            {/* Identity */}
            <section class="space-y-2.5">
              <div class="flex gap-1.5">
                <input
                  class={cn(inputCls, "min-w-0 flex-1")}
                  value={nameDraft()}
                  maxlength={80}
                  onInput={(e) => setNameDraft(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void saveName();
                    }
                  }}
                  aria-label="Project name"
                />
                <button
                  type="button"
                  class="h-8.5 shrink-0 rounded-lg border border-line bg-app-800 px-3 text-[12.5px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink disabled:opacity-50"
                  disabled={!nameDraft().trim() || nameDraft().trim() === p().name || savingName()}
                  onClick={() => void saveName()}
                >
                  <Show when={savingName()} fallback="Save name">
                    <LoaderCircle size={13} class="animate-spin" />
                  </Show>
                </button>
                <button
                  type="button"
                  class="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-app-800 px-3 text-[12.5px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink disabled:opacity-50"
                  disabled={openingEditor()}
                  onClick={() => void openEditor()}
                >
                  <Show when={openingEditor()} fallback={<CodeXml size={13.5} />}>
                    <LoaderCircle size={13.5} class="animate-spin" />
                  </Show>
                  Open in editor
                </button>
              </div>
              <div class="flex items-center gap-1.5">
                <span class="mr-1 text-[11px] text-ink-ghost">Accent</span>
                <For each={COLORS}>
                  {(color) => (
                    <button
                      type="button"
                      class={cn(
                        "h-5 w-5 rounded-md border transition",
                        p().color === color ? "border-white/70 ring-2 ring-white/20" : "border-white/10 hover:border-white/40",
                      )}
                      style={{ "background-color": color }}
                      title={`Set accent ${color}`}
                      aria-label={`Set accent ${color}`}
                      onClick={() => void setColor(color)}
                    />
                  )}
                </For>
                <span class="ml-2 text-[11px] tabular-nums text-ink-ghost">
                  {p().threadCount} thread{p().threadCount === 1 ? "" : "s"}
                </span>
              </div>
              <div class="flex flex-wrap gap-1.5 pt-0.5">
                <button
                  type="button"
                  class="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-app-800 px-2.5 text-[12px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink"
                  onClick={() => {
                    setComposerProject(p().id);
                    setProjectSettingsId(null);
                  }}
                >
                  Use for new threads
                </button>
                <button
                  type="button"
                  class="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-app-800 px-2.5 text-[12px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink disabled:opacity-50"
                  disabled={initing()}
                  onClick={() => void initVcs()}
                >
                  <Show when={initing()} fallback={<GitBranch size={12.5} />}>
                    <LoaderCircle size={12.5} class="animate-spin" />
                  </Show>
                  Initialize Git
                </button>
              </div>
            </section>

            {/* Scripts */}
            <section ref={scriptsSection}>
              <h3 class="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink-ghost">Scripts</h3>
              <div class="mt-1.5 flex gap-1.5 rounded-xl border border-line-soft bg-app-900/50 p-2.5">
                <input
                  ref={newNameInput}
                  class={cn(inputCls, "w-[34%] min-w-0")}
                  placeholder="Name"
                  value={newName()}
                  maxlength={60}
                  onInput={(e) => setNewName(e.currentTarget.value)}
                  onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), void addScript())}
                  aria-label="Script name"
                />
                <input
                  class={cn(inputCls, "min-w-0 flex-1 font-mono")}
                  placeholder="npm run dev"
                  value={newCommand()}
                  maxlength={1000}
                  onInput={(e) => setNewCommand(e.currentTarget.value)}
                  onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), void addScript())}
                  aria-label="Script command"
                />
                <button
                  type="button"
                  class="icon-btn !h-8.5 !w-8.5 shrink-0 border border-line bg-app-800 !text-ink-dim hover:!text-ink"
                  title="Add script"
                  aria-label="Add script"
                  disabled={!newName().trim() || !newCommand().trim() || adding()}
                  onClick={() => void addScript()}
                >
                  <Show when={adding()} fallback={<Plus size={14} />}>
                    <LoaderCircle size={14} class="animate-spin" />
                  </Show>
                </button>
              </div>

              <Show when={scriptsLoading()}>
                <div class="flex items-center gap-2 py-3 text-[12px] text-ink-faint">
                  <LoaderCircle size={13} class="animate-spin" /> Loading scripts…
                </div>
              </Show>
              <Show when={!scriptsLoading() && scripts().length === 0}>
                <p class="mt-2 rounded-xl border border-dashed border-line-soft px-3 py-4 text-center text-[11.5px] text-ink-ghost">
                  No scripts saved for this project yet.
                </p>
              </Show>
              <div class="mt-2 space-y-1.5">
                <For each={scripts()}>
                  {(script) => {
                    const output = createMemo(() => runOutput()[script.id]);
                    return (
                      <div class="rounded-xl border border-line-soft bg-app-900/60">
                        <div class="flex items-center gap-2 px-2.5 py-2">
                          <SquareTerminal size={13} class="shrink-0 text-ink-faint" />
                          <div class="min-w-0 flex-1">
                            <span class="block truncate text-[12px] font-medium text-ink-dim">{script.name}</span>
                            <span class="block truncate font-mono text-[10.5px] text-ink-ghost" title={script.command}>
                              {script.command}
                            </span>
                          </div>
                          <button
                            type="button"
                            class="inline-flex h-6.5 shrink-0 items-center gap-1 rounded-md border border-line bg-app-800 px-1.5 text-[11px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink disabled:opacity-50"
                            disabled={Boolean(runningId())}
                            onClick={() => void runScript(script)}
                          >
                            <Show when={runningId() === script.id} fallback={<Play size={11} />}>
                              <LoaderCircle size={11} class="animate-spin" />
                            </Show>
                            Run
                          </button>
                          <button
                            type="button"
                            class="icon-btn !h-6.5 !w-6.5 shrink-0 hover:!text-red"
                            title="Remove script"
                            aria-label={`Remove ${script.name}`}
                            onClick={() => void deleteScript(script)}
                          >
                            <Trash2 size={12.5} />
                          </button>
                        </div>
                        <Show when={output()}>
                          {(result) => (
                            <pre class="mx-2.5 mb-2.5 max-h-[200px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line-soft bg-app-950/70 p-2 font-mono text-[11px] leading-relaxed text-ink-dim scrollbar-thin">
                              {result().timedOut
                                ? "Timed out after 60s.\n"
                                : result().exitCode !== null && result().exitCode !== 0
                                  ? `Exit ${result().exitCode}\n`
                                  : ""}
                              {result().output || "(no output)"}
                            </pre>
                          )}
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </section>

            {/* Danger zone */}
            <section class="rounded-xl border border-red/20 bg-red/[0.04] px-3.5 py-3">
              <h3 class="text-[12.5px] font-medium text-red">Remove project</h3>
              <p class="mt-1 text-[11.5px] leading-relaxed text-ink-faint">
                Removes “{p().name}” from i1LiteCode. The folder on disk is untouched, and its threads are kept as
                no-project threads.
              </p>
              <button
                type="button"
                class="mt-2.5 inline-flex h-7.5 items-center rounded-lg border border-red/35 bg-red/10 px-2.5 text-[12px] font-medium text-red transition hover:bg-red/20"
                onClick={confirmDeleteProject}
              >
                Remove project…
              </button>
            </section>
          </div>
        )}
      </Show>
    </Modal>
  );
}
