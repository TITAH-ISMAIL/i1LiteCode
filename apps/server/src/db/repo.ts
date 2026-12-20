import crypto from "node:crypto";
import type {
  AccessMode,
  AppSettings,
  ModelRef,
  ProjectDTO,
  ThreadDTO,
  ThreadStatus,
} from "@i1litecode/shared";
import type { DB } from "./index.js";
import { transaction } from "./index.js";

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  defaultModel: null,
  defaultAgent: "build",
  defaultAccessMode: "full",
  lastProjectId: null,
  lastThreadId: null,
};

interface ProjectRow {
  id: string;
  name: string;
  path: string;
  icon: string | null;
  color: string | null;
  created_at: number;
  updated_at: number;
  last_opened_at: number | null;
  thread_count?: number;
  last_activity_at?: number | null;
}

interface ThreadRow {
  id: string;
  project_id: string | null;
  opencode_session_id: string | null;
  title: string;
  model_json: string | null;
  agent: string;
  access_mode: AccessMode;
  status: ThreadStatus;
  draft: string;
  cost: number | null;
  last_message_at: number | null;
  created_at: number;
  updated_at: number;
  pinned_at: number | null;
  archived_at: number | null;
}

export interface ThreadPatch {
  projectId?: string | null;
  sessionId?: string | null;
  title?: string;
  model?: ModelRef | null;
  agent?: string;
  accessMode?: AccessMode;
  status?: ThreadStatus;
  draft?: string;
  cost?: number | null;
  lastMessageAt?: number | null;
  pinnedAt?: number | null;
  archivedAt?: number | null;
}

export interface ProjectPatch {
  name?: string;
  icon?: string | null;
  color?: string | null;
  lastOpenedAt?: number | null;
}

function parseModel(json: string | null): ModelRef | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as ModelRef;
    if (parsed && typeof parsed.id === "string" && typeof parsed.providerID === "string") return parsed;
  } catch {
    /* ignore malformed */
  }
  return null;
}

function mapProject(row: ProjectRow): ProjectDTO {
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    icon: row.icon,
    color: row.color,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastOpenedAt: row.last_opened_at,
    threadCount: row.thread_count ?? 0,
    lastActivityAt: row.last_activity_at ?? row.last_opened_at ?? null,
  };
}

function mapThread(row: ThreadRow): ThreadDTO {
  return {
    id: row.id,
    projectId: row.project_id,
    sessionId: row.opencode_session_id,
    title: row.title,
    model: parseModel(row.model_json),
    agent: row.agent,
    accessMode: row.access_mode,
    status: row.status,
    draft: row.draft,
    lastMessageAt: row.last_message_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    pinnedAt: row.pinned_at,
    archivedAt: row.archived_at,
    cost: row.cost,
  };
}

export class Repo {
  constructor(private readonly db: DB) {}

  /* ---------------------------- settings ---------------------------- */

