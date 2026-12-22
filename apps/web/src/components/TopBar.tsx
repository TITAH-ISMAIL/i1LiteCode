import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import {
  Archive,
  Check,
  ChevronDown,
  Ellipsis,
  Folder,
  GitBranch,
  GitBranchPlus,
  GitFork,
  Globe,
  Laptop,
  LoaderCircle,
  PanelBottom,
  PanelLeft,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Scissors,
  SquareMenu,
  Trash2,
  TriangleAlert,
} from "lucide-solid";
import { api, type VcsInfo } from "../lib/api";
import { cn } from "../lib/cn";
import {
  archiveThread,
  currentProject,
  deleteThread,
  forkThread,
  localUser,
  mobileSidebarOpen,
  opencode,
  projects,
  rightPanel,
  selectedThread,
  setMobileSidebarOpen,
  setNewProjectOpen,
  setProjectSettingsId,
  setProjectSettingsSection,
  setRightPanel,
  setSettingsOpen,
  setSidebarOpen,
  sidebarOpen,
  startNewThread,
  togglePinThread,
  upsertThreadLocal,
} from "../stores/app";
import { compactThread } from "../stores/chat";
import { requestConfirm } from "../stores/dialogs";
import { toast, toastError } from "../stores/toasts";

function initials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "•";
  const words = cleaned.split(/[\s_\-.]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${Array.from(words[0]!)[0] ?? ""}${Array.from(words[1]!)[0] ?? ""}`.toUpperCase();
  }
  return Array.from(cleaned).slice(0, 2).join("").toUpperCase();
}

function VSCodeIcon(props: { size?: number; class?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={props.size ?? 15}
      height={props.size ?? 15}
      fill="currentColor"
      class={props.class}
      aria-hidden="true"
    >
      <path d="M23.15 2.587 18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .326 8.74L3.899 12 .326 15.26a1 1 0 0 0 .001 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128 9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z" />
    </svg>
  );
}

function TopBarButton(props: {
  active?: boolean;
  title: string;
  onClick: () => void;
  children: any;
  testId?: string;
  muted?: boolean;
  amber?: boolean;
}) {
  return (
    <button
      type="button"
      class={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors",
        props.active
          ? "bg-[#0f0f0f] text-[#d4d4d4]"
          : props.amber
            ? "text-amber/90 hover:bg-white/[0.05] hover:text-amber"
            : "text-[#9a9a9a] hover:bg-white/[0.05] hover:text-ink",
        props.muted && "opacity-40",
      )}
      title={props.title}
      aria-label={props.title}
      aria-pressed={props.active ? "true" : undefined}
      onClick={props.onClick}
      data-testid={props.testId}
    >
      {props.children}
    </button>
  );
}

export function TopBar() {
  const [moreOpen, setMoreOpen] = createSignal(false);
  const [wsOpen, setWsOpen] = createSignal(false);
  const [projectsOpen, setProjectsOpen] = createSignal(false);
  const [editing, setEditing] = createSignal(false);
  const [draft, setDraft] = createSignal("");
  const [vcs, setVcs] = createSignal<VcsInfo | null>(null);
  const [vcsLoading, setVcsLoading] = createSignal(false);
  const [initingGit, setInitingGit] = createSignal(false);
  const [openingEditor, setOpeningEditor] = createSignal(false);
  let titleInput: HTMLInputElement | undefined;

  const thread = () => selectedThread();
  const project = () => currentProject();
  const connected = () => opencode().state === "connected";
  const repoAvailable = () => vcs()?.available === true;
  const branchName = () => vcs()?.info?.branch?.current ?? "";

  const toggleSidebar = () => {
    if (window.matchMedia("(max-width: 767px)").matches) {
      setMobileSidebarOpen(!mobileSidebarOpen());
    } else {
      setSidebarOpen(!sidebarOpen());
    }
  };

  const togglePanel = (tab: "changes" | "git" | "terminal" | "browser") => {
    setWsOpen(false);
    setRightPanel(rightPanel() === tab ? null : tab);
  };

  /* ------------------------------ rename ------------------------------ */

  const startEdit = () => {
    const current = thread();
    if (!current) return;
    setMoreOpen(false);
    setDraft(current.title);
    setEditing(true);
    queueMicrotask(() => {
      titleInput?.focus();
      titleInput?.select();
    });
  };

  const commitEdit = async () => {
    const current = thread();
    if (!current || !editing()) return;
    setEditing(false);
    const next = draft().trim();
    if (!next || next === current.title) return;
    try {
      const { thread: updated } = await api.updateThread(current.id, { title: next });
      upsertThreadLocal(updated);
    } catch (error) {
      toastError(error, "Could not rename thread");
    }
  };

  const cancelEdit = () => {
    setEditing(false);
    titleInput?.blur();
  };

  onMount(() => {
    const onRename = () => startEdit();
    window.addEventListener("i1litecode:rename-thread", onRename);
    onCleanup(() => window.removeEventListener("i1litecode:rename-thread", onRename));
  });

  createEffect(
    on(
      () => [selectedThread()?.id, wsOpen()] as const,
      () => {
        setEditing(false);
        setMoreOpen(false);
        if (!wsOpen()) setProjectsOpen(false);
      },
    ),
  );

  /* -------------------------- workspace popover ----------------------- */

  createEffect(
    on(
      () => [wsOpen(), project()?.id] as const,
      ([open, id]) => {
        if (!open || !id) {
          setVcs(null);
          setVcsLoading(false);
          return;
        }
        let cancelled = false;
        setVcsLoading(true);
        api
          .vcs(id)
          .then((result) => {
            if (!cancelled) setVcs(result);
          })
          .catch(() => {
            if (!cancelled) setVcs(null);
          })
          .finally(() => {
            if (!cancelled) setVcsLoading(false);
          });
        onCleanup(() => {
          cancelled = true;
        });
      },
    ),
  );

  const toggleWorkspace = () => {
    setMoreOpen(false);
    setProjectsOpen(false);
    setWsOpen((value) => !value);
  };

  const chooseProject = (projectId: string | null) => {
    setWsOpen(false);
    setProjectsOpen(false);
    startNewThread(projectId);
  };

  const openEditor = async () => {
    const current = project();
    if (!current || openingEditor()) return;
    setOpeningEditor(true);
    try {
      const result = await api.openEditor(current.id);
      toast("info", `Opening ${current.name}`, `Launching ${result.editor}…`);
      setWsOpen(false);
    } catch (error) {
      toastError(error, "Could not open editor");
    } finally {
      setOpeningEditor(false);
    }
  };

  const addProjectScript = () => {
    const current = project();
    if (!current) return;
    setWsOpen(false);
    setProjectSettingsSection("scripts");
    setProjectSettingsId(current.id);
  };

  const handleGitAction = async () => {
    const current = project();
    if (!current) return;
    if (repoAvailable()) {
      setRightPanel("git");
      setWsOpen(false);
      return;
    }
    if (initingGit()) return;
    setInitingGit(true);
    try {
      await api.initVcs(current.id);
      toast("success", "Git repository initialized", `Initialized in ${current.name}`);
      setRightPanel("git");
      setWsOpen(false);
    } catch (error) {
      toastError(error, "Could not initialize Git");
    } finally {
      setInitingGit(false);
    }
  };

  /* --------------------------- thread actions ------------------------- */

  const requestRename = () => {
    setMoreOpen(false);
    startEdit();
  };

  const doFork = async () => {
    setMoreOpen(false);
    const current = thread();
    if (current) await forkThread(current.id);
  };

  const doCompact = async () => {
    setMoreOpen(false);
    const current = thread();
    if (current) await compactThread(current);
  };

  const doPin = async () => {
    setMoreOpen(false);
    const current = thread();
    if (current) await togglePinThread(current.id);
  };

  const doArchive = () => {
    setMoreOpen(false);
    const current = thread();
    if (!current) return;
    requestConfirm({
      title: "Archive this thread?",
      message: `“${current.title || "Untitled thread"}” will be removed from your sidebar. Its OpenCode session stays stored locally.`,
      confirmLabel: "Archive",
      onConfirm: async () => {
        await archiveThread(current.id);
      },
    });
  };

  const doDelete = () => {
    setMoreOpen(false);
    const current = thread();
    if (!current) return;
    requestConfirm({
      title: "Delete this thread?",
      message: `“${current.title || "Untitled thread"}” and its conversation history will be permanently removed. This cannot be undone.`,
      confirmLabel: "Delete thread",
      danger: true,
      onConfirm: async () => {
        await deleteThread(current.id);
      },
    });
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    setWsOpen(false);
    setProjectsOpen(false);
    setMoreOpen(false);
  };

  onMount(() => document.addEventListener("keydown", handleKeyDown));
  onCleanup(() => document.removeEventListener("keydown", handleKeyDown));

  return (
    <header
      class="relative z-30 flex h-[52px] shrink-0 items-center justify-between gap-2 bg-app-950 px-3 sm:px-4"
      data-testid="topbar"
    >
      {/* Left: sidebar toggle (when hidden) + breadcrumb */}
      <div class="flex min-w-0 flex-1 items-center gap-1">
        <button
          type="button"
          class={cn(
            "icon-btn !h-7 !w-7 !text-[#9a9a9a]",
            sidebarOpen() ? "md:hidden" : "flex",
          )}
          title="Toggle sidebar (⌘B)"
          aria-label="Toggle sidebar"
          onClick={toggleSidebar}
          data-testid="sidebar-toggle"
        >
          <PanelLeft size={16.5} />
        </button>

        <div class="flex min-w-0 items-center">
          <button
            type="button"
            class="group flex h-8 min-w-0 max-w-[240px] items-center gap-2 rounded-lg px-1.5 text-left transition hover:bg-white/[0.045]"
            onClick={toggleWorkspace}
            title={project() ? `${project()!.name} — ${project()!.path}` : "Workspace menu"}
            aria-haspopup="menu"
            aria-expanded={wsOpen()}
            data-testid="workspace-button"
          >
            <Show
              when={project()}
              fallback={
                <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] bg-[#141414] text-[#8f8f8f]">
                  <Folder size={10.5} />
                </span>
              }
            >
              {(value) => (
                <span
                  class="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px]"
                  style={{
                    "background-color": `${value().color ?? "#60a5fa"}26`,
                    color: value().color ?? "#60a5fa",
                  }}
                >
                  <svg viewBox="0 0 12 12" width="10" height="10" fill="currentColor" aria-hidden="true">
                    <rect x="1" y="1" width="4" height="4" rx="1" />
                    <rect x="7" y="1" width="4" height="4" rx="1" />
                    <rect x="1" y="7" width="4" height="4" rx="1" />
                    <rect x="7" y="7" width="4" height="4" rx="1" />
                  </svg>
                </span>
              )}
            </Show>
            <span class="truncate text-[13.5px] font-medium text-ink">
              {project()?.name ?? "No project"}
            </span>
          </button>

          <span class="mx-1 text-[13.5px] text-[#6f6f6f]">/</span>

          <Show
            when={editing()}
            fallback={
              <button
                type="button"
                class="flex h-8 min-w-0 items-center rounded-lg px-1.5 text-left outline-none transition hover:bg-white/[0.045] focus-visible:ring-1 focus-visible:ring-line-strong"
                onClick={startEdit}
                disabled={!thread()}
                title={thread() ? "Click to rename thread" : undefined}
                data-testid="topbar-title"
              >
                <span class="truncate text-[13.5px] font-medium text-ink">
                  {thread() ? thread()!.title || "New thread" : "New thread"}
                </span>
              </button>
            }
          >
            <input
              ref={titleInput}
              class="h-7 w-[min(46vw,340px)] rounded-md border border-line-strong bg-[#0c0c0c] px-2 text-[13.5px] font-medium text-ink outline-none"
              value={draft()}
              maxlength={200}
              aria-label="Thread title"
              onInput={(event) => setDraft(event.currentTarget.value)}
              onBlur={() => void commitEdit()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void commitEdit();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  cancelEdit();
                }
                event.stopPropagation();
              }}
            />
          </Show>
        </div>
      </div>

      {/* Right: panel toggles + thread actions */}
      <div class="flex shrink-0 items-center gap-1.5">
        <Show when={!connected()}>
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1.5 rounded-lg border border-amber/25 bg-amber/[0.08] px-2 text-[11.5px] font-medium text-amber transition hover:bg-amber/[0.14]"
            onClick={() => setSettingsOpen(true)}
            title="OpenCode is not connected — open settings"
          >
            <Show
              when={opencode().state === "connecting"}
              fallback={<TriangleAlert size={12.5} />}
            >
              <LoaderCircle size={12.5} class="animate-spin" />
            </Show>
            <span class="hidden sm:inline">
              {opencode().state === "connecting" ? "Connecting…" : "OpenCode offline"}
            </span>
          </button>
        </Show>

        <div class="flex items-center gap-0.5">
          <TopBarButton
            title="Changes"
            active={rightPanel() === "changes"}
            onClick={() => togglePanel("changes")}
            testId="toggle-changes"
          >
            <SquareMenu size={16.5} />
          </TopBarButton>
          <TopBarButton
            title="Project scripts"
            active={rightPanel() === "terminal"}
            onClick={() => togglePanel("terminal")}
            testId="toggle-scripts"
          >
            <PanelBottom size={16.5} />
          </TopBarButton>
          <TopBarButton
            title="Git status"
            active={rightPanel() === "git"}
            onClick={() => togglePanel("git")}
            testId="toggle-git"
          >
            <GitBranch size={16} />
          </TopBarButton>
          <TopBarButton
            title="Browser"
            active={rightPanel() === "browser"}
            onClick={() => togglePanel("browser")}
            testId="toggle-browser"
          >
            <Globe size={16} />
          </TopBarButton>
        </div>

        <Show when={thread()}>
          <div class="relative ml-0.5">
            <TopBarButton
              title="Thread actions"
              active={moreOpen()}
              onClick={() => {
                setWsOpen(false);
                setMoreOpen((value) => !value);
              }}
              testId="thread-more-button"
            >
              <Ellipsis size={17} />
            </TopBarButton>
            <Show when={moreOpen()}>
              <div class="fixed inset-0 z-40" onClick={() => setMoreOpen(false)} />
              <div class="menu-surface absolute right-0 top-full z-50 mt-1.5 w-[196px] animate-scale-in overflow-hidden p-1.5">
                <button type="button" class="menu-item" onClick={requestRename}>
                  <Pencil size={13.5} />
                  Rename
                </button>
                <button type="button" class="menu-item" onClick={() => void doPin()}>
                  {thread()?.pinnedAt ? <PinOff size={13.5} /> : <Pin size={13.5} />}
                  {thread()?.pinnedAt ? "Unpin thread" : "Pin thread"}
                </button>
                <button type="button" class="menu-item" onClick={() => void doFork()}>
                  <GitFork size={13.5} />
                  Fork thread
                </button>
                <button type="button" class="menu-item" onClick={() => void doCompact()}>
                  <Scissors size={13.5} />
                  Compact context
                </button>
                <div class="my-1 h-px bg-line-soft" />
                <button type="button" class="menu-item" onClick={doArchive}>
                  <Archive size={13.5} />
                  Archive
                </button>
                <button type="button" class="menu-item menu-item-danger" onClick={doDelete}>
                  <Trash2 size={13.5} />
                  Delete
                </button>
              </div>
            </Show>
          </div>
        </Show>
      </div>

      {/* Workspace popover (i1LiteCode project menu) */}
      <Show when={wsOpen()}>
        <div class="fixed inset-0 z-40" onClick={() => setWsOpen(false)} />
        <div
          class="absolute right-3 top-[48px] z-50 w-[286px] origin-top-right animate-scale-in overflow-hidden rounded-[14px] border border-[#242424] bg-[#0a0a0a] shadow-[0_18px_52px_rgba(0,0,0,0.65)]"
          role="menu"
          data-testid="workspace-popover"
        >
          <div class="p-1.5">
            <button
              type="button"
              class="flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13px] text-[#c6c6c6] transition hover:bg-white/[0.045] hover:text-ink"
              onClick={() => setProjectsOpen((value) => !value)}
              aria-expanded={projectsOpen()}
              title="Switch project"
            >
              <Laptop size={15} class="shrink-0 text-[#a5a5a5]" />
              <span class="min-w-0 flex-1 truncate font-medium">{localUser()}</span>
              <Folder size={15} class="shrink-0 text-[#a5a5a5]" />
              <ChevronDown
                size={14}
                class={cn("shrink-0 text-[#a5a5a5] transition-transform", projectsOpen() && "rotate-180")}
              />
            </button>

            <Show when={projectsOpen()}>
              <div class="mx-1 mb-1.5 max-h-[220px] space-y-0.5 overflow-y-auto rounded-lg border border-[#1d1d1d] bg-[#070707] p-1 scrollbar-thin">
                <button
                  type="button"
                  class={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] transition",
                    project() === null
                      ? "bg-white/[0.06] text-ink"
                      : "text-[#b8b8b8] hover:bg-white/[0.04] hover:text-ink",
                  )}
                  onClick={() => chooseProject(null)}
                >
                  <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-[#121212] text-[#8f8f8f]">
                    <Folder size={11} />
                  </span>
                  <span class="min-w-0 flex-1 truncate">No project · scratch folder</span>
                  <Show when={project() === null}>
                    <Check size={13} class="shrink-0 text-ink" />
                  </Show>
                </button>
                <For each={projects()}>
                  {(item) => (
                    <button
                      type="button"
                      class={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] transition",
                        project()?.id === item.id
                          ? "bg-white/[0.06] text-ink"
                          : "text-[#b8b8b8] hover:bg-white/[0.04] hover:text-ink",
                      )}
                      onClick={() => chooseProject(item.id)}
                      title={item.path}
                    >
                      <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-[#121212] text-[9px] font-medium text-[#8f8f8f]">
                        {initials(item.name)}
                      </span>
                      <span class="min-w-0 flex-1 truncate">{item.name}</span>
                      <Show when={project()?.id === item.id}>
                        <Check size={13} class="shrink-0 text-ink" />
                      </Show>
                    </button>
                  )}
                </For>
                <button
                  type="button"
                  class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] text-[#b8b8b8] transition hover:bg-white/[0.04] hover:text-ink"
                  onClick={() => {
                    setWsOpen(false);
                    setProjectsOpen(false);
                    setNewProjectOpen(true);
                  }}
                >
                  <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border border-dashed border-[#2a2a2a] text-[#8f8f8f]">
                    <Plus size={11} />
                  </span>
                  <span>Add project…</span>
                </button>
              </div>
            </Show>

            <button
              type="button"
              class="flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13px] text-[#c6c6c6] transition hover:bg-white/[0.045] hover:text-ink disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#c6c6c6]"
              disabled={!project() || openingEditor()}
              onClick={() => void openEditor()}
              title={project() ? `Open ${project()!.name} in VS Code` : "Select a project first"}
            >
              <Show
                when={!openingEditor()}
                fallback={<LoaderCircle size={15} class="shrink-0 animate-spin text-[#a5a5a5]" />}
              >
                <VSCodeIcon size={15} class="shrink-0 text-[#1e9bf0]" />
              </Show>
              <span class="min-w-0 flex-1 truncate font-medium">Open in VS Code</span>
              <ChevronDown size={14} class="shrink-0 text-[#8f8f8f]" />
            </button>

            <button
              type="button"
              class="flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13px] text-[#c6c6c6] transition hover:bg-white/[0.045] hover:text-ink disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#c6c6c6]"
              disabled={!project()}
              onClick={addProjectScript}
              title={project() ? "Add a project script" : "Select a project first"}
            >
              <Plus size={15} class="shrink-0 text-[#a5a5a5]" />
              <span class="min-w-0 flex-1 truncate font-medium">Add project script</span>
            </button>
          </div>
          <div class="h-px bg-[#1a1a1a]" />
          <div class="p-1.5">
            <button
              type="button"
              class="flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13px] text-[#c6c6c6] transition hover:bg-white/[0.045] hover:text-ink disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[#c6c6c6]"
              disabled={!project() || initingGit()}
              onClick={() => void handleGitAction()}
              title={
                !project()
                  ? "Select a project first"
                  : repoAvailable()
                    ? "Open Git panel"
                    : "Initialize a Git repository in this project"
              }
            >
              <Show
                when={!initingGit()}
                fallback={<LoaderCircle size={15} class="shrink-0 animate-spin text-[#a5a5a5]" />}
              >
                <Show
                  when={repoAvailable()}
                  fallback={<GitBranchPlus size={15} class="shrink-0 text-[#a5a5a5]" />}
                >
                  <GitBranch size={15} class="shrink-0 text-[#a5a5a5]" />
                </Show>
              </Show>
              <span class="min-w-0 flex-1 truncate font-medium">
                {repoAvailable() ? (branchName() ? `Git · ${branchName()}` : "Open Git panel") : "Initialize Git"}
              </span>
              <Show when={vcsLoading() && !initingGit()}>
                <LoaderCircle size={12} class="shrink-0 animate-spin text-ink-ghost" />
              </Show>
            </button>
          </div>
        </div>
      </Show>
    </header>
  );
}
