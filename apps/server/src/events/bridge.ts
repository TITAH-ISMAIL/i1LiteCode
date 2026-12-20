import type { StreamEvent, ThreadDTO, ThreadStatus } from "@i1litecode/shared";
import { extractSessionId, statusFromOutcome } from "@i1litecode/shared";
import type { Repo } from "../db/repo.js";
import type { OpenCodeGateway } from "../opencode/gateway.js";

type Listener = (event: StreamEvent) => void;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class EventBridge {
  private listeners = new Set<Listener>();
  private seq = 0;
  private stopped = true;
  private loop: Promise<void> | null = null;
  private reconnectAttempts = 0;

  constructor(
    private readonly repo: Repo,
    private readonly gateway: OpenCodeGateway,
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.loop?.catch(() => undefined);
    this.loop = null;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  get status() {
    return this.gateway.getStatus();
  }

  broadcast(type: string, data: Record<string, unknown>, sessionId: string | null = null): StreamEvent {
    const event: StreamEvent = {
      seq: ++this.seq,
      type,
      data,
      sessionId,
      at: Date.now(),
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        /* a broken subscriber must not break the bridge */
      }
    }
    return event;
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      try {
        if (this.gateway.getStatus().state !== "connected" || !this.gateway.getClient()) {
          await this.gateway.connect(true);
        }
        this.gateway.markConnected();
        this.broadcast("bridge.connected", { status: this.gateway.getStatus() });

        for await (const raw of this.gateway.events()) {
          if (this.stopped) break;
          this.reconnectAttempts = 0;
          this.handleUpstream(raw);
        }
        if (this.stopped) break;
        throw new Error("OpenCode event stream ended");
      } catch (error) {
        if (this.stopped) break;
        const message = error instanceof Error ? error.message : String(error);
        this.gateway.markDisconnected(message);
        this.broadcast("bridge.disconnected", { error: message, status: this.gateway.getStatus() });
        this.reconnectAttempts += 1;
        const delay = Math.min(6000, 600 * 2 ** Math.min(this.reconnectAttempts - 1, 4));
        await sleep(delay);
      }
    }
  }

  private handleUpstream(raw: Record<string, unknown>): void {
    const type = typeof raw.type === "string" ? raw.type : "";
    if (!type) return;
    if (type === "server.connected") {
      this.gateway.markConnected();
      this.broadcast("bridge.resync", { reason: "upstream-connected", status: this.gateway.getStatus() });
      return;
    }

    const data = (raw.data && typeof raw.data === "object" ? raw.data : {}) as Record<string, unknown>;
    const sessionId = extractSessionId(raw as { data?: Record<string, unknown>; durable?: { aggregateID?: string } });
    this.applyToDatabase(type, data, sessionId);
    this.broadcast(type, data, sessionId);
  }

  private applyToDatabase(type: string, data: Record<string, unknown>, sessionId: string | null): void {
    if (!sessionId) return;
    const thread = this.repo.findThreadBySessionId(sessionId);
    if (!thread) return;

    const update = (patch: Parameters<Repo["updateThread"]>[1], broadcast = true): ThreadDTO | null => {
      const updated = this.repo.updateThread(thread.id, patch);
      if (updated && broadcast) {
        this.broadcast("thread.updated", { thread: updated }, sessionId);
      }
      return updated;
    };

    const setStatus = (status: ThreadStatus, extra: Parameters<Repo["updateThread"]>[1] = {}) => {
      update({ status, ...extra });
    };

    switch (type) {
      case "session.execution.started":
        setStatus("working", { lastMessageAt: Date.now() });
        break;
      case "session.execution.succeeded":
        setStatus("idle", { lastMessageAt: Date.now() });
        break;
      case "session.execution.failed":
        setStatus("error", { lastMessageAt: Date.now() });
        break;
      case "session.execution.interrupted":
        setStatus("interrupted", { lastMessageAt: Date.now() });
        break;
      case "session.idle":
        setStatus(statusFromOutcome(data.outcome), { lastMessageAt: Date.now() });
        break;
      case "session.renamed": {
        const title = typeof data.title === "string" ? data.title.trim() : "";
        if (title && title !== thread.title) update({ title });
        break;
      }
      case "session.deleted":
        setStatus("missing");
        break;
      case "session.step.ended": {
        const cost = typeof data.cost === "number" ? data.cost : null;
        if (cost !== null) {
          const nextCost = (thread.cost ?? 0) + cost;
          update({ cost: nextCost, lastMessageAt: Date.now() }, false);
        }
        break;
      }
      default:
        break;
    }
  }
}