  getSettings(): AppSettings {
    const rows = this.db.prepare("SELECT key, value FROM settings").all() as Array<{ key: string; value: string }>;
    const result: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      if (!(row.key in DEFAULT_SETTINGS)) continue;
      try {
        result[row.key] = JSON.parse(row.value);
      } catch {
        /* ignore malformed value */
      }
    }
    return result as unknown as AppSettings;
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const now = Date.now();
    const stmt = this.db.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    );
    transaction(this.db, () => {
      for (const [key, value] of Object.entries(patch)) {
        if (!(key in DEFAULT_SETTINGS) || value === undefined) continue;
        stmt.run(key, JSON.stringify(value), now);
      }
    });
    return this.getSettings();
  }

  /* ---------------------------- projects ---------------------------- */

  listProjects(): ProjectDTO[] {
    const rows = this.db
      .prepare(
        `SELECT p.*,
                (SELECT COUNT(*) FROM threads t WHERE t.project_id = p.id AND t.archived_at IS NULL) AS thread_count,
                (SELECT MAX(COALESCE(t.last_message_at, t.updated_at, t.created_at))
                   FROM threads t WHERE t.project_id = p.id AND t.archived_at IS NULL) AS last_activity_at
           FROM projects p
          ORDER BY COALESCE(p.last_opened_at, p.updated_at) DESC, p.created_at DESC`,
      )
      .all() as unknown as ProjectRow[];
    return rows.map(mapProject);
  }

  getProject(id: string): ProjectDTO | null {
    const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;
    return row ? mapProject(row) : null;
  }

  findProjectByPath(projectPath: string): ProjectDTO | null {
    const row = this.db.prepare("SELECT * FROM projects WHERE path = ?").get(projectPath) as ProjectRow | undefined;
    return row ? mapProject(row) : null;
  }

  createProject(input: { name: string; path: string; icon?: string | null; color?: string | null }): ProjectDTO {
    const now = Date.now();
    const id = newId("prj");
    this.db
      .prepare(
        `INSERT INTO projects (id, name, path, icon, color, created_at, updated_at, last_opened_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.name, input.path, input.icon ?? null, input.color ?? null, now, now, now);
    return this.getProject(id)!;
  }

  updateProject(id: string, patch: ProjectPatch): ProjectDTO | null {
    const existing = this.getProject(id);
    if (!existing) return null;
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE projects
            SET name = ?, icon = ?, color = ?, last_opened_at = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(
        patch.name ?? existing.name,
        patch.icon !== undefined ? patch.icon : existing.icon,
        patch.color !== undefined ? patch.color : existing.color,
        patch.lastOpenedAt !== undefined ? patch.lastOpenedAt : existing.lastOpenedAt,
        now,
        id,
      );
    return this.getProject(id);
  }

  touchProject(id: string): void {
    this.db.prepare("UPDATE projects SET last_opened_at = ? WHERE id = ?").run(Date.now(), id);
  }

  deleteProject(id: string): boolean {
    const result = this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    return result.changes > 0;
  }

  /* ---------------------------- threads ----------------------------- */

  listThreads(options: { includeArchived?: boolean } = {}): ThreadDTO[] {
    const where = options.includeArchived ? "" : "WHERE archived_at IS NULL";
    const rows = this.db
      .prepare(
        `SELECT * FROM threads ${where}
          ORDER BY (pinned_at IS NOT NULL) DESC, pinned_at DESC,
                   COALESCE(last_message_at, updated_at, created_at) DESC`,
      )
      .all() as unknown as ThreadRow[];
    return rows.map(mapThread);
  }

  getThread(id: string): ThreadDTO | null {
    const row = this.db.prepare("SELECT * FROM threads WHERE id = ?").get(id) as ThreadRow | undefined;
    return row ? mapThread(row) : null;
  }

  findThreadBySessionId(sessionId: string): ThreadDTO | null {
    const row = this.db.prepare("SELECT * FROM threads WHERE opencode_session_id = ?").get(sessionId) as
      | ThreadRow
      | undefined;
    return row ? mapThread(row) : null;
  }

  createThread(input: {
    projectId: string | null;
    title: string;
    model: ModelRef | null;
    agent: string;
    accessMode: AccessMode;
  }): ThreadDTO {
    const now = Date.now();
    const id = newId("thr");
    this.db
      .prepare(
        `INSERT INTO threads (id, project_id, title, model_json, agent, access_mode, status, draft, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'idle', '', ?, ?)`,
      )
      .run(
        id,
        input.projectId,
        input.title,
        input.model ? JSON.stringify(input.model) : null,
        input.agent,
        input.accessMode,
        now,
        now,
      );
    return this.getThread(id)!;
  }

  updateThread(id: string, patch: ThreadPatch): ThreadDTO | null {
    const existing = this.getThread(id);
    if (!existing) return null;
    const now = Date.now();
    const model = patch.model !== undefined ? patch.model : existing.model;
    this.db
      .prepare(
        `UPDATE threads
            SET project_id = ?, opencode_session_id = ?, title = ?, model_json = ?, agent = ?,
                access_mode = ?, status = ?, draft = ?, cost = ?, last_message_at = ?,
                pinned_at = ?, archived_at = ?, updated_at = ?
          WHERE id = ?`,
      )
      .run(
        patch.projectId !== undefined ? patch.projectId : existing.projectId,
        patch.sessionId !== undefined ? patch.sessionId : existing.sessionId,
        patch.title ?? existing.title,
        model ? JSON.stringify(model) : null,
        patch.agent ?? existing.agent,
        patch.accessMode ?? existing.accessMode,
        patch.status ?? existing.status,
        patch.draft !== undefined ? patch.draft : existing.draft,
        patch.cost !== undefined ? patch.cost : existing.cost,
        patch.lastMessageAt !== undefined ? patch.lastMessageAt : existing.lastMessageAt,
        patch.pinnedAt !== undefined ? patch.pinnedAt : existing.pinnedAt,
        patch.archivedAt !== undefined ? patch.archivedAt : existing.archivedAt,
        now,
        id,
      );
    return this.getThread(id);
  }

  deleteThread(id: string): boolean {
    const result = this.db.prepare("DELETE FROM threads WHERE id = ?").run(id);
    return result.changes > 0;
  }

  /* ------------------------- project scripts ------------------------ */

  listScripts(projectId: string): Array<{ id: string; projectId: string; name: string; command: string; createdAt: number }> {
    const rows = this.db
      .prepare("SELECT id, project_id, name, command, created_at FROM project_scripts WHERE project_id = ? ORDER BY created_at ASC")
      .all(projectId) as Array<{ id: string; project_id: string; name: string; command: string; created_at: number }>;
    return rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      command: row.command,
      createdAt: row.created_at,
    }));
  }

  addScript(projectId: string, name: string, command: string) {
    const id = newId("scr");
    const now = Date.now();
    this.db
      .prepare("INSERT INTO project_scripts (id, project_id, name, command, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, projectId, name, command, now);
    return { id, projectId, name, command, createdAt: now };
  }

  deleteScript(projectId: string, scriptId: string): boolean {
    const result = this.db
      .prepare("DELETE FROM project_scripts WHERE id = ? AND project_id = ?")
      .run(scriptId, projectId);
    return result.changes > 0;
  }
}
