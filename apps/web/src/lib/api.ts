import type {
  AgentDTO,
  AppSettings,
  BootstrapDTO,
  CatalogDTO,
  CommandDTO,
  FormInfo,
  ModelDTO,
  ModelRef,
  OpenCodeStatus,
  PermissionRequest,
  ProjectDTO,
  SessionMessage,
  SkillDTO,
  ThreadDTO,
} from "@i1litecode/shared";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch (error) {
    throw new ApiError(0, error instanceof Error ? error.message : "Network request failed", "network_error");
  }
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | undefined;
    try {
      const body = (await response.json()) as { error?: { message?: string; code?: string } };
      if (body.error?.message) message = body.error.message;
      code = body.error?.code;
    } catch {
      /* ignore non-JSON body */
    }
    throw new ApiError(response.status, message, code);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

const json = (body: unknown) => JSON.stringify(body);

export interface BrowseResult {
  path: string;
  parent: string | null;
  home: string;
  places: Array<{ label: string; path: string }>;
  entries: Array<{ name: string; path: string }>;
}

export interface FileDiff {
  file: string;
  patch: string;
  additions: number;
  deletions: number;
  status: "added" | "deleted" | "modified" | string;
}

export interface VcsInfo {
  info: {
    provider?: string;
    branch?: { current?: string; default?: string };
  } | null;
  status: Array<Record<string, unknown>>;
  branches: string[];
  available: boolean;
}

export interface ProjectScript {
  id: string;
  projectId: string;
  name: string;
  command: string;
  createdAt: number;
}

