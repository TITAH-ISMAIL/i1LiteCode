import { createMemo, createSignal } from "solid-js";
import type {
  AccessMode,
  AppSettings,
  CatalogDTO,
  ModelDTO,
  ModelRef,
  OpenCodeStatus,
  ProjectDTO,
  RightPanelTab,
  StreamEvent,
  ThreadDTO,
  ThreadStatus,
} from "@i1litecode/shared";
import { modelKey } from "@i1litecode/shared";
import { api } from "../lib/api";
import { toast, toastError } from "./toasts";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  defaultModel: null,
  defaultAgent: "build",
  defaultAccessMode: "full",
  lastProjectId: null,
  lastThreadId: null,
};

const EMPTY_CATALOG: CatalogDTO = {
  models: [],
  defaultModelKey: null,
  agents: [],
  commands: [],
  skills: [],
};

export const [ready, setReady] = createSignal(false);
export const [projects, setProjects] = createSignal<ProjectDTO[]>([]);
export const [threads, setThreads] = createSignal<ThreadDTO[]>([]);
export const [settings, setSettings] = createSignal<AppSettings>(DEFAULT_SETTINGS);
export const [opencode, setOpencode] = createSignal<OpenCodeStatus>({
  state: "connecting",
  version: null,
  url: null,
  error: null,
  updatedAt: Date.now(),
});
export const [catalog, setCatalog] = createSignal<CatalogDTO>(EMPTY_CATALOG);
export const [catalogLoading, setCatalogLoading] = createSignal(false);
export const [selectedThreadId, setSelectedThreadId] = createSignal<string | null>(null);
export const [composerProjectId, setComposerProjectId] = createSignal<string | null>(null);
export const [sidebarOpen, setSidebarOpen] = createSignal(true);
export const [mobileSidebarOpen, setMobileSidebarOpen] = createSignal(false);
export const [rightPanel, setRightPanel] = createSignal<RightPanelTab | null>(null);
export const [settingsOpen, setSettingsOpen] = createSignal(false);
export const [newProjectOpen, setNewProjectOpen] = createSignal(false);
export const [projectSettingsId, setProjectSettingsId] = createSignal<string | null>(null);
export const [streamStatus, setStreamStatus] = createSignal<"connecting" | "open" | "reconnecting">("connecting");
export const [searchQuery, setSearchQuery] = createSignal("");
export const [projectMenuOpen, setProjectMenuOpen] = createSignal(false);
export const [localUser, setLocalUser] = createSignal("Local");
export const [projectSettingsSection, setProjectSettingsSection] = createSignal<"scripts" | null>(null);

/* ----------------------------- derived ----------------------------- */

export const selectedThread = createMemo<ThreadDTO | null>(
  () => threads().find((thread) => thread.id === selectedThreadId()) ?? null,
);

export const composerProject = createMemo<ProjectDTO | null>(
  () => projects().find((project) => project.id === composerProjectId()) ?? null,
);

export const currentProject = createMemo<ProjectDTO | null>(() => {
  const thread = selectedThread();
  if (thread) return projects().find((project) => project.id === thread.projectId) ?? null;
  return composerProject();
});

export const currentDirectory = createMemo<string | null>(() => currentProject()?.path ?? null);

export const defaultCatalogModel = createMemo<ModelDTO | null>(() => {
  const key = catalog().defaultModelKey;
  if (key) {
    const direct = catalog().models.find((model) => model.key === key);
    if (direct) return direct;
  }
  const enabled = catalog().models.find((model) => model.enabled);
  return enabled ?? catalog().models[0] ?? null;
});

export const defaultModelRef = createMemo<ModelRef | null>(() => {
  const model = defaultCatalogModel();
  return model ? { id: model.id, providerID: model.providerID } : null;
});

export const effectiveDefaultModel = createMemo<ModelRef | null>(
  () => settings().defaultModel ?? defaultModelRef(),
);

