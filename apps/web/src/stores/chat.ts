import { createStore, produce } from "solid-js/store";
import type {
  AssistantContent,
  FormInfo,
  PermissionRequest,
  SessionMessage,
  StreamEvent,
  ThreadDTO,
} from "@i1litecode/shared";
import { api, type FileDiff } from "../lib/api";
import {
  clearDraftPersisted,
  restoreDraft,
  threads,
  upsertThreadLocal,
} from "./app";
import { toast, toastError } from "./toasts";

interface ChatState {
  threadId: string | null;
  sessionId: string | null;
  messages: SessionMessage[];
  diffs: FileDiff[];
  permissions: PermissionRequest[];
  forms: FormInfo[];
  loading: boolean;
  loaded: boolean;
  sending: boolean;
  error: string | null;
  retry: string | null;
}

export const [chat, setChat] = createStore<ChatState>({
  threadId: null,
  sessionId: null,
  messages: [],
  diffs: [],
  permissions: [],
  forms: [],
  loading: false,
  loaded: false,
  sending: false,
  error: null,
  retry: null,
});

let fetchSeq = 0;
let finalRefreshTimer: number | undefined;

function resetChat(): void {
  fetchSeq += 1;
  if (finalRefreshTimer) window.clearTimeout(finalRefreshTimer);
  setChat({
    threadId: null,
    sessionId: null,
    messages: [],
    diffs: [],
    permissions: [],
    forms: [],
    loading: false,
    loaded: false,
    sending: false,
    error: null,
    retry: null,
  });
}

/** Prime chat state right before navigating to a freshly created thread. */
export function prepareNewThreadChat(thread: ThreadDTO): void {
  if (finalRefreshTimer) window.clearTimeout(finalRefreshTimer);
  fetchSeq += 1;
  setChat({
    threadId: thread.id,
    sessionId: thread.sessionId ?? null,
    messages: [],
    diffs: [],
    permissions: [],
    forms: [],
    loading: false,
    loaded: true,
    sending: false,
    error: null,
    retry: null,
  });
}

export async function loadConversation(thread: ThreadDTO | null): Promise<void> {
  if (!thread) {
    if (chat.threadId !== null) resetChat();
    return;
  }

  // Same thread, only the OpenCode session appeared (first prompt was sent).
  if (chat.threadId === thread.id && !chat.sessionId && thread.sessionId) {
    setChat("sessionId", thread.sessionId);
    await refreshMessages(thread);
    return;
  }

  if (
    chat.threadId === thread.id &&
    chat.sessionId === (thread.sessionId ?? null) &&
    (chat.loaded || chat.loading)
  ) {
    return;
  }

  const seq = ++fetchSeq;
  if (finalRefreshTimer) window.clearTimeout(finalRefreshTimer);
  setChat({
    threadId: thread.id,
    sessionId: thread.sessionId ?? null,
    messages: [],
    diffs: [],
    permissions: [],
    forms: [],
    loading: Boolean(thread.sessionId),
    loaded: false,
    sending: false,
    error: null,
    retry: null,
  });

  if (!thread.sessionId) {
    setChat({ loading: false, loaded: true });
    return;
  }

  try {
    const [data, diffResult] = await Promise.all([
      api.messages(thread.id),
      api.threadDiff(thread.id).catch(() => null),
    ]);
    if (seq !== fetchSeq || chat.threadId !== thread.id) return;
    setChat({
      messages: data.messages,
      diffs: diffResult?.diffs ?? [],
      permissions: data.permissions,
      forms: data.forms,
      loading: false,
      loaded: true,
    });
  } catch (error) {
    if (seq !== fetchSeq || chat.threadId !== thread.id) return;
    setChat({
      loading: false,
      loaded: true,
      error: error instanceof Error ? error.message : "Could not load messages",
    });
  }
}

