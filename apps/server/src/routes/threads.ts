import type { FastifyInstance } from "fastify";
import {
  commandSchema,
  editMessageSchema,
  forkSchema,
  permissionReplySchema,
  promptSchema,
  formReplySchema,
  revertStageSchema,
  switchAgentSchema,
  switchModelSchema,
  updateThreadSchema,
  createThreadSchema,
  type ThreadDTO,
} from "@i1litecode/shared";
import { HttpError } from "../http.js";
import {
  broadcastThreadUpdate,
  deriveTitle,
  ensureThreadSession,
  requireSession,
  requireThread,
  type AppContext,
} from "../services/sessions.js";

function sameModel(a: ThreadDTO["model"], b: ThreadDTO["model"]): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.id === b.id && a.providerID === b.providerID && (a.variant ?? "") === (b.variant ?? "");
}

export async function registerThreadRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { repo, gateway } = ctx;

  app.get("/api/threads", async (request) => {
    const query = request.query as { includeArchived?: string };
    return { threads: repo.listThreads({ includeArchived: query.includeArchived === "1" }) };
  });

  app.post("/api/threads", async (request, reply) => {
    const input = createThreadSchema.parse(request.body ?? {});
    const settings = repo.getSettings();
    let projectId: string | null = input.projectId ?? null;
    if (projectId) {
      const project = repo.getProject(projectId);
      if (!project) throw new HttpError(404, "Project not found");
      repo.touchProject(project.id);
    }
    const thread = repo.createThread({
      projectId,
      title: input.title?.trim() || "New thread",
      model: input.model !== undefined ? input.model : settings.defaultModel,
      agent: input.agent ?? settings.defaultAgent,
      accessMode: input.accessMode ?? settings.defaultAccessMode,
    });
    repo.updateSettings({ lastThreadId: thread.id, ...(projectId ? { lastProjectId: projectId } : {}) });
    reply.status(201);
    return { thread };
  });

  app.get<{ Params: { id: string } }>("/api/threads/:id", async (request) => {
    return { thread: requireThread(ctx, request.params.id) };
  });

  app.patch<{ Params: { id: string } }>("/api/threads/:id", async (request) => {
    const input = updateThreadSchema.parse(request.body ?? {});
    let thread = requireThread(ctx, request.params.id);

    if (input.projectId !== undefined && input.projectId !== null) {
      const project = repo.getProject(input.projectId);
      if (!project) throw new HttpError(404, "Project not found");
    }

    if (thread.sessionId) {
      if (input.model !== undefined && input.model !== null && !sameModel(thread.model, input.model)) {
        await gateway.switchModel(thread.sessionId, input.model);
      }
      if (input.agent !== undefined && input.agent !== thread.agent) {
        await gateway.switchAgent(thread.sessionId, input.agent);
      }
      if (input.title !== undefined && input.title.trim() && input.title.trim() !== thread.title) {
        await gateway.renameSession(thread.sessionId, input.title.trim());
      }
    }

    thread = repo.updateThread(thread.id, input) ?? thread;
    broadcastThreadUpdate(ctx, thread);
    return { thread };
  });

  app.delete<{ Params: { id: string } }>("/api/threads/:id", async (request) => {
    const thread = requireThread(ctx, request.params.id);
    if (thread.sessionId) {
      try {
        await gateway.deleteSession(thread.sessionId);
      } catch (error) {
        request.log.warn({ err: error, threadId: thread.id }, "Failed to delete OpenCode session; deleting local thread anyway");
      }
    }
    repo.deleteThread(thread.id);
    const settings = repo.getSettings();
    if (settings.lastThreadId === thread.id) repo.updateSettings({ lastThreadId: null });
    return { ok: true };
  });

  /* ---------------------------- messages ---------------------------- */

  app.get<{ Params: { id: string } }>("/api/threads/:id/messages", async (request) => {
    const thread = requireThread(ctx, request.params.id);
    if (!thread.sessionId) return { messages: [], permissions: [], forms: [] };

    const [messagesResult, permissionsResult, formsResult] = await Promise.allSettled([
      gateway.listMessages(thread.sessionId),
      gateway.listPermissions(thread.sessionId),
      gateway.listForms(thread.sessionId),
    ]);

    if (messagesResult.status === "rejected") throw messagesResult.reason;
    return {
      messages: messagesResult.value,
      permissions: permissionsResult.status === "fulfilled" ? permissionsResult.value : [],
      forms: formsResult.status === "fulfilled" ? formsResult.value : [],
    };
  });

  /* ------------------------- prompt / command ------------------------ */

  async function prepareThread(threadId: string, titleHint: string): Promise<ThreadDTO> {
    let thread = requireThread(ctx, threadId);

    // A session deleted outside the app can be replaced lazily on the next prompt.
    if (thread.status === "missing" && thread.sessionId) {
      thread = repo.updateThread(thread.id, { sessionId: null, status: "idle" }) ?? thread;
    }

    if (!thread.sessionId) {
      thread = await ensureThreadSession(ctx, thread.id, { titleHint });
    } else if (thread.title === "New thread" && titleHint.trim()) {
      const title = deriveTitle(titleHint);
      try {
        await gateway.renameSession(thread.sessionId, title);
      } catch {
        /* renaming is best-effort */
      }
      thread = repo.updateThread(thread.id, { title }) ?? thread;
    }

    if (!thread.sessionId) throw new HttpError(500, "Could not create an OpenCode session");
    return thread;
  }

  async function runWithWorkingStatus(
    thread: ThreadDTO,
    action: (sessionId: string) => Promise<unknown>,
  ): Promise<ThreadDTO> {
    const sessionId = thread.sessionId!;
    const previousStatus = thread.status;
    const working = repo.updateThread(thread.id, { status: "working", lastMessageAt: Date.now() }) ?? thread;
    broadcastThreadUpdate(ctx, working);
    try {
      await action(sessionId);
      return repo.getThread(thread.id) ?? working;
    } catch (error) {
      const current = repo.getThread(thread.id);
      // Only roll back the optimistic status if no execution event has already moved it.
      if (current && current.status === "working") {
        const rolledBack = repo.updateThread(thread.id, { status: previousStatus === "working" ? "idle" : previousStatus });
        if (rolledBack) broadcastThreadUpdate(ctx, rolledBack);
      }
      throw error;
    }
  }

  app.post<{ Params: { id: string } }>("/api/threads/:id/prompt", async (request) => {
    const input = promptSchema.parse(request.body ?? {});
    let thread = await prepareThread(request.params.id, input.text);
    let inboxMessage: unknown = null;
    thread = await runWithWorkingStatus(thread, async (sessionId) => {
      inboxMessage = await gateway.prompt(sessionId, {
        text: input.text,
        delivery: input.delivery,
        files: input.files,
        skills: input.skills,
      });
    });
    return { thread, message: inboxMessage };
  });

  app.post<{ Params: { id: string; messageId: string } }>(
    "/api/threads/:id/messages/:messageId/edit",
    async (request) => {
      const input = editMessageSchema.parse(request.body ?? {});
      let thread = requireThread(ctx, request.params.id);
      const oldSessionId = requireSession(thread);
      if (thread.status === "working") {
        throw new HttpError(409, "Stop the current run before editing a message");
      }

      // Fork the session up to (but not including) the edited message, then continue
      // the same thread on the forked session with the edited prompt.
      const forked = await gateway.forkSession(oldSessionId, request.params.messageId);
      thread =
        repo.updateThread(thread.id, {
          sessionId: forked.id,
          status: "working",
          lastMessageAt: Date.now(),
        }) ?? thread;
      broadcastThreadUpdate(ctx, thread);

      try {
        await gateway.prompt(forked.id, { text: input.text });
      } catch (error) {
        const current = repo.getThread(thread.id);
        if (current && current.sessionId === forked.id) {
          const rolledBack = repo.updateThread(thread.id, {
            sessionId: oldSessionId,
            status: "interrupted",
          });
          if (rolledBack) broadcastThreadUpdate(ctx, rolledBack);
        }
        throw error;
      }

      const fresh = repo.getThread(thread.id) ?? thread;
      return { thread: fresh };
    },
  );

  app.post<{ Params: { id: string } }>("/api/threads/:id/command", async (request) => {
    const input = commandSchema.parse(request.body ?? {});
    let thread = await prepareThread(request.params.id, input.text || `/${input.name}`);
    thread = await runWithWorkingStatus(thread, async (sessionId) => {
      await gateway.command(sessionId, {
        name: input.name,
        text: input.text,
        delivery: input.delivery,
      });
    });
    return { thread };
  });

  app.post<{ Params: { id: string } }>("/api/threads/:id/interrupt", async (request) => {
    const thread = requireThread(ctx, request.params.id);
    const sessionId = requireSession(thread);
    await gateway.interrupt(sessionId);
    const updated =
      repo.updateThread(thread.id, { status: "interrupted", lastMessageAt: Date.now() }) ?? thread;
    broadcastThreadUpdate(ctx, updated);
    return { thread: updated };
  });

  app.post<{ Params: { id: string } }>("/api/threads/:id/model", async (request) => {
    const input = switchModelSchema.parse(request.body ?? {});
    let thread = requireThread(ctx, request.params.id);
    if (thread.sessionId && !sameModel(thread.model, input.model)) {
      await gateway.switchModel(thread.sessionId, input.model);
    }
    thread = repo.updateThread(thread.id, { model: input.model }) ?? thread;
    broadcastThreadUpdate(ctx, thread);
    return { thread };
  });

  app.post<{ Params: { id: string } }>("/api/threads/:id/agent", async (request) => {
    const input = switchAgentSchema.parse(request.body ?? {});
    let thread = requireThread(ctx, request.params.id);
    if (thread.sessionId && thread.agent !== input.agent) {
      await gateway.switchAgent(thread.sessionId, input.agent);
    }
    thread = repo.updateThread(thread.id, { agent: input.agent }) ?? thread;
    broadcastThreadUpdate(ctx, thread);
    return { thread };
  });

  /* --------------------------- fork / compact ------------------------ */

  app.post<{ Params: { id: string } }>("/api/threads/:id/fork", async (request, reply) => {
    const input = forkSchema.parse(request.body ?? {});
    const source = requireThread(ctx, request.params.id);
    const sourceSession = requireSession(source);
    const forked = await gateway.forkSession(sourceSession, input.before);
    let thread = repo.createThread({
      projectId: source.projectId,
      title: `${source.title} (fork)`.slice(0, 200),
      model: (forked.model as ThreadDTO["model"]) ?? source.model,
      agent: forked.agent ?? source.agent,
      accessMode: source.accessMode,
    });
    thread =
      repo.updateThread(thread.id, {
        sessionId: forked.id,
        title: `${source.title} (fork)`.slice(0, 200),
        lastMessageAt: Date.now(),
      }) ?? thread;
    broadcastThreadUpdate(ctx, thread);
    reply.status(201);
    return { thread };
  });

  app.post<{ Params: { id: string } }>("/api/threads/:id/compact", async (request) => {
    const thread = requireThread(ctx, request.params.id);
    const sessionId = requireSession(thread);
    await gateway.compactSession(sessionId);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/threads/:id/diff", async (request) => {
    const thread = requireThread(ctx, request.params.id);
    if (!thread.sessionId) return { diffs: [] };
    const diffs = await gateway.sessionDiff(thread.sessionId);
    return { diffs: diffs ?? [] };
  });

  app.post<{ Params: { id: string } }>("/api/threads/:id/revert", async (request) => {
    const input = revertStageSchema.parse(request.body ?? {});
    const thread = requireThread(ctx, request.params.id);
    const sessionId = requireSession(thread);
    const revert = await gateway.stageRevert(sessionId, input.messageID, input.files);
    return { revert };
  });

  app.delete<{ Params: { id: string } }>("/api/threads/:id/revert", async (request) => {
    const thread = requireThread(ctx, request.params.id);
    await gateway.clearRevert(requireSession(thread));
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/threads/:id/revert/commit", async (request) => {
    const thread = requireThread(ctx, request.params.id);
    await gateway.commitRevert(requireSession(thread));
    return { ok: true };
  });

  /* ---------------------- permissions & forms ------------------------ */

  app.get<{ Params: { id: string } }>("/api/threads/:id/permissions", async (request) => {
    const thread = requireThread(ctx, request.params.id);
    if (!thread.sessionId) return { permissions: [] };
    return { permissions: await gateway.listPermissions(thread.sessionId) };
  });

  app.post<{ Params: { id: string; requestId: string } }>(
    "/api/threads/:id/permissions/:requestId/reply",
    async (request) => {
      const input = permissionReplySchema.parse(request.body ?? {});
      const thread = requireThread(ctx, request.params.id);
      await gateway.replyPermission(
        requireSession(thread),
        request.params.requestId,
        input.decision,
        input.message ?? null,
      );
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string; formId: string } }>(
    "/api/threads/:id/forms/:formId/reply",
    async (request) => {
      const input = formReplySchema.parse(request.body ?? {});
      const thread = requireThread(ctx, request.params.id);
      await gateway.replyForm(requireSession(thread), request.params.formId, input.answer);
      return { ok: true };
    },
  );

  app.delete<{ Params: { id: string; formId: string } }>(
    "/api/threads/:id/forms/:formId",
    async (request) => {
      const thread = requireThread(ctx, request.params.id);
      await gateway.cancelForm(requireSession(thread), request.params.formId);
      return { ok: true };
    },
  );
}
