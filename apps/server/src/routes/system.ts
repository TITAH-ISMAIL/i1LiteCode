import type { FastifyInstance } from "fastify";
import os from "node:os";
import { settingsPatchSchema, type BootstrapDTO, type CatalogDTO } from "@i1litecode/shared";
import { z } from "zod";
import { config } from "../config.js";
import { HttpError } from "../http.js";
import { ensureScratchDirectory, type AppContext } from "../services/sessions.js";
import { expandHome } from "./projects.js";
import path from "node:path";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function localUserName(): string {
  try {
    return os.userInfo().username || "Local";
  } catch {
    return "Local";
  }
}

export async function registerSystemRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { repo, gateway, bridge } = ctx;
  const catalogCache = new Map<string, { at: number; data: CatalogDTO }>();

  async function reconcileActive(): Promise<void> {
    if (gateway.getStatus().state !== "connected") return;
    let active: Record<string, { type: string }>;
    try {
      active = await gateway.activeSessions();
    } catch {
      return;
    }
    const threads = repo.listThreads({ includeArchived: true });
    for (const thread of threads) {
      if (!thread.sessionId) continue;
      const running = active[thread.sessionId]?.type === "running";
      if (running && thread.status !== "working") {
        const updated = repo.updateThread(thread.id, { status: "working" });
        if (updated) bridge.broadcast("thread.updated", { thread: updated }, thread.sessionId);
      } else if (!running && thread.status === "working") {
        const updated = repo.updateThread(thread.id, { status: "idle", lastMessageAt: Date.now() });
        if (updated) bridge.broadcast("thread.updated", { thread: updated }, thread.sessionId);
      }
    }
  }

  app.get("/api/health", async () => ({
    ok: true,
    opencode: gateway.getStatus(),
    streamClients: bridge.listenerCount,
  }));

  app.get("/api/bootstrap", async (): Promise<BootstrapDTO & { ok: true }> => {
    if (gateway.getStatus().state === "connected") {
      await Promise.race([reconcileActive(), sleep(1200)]);
    }
    return {
      ok: true,
      projects: repo.listProjects(),
      threads: repo.listThreads(),
      settings: repo.getSettings(),
      opencode: gateway.getStatus(),
      user: { name: localUserName() },
    };
  });

  app.get("/api/opencode/status", async () => ({ opencode: gateway.getStatus() }));

  app.post("/api/opencode/reconnect", async () => {
    try {
      await gateway.connect(true);
    } catch {
      /* status carries the error */
    }
    return { opencode: gateway.getStatus() };
  });

  app.patch("/api/settings", async (request) => {
    const input = settingsPatchSchema.parse(request.body ?? {});
    if (input.lastProjectId) repo.touchProject(input.lastProjectId);
    const settings = repo.updateSettings(input);
    return { settings };
  });

  function unwrapCatalogError(prefix: string, error: unknown): never {
    throw new HttpError(503, `${prefix}: ${error instanceof Error ? error.message : String(error)}`);
  }

  app.get("/api/catalog", async (request) => {
    const query = request.query as { directory?: string };
    let directory: string | undefined;
    if (query.directory) {
      directory = path.resolve(expandHome(query.directory));
    }
    const cacheKey = directory ?? "__default__";
    const cached = catalogCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 15_000) return cached.data;
    try {
      const data = await gateway.catalog(directory);
      catalogCache.set(cacheKey, { at: Date.now(), data });
      return data;
    } catch (error) {
      unwrapCatalogError("Catalog unavailable", error);
    }
  });

  app.get("/api/fs/find", async (request) => {
    const input = z
      .object({
        directory: z.string().optional(),
        query: z.string().min(1).max(200),
        limit: z.coerce.number().int().min(1).max(50).optional(),
      })
      .parse(request.query);
    let directory = input.directory ? path.resolve(expandHome(input.directory)) : config.scratchDir;
    if (!input.directory) directory = await ensureScratchDirectory();
    const entries = await gateway.findFiles(directory, input.query, input.limit ?? 20);
    return { directory, entries };
  });

  /* ----------------------------- SSE -------------------------------- */

  app.get("/api/stream", (request, reply) => {
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    raw.write(": connected\n\n");

    const send = (event: unknown) => {
      if (raw.writableEnded) return;
      try {
        raw.write(`data: ${JSON.stringify(event)}\n\n`);
      } catch {
        /* client went away */
      }
    };

    send({
      seq: 0,
      type: "bridge.status",
      data: { status: gateway.getStatus(), connected: gateway.getStatus().state === "connected" },
      sessionId: null,
      at: Date.now(),
    });

    const unsubscribe = bridge.subscribe(send);
    const heartbeat = setInterval(() => {
      if (!raw.writableEnded) raw.write(": heartbeat\n\n");
    }, 15_000);

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    request.raw.on("close", cleanup);
    request.raw.on("error", cleanup);
  });
}