export async function refreshMessages(thread: ThreadDTO | null): Promise<void> {
  if (!thread?.sessionId) return;
  const seq = ++fetchSeq;
  try {
    const [data, diffResult] = await Promise.all([
      api.messages(thread.id),
      api.threadDiff(thread.id).catch(() => null),
    ]);
    if (seq !== fetchSeq || chat.threadId !== thread.id) return;
    setChat({
      sessionId: thread.sessionId,
      messages: data.messages,
      diffs: diffResult ? (diffResult.diffs ?? []) : chat.diffs,
      permissions: data.permissions,
      forms: data.forms,
      loading: false,
      loaded: true,
    });
  } catch (error) {
    if (seq !== fetchSeq || chat.threadId !== thread.id) return;
    if (!chat.loaded) {
      setChat({ loading: false, error: error instanceof Error ? error.message : "Could not load messages" });
    }
  }
}

function scheduleFinalRefresh(threadId: string): void {
  if (finalRefreshTimer) window.clearTimeout(finalRefreshTimer);
  finalRefreshTimer = window.setTimeout(() => {
    finalRefreshTimer = undefined;
    const thread = threads().find((item) => item.id === threadId);
    if (thread) void refreshMessages(thread);
  }, 220);
}

export function dismissChatError(): void {
  setChat("error", null);
}

/* ------------------------------ sending ----------------------------- */

export async function sendPrompt(
  thread: ThreadDTO,
  rawText: string,
  options: {
    skills?: Array<{ id: string; name?: string }>;
    files?: Array<{ uri: string; name?: string; description?: string }>;
    restoreText?: string;
  } = {},
): Promise<boolean> {
  const text = rawText.trim();
  if (!text || chat.sending) return false;

  const localId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const optimistic: SessionMessage = {
    id: localId,
    type: "user",
    text,
    time: { created: Date.now() },
  };

  setChat({
    sending: true,
    error: null,
    retry: null,
    messages: [...chat.messages, optimistic],
  });
  void clearDraftPersisted(thread.id);

  try {
    const result = await api.prompt(thread.id, {
      text,
      ...(options.skills?.length ? { skills: options.skills } : {}),
      ...(options.files?.length ? { files: options.files } : {}),
    });
    upsertThreadLocal(result.thread);
    setChat("sessionId", result.thread.sessionId ?? chat.sessionId);
    await refreshMessages(result.thread);
    return true;
  } catch (error) {
    setChat("messages", (messages) => messages.filter((message) => message.id !== localId));
    const message = error instanceof Error ? error.message : "Could not send message";
    setChat("error", message);
    void restoreDraft(thread.id, options.restoreText ?? text);
    toastError(error, "Message failed to send");
    // Re-sync the thread in case the optimistic server-side status needs rolling back.
    try {
      const { thread: fresh } = await api.getThread(thread.id);
      upsertThreadLocal(fresh);
    } catch {
      /* ignore */
    }
    return false;
  } finally {
    setChat("sending", false);
  }
}

export async function sendCommand(
  thread: ThreadDTO,
  name: string,
  text: string,
  restoreText: string,
): Promise<boolean> {
  if (chat.sending) return false;
  const display = `/${name}${text.trim() ? ` ${text.trim()}` : ""}`;
  const localId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const optimistic: SessionMessage = {
    id: localId,
    type: "user",
    text: display,
    time: { created: Date.now() },
  };

  setChat({
    sending: true,
    error: null,
    retry: null,
    messages: [...chat.messages, optimistic],
  });
  void clearDraftPersisted(thread.id);

  try {
    const result = await api.command(thread.id, { name, text: text.trim() });
    upsertThreadLocal(result.thread);
    setChat("sessionId", result.thread.sessionId ?? chat.sessionId);
    await refreshMessages(result.thread);
    return true;
  } catch (error) {
    setChat("messages", (messages) => messages.filter((message) => message.id !== localId));
    const message = error instanceof Error ? error.message : "Command failed";
    setChat("error", message);
    void restoreDraft(thread.id, restoreText);
    toastError(error, `/${name} failed`);
    try {
      const { thread: fresh } = await api.getThread(thread.id);
      upsertThreadLocal(fresh);
    } catch {
      /* ignore */
    }
    return false;
  } finally {
    setChat("sending", false);
  }
}