export const filteredThreads = createMemo<ThreadDTO[]>(() => {
  const query = searchQuery().trim().toLowerCase();
  const list = threads();
  if (!query) return list;
  const projectName = (projectId: string | null) =>
    projects().find((project) => project.id === projectId)?.name?.toLowerCase() ?? "";
  return list.filter(
    (thread) =>
      thread.title.toLowerCase().includes(query) ||
      projectName(thread.projectId).includes(query) ||
      (thread.model ? modelKey(thread.model).toLowerCase().includes(query) : false),
  );
});

export const workingCount = createMemo(() => threads().filter((thread) => thread.status === "working").length);

export function projectForThread(thread: ThreadDTO | null | undefined): ProjectDTO | null {
  if (!thread?.projectId) return null;
  return projects().find((project) => project.id === thread.projectId) ?? null;
}

export function modelByKey(key: string | null | undefined): ModelDTO | null {
  if (!key) return null;
  return catalog().models.find((model) => model.key === key) ?? null;
}

export function modelForRef(ref: ModelRef | null | undefined): ModelDTO | null {
  if (!ref) return null;
  return catalog().models.find((model) => model.providerID === ref.providerID && model.id === ref.id) ?? null;
}

/* --------------------------- catalog load -------------------------- */

const catalogCache = new Map<string, { at: number; data: CatalogDTO }>();
let catalogRequestId = 0;

export async function loadCatalog(directory: string | null | undefined, force = false): Promise<void> {
  const key = directory ?? "__default__";
  const cached = catalogCache.get(key);
  if (cached && !force && Date.now() - cached.at < 30_000) {
    catalogRequestId += 1;
    setCatalog(cached.data);
    setCatalogLoading(false);
    return;
  }
  const requestId = ++catalogRequestId;
  setCatalogLoading(true);
  try {
    const data = await api.catalog(directory ?? null);
    catalogCache.set(key, { at: Date.now(), data });
    if (requestId === catalogRequestId) setCatalog(data);
  } catch (error) {
    if (requestId === catalogRequestId) {
      // Keep whatever catalog we already have; the connection banner reports offline state.
      console.warn("Catalog load failed", error);
    }
  } finally {
    if (requestId === catalogRequestId) setCatalogLoading(false);
  }
}

/* ----------------------------- sorting ----------------------------- */

function activityOf(thread: ThreadDTO): number {
  return thread.lastMessageAt ?? thread.updatedAt ?? thread.createdAt;
}

function sortThreads(list: ThreadDTO[]): ThreadDTO[] {
  return [...list].sort((a, b) => {
    const ap = a.pinnedAt ?? 0;
    const bp = b.pinnedAt ?? 0;
    if (ap !== bp) return bp - ap;
    return activityOf(b) - activityOf(a);
  });
}

export function upsertThreadLocal(incoming: ThreadDTO, options: { preserveDraft?: boolean } = {}): void {
  setThreads((current) => {
    const index = current.findIndex((thread) => thread.id === incoming.id);
    if (index === -1) {
      if (incoming.archivedAt) return current;
      return sortThreads([incoming, ...current]);
    }
    let next = incoming;
    if (options.preserveDraft && draftTimers.has(incoming.id)) {
      next = { ...incoming, draft: current[index].draft };
    }
    const copy = [...current];
    copy[index] = next;
    return sortThreads(copy);
  });
}

export function removeThreadLocal(id: string): void {
  const timer = draftTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    draftTimers.delete(id);
  }
  setThreads((current) => current.filter((thread) => thread.id !== id));
}

/* --------------------------- URL handling -------------------------- */

