import fs from "node:fs/promises";
import type { ThreadDTO } from "@i1litecode/shared";
import { config } from "../config.js";
import type { Repo } from "../db/repo.js";
import { HttpError } from "../http.js";
import type { OpenCodeGateway } from "../opencode/gateway.js";
import type { EventBridge } from "../events/bridge.js";

export interface AppContext {
  repo: Repo;
  gateway: OpenCodeGateway;
  bridge: EventBridge;
}

const sessionLocks = new Map<string, Promise<ThreadDTO>>();

export function deriveTitle(text: string): string {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "New thread";
  return cleaned.length > 64 ? `${cleaned.slice(0, 61).trimEnd()}…` : cleaned;
}

export function directoryForThread(repo: Repo, thread: ThreadDTO): string {
  if (thread.projectId) {
    const project = repo.getProject(thread.projectId);
    if (project) return project.path;
  }
  return config.scratchDir;
}

export async function ensureDirectory(directory: string): Promise<string> {
  await fs.mkdir(directory, { recursive: true });
  return directory;
}

export async function ensureScratchDirectory(): Promise<string> {
  return ensureDirectory(config.scratchDir);
}

/**
 * Creates the OpenCode session for a local thread on first use.
 * Concurrent calls for the same thread share one single-flight promise.
 */
export async function ensureThreadSession(
  ctx: AppContext,
  threadId: string,
  options: { titleHint?: string } = {},
): Promise<ThreadDTO> {
  const existing = ctx.repo.getThread(threadId);
  if (!existing) throw new HttpError(404, "Thread not found");
  if (existing.sessionId) return existing;

  const pending = sessionLocks.get(threadId);
  if (pending) return pending;

  const work = (async (): Promise<ThreadDTO> => {
    const fresh = ctx.repo.getThread(threadId);
    if (!fresh) throw new HttpError(404, "Thread not found");
    if (fresh.sessionId) return fresh;

    const directory = await ensureDirectory(directoryForThread(ctx.repo, fresh));
    const title =
      fresh.title === "New thread" && options.titleHint?.trim() ? deriveTitle(options.titleHint) : fresh.title;

    const created = await ctx.gateway.createSession({
      directory,
      title,
      model: fresh.model,
      agent: fresh.agent,
    });

    const updated = ctx.repo.updateThread(fresh.id, {
      sessionId: created.id,
      title: created.title?.trim() || title,
      model: created.model ?? fresh.model ?? null,
      agent: created.agent ?? fresh.agent,
      status: "idle",
    });
    if (!updated) throw new HttpError(404, "Thread not found");
    ctx.bridge.broadcast("thread.updated", { thread: updated }, created.id);
    return updated;
  })();

  sessionLocks.set(threadId, work);
  try {
    return await work;
  } finally {
    sessionLocks.delete(threadId);
  }
}

export function requireThread(ctx: AppContext, threadId: string): ThreadDTO {
  const thread = ctx.repo.getThread(threadId);
  if (!thread) throw new HttpError(404, "Thread not found");
  return thread;
}

export function requireSession(thread: ThreadDTO): string {
  if (!thread.sessionId) throw new HttpError(409, "Thread has no OpenCode session yet. Send a prompt first.");
  return thread.sessionId;
}

export function broadcastThreadUpdate(ctx: AppContext, thread: ThreadDTO): void {
  ctx.bridge.broadcast("thread.updated", { thread }, thread.sessionId);
}
