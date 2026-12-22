import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { Portal } from "solid-js/web";
import type { ThreadDTO } from "@i1litecode/shared";
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronUp,
  CircleArrowDown,
  Copy,
  Ellipsis,
  FolderPlus,
  GitBranch,
  GitFork,
  ListFilter,
  LoaderCircle,
  PanelLeft,
  Pencil,
  Pin,
  PinOff,
  Scissors,
  Search,
  Settings,
  SquarePen,
  Terminal,
  Trash2,
  X,
} from "lucide-solid";
import {
  archiveThread,
  deleteThread,
  filteredThreads,
  forkThread,
  opencode,
  projectForThread,
  projects,
  renameThread,
  searchQuery,
  selectThread,
  selectedThreadId,
  setMobileSidebarOpen,
  setNewProjectOpen,
  setRightPanel,
  setSearchQuery,
  setSettingsOpen,
  setSidebarOpen,
  sidebarOpen,
  threads,
  togglePinThread,
  workingCount,
  startNewThread,
  mobileSidebarOpen,
  streamStatus,
} from "../stores/app";
import { api } from "../lib/api";
import { compactThread } from "../stores/chat";
import { reconnectOpenCode } from "../stores/stream";
import { requestConfirm } from "../stores/dialogs";
import { formatDateTime, relativeTime, statusLabel } from "../lib/format";
import { cn } from "../lib/cn";
import { toast, toastError } from "../stores/toasts";

interface MenuState {
  threadId: string;
  x: number;
  y: number;
}

type ThreadFilter = "all" | "working" | "pinned";

const LIST_LIMIT = 10;