export const api = {
  /* system */
  bootstrap: () => request<BootstrapDTO & { ok: true }>("/api/bootstrap"),
  reconnectOpenCode: () => request<{ opencode: OpenCodeStatus }>("/api/opencode/reconnect", { method: "POST" }),
  updateSettings: (patch: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>("/api/settings", { method: "PATCH", body: json(patch) }),
  catalog: (directory?: string | null) =>
    request<CatalogDTO>(`/api/catalog${directory ? `?directory=${encodeURIComponent(directory)}` : ""}`),
  findFiles: (directory: string | null | undefined, query: string) =>
    request<{ directory: string; entries: Array<{ path: string; type: string }> }>(
      `/api/fs/find?query=${encodeURIComponent(query)}${directory ? `&directory=${encodeURIComponent(directory)}` : ""}`,
    ),

  /* projects */
  browse: (targetPath?: string) =>
    request<BrowseResult>(`/api/fs/browse${targetPath ? `?path=${encodeURIComponent(targetPath)}` : ""}`),
  completePath: (partialPath: string) =>
    request<{ matches: Array<{ name: string; path: string }> }>(
      `/api/fs/complete?path=${encodeURIComponent(partialPath)}`,
    ),
  createProject: (input: { path: string; name?: string }) =>
    request<{ project: ProjectDTO }>("/api/projects", { method: "POST", body: json(input) }),
  updateProject: (id: string, patch: { name?: string; color?: string | null; icon?: string | null }) =>
    request<{ project: ProjectDTO }>(`/api/projects/${id}`, { method: "PATCH", body: json(patch) }),
  deleteProject: (id: string) => request<{ ok: true }>(`/api/projects/${id}`, { method: "DELETE" }),
  openEditor: (id: string) =>
    request<{ ok: true; editor: string; path: string }>(`/api/projects/${id}/open-editor`, { method: "POST" }),
  scripts: (id: string) => request<{ scripts: ProjectScript[] }>(`/api/projects/${id}/scripts`),
  addScript: (id: string, input: { name: string; command: string }) =>
    request<{ script: ProjectScript }>(`/api/projects/${id}/scripts`, { method: "POST", body: json(input) }),
  deleteScript: (id: string, scriptId: string) =>
    request<{ ok: true }>(`/api/projects/${id}/scripts/${scriptId}`, { method: "DELETE" }),
  runScript: (id: string, scriptId: string) =>
    request<{ exitCode: number | null; output: string; timedOut: boolean }>(
      `/api/projects/${id}/scripts/${scriptId}/run`,
      { method: "POST" },
    ),
  vcs: (id: string) => request<VcsInfo>(`/api/projects/${id}/vcs`),
  vcsDiff: (id: string, mode: "working" | "branch" | "committed" = "working") =>
    request<{ diffs: FileDiff[] }>(`/api/projects/${id}/vcs/diff?mode=${mode}`),
  initVcs: (id: string) => request<{ ok: true }>(`/api/projects/${id}/vcs/init`, { method: "POST" }),
  commitVcs: (id: string, input: { message: string; all?: boolean }) =>
    request<{ ok: true; commit: string | null }>(`/api/projects/${id}/vcs/commit`, {
      method: "POST",
      body: json(input),
    }),
  createBranch: (id: string, name: string) =>
    request<{ ok: true; branch: string }>(`/api/projects/${id}/vcs/branch`, {
      method: "POST",
      body: json({ name }),
    }),
  checkoutBranch: (id: string, branch: string) =>
    request<{ ok: true; branch: string }>(`/api/projects/${id}/vcs/checkout`, {
      method: "POST",
      body: json({ branch }),
    }),

  /* threads */
  threads: () => request<{ threads: ThreadDTO[] }>("/api/threads"),
  getThread: (id: string) => request<{ thread: ThreadDTO }>(`/api/threads/${id}`),
  createThread: (input: {
    projectId?: string | null;
    title?: string;
    model?: ModelRef | null;
    agent?: string;
    accessMode?: "full" | "ask";
  }) => request<{ thread: ThreadDTO }>("/api/threads", { method: "POST", body: json(input) }),
  updateThread: (
    id: string,
    patch: Partial<{
      title: string;
      draft: string;
      model: ModelRef | null;
      agent: string;
      accessMode: "full" | "ask";
      pinnedAt: number | null;
      archivedAt: number | null;
      projectId: string | null;
    }>,
  ) => request<{ thread: ThreadDTO }>(`/api/threads/${id}`, { method: "PATCH", body: json(patch) }),
  deleteThread: (id: string) => request<{ ok: true }>(`/api/threads/${id}`, { method: "DELETE" }),
  messages: (id: string) =>
    request<{ messages: SessionMessage[]; permissions: PermissionRequest[]; forms: FormInfo[] }>(
      `/api/threads/${id}/messages`,
    ),
  prompt: (
    id: string,
    input: {
      text: string;
      delivery?: "steer" | "queue";
      files?: Array<{ uri: string; name?: string; description?: string }>;
      skills?: Array<{ id: string; name?: string }>;
    },
  ) => request<{ thread: ThreadDTO; message: unknown }>(`/api/threads/${id}/prompt`, { method: "POST", body: json(input) }),
  editMessage: (id: string, messageId: string, input: { text: string }) =>
    request<{ thread: ThreadDTO }>(
      `/api/threads/${id}/messages/${encodeURIComponent(messageId)}/edit`,
      { method: "POST", body: json(input) },
    ),
  command: (id: string, input: { name: string; text: string; delivery?: "steer" | "queue" }) =>
    request<{ thread: ThreadDTO }>(`/api/threads/${id}/command`, { method: "POST", body: json(input) }),
  interrupt: (id: string) => request<{ thread: ThreadDTO }>(`/api/threads/${id}/interrupt`, { method: "POST" }),
  switchModel: (id: string, model: ModelRef) =>
    request<{ thread: ThreadDTO }>(`/api/threads/${id}/model`, { method: "POST", body: json({ model }) }),
  switchAgent: (id: string, agent: string) =>
    request<{ thread: ThreadDTO }>(`/api/threads/${id}/agent`, { method: "POST", body: json({ agent }) }),
  forkThread: (id: string, before?: string | null) =>
    request<{ thread: ThreadDTO }>(`/api/threads/${id}/fork`, { method: "POST", body: json({ before: before ?? null }) }),
  compactThread: (id: string) => request<{ ok: true }>(`/api/threads/${id}/compact`, { method: "POST" }),
  threadDiff: (id: string) => request<{ diffs: FileDiff[] }>(`/api/threads/${id}/diff`),
  stageRevert: (id: string, messageID: string, files = true) =>
    request<{ revert: Record<string, unknown> }>(`/api/threads/${id}/revert`, {
      method: "POST",
      body: json({ messageID, files }),
    }),
  clearRevert: (id: string) => request<{ ok: true }>(`/api/threads/${id}/revert`, { method: "DELETE" }),
  commitRevert: (id: string) => request<{ ok: true }>(`/api/threads/${id}/revert/commit`, { method: "POST" }),
  permissions: (id: string) => request<{ permissions: PermissionRequest[] }>(`/api/threads/${id}/permissions`),
  replyPermission: (id: string, requestId: string, decision: "once" | "always" | "reject", message?: string) =>
    request<{ ok: true }>(`/api/threads/${id}/permissions/${requestId}/reply`, {
      method: "POST",
      body: json({ decision, message: message ?? null }),
    }),
  replyForm: (id: string, formId: string, answer: Record<string, unknown>) =>
    request<{ ok: true }>(`/api/threads/${id}/forms/${formId}/reply`, { method: "POST", body: json({ answer }) }),
  cancelForm: (id: string, formId: string) =>
    request<{ ok: true }>(`/api/threads/${id}/forms/${formId}`, { method: "DELETE" }),
};

export type { AgentDTO, CommandDTO, ModelDTO, SkillDTO };
