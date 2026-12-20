import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, untrack } from "solid-js";
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronRight,
  Download,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  House,
  LoaderCircle,
  Monitor,
  Search,
  X,
} from "lucide-solid";
import { api, type BrowseResult } from "../lib/api";
import { cn } from "../lib/cn";
import { basename, shortPath } from "../lib/format";
import {
  createProject,
  newProjectOpen,
  projects,
  setComposerProject,
  setNewProjectOpen,
} from "../stores/app";
import { toast, toastError } from "../stores/toasts";
import { Modal } from "./Modal";

function PlaceIcon(props: { label: string }) {
  switch (props.label) {
    case "Home":
      return <House size={14} class="shrink-0" />;
    case "Desktop":
      return <Monitor size={14} class="shrink-0" />;
    case "Documents":
      return <FileText size={14} class="shrink-0" />;
    case "Downloads":
      return <Download size={14} class="shrink-0" />;
    case "Root":
      return <HardDrive size={14} class="shrink-0" />;
    default:
      return <Folder size={14} class="shrink-0" />;
  }
}

export function NewProjectModal() {
  const [data, setData] = createSignal<BrowseResult | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [manualPath, setManualPath] = createSignal("");
  const [name, setName] = createSignal("");
  const [creating, setCreating] = createSignal(false);
  const [filter, setFilter] = createSignal("");
  const [pathFocused, setPathFocused] = createSignal(false);
  const [pathSuggestOpen, setPathSuggestOpen] = createSignal(false);
  const [pathSuggestions, setPathSuggestions] = createSignal<Array<{ name: string; path: string }>>([]);
  const [completing, setCompleting] = createSignal(false);
  let seq = 0;
  let completeSeq = 0;
  let completeTimer: number | undefined;

  const browse = async (target?: string) => {
    const my = ++seq;
    if (completeTimer) window.clearTimeout(completeTimer);
    setPathSuggestOpen(false);
    setPathSuggestions([]);
    setLoading(true);
    setError(null);
    try {
      const result = await api.browse(target);
      if (my !== seq) return;
      setData(result);
      setManualPath(result.path);
    } catch (e) {
      if (my !== seq) return;
      setError(e instanceof Error ? e.message : "Could not browse folders");
    } finally {
      if (my === seq) setLoading(false);
    }
  };

  // Only run when the modal opens. Reading data()/manualPath() inside an
  // untracked callback avoids a browse → data update → browse loop that used
  // to reset the name/filter fields while typing.
  createEffect(
    on(newProjectOpen, (open) => {
      if (!open) return;
      const startPath = untrack(() => data()?.path);
      setFilter("");
      setName("");
      setError(null);
      setCreating(false);
      setPathFocused(false);
      setPathSuggestOpen(false);
      setPathSuggestions([]);
      void browse(startPath);
    }),
  );

  onCleanup(() => {
    if (completeTimer) window.clearTimeout(completeTimer);
  });

  const places = () => data()?.places ?? [];

  const entries = () => {
    const list = data()?.entries ?? [];
    const q = filter().trim().toLowerCase();
    if (!q) return list;
    return list.filter((entry) => entry.name.toLowerCase().includes(q));
  };

  const crumbs = createMemo(() => {
    const path = data()?.path;
    if (!path) return [];
    const parts = path.split("/").filter(Boolean);
    return parts.map((part, i) => ({
      label: part,
      path: `/${parts.slice(0, i + 1).join("/")}`,
      last: i === parts.length - 1,
    }));
  });

  const selectedFolderName = () => {
    const path = manualPath().trim();
    if (!path) return "";
    return basename(path.replace(/\/+$/, "")) || "/";
  };

  const showSuggestions = () =>
    pathFocused() &&
    pathSuggestOpen() &&
    pathSuggestions().length > 0 &&
    manualPath().trim() !== (data()?.path ?? "");

  const requestCompletions = (value: string) => {
    if (completeTimer) window.clearTimeout(completeTimer);
    const trimmed = value.trim();
    if (!trimmed) {
      setPathSuggestions([]);
      setPathSuggestOpen(false);
      setCompleting(false);
      return;
    }
    setCompleting(true);
    completeTimer = window.setTimeout(async () => {
      const my = ++completeSeq;
      try {
        const res = await api.completePath(trimmed);
        if (my !== completeSeq) return;
        setPathSuggestions(res.matches);
        setPathSuggestOpen(true);
      } catch {
        if (my !== completeSeq) return;
        setPathSuggestions([]);
        setPathSuggestOpen(false);
      } finally {
        if (my === completeSeq) setCompleting(false);
      }
    }, 130);
  };

  const handlePathInput = (value: string) => {
    setManualPath(value);
    if (error()) setError(null);
    requestCompletions(value);
  };

  const pickSuggestion = (path: string) => {
    setPathSuggestOpen(false);
    setPathFocused(false);
    void browse(path);
  };

  const submit = async () => {
    const path = manualPath().trim();
    if (!path || creating()) return;
    setCreating(true);
    setError(null);
    try {
      const project = await createProject({ path, ...(name().trim() ? { name: name().trim() } : {}) });
      setNewProjectOpen(false);
      setComposerProject(project.id);
      toast("success", `Project “${project.name}” added`, "New threads will run in this folder.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add project");
      toastError(e, "Could not add project");
    } finally {
      setCreating(false);
    }
  };

  const isChosen = (entryPath: string) =>
    manualPath().trim().replace(/\/+$/, "") === entryPath.replace(/\/+$/, "");

  const isCurrentPlace = (placePath: string) => data()?.path === placePath;

  return (
    <Modal
      open={newProjectOpen()}
      onClose={() => setNewProjectOpen(false)}
      title="Add a project"
      subtitle="Pick a folder to work in. Threads in this project run there with full file access."
      width="max-w-2xl"
      bodyClass="px-5 pb-5"
    >
      <div class="space-y-3">
        {/* Folder browser: places | path + folders */}
        <div class="grid grid-cols-1 overflow-hidden rounded-xl border border-[#1e1e1e] bg-[#060606] sm:grid-cols-[176px_minmax(0,1fr)]">
          {/* Places */}
          <div class="flex shrink-0 flex-row flex-wrap gap-0.5 border-b border-[#171717] bg-[#080808] p-2 sm:flex-col sm:flex-nowrap sm:border-b-0 sm:border-r">
            <div class="hidden px-2 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#666] sm:block">
              Places
            </div>
            <For each={places()}>
              {(place) => (
                <button
                  type="button"
                  class={cn(
                    "flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12.5px] transition",
                    isCurrentPlace(place.path)
                      ? "bg-white/[0.07] text-ink"
                      : "text-[#a5a5a5] hover:bg-white/[0.04] hover:text-ink",
                  )}
                  title={place.path}
                  onClick={() => void browse(place.path)}
                >
                  <PlaceIcon label={place.label} />
                  <span class="truncate">{place.label}</span>
                </button>
              )}
            </For>

            <Show when={projects().length > 0}>
              <div class="my-2 hidden h-px bg-[#171717] sm:block" />
              <div class="hidden px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#666] sm:block">
                Projects
              </div>
              <div class="hidden max-h-[150px] flex-col gap-0.5 overflow-y-auto scrollbar-thin sm:flex">
                <For each={projects()}>
                  {(project) => (
                    <button
                      type="button"
                      class={cn(
                        "flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[12.5px] transition",
                        isCurrentPlace(project.path)
                          ? "bg-white/[0.07] text-ink"
                          : "text-[#a5a5a5] hover:bg-white/[0.04] hover:text-ink",
                      )}
                      title={project.path}
                      onClick={() => void browse(project.path)}
                    >
                      <Folder size={14} class="shrink-0 text-[#8f8f8f]" />
                      <span class="truncate">{project.name}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>

            <div class="mt-auto hidden px-2 pb-1 pt-3 text-[10.5px] leading-relaxed text-[#5c5c5c] sm:block">
              Click a folder to open it. Use Select to choose a subfolder without opening it.
            </div>
          </div>

          {/* Path + folder list */}
          <div class="min-w-0 p-3">
            {/* Path bar with autocomplete */}
            <div class="relative flex items-center gap-1.5">
              <div class="relative min-w-0 flex-1">
                <FolderOpen
                  size={14.5}
                  class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8f8f8f]"
                />
                <input
                  class="h-9 w-full rounded-lg border border-[#242424] bg-[#0d0d0d] pl-9 pr-8 font-mono text-[12.5px] text-ink outline-none placeholder:font-sans placeholder:text-[#666] focus:border-[#3a3a3a]"
                  value={manualPath()}
                  placeholder="Type or paste a folder path…"
                  spellcheck={false}
                  autocomplete="off"
                  aria-label="Project folder path"
                  data-testid="project-path-input"
                  onInput={(e) => handlePathInput(e.currentTarget.value)}
                  onFocus={() => {
                    setPathFocused(true);
                    if (manualPath().trim() && manualPath().trim() !== (data()?.path ?? "")) {
                      requestCompletions(manualPath());
                    }
                  }}
                  onBlur={() => setPathFocused(false)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      setPathSuggestOpen(false);
                      void browse(manualPath().trim() || undefined);
                    } else if (e.key === "Escape" && showSuggestions()) {
                      e.preventDefault();
                      e.stopPropagation();
                      setPathSuggestOpen(false);
                    }
                  }}
                />
                <Show when={completing()}>
                  <LoaderCircle
                    size={12.5}
                    class="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-[#666]"
                  />
                </Show>
                <Show when={!completing() && manualPath()}>
                  <button
                    type="button"
                    class="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-[#777] transition hover:bg-white/[0.06] hover:text-ink"
                    title="Clear path"
                    aria-label="Clear path"
                    onClick={() => {
                      handlePathInput("");
                      setPathSuggestOpen(false);
                    }}
                  >
                    <X size={12.5} />
                  </button>
                </Show>

                <Show when={showSuggestions()}>
                  <div
                    class="menu-surface absolute left-0 right-0 top-[calc(100%+5px)] z-30 max-h-[210px] animate-scale-in overflow-y-auto p-1 scrollbar-thin"
                    role="listbox"
                    aria-label="Folder suggestions"
                    data-testid="project-path-suggestions"
                  >
                    <For each={pathSuggestions()}>
                      {(item) => (
                        <button
                          type="button"
                          class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition hover:bg-white/[0.05]"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => pickSuggestion(item.path)}
                        >
                          <Folder size={13} class="shrink-0 text-[#8f8f8f]" />
                          <span class="truncate text-[12.5px] text-[#d4d4d4]">{item.name}</span>
                          <span class="ml-auto hidden max-w-[55%] shrink-0 truncate font-mono text-[10px] text-[#666] sm:block">
                            {shortPath(item.path)}
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
              <button
                type="button"
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#242424] bg-[#101010] text-[#a5a5a5] transition hover:border-[#333] hover:text-ink disabled:cursor-default disabled:opacity-35"
                title="Parent folder"
                aria-label="Parent folder"
                disabled={!data()?.parent}
                onClick={() => void browse(data()!.parent!)}
              >
                <ArrowUp size={15} />
              </button>
              <button
                type="button"
                class="h-9 shrink-0 rounded-lg border border-[#242424] bg-[#101010] px-3 text-[12.5px] font-medium text-[#c6c6c6] transition hover:border-[#333] hover:text-ink"
                title="Open the typed path"
                onClick={() => void browse(manualPath().trim() || undefined)}
              >
                Go
              </button>
            </div>

            {/* Breadcrumbs */}
            <div class="mt-2 flex flex-wrap items-center gap-0.5 px-0.5 text-[11.5px] text-[#8f8f8f]">
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded px-1 py-0.5 transition hover:bg-white/[0.05] hover:text-ink"
                onClick={() => void browse()}
                title="Home directory"
              >
                <House size={11.5} /> Home
              </button>
              <For each={crumbs()}>
                {(crumb) => (
                  <>
                    <ChevronRight size={10.5} class="text-[#555]" />
                    <button
                      type="button"
                      class={cn(
                        "max-w-[150px] truncate rounded px-1 py-0.5 font-mono transition hover:bg-white/[0.05] hover:text-ink",
                        crumb.last ? "text-[#c6c6c6]" : "",
                      )}
                      title={crumb.path}
                      onClick={() => void browse(crumb.path)}
                    >
                      {crumb.label}
                    </button>
                  </>
                )}
              </For>
            </div>

            <Show when={error()}>
              <p class="mt-2 flex items-start gap-1.5 rounded-lg border border-red/20 bg-red/[0.06] px-2.5 py-2 text-[12px] leading-relaxed text-red">
                <AlertCircle size={13.5} class="mt-px shrink-0" />
                <span class="min-w-0 break-words">{error()}</span>
              </p>
            </Show>

            {/* Folder list */}
            <div class="mt-3 overflow-hidden rounded-xl border border-[#1c1c1c] bg-[#080808]">
              <div class="flex items-center gap-2 border-b border-[#181818] bg-[#0b0b0b] px-3 py-2">
                <Search size={13} class="shrink-0 text-[#777]" />
                <input
                  class="h-6 min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-[#666]"
                  placeholder="Filter folders…"
                  value={filter()}
                  onInput={(e) => setFilter(e.currentTarget.value)}
                  aria-label="Filter folders"
                />
                <Show when={filter()}>
                  <button
                    type="button"
                    class="flex h-5 w-5 items-center justify-center rounded text-[#777] hover:bg-white/[0.06] hover:text-ink"
                    title="Clear filter"
                    aria-label="Clear filter"
                    onClick={() => setFilter("")}
                  >
                    <X size={11.5} />
                  </button>
                </Show>
                <Show when={loading()}>
                  <LoaderCircle size={13} class="shrink-0 animate-spin text-[#888]" />
                </Show>
                <span class="shrink-0 text-[11px] tabular-nums text-[#666]">{entries().length}</span>
              </div>
              <div class="max-h-[214px] min-h-[132px] overflow-y-auto p-1 scrollbar-thin">
                <Show when={!loading() && !error() && entries().length === 0}>
                  <div class="flex h-[124px] flex-col items-center justify-center gap-1 px-3 text-center">
                    <Folder size={16} class="text-[#4a4a4a]" />
                    <p class="text-[12px] text-[#8a8a8a]">
                      {filter().trim() ? "No folders match your filter." : "No subfolders here."}
                    </p>
                    <p class="text-[11px] text-[#5f5f5f]">Use “{selectedFolderName() || "this folder"}” to add this folder as a project.</p>
                  </div>
                </Show>
                <For each={entries()}>
                  {(entry) => {
                    const chosen = () => isChosen(entry.path);
                    return (
                      <div
                        class={cn(
                          "group flex items-center gap-1 rounded-lg pr-1 transition hover:bg-white/[0.04]",
                          chosen() && "bg-white/[0.055]",
                        )}
                      >
                        <button
                          type="button"
                          class="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-[7px] text-left"
                          title={`Open ${entry.path}`}
                          onClick={() => void browse(entry.path)}
                        >
                          <Folder size={14} class="shrink-0 text-[#7f7f7f] transition group-hover:text-[#c6c6c6]" />
                          <span class="truncate text-[13px] text-[#c6c6c6] transition group-hover:text-ink">
                            {entry.name}
                          </span>
                        </button>
                        <button
                          type="button"
                          class={cn(
                            "inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11.5px] font-medium transition",
                            chosen()
                              ? "border-[#3a3a3a] bg-[#181818] text-ink"
                              : "border-transparent text-[#777] hover:border-[#2c2c2c] hover:bg-[#111] hover:text-ink",
                          )}
                          title={
                            chosen()
                              ? `“${entry.name}” is selected as the project folder`
                              : `Select “${entry.name}” as the project folder`
                          }
                          aria-label={`Select ${entry.name} as the project folder`}
                          aria-pressed={chosen()}
                          onClick={() => setManualPath(entry.path)}
                        >
                          <Show when={chosen()}>
                            <Check size={11} />
                          </Show>
                          {chosen() ? "Selected" : "Select"}
                        </button>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>

            <input
              class="mt-3 h-9 w-full rounded-lg border border-[#242424] bg-[#0d0d0d] px-3 text-[12.5px] text-ink outline-none placeholder:text-[#666] focus:border-[#3a3a3a]"
              placeholder={
                manualPath().trim()
                  ? `Project name (optional) — defaults to “${selectedFolderName()}”`
                  : "Project name (optional)"
              }
              value={name()}
              maxlength={80}
              onInput={(e) => setName(e.currentTarget.value)}
              aria-label="Project name (optional)"
            />
          </div>
        </div>

        {/* Selected folder preview + actions */}
        <div class="flex flex-wrap items-center justify-between gap-3 pt-0.5">
          <div class="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] text-[#888]">
            <Check size={12} class={cn("shrink-0", manualPath().trim() ? "text-[#a5a5a5]" : "text-[#3f3f3f]")} />
            <Show when={manualPath().trim()} fallback={<span>Choose a folder to add as a project.</span>}>
              <span class="truncate font-mono text-[#b8b8b8]" title={manualPath()}>
                {manualPath()}
              </span>
            </Show>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <button
              type="button"
              class="h-8 rounded-lg border border-[#242424] bg-[#101010] px-3 text-[12.5px] font-medium text-[#c6c6c6] transition hover:border-[#333] hover:text-ink"
              onClick={() => setNewProjectOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#f5f5f5] px-3.5 text-[12.5px] font-medium text-black transition hover:bg-white disabled:cursor-default disabled:bg-[#1e1e1e] disabled:text-[#6b6b6b]"
              disabled={!manualPath().trim() || creating()}
              onClick={() => void submit()}
              data-testid="create-project"
            >
              <Show when={creating()} fallback={<Folder size={13.5} />}>
                <LoaderCircle size={13.5} class="animate-spin" />
              </Show>
              Add project
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