function initials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "•";
  const words = cleaned.split(/[\s_\-.]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${Array.from(words[0]!)[0] ?? ""}${Array.from(words[1]!)[0] ?? ""}`.toUpperCase();
  }
  return Array.from(cleaned).slice(0, 2).join("").toUpperCase();
}

export function Sidebar() {
  const [menu, setMenu] = createSignal<MenuState | null>(null);
  const [renamingId, setRenamingId] = createSignal<string | null>(null);
  const [renameDraft, setRenameDraft] = createSignal("");
  const [filterOpen, setFilterOpen] = createSignal(false);
  const [threadFilter, setThreadFilter] = createSignal<ThreadFilter>("all");
  const [expanded, setExpanded] = createSignal(false);
  const [settledCollapsed, setSettledCollapsed] = createSignal(false);
  const [statsOpen, setStatsOpen] = createSignal(false);
  const [branchByProject, setBranchByProject] = createSignal<Record<string, string>>({});
  const requestedBranches = new Set<string>();
  let listRef: HTMLDivElement | undefined;
  let renameInput: HTMLInputElement | undefined;
  let renameCommitted = false;

  const menuThread = createMemo(() => {
    const state = menu();
    if (!state) return null;
    return filteredThreads().find((thread) => thread.id === state.threadId) ?? null;
  });

  const scopedThreads = createMemo(() => {
    const mode = threadFilter();
    const list = filteredThreads();
    if (mode === "working") return list.filter((thread) => thread.status === "working");
    if (mode === "pinned") return list.filter((thread) => Boolean(thread.pinnedAt));
    return list;
  });

  const activeThreads = createMemo(() => scopedThreads().filter((thread) => thread.status === "working"));
  const settledThreads = createMemo(() => scopedThreads().filter((thread) => thread.status !== "working"));
  const settledVisible = createMemo(() =>
    expanded() ? settledThreads() : settledThreads().slice(0, LIST_LIMIT),
  );
  const hiddenCount = () => Math.max(0, settledThreads().length - LIST_LIMIT);

  /* Fetch branch names lazily for the working thread cards. */
  createEffect(() => {
    const ids = new Set(
      activeThreads()
        .map((thread) => thread.projectId)
        .filter((id): id is string => Boolean(id)),
    );
    for (const id of ids) {
      if (requestedBranches.has(id)) continue;
      requestedBranches.add(id);
      void api
        .vcs(id)
        .then((result) => {
          setBranchByProject((current) => ({
            ...current,
            [id]: result?.info?.branch?.current ?? "",
          }));
        })
        .catch(() => {
          requestedBranches.delete(id);
        });
    }
  });

  const branchFor = (thread: ThreadDTO) =>
    thread.projectId ? (branchByProject()[thread.projectId] ?? "") : "";

  const copyBranch = async (thread: ThreadDTO, event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const branch = branchFor(thread);
    if (!branch) return;
    try {
      await navigator.clipboard.writeText(branch);
      toast("success", "Branch copied", branch);
    } catch {
      toastError(null, "Could not copy branch name");
    }
  };

  const toggleSidebar = () => {
    if (window.matchMedia("(max-width: 767px)").matches) setMobileSidebarOpen(false);
    else setSidebarOpen(false);
  };

  const openMenu = (event: MouseEvent, thread: ThreadDTO) => {
    event.stopPropagation();
    event.preventDefault();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({
      threadId: thread.id,
      x: Math.min(rect.right, window.innerWidth - 8),
      y: Math.min(rect.bottom + 4, window.innerHeight - 290),
    });
  };

  const beginRename = (thread: ThreadDTO) => {
    setMenu(null);
    renameCommitted = false;
    setRenameDraft(thread.title);
    setRenamingId(thread.id);
    queueMicrotask(() => {
      renameInput?.focus();
      renameInput?.select();
    });
  };

  const commitRename = async () => {
    if (renameCommitted) return;
    const id = renamingId();
    if (!id) return;
    renameCommitted = true;
    const title = renameDraft().trim();
    const thread = filteredThreads().find((item) => item.id === id);
    setRenamingId(null);
    if (!title || (thread && title === thread.title)) return;
    try {
      await renameThread(id, title);
    } catch (error) {
      toastError(error, "Could not rename thread");
    }
  };

  const cancelRename = () => {
    renameCommitted = true;
    setRenamingId(null);
  };

  const confirmDelete = (thread: ThreadDTO) => {
    setMenu(null);
    requestConfirm({
      title: "Delete this thread?",
      message: `“${thread.title || "Untitled thread"}” and its conversation history will be permanently removed. This cannot be undone.`,
      confirmLabel: "Delete thread",
      danger: true,
      onConfirm: async () => {
        await deleteThread(thread.id);
      },
    });
  };

  const confirmArchive = (thread: ThreadDTO) => {
    setMenu(null);
    requestConfirm({
      title: "Archive this thread?",
      message: `“${thread.title || "Untitled thread"}” will be removed from your sidebar. Its OpenCode session stays stored locally.`,
      confirmLabel: "Archive",
      onConfirm: async () => {
        await archiveThread(thread.id);
      },
    });
  };

  const forkFromMenu = async (thread: ThreadDTO) => {
    setMenu(null);
    await forkThread(thread.id);
  };

  const compactFromMenu = async (thread: ThreadDTO) => {
    setMenu(null);
    await compactThread(thread);
  };

  const togglePinFromMenu = async (thread: ThreadDTO) => {
    setMenu(null);
    await togglePinThread(thread.id);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if (menu()) setMenu(null);
    setFilterOpen(false);
    setStatsOpen(false);
  };
  onMount(() => document.addEventListener("keydown", handleKeyDown));
  onCleanup(() => document.removeEventListener("keydown", handleKeyDown));

  /* Scroll the selected thread into view when selection changes from outside the sidebar. */
  createEffect(() => {
    const id = selectedThreadId();
    if (!id) return;
    const index = settledThreads().findIndex((thread) => thread.id === id);
    if (index >= LIST_LIMIT && !expanded()) setExpanded(true);
    queueMicrotask(() => {
      if (!listRef) return;
      const el = listRef.querySelector<HTMLElement>(`[data-thread-id="${id}"]`);
      if (el) el.scrollIntoView({ block: "nearest" });
    });
  });

  const connectionInfo = () => {
    const status = opencode();
    if (status.state === "connected") {
      return {
        dot: "bg-green",
        label: `OpenCode${status.version ? ` ${status.version}` : ""}`,
        sub: streamStatus() === "open" ? "Connected" : "Reconnecting stream…",
        connected: true,
      };
    }
    if (status.state === "connecting") {
      return { dot: "bg-amber animate-pulse", label: "Connecting to OpenCode…", sub: "Starting up", connected: false };
    }
    return {
      dot: "bg-red",
      label: "OpenCode disconnected",
      sub: "Open settings to reconnect",
      connected: false,
    };
  };

  const handleConnectionClick = () => {
    if (opencode().state === "disconnected") void reconnectOpenCode();
    else setSettingsOpen(true);
  };

  const filterOptions: Array<{ value: ThreadFilter; label: string }> = [
    { value: "all", label: "All threads" },
    { value: "working", label: "Working" },
    { value: "pinned", label: "Pinned" },
  ];

  const renderRenameBox = (thread: ThreadDTO) => (
    <div class="px-2 py-1.5">
      <input
        ref={(el) => {
          renameInput = el;
          queueMicrotask(() => {
            el.focus();
            el.select();
          });
        }}
        class="h-7 w-full rounded-md border border-line-strong bg-[#0c0c0c] px-2 text-[13px] font-normal text-ink outline-none"
        value={renameDraft()}
        maxlength={200}
        aria-label="Rename thread"
        onClick={(event) => event.stopPropagation()}
        onInput={(event) => setRenameDraft(event.currentTarget.value)}
        onBlur={() => void commitRename()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commitRename();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancelRename();
          }
        }}
      />
    </div>
  );

  /* ------------------------- working thread card ------------------------- */

  const renderActiveThread = (thread: ThreadDTO) => {
    const project = () => projectForThread(thread);
    const selected = () => selectedThreadId() === thread.id;
    const isRenaming = () => renamingId() === thread.id;
    const activity = () => thread.lastMessageAt ?? thread.updatedAt;
    const branch = () => branchFor(thread);

    return (
      <div
        class={cn(
          "group relative rounded-[10px] border transition-colors",
          selected()
            ? "border-[#2d2d2d] bg-[#1a1a1a]"
            : "border-[#202020] bg-[#141414] hover:border-[#2a2a2a] hover:bg-[#181818]",
          isRenaming() && "border-[#333] bg-[#161616]",
        )}
        data-thread-id={thread.id}
        data-testid="thread-row"
        data-working="true"
      >
        <Show
          when={isRenaming()}
          fallback={
            <>
              <button
                type="button"
                class="flex w-full flex-col gap-1.5 rounded-[10px] px-2.5 pb-2 pt-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-line-strong"
                onClick={() => {
                  if (selected()) return;
                  selectThread(thread.id);
                }}
                onDblClick={(event) => {
                  event.preventDefault();
                  beginRename(thread);
                }}
                onContextMenu={(event) => openMenu(event, thread)}
              >
                <span class="flex min-w-0 items-center gap-1.5">
                  <span
                    class="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] text-[8.5px] font-semibold leading-none tracking-tight"
                    style={{
                      "background-color": project()?.color ? `${project()!.color}33` : "#242424",
                      color: project()?.color ?? "#9a9a9a",
                    }}
                    title={project()?.name ?? "Scratch folder"}
                  >
                    {project() ? initials(project()!.name) : <Terminal size={10} />}
                  </span>
                  <span class="min-w-0 flex-1 truncate text-[11.5px] leading-4 text-[#9a9a9a]">
                    {project()?.name ?? "Scratch folder"}
                  </span>
                  <span
                    class="shrink-0 text-[11px] tabular-nums leading-4 text-[#8f8f8f] transition group-hover:opacity-0"
                    title={statusLabel(thread.status)}
                  >
                    {relativeTime(activity())}
                  </span>
                </span>
                <span
                  dir="auto"
                  class="block truncate text-[13.5px] font-semibold leading-5 text-[#f1f1f1]"
                  title={thread.title || "New thread"}
                >
                  {thread.title || "New thread"}
                </span>
                <span class="flex min-w-0 items-center gap-1.5 pr-6 text-[11px] leading-4 text-[#8f8f8f]">
                  <GitBranch size={11.5} class="shrink-0" />
                  <span class="truncate">{branch() || (project() ? "No branch" : "Scratch")}</span>
                </span>
              </button>
              <button
                type="button"
                class="absolute bottom-[7px] right-2 flex h-6 w-6 items-center justify-center rounded-md text-[#9a9a9a] transition hover:bg-white/[0.07] hover:text-ink disabled:opacity-30"
                title={branch() ? `Copy branch “${branch()}”` : "No branch to copy"}
                aria-label="Copy branch name"
                disabled={!branch()}
                onClick={(event) => void copyBranch(thread, event)}
              >
                <Copy size={12.5} />
              </button>
              <button
                type="button"
                class={cn(
                  "absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-md bg-[#1a1a1a] text-[#a5a5a5] transition hover:bg-white/[0.08] hover:text-ink",
                  menu()?.threadId === thread.id
                    ? "opacity-100"
                    : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
                )}
                aria-label="Thread actions"
                title="Thread actions"
                onClick={(event) => openMenu(event, thread)}
              >
                <Ellipsis size={14} />
              </button>
            </>
          }
        >
          {renderRenameBox(thread)}
        </Show>
      </div>
    );
  };

  /* --------------------------- settled thread row ------------------------ */

  const renderSettledThread = (thread: ThreadDTO) => {
    const project = () => projectForThread(thread);
    const selected = () => selectedThreadId() === thread.id;
    const isRenaming = () => renamingId() === thread.id;
    const activity = () => thread.lastMessageAt ?? thread.updatedAt;
    const failed = () => thread.status === "error" || thread.status === "missing";

    return (
      <div
        class={cn(
          "group relative rounded-[8px] transition-colors",
          selected() ? "bg-[#1a1a1a]" : "hover:bg-white/[0.04]",
          isRenaming() && "bg-white/[0.05]",
        )}
        data-thread-id={thread.id}
        data-testid="thread-row"
      >
        <Show
          when={isRenaming()}
          fallback={
            <button
              type="button"
              class={cn(
                "flex h-9 w-full items-center gap-2 rounded-[8px] px-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-line-strong",
                selected() && "pr-1.5",
              )}
              onClick={() => {
                if (selected()) return;
                selectThread(thread.id);
              }}
              onDblClick={(event) => {
                event.preventDefault();
                beginRename(thread);
              }}
              onContextMenu={(event) => openMenu(event, thread)}
            >
              <span
                class={cn(
                  "flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[4px] text-[8.5px] font-medium leading-none tracking-tight",
                  selected() ? "bg-[#252525] text-[#b0b0b0]" : "bg-[#181818] text-[#858585]",
                )}
                title={project()?.name ?? "Scratch folder"}
              >
                {project() ? initials(project()!.name) : <Terminal size={10} />}
              </span>
              <Show when={selected()}>
                <span class="h-5 w-5 shrink-0" aria-hidden="true" />
              </Show>
              <span
                dir="auto"
                class={cn(
                  "min-w-0 flex-1 truncate text-[13px] leading-5 transition-colors",
                  selected() ? "text-[#f5f5f5]" : "text-[#b8b8b8] group-hover:text-[#e8e8e8]",
                )}
                title={thread.title || "New thread"}
              >
                {thread.title || "New thread"}
              </span>
              <span
                class="flex shrink-0 items-center gap-1 text-[11.5px] tabular-nums text-[#8a8a8a] transition group-hover:opacity-0"
                title={formatDateTime(activity())}
              >
                <Show when={thread.pinnedAt}>
                  <Pin size={10} class="text-amber/70" />
                </Show>
                <Show when={failed()}>
                  <span class="h-1.5 w-1.5 rounded-full bg-red" aria-label={statusLabel(thread.status)} />
                </Show>
                {relativeTime(activity())}
              </span>
            </button>
          }
        >
          {renderRenameBox(thread)}
        </Show>

        <Show when={selected() && !isRenaming()}>
          <button
            type="button"
            class="absolute left-[38px] top-1/2 z-10 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-[#a5a5a5] transition hover:bg-white/[0.08] hover:text-ink"
            title="Rename thread"
            aria-label="Rename thread"
            onClick={(event) => {
              event.stopPropagation();
              beginRename(thread);
            }}
          >
            <Pencil size={12.5} />
          </button>
        </Show>

        <Show when={!isRenaming()}>
          <button
            type="button"
            class={cn(
              "absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[#9a9a9a] transition hover:bg-white/[0.07] hover:text-ink",
              menu()?.threadId === thread.id
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
            )}
            aria-label="Thread actions"
            title="Thread actions"
            onClick={(event) => openMenu(event, thread)}
          >
            <Ellipsis size={15} />
          </button>
        </Show>
      </div>
    );
  };

  return (
    <>
      {/* Mobile drawer backdrop */}
      <Show when={mobileSidebarOpen()}>
        <div
          class="fixed inset-0 z-40 animate-fade-in bg-black/70 md:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      </Show>

      <aside
        class={cn(
          "fixed inset-y-0 z-50 flex h-full w-[252px] shrink-0 flex-col border-r border-[#171717] bg-[#050505] transition-[left,margin] duration-200 ease-out md:relative md:inset-y-auto md:left-auto md:z-auto md:h-auto",
          mobileSidebarOpen() ? "left-0" : "-left-[252px]",
          sidebarOpen() ? "md:ml-0" : "md:-ml-[252px]",
        )}
        data-testid="sidebar"
        aria-label="Threads sidebar"
      >
        {/* Brand / navigation header */}
        <div class="flex h-11 shrink-0 items-center gap-1 px-3">
          <button
            type="button"
            class="icon-btn !h-7 !w-7 !text-[#a5a5a5]"
            title="Toggle sidebar (⌘B)"
            aria-label="Toggle sidebar"
            onClick={toggleSidebar}
          >
            <PanelLeft size={16.5} />
          </button>
          <button
            type="button"
            class="ml-1 flex min-w-0 items-center rounded-md px-1 py-1 text-left outline-none focus-visible:ring-1 focus-visible:ring-line-strong"
            onClick={() => startNewThread()}
            title="Go to new thread"
          >
            <span class="whitespace-nowrap text-[14.5px] leading-none tracking-[-0.01em]">
              <span class="font-semibold text-[#f2f4f7]">i1Lite</span><span class="font-normal text-[#a7a7a7]">Code</span>
            </span>
          </button>
          <div class="ml-1.5 flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              class="icon-btn !h-7 !w-7 !text-[#7d7d7d]"
              title="Back"
              aria-label="Go back"
              onClick={() => window.history.back()}
            >
              <ArrowLeft size={15} />
            </button>
            <button
              type="button"
              class="icon-btn !h-7 !w-7 !text-[#4a4a4a] hover:!text-ink"
              title="Forward"
              aria-label="Go forward"
              onClick={() => window.history.forward()}
            >
              <ArrowRight size={15} />
            </button>
          </div>
          <button
            type="button"
            class="icon-btn ml-auto !h-7 !w-7 md:hidden"
            title="Close sidebar"
            aria-label="Close sidebar"
            onClick={() => setMobileSidebarOpen(false)}
          >
            <X size={16} />
          </button>
        </div>

        {/* Search + quick actions */}
        <div class="relative flex h-10 shrink-0 items-center gap-2 px-3">
          <Search size={16} class="pointer-events-none shrink-0 text-[#8f8f8f]" />
          <input
            id="thread-search-input"
            type="text"
            class="h-8 min-w-0 flex-1 border-0 bg-transparent p-0 text-[13.5px] text-ink outline-none placeholder:font-normal placeholder:text-[#a5a5a5] focus:outline-none focus-visible:outline-none"
            placeholder="Search"
            value={searchQuery()}
            onInput={(event) => setSearchQuery(event.currentTarget.value)}
            aria-label="Search threads"
            data-testid="thread-search"
            autocomplete="off"
            spellcheck={false}
          />
          <Show when={searchQuery()}>
            <button
              type="button"
              class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#8f8f8f] transition hover:bg-white/[0.06] hover:text-ink"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              title="Clear search"
            >
              <X size={13} />
            </button>
          </Show>
          <div class="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              class={cn(
                "relative flex h-7 w-7 items-center justify-center rounded-lg transition hover:bg-white/[0.06] hover:text-ink",
                threadFilter() !== "all" ? "text-[#e5e5e5]" : "text-[#8f8f8f]",
              )}
              title="Filter threads"
              aria-label="Filter threads"
              aria-haspopup="menu"
              aria-expanded={filterOpen()}
              data-testid="thread-filter-button"
              onClick={() => setFilterOpen((value) => !value)}
            >
              <ListFilter size={15.5} />
              <Show when={threadFilter() !== "all"}>
                <span class="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-400" />
              </Show>
            </button>
            <button
              type="button"
              class="flex h-7 w-7 items-center justify-center rounded-lg text-[#8f8f8f] transition hover:bg-white/[0.06] hover:text-ink"
              title="Add project"
              aria-label="Add project"
              data-testid="new-project-button"
              onClick={() => {
                setFilterOpen(false);
                setNewProjectOpen(true);
              }}
            >
              <FolderPlus size={15.5} />
            </button>
            <button
              type="button"
              class="flex h-7 w-7 items-center justify-center rounded-lg text-[#8f8f8f] transition hover:bg-white/[0.06] hover:text-ink"
              title="New thread (⌘N)"
              aria-label="New thread"
              data-testid="new-thread-button"
              onClick={() => startNewThread()}
            >
              <SquarePen size={15.5} />
            </button>
          </div>

          <Show when={filterOpen()}>
            <div class="fixed inset-0 z-40" onClick={() => setFilterOpen(false)} />
            <div
              class="menu-surface absolute right-3 top-[42px] z-50 w-[186px] animate-scale-in p-1.5"
              role="menu"
              data-testid="thread-filter-menu"
            >
              <div class="px-2 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
                Show threads
              </div>
              <For each={filterOptions}>
                {(option) => (
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={threadFilter() === option.value}
                    class="menu-item justify-between"
                    onClick={() => {
                      setThreadFilter(option.value);
                      setFilterOpen(false);
                    }}
                  >
                    <span>{option.label}</span>
                    <Show when={threadFilter() === option.value}>
                      <Check size={13} />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>

        {/* T3 Code-style layout: working cards at the top, settled threads docked at the bottom */}
        <div class="flex min-h-0 flex-1 flex-col overflow-hidden px-3 pb-1">
          <Show
            when={scopedThreads().length > 0}
            fallback={
              <div class="flex flex-1 flex-col items-center justify-center px-2 pb-8">
                <Show
                  when={searchQuery().trim() || threadFilter() !== "all"}
                  fallback={
                    <>
                      <SquarePen size={16} class="mb-2.5 text-[#555]" />
                      <p class="text-[13px] text-[#9a9a9a]">No threads yet</p>
                      <p class="mt-1 text-[11.5px] leading-relaxed text-[#6f6f6f]">
                        Start a conversation and it will show up here.
                      </p>
                    </>
                  }
                >
                  <Search size={16} class="mb-2.5 text-[#555]" />
                  <p class="text-[13px] text-[#9a9a9a]">No matching threads</p>
                  <p class="mt-1 text-[11.5px] leading-relaxed text-[#6f6f6f]">
                    Try a different search or filter.
                  </p>
                </Show>
              </div>
            }
          >
            <Show when={activeThreads().length > 0}>
              <div
                class="flex max-h-[46%] shrink-0 flex-col gap-2 overflow-y-auto pb-2 pt-0.5 scrollbar-thin"
                data-testid="working-threads"
              >
                <For each={activeThreads()}>{(thread) => renderActiveThread(thread)}</For>
              </div>
            </Show>

            <Show when={settledThreads().length > 0}>
              <div class="mt-auto flex min-h-0 flex-col">
                <button
                  type="button"
                  class="flex h-8 shrink-0 items-center justify-between rounded-lg px-1.5 text-[12.5px] text-[#c2c2c2] transition hover:text-ink"
                  onClick={() => setSettledCollapsed((value) => !value)}
                  aria-expanded={!settledCollapsed()}
                  data-testid="settled-toggle"
                >
                  <span class="font-normal">Settled</span>
                  <span class="flex items-center gap-1.5 text-[11.5px] tabular-nums text-[#9a9a9a]">
                    {settledThreads().length}
                    <ChevronDown
                      size={13}
                      class={cn("text-[#9a9a9a] transition-transform", settledCollapsed() && "-rotate-90")}
                    />
                  </span>
                </button>
                <Show when={!settledCollapsed()}>
                  <div
                    ref={listRef}
                    class="min-h-0 overflow-y-auto pb-0.5 scrollbar-thin"
                    data-testid="thread-list"
                  >
                    <div class="flex flex-col gap-px">
                      <For each={settledVisible()}>{(thread) => renderSettledThread(thread)}</For>
                    </div>
                    <Show when={hiddenCount() > 0}>
                      <button
                        type="button"
                        class="flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-[12.5px] text-[#a5a5a5] transition hover:bg-white/[0.04] hover:text-ink"
                        onClick={() => setExpanded((value) => !value)}
                        data-testid="show-more-threads"
                      >
                        <Show when={!expanded()} fallback={<ChevronUp size={14} class="text-[#8f8f8f]" />}>
                          <ChevronDown size={14} class="text-[#8f8f8f]" />
                        </Show>
                        {expanded() ? "Show less" : `Show ${hiddenCount()} more`}
                      </button>
                    </Show>
                  </div>
                </Show>
              </div>
            </Show>
          </Show>
        </div>

        {/* Footer */}
        <div class="relative flex h-[52px] shrink-0 items-center justify-between px-4 pb-1 pt-1">
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="icon-btn !h-7 !w-7 !text-[#8f8f8f]"
              title="Settings"
              aria-label="Settings"
              data-testid="open-settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings size={16} />
            </button>
            <button
              type="button"
              class="icon-btn !h-7 !w-7 !text-[#8f8f8f]"
              title="Git status & changes"
              aria-label="Git status"
              onClick={() => setRightPanel("git")}
            >
              <GitBranch size={16} />
            </button>
            <button
              type="button"
              class={cn(
                "icon-btn !h-7 !w-7",
                statsOpen() ? "!bg-white/[0.06] !text-ink" : "!text-[#8f8f8f]",
              )}
              title="Workspace status"
              aria-label="Workspace status"
              aria-expanded={statsOpen()}
              onClick={() => setStatsOpen((value) => !value)}
            >
              <ChartColumn size={16} />
            </button>
          </div>
          <button
            type="button"
            class="relative flex h-8 w-8 items-center justify-center rounded-full bg-[#0e0e0e] text-[#d9d9d9] transition hover:bg-[#181818] hover:text-white"
            title={`${connectionInfo().label} — ${connectionInfo().sub}. Click to ${connectionInfo().connected ? "open settings" : "reconnect"}.`}
            aria-label={`${connectionInfo().label}. ${connectionInfo().sub}`}
            data-testid="connection-button"
            onClick={handleConnectionClick}
          >
            <CircleArrowDown size={19} strokeWidth={1.9} />
            <Show when={!connectionInfo().connected}>
              <span
                class={cn(
                  "absolute right-0.5 top-0.5 h-2 w-2 rounded-full ring-2 ring-[#050505]",
                  connectionInfo().dot,
                )}
              />
            </Show>
          </button>

          <Show when={statsOpen()}>
            <div class="fixed inset-0 z-40" onClick={() => setStatsOpen(false)} />
            <div
              class="menu-surface absolute bottom-[54px] left-3 z-50 w-[236px] animate-scale-in p-3"
              data-testid="workspace-status-popover"
            >
              <div class="flex items-center gap-2">
                <span class={cn("h-2 w-2 rounded-full", connectionInfo().dot)} />
                <span class="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">
                  {connectionInfo().label}
                </span>
                <Show when={streamStatus() === "reconnecting" || opencode().state === "connecting"}>
                  <LoaderCircle size={12} class="animate-spin text-[#8f8f8f]" />
                </Show>
              </div>
              <p class="mt-1 text-[11.5px] text-[#8f8f8f]">{connectionInfo().sub}</p>
              <div class="my-2.5 h-px bg-[#1c1c1c]" />
              <div class="grid grid-cols-3 gap-2 text-center">
                <div class="rounded-lg border border-[#1d1d1d] bg-[#0d0d0d] px-1 py-2">
                  <div class="text-[15px] font-medium tabular-nums text-ink">{projects().length}</div>
                  <div class="mt-0.5 text-[10.5px] text-[#8f8f8f]">Projects</div>
                </div>
                <div class="rounded-lg border border-[#1d1d1d] bg-[#0d0d0d] px-1 py-2">
                  <div class="text-[15px] font-medium tabular-nums text-ink">{threads().length}</div>
                  <div class="mt-0.5 text-[10.5px] text-[#8f8f8f]">Threads</div>
                </div>
                <div class="rounded-lg border border-[#1d1d1d] bg-[#0d0d0d] px-1 py-2">
                  <div class="text-[15px] font-medium tabular-nums text-ink">{workingCount()}</div>
                  <div class="mt-0.5 text-[10.5px] text-[#8f8f8f]">Working</div>
                </div>
              </div>
              <Show when={opencode().state === "disconnected"}>
                <button
                  type="button"
                  class="mt-2.5 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-[#111] text-[12px] font-medium text-ink transition hover:bg-[#181818]"
                  onClick={() => {
                    setStatsOpen(false);
                    void reconnectOpenCode();
                  }}
                >
                  Reconnect OpenCode
                </button>
              </Show>
            </div>
          </Show>
        </div>
      </aside>

      {/* Thread actions menu (portal so it never clips inside the scroller) */}
      <Portal>
        <Show when={menu()}>
          {(state) => (
            <Show when={menuThread()}>
              {(thread) => (
                <>
                  <div
                    class="fixed inset-0 z-[80]"
                    onClick={() => setMenu(null)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setMenu(null);
                    }}
                  />
                  <div
                    class="menu-surface fixed z-[81] w-[194px] animate-scale-in overflow-hidden p-1.5"
                    style={{
                      left: `${Math.max(8, Math.min(state().x - 194, window.innerWidth - 202))}px`,
                      top: `${state().y}px`,
                    }}
                    role="menu"
                    data-testid="thread-menu"
                  >
                    <button
                      type="button"
                      class="menu-item"
                      onClick={() => beginRename(thread())}
                      role="menuitem"
                    >
                      <Pencil size={13.5} />
                      Rename
                    </button>
                    <button
                      type="button"
                      class="menu-item"
                      onClick={() => void togglePinFromMenu(thread())}
                      role="menuitem"
                    >
                      {thread().pinnedAt ? <PinOff size={13.5} /> : <Pin size={13.5} />}
                      {thread().pinnedAt ? "Unpin thread" : "Pin thread"}
                    </button>
                    <button
                      type="button"
                      class="menu-item"
                      onClick={() => void forkFromMenu(thread())}
                      role="menuitem"
                    >
                      <GitFork size={13.5} />
                      Fork thread
                    </button>
                    <button
                      type="button"
                      class="menu-item"
                      onClick={() => void compactFromMenu(thread())}
                      role="menuitem"
                    >
                      <Scissors size={13.5} />
                      Compact context
                    </button>
                    <div class="my-1 h-px bg-line-soft" />
                    <button
                      type="button"
                      class="menu-item"
                      onClick={() => confirmArchive(thread())}
                      role="menuitem"
                    >
                      <Archive size={13.5} />
                      Archive
                    </button>
                    <button
                      type="button"
                      class="menu-item menu-item-danger"
                      onClick={() => confirmDelete(thread())}
                      role="menuitem"
                    >
                      <Trash2 size={13.5} />
                      Delete
                    </button>
                  </div>
                </>
              )}
            </Show>
          )}
        </Show>
      </Portal>
    </>
  );
}