export function threadIdFromPath(pathname = window.location.pathname): string | null {
  const match = /^\/thread\/([^/]+)\/?$/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

function writeUrl(threadId: string | null, mode: "push" | "replace" | "none" = "push"): void {
  if (mode === "none") return;
  const target = threadId ? `/thread/${encodeURIComponent(threadId)}` : "/";
  if (window.location.pathname === target) return;
  if (mode === "replace") window.history.replaceState({ threadId }, "", target);
  else window.history.pushState({ threadId }, "", target);
}

/* ---------------------------- bootstrap ---------------------------- */

export async function bootstrapApp(): Promise<void> {
  try {
    const data = await api.bootstrap();
    setProjects(data.projects);
    setThreads(sortThreads(data.threads));
    setSettings(data.settings);
    setOpencode(data.opencode);
    setLocalUser(data.user?.name || "Local");

    const fromPath = threadIdFromPath();
    let initialThreadId: string | null = null;
    if (fromPath && data.threads.some((thread) => thread.id === fromPath)) initialThreadId = fromPath;
    else if (!fromPath && data.settings.lastThreadId && data.threads.some((t) => t.id === data.settings.lastThreadId)) {
      initialThreadId = data.settings.lastThreadId;
    }

    if (initialThreadId) {
      setSelectedThreadId(initialThreadId);
      writeUrl(initialThreadId, "replace");
      const thread = data.threads.find((item) => item.id === initialThreadId);
      setComposerProjectId(thread?.projectId ?? null);
      const dir = data.projects.find((project) => project.id === thread?.projectId)?.path ?? null;
      void loadCatalog(dir);
    } else {
      setSelectedThreadId(null);
      const projectId =
        data.settings.lastProjectId && data.projects.some((p) => p.id === data.settings.lastProjectId)
          ? data.settings.lastProjectId
          : null;
      setComposerProjectId(projectId);
      if (fromPath) writeUrl(null, "replace");
      const dir = data.projects.find((project) => project.id === projectId)?.path ?? null;
      void loadCatalog(dir);
    }
  } catch (error) {
    toastError(error, "Could not load workspace");
  } finally {
    setReady(true);
  }
}

export function syncFromLocation(): void {
  const fromPath = threadIdFromPath();
  if (fromPath) {
    if (threads().some((thread) => thread.id === fromPath)) {
      selectThread(fromPath, { url: "none", skipSettings: true });
      return;
    }
    selectThread(null, { url: "replace" });
    return;
  }
  // Back/forward to home: keep the current project context when possible.
  const current = selectedThread();
  setSelectedThreadId(null);
  setMobileSidebarOpen(false);
  if (current?.projectId && projects().some((project) => project.id === current.projectId)) {
    setComposerProjectId(current.projectId);
  }
}

/* -------------------------- selection / nav ------------------------ */

export function selectThread(
  id: string | null,
  options: { url?: "push" | "replace" | "none"; skipSettings?: boolean } = {},
): void {
  const mode = options.url ?? "push";
  if (!id) {
    setSelectedThreadId(null);
    writeUrl(null, mode === "none" ? "none" : "push");
    setMobileSidebarOpen(false);
    const dir = currentDirectory();
    void loadCatalog(dir);
    return;
  }
  const thread = threads().find((item) => item.id === id);
  if (!thread) {
    toast("error", "Thread not found");
    return;
  }
  setSelectedThreadId(id);
  setMobileSidebarOpen(false);
  writeUrl(id, mode);
  const dir = projectForThread(thread)?.path ?? null;
  void loadCatalog(dir);
  if (!options.skipSettings) {
    setSettings((current) => ({ ...current, lastThreadId: id, lastProjectId: thread.projectId ?? current.lastProjectId }));
    void api
      .updateSettings({ lastThreadId: id, ...(thread.projectId ? { lastProjectId: thread.projectId } : {}) })
      .catch(() => undefined);
  }
}

export function startNewThread(projectId?: string | null): void {
  const current = selectedThread();
  let targetProject: string | null;
  if (projectId === undefined) {
    targetProject = current ? current.projectId : composerProjectId();
  } else {
    targetProject = projectId;
  }
  if (targetProject && !projects().some((project) => project.id === targetProject)) targetProject = null;
  setSelectedThreadId(null);
  setComposerProjectId(targetProject);
  setMobileSidebarOpen(false);
  setProjectMenuOpen(false);
  writeUrl(null, "push");
  setSettings((currentSettings) => ({ ...currentSettings, lastProjectId: targetProject, lastThreadId: null }));
  void api.updateSettings({ lastProjectId: targetProject, lastThreadId: null }).catch(() => undefined);
  const dir = projects().find((project) => project.id === targetProject)?.path ?? null;
  void loadCatalog(dir);
}

export function setComposerProject(projectId: string | null): void {
  if (projectId && !projects().some((project) => project.id === projectId)) return;
  if (selectedThreadId()) {
    setSelectedThreadId(null);
    writeUrl(null, "push");
  }
  setComposerProjectId(projectId);
  setProjectMenuOpen(false);
  setSettings((current) => ({ ...current, lastProjectId: projectId }));
  void api.updateSettings({ lastProjectId: projectId }).catch(() => undefined);
  const dir = projects().find((project) => project.id === projectId)?.path ?? null;
  void loadCatalog(dir);
}

/* ------------------------------ projects --------------------------- */

export async function createProject(input: { path: string; name?: string }): Promise<ProjectDTO> {
  const { project } = await api.createProject(input);
  setProjects((current) => [project, ...current.filter((item) => item.id !== project.id)]);
  return project;
}

export async function renameProject(id: string, name: string): Promise<void> {
  try {
    const { project } = await api.updateProject(id, { name });
    setProjects((current) => current.map((item) => (item.id === id ? { ...item, ...project } : item)));
    toast("success", "Project renamed");
  } catch (error) {
    toastError(error, "Could not rename project");
  }
}

export async function deleteProject(id: string): Promise<void> {
  try {
    await api.deleteProject(id);
    setProjects((current) => current.filter((project) => project.id !== id));
    if (composerProjectId() === id) setComposerProjectId(null);
    const { threads: fresh } = await api.threads();
    setThreads(sortThreads(fresh));
    const selected = selectedThread();
    if (selected && selected.projectId === id) {
      // Threads survive project deletion as scratch threads (project_id becomes NULL).
      const updated = fresh.find((thread) => thread.id === selected.id);
      if (updated) {
        // No-op: threads signal already refreshed.
      }
    }
    const dir = currentDirectory();
    void loadCatalog(dir, true);
    toast("success", "Project removed", "Its threads were kept as no-project threads.");
  } catch (error) {
    toastError(error, "Could not remove project");
  }
}

export async function refreshThreads(): Promise<void> {
  try {
    const { threads: fresh } = await api.threads();
    setThreads((current) => {
      // Preserve local drafts with pending writes.
      const merged = fresh.map((thread) => {
        if (!draftTimers.has(thread.id)) return thread;
        const local = current.find((item) => item.id === thread.id);
        return local ? { ...thread, draft: local.draft } : thread;
      });
      return sortThreads(merged);
    });
  } catch {
    /* connection issues are surfaced elsewhere */
  }
}

/* ------------------------------ threads ---------------------------- */

export async function createThreadForComposer(
  projectId: string | null,
  selections: { model?: ModelRef | null; agent?: string; accessMode?: AccessMode } = {},
): Promise<ThreadDTO> {
  const model = selections.model !== undefined ? selections.model : effectiveDefaultModel();
  const agent = selections.agent ?? settings().defaultAgent ?? "build";
  const accessMode = selections.accessMode ?? settings().defaultAccessMode ?? "full";
  const { thread } = await api.createThread({ projectId, model, agent, accessMode });
  upsertThreadLocal(thread);
  return thread;
}

export async function patchThread(
  id: string,
  patch: Parameters<typeof api.updateThread>[1],
  options: { silent?: boolean; preserveDraft?: boolean } = {},
): Promise<ThreadDTO | null> {
  try {
    const { thread } = await api.updateThread(id, patch);
    upsertThreadLocal(thread, { preserveDraft: options.preserveDraft });
    return thread;
  } catch (error) {
    if (!options.silent) toastError(error, "Could not update thread");
    return null;
  }
}

export async function changeThreadModel(threadId: string, model: ModelRef): Promise<void> {
  const previous = threads().find((thread) => thread.id === threadId);
  if (!previous) return;
  if (previous.model && modelKey(previous.model) === modelKey(model) && (previous.model.variant ?? "") === (model.variant ?? "")) return;
  upsertThreadLocal({ ...previous, model });
  try {
    const { thread } = await api.switchModel(threadId, model);
    upsertThreadLocal(thread);
  } catch (error) {
    upsertThreadLocal(previous);
    toastError(error, "Could not switch model");
  }
}

export async function changeThreadAgent(threadId: string, agent: string): Promise<void> {
  const previous = threads().find((thread) => thread.id === threadId);
  if (!previous || previous.agent === agent) return;
  upsertThreadLocal({ ...previous, agent });
  try {
    const { thread } = await api.switchAgent(threadId, agent);
    upsertThreadLocal(thread);
  } catch (error) {
    upsertThreadLocal(previous);
    toastError(error, "Could not switch agent");
  }
}

export async function changeAccessMode(threadId: string, accessMode: AccessMode): Promise<void> {
  const previous = threads().find((thread) => thread.id === threadId);
  if (!previous || previous.accessMode === accessMode) return;
  upsertThreadLocal({ ...previous, accessMode });
  try {
    const { thread } = await api.updateThread(threadId, { accessMode });
    upsertThreadLocal(thread);
  } catch (error) {
    upsertThreadLocal(previous);
    toastError(error, "Could not change access mode");
  }
}

export async function changeThreadProject(threadId: string, projectId: string | null): Promise<void> {
  const previous = threads().find((thread) => thread.id === threadId);
  if (!previous || previous.projectId === projectId) return;
  if (previous.sessionId) {
    toast("info", "Project can only change before the first message");
    return;
  }
  upsertThreadLocal({ ...previous, projectId });
  const updated = await patchThread(threadId, { projectId });
  if (!updated) upsertThreadLocal(previous);
}

const draftTimers = new Map<string, number>();

export function updateDraftLocal(threadId: string, draft: string): void {
  const thread = threads().find((item) => item.id === threadId);
  if (!thread) return;
  upsertThreadLocal({ ...thread, draft });
  const existing = draftTimers.get(threadId);
  if (existing) window.clearTimeout(existing);
  draftTimers.set(
    threadId,
    window.setTimeout(() => {
      draftTimers.delete(threadId);
      void api.updateThread(threadId, { draft }).catch(() => undefined);
    }, 650),
  );
}

export async function clearDraftPersisted(threadId: string): Promise<void> {
  const existing = draftTimers.get(threadId);
  if (existing) window.clearTimeout(existing);
  draftTimers.delete(threadId);
  const thread = threads().find((item) => item.id === threadId);
  if (thread && thread.draft !== "") upsertThreadLocal({ ...thread, draft: "" });
  void api.updateThread(threadId, { draft: "" }).catch(() => undefined);
}

export async function restoreDraft(threadId: string, draft: string): Promise<void> {
  const thread = threads().find((item) => item.id === threadId);
  if (!thread) return;
  upsertThreadLocal({ ...thread, draft });
  void api.updateThread(threadId, { draft }).catch(() => undefined);
}

export async function renameThread(id: string, title: string): Promise<void> {
  const cleaned = title.trim();
  if (!cleaned) return;
  const updated = await patchThread(id, { title: cleaned });
  if (updated) toast("success", "Thread renamed");
}

export async function togglePinThread(id: string): Promise<void> {
  const thread = threads().find((item) => item.id === id);
  if (!thread) return;
  await patchThread(id, { pinnedAt: thread.pinnedAt ? null : Date.now() }, { silent: true });
}

export async function archiveThread(id: string): Promise<void> {
  const thread = threads().find((item) => item.id === id);
  if (!thread) return;
  try {
    await api.updateThread(id, { archivedAt: Date.now() });
    removeThreadLocal(id);
    if (selectedThreadId() === id) startNewThread(thread.projectId);
    toast("success", "Thread archived");
  } catch (error) {
    toastError(error, "Could not archive thread");
  }
}

export async function deleteThread(id: string): Promise<void> {
  const thread = threads().find((item) => item.id === id);
  if (!thread) return;
  try {
    await api.deleteThread(id);
    removeThreadLocal(id);
    if (selectedThreadId() === id) {
      const projectId = thread.projectId;
      setComposerProjectId(projectId);
      startNewThread(projectId);
    }
    toast("success", "Thread deleted");
  } catch (error) {
    toastError(error, "Could not delete thread");
  }
}

export async function forkThread(id: string): Promise<void> {
  const thread = threads().find((item) => item.id === id);
  if (!thread?.sessionId) {
    toast("info", "Send a message before forking this thread");
    return;
  }
  try {
    const { thread: forked } = await api.forkThread(id);
    upsertThreadLocal(forked);
    selectThread(forked.id);
    toast("success", "Thread forked");
  } catch (error) {
    toastError(error, "Could not fork thread");
  }
}

/* ------------------------------ settings --------------------------- */

export async function patchSettings(patch: Partial<AppSettings>): Promise<void> {
  const previous = settings();
  setSettings({ ...previous, ...patch });
  try {
    const { settings: updated } = await api.updateSettings(patch);
    setSettings(updated);
  } catch (error) {
    setSettings(previous);
    toastError(error, "Could not save settings");
  }
}

/* --------------------------- event handling ------------------------ */

export function applyThreadStreamEvent(event: StreamEvent): boolean {
  if (event.type === "thread.updated") {
    const thread = event.data.thread as ThreadDTO | undefined;
    if (thread?.id) {
      upsertThreadLocal(thread, { preserveDraft: true });
      return true;
    }
    return false;
  }
  if (!event.sessionId) return false;

  const statusByEvent: Record<string, ThreadStatus | undefined> = {
    "session.execution.started": "working",
    "session.execution.succeeded": "idle",
    "session.execution.failed": "error",
    "session.execution.interrupted": "interrupted",
    "session.idle": "idle",
  };
  const nextStatus = statusByEvent[event.type];
  const thread = threads().find((item) => item.sessionId === event.sessionId);
  if (!thread) return false;

  if (nextStatus) {
    upsertThreadLocal({
      ...thread,
      status: nextStatus,
      lastMessageAt: Date.now(),
    });
    return true;
  }

  if (event.type === "session.renamed" && typeof event.data.title === "string") {
    upsertThreadLocal({ ...thread, title: event.data.title });
    return true;
  }
  if (event.type === "session.deleted") {
    upsertThreadLocal({ ...thread, status: "missing" });
    return true;
  }
  return false;
}

export function applyBridgeStatus(status: OpenCodeStatus): void {
  setOpencode(status);
}

/** Re-fetch canonical state after a stream reconnect or sequence gap. */
export async function resyncApp(): Promise<void> {
  try {
    const data = await api.bootstrap();
    setProjects(data.projects);
    setThreads((current) => {
      const merged = data.threads.map((thread) => {
        if (!draftTimers.has(thread.id)) return thread;
        const local = current.find((item) => item.id === thread.id);
        return local ? { ...thread, draft: local.draft } : thread;
      });
      return sortThreads(merged);
    });
    setSettings(data.settings);
    setOpencode(data.opencode);
    setCatalogLoading(false);
  } catch (error) {
    console.warn("Resync failed", error);
  }
}