export async function editPrompt(thread: ThreadDTO, messageId: string, rawText: string): Promise<boolean> {
  const text = rawText.trim();
  if (!text || chat.sending || thread.status === "working") return false;
  if (!thread.sessionId) return false;

  const index = chat.messages.findIndex((message) => message.id === messageId);
  if (index === -1) return false;
  const previousMessages = chat.messages;
  const previousSessionId = thread.sessionId;
  const localId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const optimistic: SessionMessage = {
    id: localId,
    type: "user",
    text,
    time: { created: Date.now() },
  };

  setChat({
    sending: true,
    error: null,
    retry: null,
    messages: [...previousMessages.slice(0, index), optimistic],
  });

  try {
    const result = await api.editMessage(thread.id, messageId, { text });
    upsertThreadLocal(result.thread);
    setChat("sessionId", result.thread.sessionId ?? chat.sessionId);
    await refreshMessages(result.thread);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not edit message";
    setChat({
      sending: false,
      error: message,
      messages: previousMessages,
      sessionId: previousSessionId,
    });
    toastError(error, "Could not edit message");
    try {
      const { thread: fresh } = await api.getThread(thread.id);
      upsertThreadLocal(fresh);
    } catch {
      /* ignore */
    }
    return false;
  } finally {
    setChat("sending", false);
  }
}

export async function stopThread(thread: ThreadDTO): Promise<void> {
  if (!thread.sessionId) return;
  try {
    const { thread: updated } = await api.interrupt(thread.id);
    upsertThreadLocal(updated);
  } catch (error) {
    toastError(error, "Could not stop the run");
  }
}

/* -------------------------- permissions/forms ----------------------- */

export async function replyPermission(
  threadId: string,
  permission: PermissionRequest,
  decision: "once" | "always" | "reject",
  message?: string,
): Promise<void> {
  const previous = chat.permissions;
  setChat("permissions", (list) => list.filter((item) => item.id !== permission.id));
  try {
    await api.replyPermission(threadId, permission.id, decision, message);
  } catch (error) {
    setChat("permissions", previous);
    toastError(error, "Could not send permission response");
  }
}

export async function replyForm(threadId: string, form: FormInfo, answer: Record<string, unknown>): Promise<void> {
  const previous = chat.forms;
  setChat("forms", (list) => list.filter((item) => item.id !== form.id));
  try {
    await api.replyForm(threadId, form.id, answer);
  } catch (error) {
    setChat("forms", previous);
    toastError(error, "Could not submit form");
  }
}

export async function cancelForm(threadId: string, form: FormInfo): Promise<void> {
  const previous = chat.forms;
  setChat("forms", (list) => list.filter((item) => item.id !== form.id));
  try {
    await api.cancelForm(threadId, form.id);
  } catch (error) {
    setChat("forms", previous);
    toastError(error, "Could not cancel form");
  }
}

export async function compactThread(thread: ThreadDTO): Promise<void> {
  if (!thread.sessionId) {
    toast("info", "Send a message before compacting this thread");
    return;
  }
  try {
    await api.compactThread(thread.id);
    toast("success", "Compaction queued");
  } catch (error) {
    toastError(error, "Could not compact thread");
  }
}

/* --------------------------- stream reducer ------------------------- */

function formatStructuredError(error: unknown): string {
  if (!error) return "The request failed";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const candidate = error as { message?: unknown; type?: unknown; _tag?: unknown };
    if (typeof candidate.message === "string" && candidate.message) return candidate.message;
    if (typeof candidate.type === "string") return candidate.type;
    if (typeof candidate._tag === "string") return candidate._tag;
  }
  return "The request failed";
}

