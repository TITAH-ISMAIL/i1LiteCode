import { Show, createEffect, on, onCleanup, onMount } from "solid-js";
import { LoaderCircle, RefreshCw, WifiOff } from "lucide-solid";
import {
  bootstrapApp,
  mobileSidebarOpen,
  opencode,
  ready,
  rightPanel,
  selectedThread,
  setMobileSidebarOpen,
  setSidebarOpen,
  sidebarOpen,
  startNewThread,
  syncFromLocation,
} from "./stores/app";
import { loadConversation } from "./stores/chat";
import { startStream, reconnectOpenCode } from "./stores/stream";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { EmptyView } from "./components/EmptyView";
import { ThreadView } from "./components/ThreadView";
import { RightPanel } from "./components/RightPanel";
import { SettingsModal } from "./components/SettingsModal";
import { NewProjectModal } from "./components/NewProjectModal";
import { ProjectSettingsModal } from "./components/ProjectSettingsModal";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { Toasts } from "./components/Toasts";
import { Logo } from "./components/Logo";

function ConnectionBanner() {
  const state = () => opencode().state;
  return (
    <Show when={state() !== "connected"}>
      <div class="flex shrink-0 items-center justify-center gap-2.5 border-b border-amber/20 bg-amber/[0.06] px-3 py-2 text-center text-[12px] text-amber">
        <WifiOff size={13} class="shrink-0" />
        <span class="min-w-0">
          {state() === "connecting"
            ? "Connecting to OpenCode…"
            : `OpenCode is disconnected${opencode().error ? ` — ${opencode().error}` : ""}`}
        </span>
        <Show when={state() === "disconnected"}>
          <button
            type="button"
            class="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber/30 bg-amber/10 px-2 py-0.5 text-[11px] font-medium transition hover:bg-amber/20"
            onClick={() => void reconnectOpenCode()}
          >
            <RefreshCw size={11} /> Reconnect
          </button>
        </Show>
        <Show when={state() === "connecting"}>
          <LoaderCircle size={12} class="animate-spin" />
        </Show>
      </div>
    </Show>
  );
}

export function App() {
  onMount(() => {
    void bootstrapApp();
    const stopStream = startStream();

    const onPopState = () => syncFromLocation();
    window.addEventListener("popstate", onPopState);

    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        if (window.matchMedia("(max-width: 767px)").matches && !mobileSidebarOpen()) {
          setMobileSidebarOpen(true);
        } else if (!sidebarOpen()) {
          setSidebarOpen(true);
        }
        queueMicrotask(() => {
          document.getElementById("thread-search-input")?.focus();
        });
      } else if (key === "n") {
        event.preventDefault();
        startNewThread();
      } else if (key === "b") {
        event.preventDefault();
        if (window.matchMedia("(max-width: 767px)").matches) setMobileSidebarOpen((v) => !v);
        else setSidebarOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    onCleanup(() => {
      stopStream();
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("keydown", onKeyDown);
    });
  });

  // Load/reset conversation state whenever the selected thread changes
  // (including when its OpenCode session first appears).
  createEffect(
    on(selectedThread, (thread) => {
      void loadConversation(thread);
    }),
  );

  return (
    <div class="flex h-full overflow-hidden bg-app-950 text-ink" data-testid="app">
      <Show
        when={ready()}
        fallback={
          <div class="flex flex-1 flex-col items-center justify-center gap-4">
            <Logo size={52} class="!rounded-[14px]" />
            <div class="flex items-center gap-2 text-[12.5px] text-ink-faint">
              <LoaderCircle size={14} class="animate-spin" />
              Loading your workspace…
            </div>
          </div>
        }
      >
        <Sidebar />

        <div class="flex min-w-0 flex-1 flex-col">
          <TopBar />
          <ConnectionBanner />
          <div class="flex min-h-0 flex-1">
            <main class="flex min-w-0 flex-1 flex-col overflow-hidden">
              <Show when={selectedThread()} fallback={<EmptyView />}>
                <ThreadView />
              </Show>
            </main>

            <Show when={rightPanel() !== null}>
              <RightPanel />
            </Show>
          </div>
        </div>
      </Show>

      <SettingsModal />
      <NewProjectModal />
      <ProjectSettingsModal />
      <ConfirmDialog />
      <Toasts />
    </div>
  );
}
