import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
} from "solid-js";
import {
  Check,
  ChevronDown,
  Copy,
  Diff,
  FolderPlus,
  GitBranch,
  Globe,
  GitBranchPlus,
  GitCommitHorizontal,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-solid";
import { api, type FileDiff as FileDiffT, type ProjectScript, type VcsInfo } from "../lib/api";
import { cn } from "../lib/cn";
import { newTextFromDiff, parseUnifiedPatch } from "../lib/diff";
import { shortPath } from "../lib/format";
import { languageForFilename, languageLabel } from "../lib/highlight";
import {
  currentProject,
  rightPanel,
  selectedThread,
  setNewProjectOpen,
  setRightPanel,
} from "../stores/app";
import { toast, toastError } from "../stores/toasts";
import { reloadBrowser } from "../stores/browser";
import { BrowserPanel } from "./BrowserPanel";
import { DiffViewer } from "./CodeView";

type DiffMode = "working" | "branch" | "committed";

function DiffFile(props: { diff: FileDiffT }) {
  const [open, setOpen] = createSignal(true);
  const [copied, setCopied] = createSignal(false);
  const sections = createMemo(() => parseUnifiedPatch(props.diff.patch));
  const lines = createMemo(() => sections().flatMap((section) => section.lines));
  const language = createMemo(() => languageForFilename(props.diff.file));
  const copyText = createMemo(() => newTextFromDiff(lines()));
  const canCopy = () => props.diff.status === "added" && copyText().length > 0;

  const badge = () => {
    switch (props.diff.status) {
      case "added":
        return { letter: "A", className: "border-green/25 bg-green/10 text-green" };
      case "deleted":
        return { letter: "D", className: "border-red/25 bg-red/10 text-red" };
      default:
        return { letter: "M", className: "border-blue/25 bg-blue/10 text-blue" };
    }
  };

  const handleCopy = async () => {
    if (!canCopy()) return;
    try {
      await navigator.clipboard.writeText(copyText());
      setCopied(true);
      toast("success", "File contents copied");
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      toast("error", "Could not copy to clipboard");
    }
  };

  return (
    <div
      class="overflow-hidden rounded-xl border border-line-soft bg-app-900/60"
      data-testid="diff-file-card"
      data-file={props.diff.file}
    >
      <div class="flex items-center gap-1 py-2 pl-2.5 pr-2">
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-2 text-left"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open()}
        >
          <span
            class={cn(
              "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border font-mono text-[9.5px] font-semibold",
              badge().className,
            )}
          >
            {badge().letter}
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate font-mono text-[11.5px] text-[#ededed]" title={props.diff.file}>
              {props.diff.file}
            </span>
            <span class="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#7a7a7a]">
              <span class="font-mono tabular-nums text-[#4ade80]">+{props.diff.additions}</span>
              <span class="font-mono tabular-nums text-[#f87171]">−{props.diff.deletions}</span>
              <span>· {languageLabel(language(), props.diff.file)}</span>
            </span>
          </span>
          <ChevronDown
            size={12}
            class={cn("shrink-0 text-ink-ghost transition-transform", open() && "rotate-180")}
          />
        </button>
        <Show when={canCopy()}>
          <button
            type="button"
            class="icon-btn !h-6 !w-6 shrink-0"
            title="Copy file contents"
            aria-label="Copy file contents"
            onClick={() => void handleCopy()}
          >
            <Show when={copied()} fallback={<Copy size={12} />}>
              <Check size={12} class="text-green" />
            </Show>
          </button>
        </Show>
      </div>
      <Show when={open()}>
        <div class="border-t border-[#181818]">
          <DiffViewer
            lines={lines()}
            filename={props.diff.file}
            language={language()}
            maxHeight={380}
            showNumbers
          />
        </div>
      </Show>
    </div>
  );
}

function SectionEmpty(props: { title: string; hint?: string }) {
  return (
    <div class="rounded-xl border border-dashed border-line-soft px-3 py-6 text-center">
      <p class="text-[12px] font-medium text-ink-dim">{props.title}</p>
      <Show when={props.hint}>
        <p class="mx-auto mt-1 max-w-[240px] text-[11px] leading-relaxed text-ink-ghost">{props.hint}</p>
      </Show>
    </div>
  );
}

export function RightPanel() {
  const project = () => currentProject();
  const thread = () => selectedThread();
  const tab = () => rightPanel() ?? "changes";
  const hasSessionChanges = () => Boolean(thread()?.sessionId);
  const showWorkspace = () =>
    tab() === "browser" || Boolean(project()) || (tab() === "changes" && hasSessionChanges());

  const [diffs, setDiffs] = createSignal<FileDiffT[]>([]);
  const [diffMode, setDiffMode] = createSignal<DiffMode>("working");
  const [diffLoading, setDiffLoading] = createSignal(false);
  const [diffError, setDiffError] = createSignal<string | null>(null);
  const [diffSource, setDiffSource] = createSignal("");

  const [vcs, setVcs] = createSignal<VcsInfo | null>(null);
  const [vcsLoading, setVcsLoading] = createSignal(false);
  const [vcsError, setVcsError] = createSignal<string | null>(null);
  const [initing, setIniting] = createSignal(false);

  const [branchDraft, setBranchDraft] = createSignal("");
  const [creatingBranch, setCreatingBranch] = createSignal(false);
  const [switchingTo, setSwitchingTo] = createSignal<string | null>(null);
  const [commitMessage, setCommitMessage] = createSignal("");
  const [committing, setCommitting] = createSignal(false);
  const [gitActionError, setGitActionError] = createSignal<string | null>(null);

  const [scripts, setScripts] = createSignal<ProjectScript[]>([]);
  const [scriptsLoading, setScriptsLoading] = createSignal(false);
  const [newName, setNewName] = createSignal("");
  const [newCommand, setNewCommand] = createSignal("");
  const [adding, setAdding] = createSignal(false);
  const [runningId, setRunningId] = createSignal<string | null>(null);
  const [runOutput, setRunOutput] = createSignal<Record<string, { output: string; exitCode: number | null; timedOut: boolean }>>({});

  let loadSeq = 0;
  let vcsSeq = 0;

  const loadDiffs = async () => {
    const p = project();
    const t = thread();
    const seq = ++loadSeq;
    setDiffLoading(true);
    setDiffError(null);
    try {
      if (t?.sessionId) {
        const res = await api.threadDiff(t.id);
        if (seq !== loadSeq) return;
        setDiffs(res.diffs ?? []);
        setDiffSource("Session changes");
      } else if (p) {
        const res = await api.vcsDiff(p.id, diffMode());
        if (seq !== loadSeq) return;
        setDiffs(res.diffs ?? []);
        setDiffSource(diffMode() === "working" ? "Working tree" : diffMode() === "branch" ? "Branch changes" : "Last commit");
      } else {
        setDiffs([]);
        setDiffSource("");
      }
    } catch (e) {
      if (seq !== loadSeq) return;
      setDiffError(e instanceof Error ? e.message : "Could not load diff");
      setDiffs([]);
    } finally {
      if (seq === loadSeq) setDiffLoading(false);
    }
  };

  const loadVcs = async () => {
    const p = project();
    if (!p) return;
    const seq = ++vcsSeq;
    setVcsLoading(true);
    setVcsError(null);
    try {
      const result = await api.vcs(p.id);
      if (seq !== vcsSeq) return;
      setVcs(result);
    } catch (e) {
      if (seq !== vcsSeq) return;
      setVcsError(e instanceof Error ? e.message : "Could not load Git status");
    } finally {
      if (seq === vcsSeq) setVcsLoading(false);
    }
  };

  const loadScripts = async () => {
    const p = project();
    if (!p) return;
    setScriptsLoading(true);
    try {
      const res = await api.scripts(p.id);
      setScripts(res.scripts ?? []);
    } catch (e) {
      toastError(e, "Could not load scripts");
    } finally {
      setScriptsLoading(false);
    }
  };

  const refreshActive = () => {
    if (tab() === "changes") void loadDiffs();
    else if (tab() === "git") void loadVcs();
    else if (tab() === "browser") reloadBrowser();
    else void loadScripts();
  };

  // Reset per-project state and drop stale Git data when switching projects.
  // This must run before the refresh effect below so a new load isn't discarded.
  createEffect(
    on(
      () => project()?.id ?? null,
      () => {
        vcsSeq += 1;
        setVcs(null);
        setVcsError(null);
        setVcsLoading(false);
        setGitActionError(null);
        setBranchDraft("");
        setCommitMessage("");
        setSwitchingTo(null);
        setCreatingBranch(false);
        setCommitting(false);
      },
    ),
  );

  createEffect(
    on(
      () => [tab(), project()?.id ?? null, thread()?.id ?? null, thread()?.sessionId ?? null, diffMode()] as const,
      () => refreshActive(),
    ),
  );

  // Refresh changes / Git status when a run finishes in this thread.
  createEffect(
    on(
      () => thread()?.status,
      (status, prev) => {
        if (prev !== "working" || status === "working") return;
        if (tab() === "changes") void loadDiffs();
        else if (tab() === "git") void loadVcs();
      },
    ),
  );

  onCleanup(() => {
    loadSeq += 1;
    vcsSeq += 1;
  });

  const totals = createMemo(() => ({
    files: diffs().length,
    additions: diffs().reduce((s, d) => s + (d.additions || 0), 0),
    deletions: diffs().reduce((s, d) => s + (d.deletions || 0), 0),
  }));

  const isRepo = createMemo(() => {
    const info = vcs();
    if (!info || !info.available) return false;
    return Boolean(
      info.info?.provider === "git" ||
        info.info?.branch?.current ||
        info.info?.branch?.default ||
        info.branches.length > 0 ||
        info.status.length > 0,
    );
  });

  const branchInfo = createMemo(() => vcs()?.info?.branch ?? null);

  const statusRows = createMemo(() => {
    const list = vcs()?.status ?? [];
    return list.map((row) => ({
      file: String(row.file ?? row.path ?? ""),
      status: String(row.status ?? ""),
      additions: typeof row.additions === "number" ? row.additions : null,
      deletions: typeof row.deletions === "number" ? row.deletions : null,
    }));
  });

  const initVcs = async () => {
    const p = project();
    if (!p || initing()) return;
    setIniting(true);
    setGitActionError(null);
    try {
      await api.initVcs(p.id);
      toast("success", "Git repository initialized");
      await loadVcs();
      if (tab() === "changes") void loadDiffs();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not initialize Git";
      setGitActionError(message);
      toastError(e, "Could not initialize Git");
    } finally {
      setIniting(false);
    }
  };

  const createBranch = async () => {
    const p = project();
    const name = branchDraft().trim();
    if (!p || !name || creatingBranch() || !isRepo()) return;
    setCreatingBranch(true);
    setGitActionError(null);
    try {
      const result = await api.createBranch(p.id, name);
      setBranchDraft("");
      toast("success", `Created branch “${result.branch}”`, "You're now on the new branch.");
      await loadVcs();
      if (tab() === "changes") void loadDiffs();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not create branch";
      setGitActionError(message);
      toastError(e, "Could not create branch");
    } finally {
      setCreatingBranch(false);
    }
  };

  const checkoutBranch = async (branch: string) => {
    const p = project();
    if (!p || switchingTo() || branch === branchInfo()?.current) return;
    setSwitchingTo(branch);
    setGitActionError(null);
    try {
      await api.checkoutBranch(p.id, branch);
      toast("success", `Switched to “${branch}”`);
      await loadVcs();
      if (tab() === "changes") void loadDiffs();
    } catch (e) {
      const message = e instanceof Error ? e.message : `Could not switch to ${branch}`;
      setGitActionError(message);
      toastError(e, "Could not switch branch");
    } finally {
      setSwitchingTo(null);
    }
  };

  const commitChanges = async () => {
    const p = project();
    const message = commitMessage().trim();
    if (!p || !message || committing() || !isRepo()) return;
    setCommitting(true);
    setGitActionError(null);
    try {
      const result = await api.commitVcs(p.id, { message, all: true });
      setCommitMessage("");
      toast("success", result.commit ? `Committed ${result.commit}` : "Changes committed");
      await loadVcs();
      if (tab() === "changes") void loadDiffs();
    } catch (e) {
      const text = e instanceof Error ? e.message : "Could not create commit";
      setGitActionError(text);
      toastError(e, "Could not commit changes");
    } finally {
      setCommitting(false);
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
      toast("success", `Script “${name}” added`);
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
      toastError(e, `Script “${script.name}” failed to run`);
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

  const tabs: Array<{ id: "changes" | "git" | "terminal" | "browser"; label: string; icon: any }> = [
    { id: "changes", label: "Changes", icon: Diff },
    { id: "git", label: "Git", icon: GitBranch },
    { id: "terminal", label: "Scripts", icon: SquareTerminal },
    { id: "browser", label: "Browser", icon: Globe },
  ];

  const busy = () => creatingBranch() || committing() || Boolean(switchingTo());

  return (
    <>
      {/* Backdrop for the overlay panel on small screens */}
      <div
        class="fixed inset-0 z-30 bg-black/55 backdrop-blur-[1px] lg:hidden"
        onClick={() => setRightPanel(null)}
        aria-hidden="true"
      />
      <aside
        class="fixed inset-y-0 right-0 z-40 flex h-full w-[340px] max-w-[88vw] shrink-0 flex-col border-l border-line bg-app-925 shadow-2xl lg:static lg:z-auto lg:w-[380px] lg:max-w-none lg:shadow-none"
        data-testid="right-panel"
        aria-label="Workspace panel"
      >
        <div class="flex h-[48px] shrink-0 items-center gap-2 border-b border-line-soft px-2.5">
          <div class="flex items-center gap-0.5 rounded-lg border border-line-soft bg-app-900/60 p-0.5">
            <For each={tabs}>
              {(t) => {
                const Icon = t.icon;
                return (
                  <button
                    type="button"
                    class={cn(
                      "flex h-6.5 items-center gap-1.5 rounded-md px-2 text-[11.5px] font-medium transition",
                      tab() === t.id ? "bg-white/[0.09] text-ink" : "text-ink-faint hover:text-ink-dim",
                    )}
                    onClick={() => setRightPanel(t.id)}
                    aria-pressed={tab() === t.id}
                  >
                    <Icon size={12.5} />
                    <span class="hidden sm:inline">{t.label}</span>
                  </button>
                );
              }}
            </For>
          </div>
          <span class="min-w-0 flex-1 truncate text-[11px] text-ink-ghost" title={project()?.path ?? ""}>
            {tab() === "browser"
              ? "Browser"
              : (project()?.name ?? (tab() === "changes" && hasSessionChanges() ? "Session changes" : "No project"))}
          </span>
          <button type="button" class="icon-btn !h-7 !w-7" title="Refresh" aria-label="Refresh panel" onClick={refreshActive}>
            <RefreshCw size={13.5} class={cn((diffLoading() || vcsLoading() || scriptsLoading()) && "animate-spin")} />
          </button>
          <button type="button" class="icon-btn !h-7 !w-7" title="Close panel" aria-label="Close panel" onClick={() => setRightPanel(null)}>
            <X size={14} />
          </button>
        </div>

        <div
          class={cn(
            "min-h-0 flex-1 scrollbar-thin",
            tab() === "browser" ? "flex flex-col overflow-hidden" : "overflow-y-auto p-3",
          )}
        >
          <Show when={!showWorkspace()}>
            <div class="space-y-2.5">
              <SectionEmpty
                title="No project selected"
                hint="Add a project folder to see changes, control Git, and run saved scripts."
              />
              <button
                type="button"
                class="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-accent text-[12.5px] font-medium text-app-950 transition hover:bg-white"
                onClick={() => setNewProjectOpen(true)}
              >
                <FolderPlus size={13.5} />
                Add project
              </button>
            </div>
          </Show>

          <Show when={showWorkspace()}>
            {/* ------------------------------- Changes ------------------------------- */}
            <Show when={tab() === "changes"}>
              <div class="space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[11px] text-ink-faint">
                    {diffSource() || "Working tree"}
                    <Show when={totals().files > 0}>
                      <span class="text-ink-ghost">
                        {" "}· {totals().files} file{totals().files === 1 ? "" : "s"}
                      </span>
                      <span class="ml-1.5 font-mono text-[10.5px] text-green">+{totals().additions}</span>
                      <span class="ml-1 font-mono text-[10.5px] text-red">−{totals().deletions}</span>
                    </Show>
                  </span>
                  <Show when={!thread()?.sessionId}>
                    <div class="flex items-center gap-0.5 rounded-lg border border-line-soft bg-app-900/60 p-0.5">
                      <For each={["working", "branch", "committed"] as DiffMode[]}>
                        {(mode) => (
                          <button
                            type="button"
                            class={cn(
                              "h-5.5 rounded-md px-1.5 text-[10.5px] font-medium capitalize transition",
                              diffMode() === mode ? "bg-white/[0.09] text-ink" : "text-ink-faint hover:text-ink-dim",
                            )}
                            onClick={() => setDiffMode(mode)}
                          >
                            {mode}
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>

                <Show when={diffLoading()}>
                  <div class="flex items-center gap-2 py-6 text-[12px] text-ink-faint">
                    <LoaderCircle size={14} class="animate-spin" /> Loading changes…
                  </div>
                </Show>
                <Show when={!diffLoading() && diffError()}>
                  <div class="rounded-xl border border-red/25 bg-red/[0.06] px-3 py-2.5 text-[12px] leading-relaxed text-red">
                    {diffError()}
                  </div>
                </Show>
                <Show when={!diffLoading() && !diffError() && diffs().length === 0}>
                  <SectionEmpty
                    title="No changes"
                    hint={
                      thread()?.sessionId
                        ? "OpenCode hasn't changed any files in this thread yet — or everything is already committed."
                        : "The working tree matches the selected reference."
                    }
                  />
                </Show>
                <For each={diffs()}>{(diff) => <DiffFile diff={diff} />}</For>
              </div>
            </Show>

            {/* --------------------------------- Git --------------------------------- */}
            <Show when={tab() === "git"}>
              <div class="space-y-3">
                <Show when={vcsLoading() && !vcs()}>
                  <div class="flex items-center gap-2 py-6 text-[12px] text-ink-faint">
                    <LoaderCircle size={14} class="animate-spin" /> Loading Git status…
                  </div>
                </Show>
                <Show when={vcsError()}>
                  <div class="rounded-xl border border-red/25 bg-red/[0.06] px-3 py-2.5 text-[12px] leading-relaxed text-red">
                    {vcsError()}
                  </div>
                </Show>

                <Show when={!vcsError() && (!vcsLoading() || vcs())}>
                  <Show
                    when={isRepo()}
                    fallback={
                      <Show when={!vcsLoading()}>
                        <div class="space-y-2.5">
                          <SectionEmpty
                            title="Not a Git repository"
                            hint="This folder isn't under version control yet. Initialize Git to track changes, branch, and commit."
                          />
                          <button
                            type="button"
                            class="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-accent text-[12.5px] font-medium text-app-950 transition hover:bg-white disabled:opacity-50"
                            disabled={initing()}
                            onClick={() => void initVcs()}
                            data-testid="init-git"
                          >
                            <Show when={initing()} fallback={<GitBranch size={13.5} />}>
                              <LoaderCircle size={13.5} class="animate-spin" />
                            </Show>
                            Initialize Git repository
                          </button>
                        </div>
                      </Show>
                    }
                  >
                    {/* Branch control */}
                    <div class="space-y-2.5 rounded-xl border border-line-soft bg-app-900/60 p-3">
                      <div class="flex items-center gap-2">
                        <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-app-800 text-accent">
                          <GitBranch size={14} />
                        </span>
                        <div class="min-w-0 flex-1">
                          <div class="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
                            Current branch
                          </div>
                          <div class="truncate font-mono text-[12.5px] text-ink">
                            {branchInfo()?.current ?? "No commits yet"}
                          </div>
                        </div>
                        <Show when={branchInfo()?.default && branchInfo()?.default !== branchInfo()?.current}>
                          <span class="shrink-0 rounded-md border border-line-soft bg-app-950/60 px-1.5 py-0.5 font-mono text-[10px] text-ink-ghost">
                            default {branchInfo()!.default}
                          </span>
                        </Show>
                      </div>

                      <Show
                        when={(vcs()?.branches.length ?? 0) > 0}
                        fallback={
                          <p class="text-[11px] leading-relaxed text-ink-ghost">
                            No branches yet. Create the first commit to initialize{" "}
                            <span class="font-mono">{branchInfo()?.current ?? "this branch"}</span>.
                          </p>
                        }
                      >
                        <div class="space-y-1.5">
                          <div class="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
                            Branches
                          </div>
                          <div class="flex flex-wrap gap-1">
                            <For each={vcs()!.branches}>
                              {(branch) => {
                                const current = () => branch === branchInfo()?.current;
                                const switching = () => switchingTo() === branch;
                                return (
                                  <button
                                    type="button"
                                    class={cn(
                                      "inline-flex h-6.5 max-w-full items-center gap-1.5 rounded-md border px-2 font-mono text-[10.5px] transition disabled:cursor-default",
                                      current()
                                        ? "border-accent/40 bg-accent/10 text-ink"
                                        : "border-line-soft bg-app-950/50 text-ink-faint hover:border-line-strong hover:text-ink disabled:opacity-50",
                                    )}
                                    disabled={current() || busy()}
                                    title={current() ? "Current branch" : `Switch to ${branch}`}
                                    onClick={() => void checkoutBranch(branch)}
                                  >
                                    <Show
                                      when={switching()}
                                      fallback={
                                        current() ? <Check size={11} class="shrink-0 text-green" /> : <GitBranch size={11} class="shrink-0" />
                                      }
                                    >
                                      <LoaderCircle size={11} class="shrink-0 animate-spin" />
                                    </Show>
                                    <span class="truncate">{branch}</span>
                                  </button>
                                );
                              }}
                            </For>
                          </div>
                        </div>
                      </Show>

                      <div class="flex gap-1.5">
                        <input
                          class="h-8 min-w-0 flex-1 rounded-lg border border-line bg-app-950/70 px-2.5 font-mono text-[12px] text-ink outline-none placeholder:font-sans placeholder:text-ink-ghost focus:border-line-strong"
                          placeholder="New branch name"
                          value={branchDraft()}
                          maxlength={200}
                          spellcheck={false}
                          onInput={(e) => setBranchDraft(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void createBranch();
                            }
                          }}
                          aria-label="New branch name"
                        />
                        <button
                          type="button"
                          class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-app-800 px-2.5 text-[12px] font-medium text-ink-dim transition hover:border-line-strong hover:text-ink disabled:opacity-50"
                          disabled={!branchDraft().trim() || busy()}
                          onClick={() => void createBranch()}
                        >
                          <Show when={creatingBranch()} fallback={<GitBranchPlus size={13} />}>
                            <LoaderCircle size={13} class="animate-spin" />
                          </Show>
                          Create
                        </button>
                      </div>
                    </div>

                    <Show when={gitActionError()}>
                      <div class="whitespace-pre-wrap break-words rounded-xl border border-red/25 bg-red/[0.06] px-3 py-2.5 text-[11.5px] leading-relaxed text-red">
                        {gitActionError()}
                      </div>
                    </Show>

                    {/* Changed files + commit */}
                    <div class="flex items-center justify-between gap-2 pt-0.5">
                      <span class="text-[11px] text-ink-faint">
                        Changed files
                        <Show when={statusRows().length > 0}>
                          <span class="text-ink-ghost"> · {statusRows().length}</span>
                        </Show>
                      </span>
                    </div>

                    <Show
                      when={statusRows().length > 0}
                      fallback={<SectionEmpty title="Working tree clean" hint="No uncommitted changes in this project." />}
                    >
                      <div class="overflow-hidden rounded-xl border border-line-soft">
                        <For each={statusRows()}>
                          {(row, i) => (
                            <div
                              class={cn(
                                "flex items-center gap-2 px-2.5 py-1.5 text-[11.5px]",
                                i() > 0 && "border-t border-line-soft/60",
                              )}
                            >
                              <span
                                class={cn(
                                  "flex h-4 w-4 shrink-0 items-center justify-center rounded border font-mono text-[9px] font-bold uppercase",
                                  row.status === "added"
                                    ? "border-green/30 bg-green/10 text-green"
                                    : row.status === "deleted"
                                      ? "border-red/30 bg-red/10 text-red"
                                      : "border-blue/30 bg-blue/10 text-blue",
                                )}
                                title={row.status}
                              >
                                {row.status === "added" ? "+" : row.status === "deleted" ? "−" : "M"}
                              </span>
                              <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-dim" title={row.file}>
                                {row.file}
                              </span>
                              <Show when={row.additions !== null}>
                                <span class="font-mono text-[10px] tabular-nums text-green">+{row.additions}</span>
                              </Show>
                              <Show when={row.deletions !== null}>
                                <span class="font-mono text-[10px] tabular-nums text-red">−{row.deletions}</span>
                              </Show>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>

                    <div class="space-y-2 rounded-xl border border-line-soft bg-app-900/50 p-2.5">
                      <div class="flex items-center gap-1.5 text-[11px] font-medium text-ink-dim">
                        <GitCommitHorizontal size={13} class="text-ink-faint" />
                        Commit changes
                      </div>
                      <textarea
                        rows={2}
                        class="block w-full resize-none rounded-lg border border-line bg-app-950/70 px-2.5 py-2 text-[12px] leading-relaxed text-ink outline-none placeholder:text-ink-ghost focus:border-line-strong disabled:opacity-50"
                        placeholder="Commit message"
                        value={commitMessage()}
                        maxlength={500}
                        onInput={(e) => setCommitMessage(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            void commitChanges();
                          }
                        }}
                        aria-label="Commit message"
                      />
                      <button
                        type="button"
                        class="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-accent text-[12.5px] font-medium text-app-950 transition hover:bg-white disabled:bg-app-750 disabled:text-ink-ghost"
                        disabled={!commitMessage().trim() || statusRows().length === 0 || busy()}
                        onClick={() => void commitChanges()}
                        data-testid="commit-changes"
                      >
                        <Show when={committing()} fallback={<GitCommitHorizontal size={13.5} />}>
                          <LoaderCircle size={13.5} class="animate-spin" />
                        </Show>
                        Commit {statusRows().length > 0 ? `${statusRows().length} changed file${statusRows().length === 1 ? "" : "s"}` : "changes"}
                      </button>
                      <p class="text-[10.5px] leading-relaxed text-ink-ghost">
                        Stages all changes and commits on{" "}
                        <span class="font-mono">{branchInfo()?.current ?? "HEAD"}</span>.{" "}
                        <span class="hidden xl:inline">⌘/Ctrl + Enter</span>
                      </p>
                    </div>
                  </Show>
                </Show>

                <p class="truncate text-[10.5px] text-ink-ghost" title={project()?.path}>
                  {project() ? shortPath(project()!.path) : ""}
                </p>
              </div>
            </Show>

            {/* ------------------------------- Browser ------------------------------- */}
            <Show when={tab() === "browser"}>
              <BrowserPanel />
            </Show>

            {/* ------------------------------- Scripts ------------------------------- */}
            <Show when={tab() === "terminal"}>
              <div class="space-y-3">
                <p class="text-[11.5px] leading-relaxed text-ink-faint">
                  Saved commands for <span class="text-ink-dim">{project()?.name}</span>. Runs are captured with a
                  120-second timeout.
                </p>

                <div class="space-y-1.5 rounded-xl border border-line-soft bg-app-900/50 p-2.5">
                  <div class="flex gap-1.5">
                    <input
                      class="h-8 w-[38%] min-w-0 rounded-lg border border-line bg-app-950/70 px-2.5 text-[12px] text-ink outline-none placeholder:text-ink-ghost focus:border-line-strong"
                      placeholder="Name"
                      value={newName()}
                      maxlength={60}
                      onInput={(e) => setNewName(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void addScript();
                        }
                      }}
                      aria-label="Script name"
                    />
                    <input
                      class="h-8 min-w-0 flex-1 rounded-lg border border-line bg-app-950/70 px-2.5 font-mono text-[12px] text-ink outline-none placeholder:text-ink-ghost focus:border-line-strong"
                      placeholder="npm run dev"
                      value={newCommand()}
                      maxlength={1000}
                      onInput={(e) => setNewCommand(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void addScript();
                        }
                      }}
                      aria-label="Script command"
                    />
                    <button
                      type="button"
                      class="icon-btn !h-8 !w-8 shrink-0 border border-line bg-app-800 !text-ink-dim hover:!text-ink"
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
                </div>

                <Show when={scriptsLoading()}>
                  <div class="flex items-center gap-2 py-4 text-[12px] text-ink-faint">
                    <LoaderCircle size={14} class="animate-spin" /> Loading scripts…
                  </div>
                </Show>
                <Show when={!scriptsLoading() && scripts().length === 0}>
                  <SectionEmpty title="No scripts yet" hint="Add shortcuts like “dev”, “test”, or “typecheck” above." />
                </Show>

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
                            data-testid="run-script"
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
                            <div class="border-t border-line-soft/70 px-2.5 py-2">
                              <div class="mb-1 flex items-center gap-2 text-[10px] uppercase tracking-[0.12em] text-ink-ghost">
                                <span>
                                  {result().timedOut
                                    ? "Timed out"
                                    : result().exitCode === null
                                      ? "Finished"
                                      : `Exit ${result().exitCode}`}
                                </span>
                                <span
                                  class={cn(
                                    "rounded border px-1 py-px normal-case tracking-normal",
                                    !result().timedOut && result().exitCode === 0
                                      ? "border-green/25 bg-green/10 text-green"
                                      : "border-red/25 bg-red/10 text-red",
                                  )}
                                >
                                  {result().timedOut ? "timeout" : result().exitCode === 0 ? "ok" : "failed"}
                                </span>
                              </div>
                              <pre class="max-h-[220px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line-soft bg-app-950/70 p-2 font-mono text-[11px] leading-relaxed text-ink-dim scrollbar-thin">
                                {result().output || "(no output)"}
                              </pre>
                            </div>
                          )}
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </aside>
    </>
  );
}