export function applyChatEvent(event: StreamEvent, threadId: string | null): boolean {
  if (!threadId || chat.threadId !== threadId) return false;
  const data = event.data as Record<string, any>;
  const sessionMatches = !event.sessionId || !chat.sessionId || event.sessionId === chat.sessionId;
  if (!sessionMatches) return false;

  const type = event.type;

  if (
    !type.startsWith("session.") &&
    !type.startsWith("permission.") &&
    !type.startsWith("form.")
  ) {
    return false;
  }

  if (type === "session.idle" || type === "session.execution.succeeded") {
    setChat({ retry: null });
    scheduleFinalRefresh(threadId);
    return true;
  }
  if (type === "session.execution.interrupted") {
    setChat({ retry: null });
    scheduleFinalRefresh(threadId);
    return true;
  }
  if (type === "session.execution.failed") {
    const message = formatStructuredError(data.error);
    setChat({ error: message, retry: null });
    scheduleFinalRefresh(threadId);
    return true;
  }
  if (type === "session.compaction.ended") {
    toast("success", "Context compacted");
    scheduleFinalRefresh(threadId);
    return true;
  }
  if (type === "session.compaction.failed") {
    toastError(new Error(formatStructuredError(data.error)), "Compaction failed");
    return true;
  }
  if (type === "session.retry.scheduled") {
    const seconds = typeof data.at === "number" ? Math.max(0, Math.round((data.at - Date.now()) / 1000)) : null;
    const message = formatStructuredError(data.error);
    setChat("retry", `Retrying${typeof data.attempt === "number" ? ` (attempt ${data.attempt})` : ""}${seconds !== null ? ` in ${seconds}s` : ""} — ${message}`);
    return true;
  }

  if (type === "permission.asked") {
    if (!data.id) return false;
    const permission: PermissionRequest = {
      id: String(data.id),
      sessionID: String(data.sessionID ?? chat.sessionId ?? ""),
      action: String(data.action ?? "unknown"),
      resources: Array.isArray(data.resources) ? data.resources.map(String) : [],
      save: Array.isArray(data.save) ? data.save.map(String) : undefined,
      metadata: data.metadata,
      source: data.source,
      message: typeof data.message === "string" ? data.message : undefined,
    };
    setChat("permissions", (list) => [...list.filter((item) => item.id !== permission.id), permission]);
    return true;
  }
  if (type === "permission.replied") {
    const requestId = data.requestID ?? data.id;
    if (!requestId) return false;
    setChat("permissions", (list) => list.filter((item) => item.id !== String(requestId)));
    return true;
  }

  if (type === "form.created") {
    const form = data.form as FormInfo | undefined;
    if (!form?.id) return false;
    setChat("forms", (list) => [...list.filter((item) => item.id !== form.id), form]);
    return true;
  }
  if (type === "form.replied" || type === "form.cancelled") {
    if (!data.id) return false;
    setChat("forms", (list) => list.filter((item) => item.id !== String(data.id)));
    return true;
  }

  // Durable assistant streaming events.
  const assistantId = typeof data.assistantMessageID === "string" ? data.assistantMessageID : null;

  setChat(
    produce((state) => {
      const ensureAssistant = (id: string | null): SessionMessage | null => {
        if (!id) return null;
        let message = state.messages.find((item) => item.id === id);
        if (!message) {
          message = {
            id,
            type: "assistant",
            time: { created: event.at },
            content: [],
          };
          state.messages.push(message);
        }
        if (!Array.isArray(message.content)) message.content = [];
        return message;
      };

      const findPart = (
        message: SessionMessage,
        partType: "text" | "reasoning",
        ordinal: number,
      ): { type: "text" | "reasoning"; text: string; ordinal?: number } | undefined => {
        const list = message.content ?? (message.content = []);
        let part = list.find(
          (item) => item && item.type === partType && (item as { ordinal?: number }).ordinal === ordinal,
        ) as { type: "text" | "reasoning"; text: string; ordinal?: number } | undefined;
        if (!part) {
          part = { type: partType, text: "", ordinal };
          list.push(part as AssistantContent);
        }
        return part;
      };

      const findTool = (message: SessionMessage, id: string) => {
        const list = message.content ?? (message.content = []);
        return list.find((item) => item && item.type === "tool" && item.id === id) as
          | Extract<AssistantContent, { type: "tool" }>
          | undefined;
      };

      const ensureTool = (message: SessionMessage, id: string, name?: string) => {
        let part = findTool(message, id);
        if (!part) {
          part = {
            type: "tool",
            id,
            name: name ?? "tool",
            state: { status: "streaming", input: "" },
            time: { created: event.at },
          };
          (message.content ?? (message.content = [])).push(part);
        } else if (name && part.name !== name) {
          part.name = name;
        }
        return part;
      };

      switch (type) {
        case "session.step.started": {
          const message = ensureAssistant(assistantId);
          if (!message) break;
          if (typeof data.agent === "string") message.agent = data.agent;
          if (data.model) message.model = data.model;
          if (typeof data.started === "number") message.time = { ...message.time, created: data.started };
          state.retry = null;
          break;
        }
        case "session.text.started": {
          const message = ensureAssistant(assistantId);
          if (!message) break;
          findPart(message, "text", Number(data.ordinal ?? 0));
          break;
        }
        case "session.text.delta": {
          const message = ensureAssistant(assistantId);
          if (!message) break;
          const part = findPart(message, "text", Number(data.ordinal ?? 0));
          if (part && typeof data.delta === "string") part.text += data.delta;
          break;
        }
        case "session.text.ended": {
          const message = ensureAssistant(assistantId);
          if (!message) break;
          const part = findPart(message, "text", Number(data.ordinal ?? 0));
          if (part && typeof data.text === "string" && data.text.length >= 0) part.text = data.text;
          break;
        }
        case "session.reasoning.started": {
          const message = ensureAssistant(assistantId);
          if (!message) break;
          findPart(message, "reasoning", Number(data.ordinal ?? 0));
          break;
        }
        case "session.reasoning.delta": {
          const message = ensureAssistant(assistantId);
          if (!message) break;
          const part = findPart(message, "reasoning", Number(data.ordinal ?? 0));
          if (part && typeof data.delta === "string") part.text += data.delta;
          break;
        }
        case "session.reasoning.ended": {
          const message = ensureAssistant(assistantId);
          if (!message) break;
          const part = findPart(message, "reasoning", Number(data.ordinal ?? 0));
          if (part && typeof data.text === "string") part.text = data.text;
          break;
        }
        case "session.tool.input.started": {
          const message = ensureAssistant(assistantId);
          if (!message || !data.id) break;
          ensureTool(message, String(data.id), typeof data.name === "string" ? data.name : undefined);
          break;
        }
        case "session.tool.input.delta": {
          const message = ensureAssistant(assistantId);
          if (!message || !data.id) break;
          const part = ensureTool(message, String(data.id));
          if (part.state.status === "streaming" && typeof data.delta === "string") {
            part.state = { status: "streaming", input: (part.state.input ?? "") + data.delta };
          }
          break;
        }
        case "session.tool.input.ended": {
          const message = ensureAssistant(assistantId);
          if (!message || !data.id) break;
          const part = ensureTool(message, String(data.id));
          part.state = { status: "streaming", input: typeof data.text === "string" ? data.text : "" };
          break;
        }
        case "session.tool.called": {
          const message = ensureAssistant(assistantId);
          if (!message || !data.id) break;
          const part = ensureTool(message, String(data.id));
          part.executed = data.executed !== false;
          part.state = {
            status: "running",
            input: data.input && typeof data.input === "object" ? data.input : {},
          };
          part.time = { ...part.time, ran: event.at };
          break;
        }
        case "session.tool.progress": {
          const message = ensureAssistant(assistantId);
          if (!message || !data.id) break;
          const part = ensureTool(message, String(data.id));
          if (part.state.status === "running") {
            part.state = {
              ...part.state,
              metadata: data.metadata && typeof data.metadata === "object" ? data.metadata : part.state.metadata,
            };
          }
          break;
        }
        case "session.tool.success": {
          const message = ensureAssistant(assistantId);
          if (!message || !data.id) break;
          const part = ensureTool(message, String(data.id));
          const previousInput = part.state.status !== "streaming" ? part.state.input : {};
          part.executed = data.executed !== false;
          part.state = {
            status: "completed",
            input: previousInput,
            content: Array.isArray(data.content) ? data.content : [],
            metadata: data.metadata,
          };
          part.time = { ...part.time, completed: event.at };
          break;
        }
        case "session.tool.failed": {
          const message = ensureAssistant(assistantId);
          if (!message || !data.id) break;
          const part = ensureTool(message, String(data.id));
          const previousInput = part.state.status !== "streaming" ? part.state.input : {};
          part.executed = data.executed !== false;
          part.state = {
            status: "error",
            input: previousInput,
            error: {
              message: formatStructuredError(data.error),
              type: typeof data.error?.type === "string" ? data.error.type : undefined,
            },
            content: Array.isArray(data.content) ? data.content : undefined,
          };
          part.time = { ...part.time, completed: event.at };
          break;
        }
        case "session.step.ended": {
          const message = ensureAssistant(assistantId);
          if (!message) break;
          if (typeof data.finish === "string") message.finish = data.finish;
          if (typeof data.cost === "number") message.cost = data.cost;
          if (data.tokens) message.tokens = data.tokens;
          message.time = { ...message.time, completed: event.at };
          break;
        }
        case "session.step.failed": {
          const message = ensureAssistant(assistantId);
          if (!message) break;
          message.error = {
            message: formatStructuredError(data.error),
            type: typeof data.error?.type === "string" ? data.error.type : undefined,
          };
          if (typeof data.cost === "number") message.cost = data.cost;
          if (data.tokens) message.tokens = data.tokens;
          message.time = { ...message.time, completed: event.at };
          break;
        }
        case "session.compaction.started": {
          state.messages.push({
            id: `local_compaction_${event.seq}`,
            type: "compaction",
            time: { created: event.at },
            state: { status: "running", reason: data.reason },
          } as SessionMessage);
          break;
        }
        case "session.compaction.delta": {
          const message = state.messages.find((item) => item.id.startsWith("local_compaction_"));
          if (message) {
            const current = (message as { text?: string }).text ?? "";
            (message as { text?: string }).text = current + (typeof data.text === "string" ? data.text : "");
            (message as { state?: { status: string } }).state = { status: "running" };
          }
          break;
        }
        case "session.compaction.ended": {
          const message = state.messages.find((item) => item.id.startsWith("local_compaction_"));
          if (message) {
            (message as { text?: string }).text = typeof data.text === "string" ? data.text : "";
            (message as { state?: unknown }).state = { status: "completed", reason: data.reason };
            (message as { time?: Record<string, number> }).time = { ...(message.time ?? {}), completed: event.at };
          } else {
            state.messages.push({
              id: `local_compaction_${event.seq}`,
              type: "compaction",
              time: { created: event.at, completed: event.at },
              text: typeof data.text === "string" ? data.text : "",
              state: { status: "completed", reason: data.reason },
            } as SessionMessage);
          }
          break;
        }
        case "session.compaction.failed": {
          const message = state.messages.find((item) => item.id.startsWith("local_compaction_"));
          if (message) {
            (message as { state?: unknown }).state = { status: "failed", reason: data.reason };
            (message as { time?: Record<string, number> }).time = { ...(message.time ?? {}), completed: event.at };
          }
          break;
        }
        default:
          break;
      }
    }),
  );

  return true;
}
