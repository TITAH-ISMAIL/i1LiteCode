import type { OpenCodeStatus, StreamEvent } from "@i1litecode/shared";
import { api } from "../lib/api";
import {
  applyBridgeStatus,
  applyThreadStreamEvent,
  currentDirectory,
  loadCatalog,
  resyncApp,
  selectedThreadId,
  setStreamStatus,
  threads,
} from "./app";
import { applyChatEvent, refreshMessages } from "./chat";

let source: EventSource | null = null;
let lastSeq = 0;
let resyncTimer: number | undefined;
let reconnectTimer: number | undefined;
let started = false;

function scheduleResync(reason: string): void {
  if (resyncTimer) window.clearTimeout(resyncTimer);
  resyncTimer = window.setTimeout(async () => {
    resyncTimer = undefined;
    console.info(`[stream] resyncing: ${reason}`);
    await resyncApp();
    const id = selectedThreadId();
    const thread = id ? threads().find((item) => item.id === id) ?? null : null;
    if (thread) await refreshMessages(thread);
    void loadCatalog(currentDirectory(), true);
  }, 120);
}

function handleBridgeStatus(data: Record<string, unknown>): void {
  const status = data.status as OpenCodeStatus | undefined;
  if (status) applyBridgeStatus(status);
}

function handleMessage(raw: string): void {
  let event: StreamEvent;
  try {
    event = JSON.parse(raw) as StreamEvent;
  } catch {
    return;
  }
  if (!event || typeof event.type !== "string") return;

  if (event.seq > 0) {
    if (lastSeq > 0 && event.seq !== lastSeq + 1) {
      scheduleResync(`sequence gap (${lastSeq} → ${event.seq})`);
    }
    lastSeq = event.seq;
  }

  switch (event.type) {
    case "bridge.status":
    case "bridge.connected":
    case "bridge.disconnected": {
      handleBridgeStatus(event.data);
      if (event.type === "bridge.connected") {
        setStreamStatus("open");
      }
      return;
    }
    case "bridge.resync": {
      const status = event.data.status as OpenCodeStatus | undefined;
      if (status) applyBridgeStatus(status);
      scheduleResync("upstream-connected");
      return;
    }
    default:
      break;
  }

  applyThreadStreamEvent(event);

  const thread = event.sessionId
    ? threads().find((item) => item.sessionId === event.sessionId) ?? null
    : null;
  if (thread) applyChatEvent(event, thread.id);
}

function connect(): void {
  if (source) {
    source.close();
    source = null;
  }
  setStreamStatus("connecting");
  const es = new EventSource("/api/stream");
  source = es;

  es.onopen = () => {
    setStreamStatus("open");
    // Covers reconnects at the browser↔BFF hop, where no server-side bridge event is emitted.
    if (lastSeq > 0) scheduleResync("stream-reopened");
  };

  es.onmessage = (message) => {
    handleMessage(message.data);
  };

  es.onerror = () => {
    if (source !== es) return;
    setStreamStatus("reconnecting");
    // EventSource retries automatically, but recreate it if the browser gave up (CLOSED).
    if (es.readyState === EventSource.CLOSED) {
      es.close();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined;
        if (started) connect();
      }, 1500);
    }
  };
}

export function startStream(): () => void {
  if (started) return () => undefined;
  started = true;
  lastSeq = 0;
  connect();
  return () => {
    started = false;
    if (source) {
      source.close();
      source = null;
    }
    if (resyncTimer) window.clearTimeout(resyncTimer);
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
  };
}

export async function reconnectOpenCode(): Promise<void> {
  try {
    const { opencode } = await api.reconnectOpenCode();
    applyBridgeStatus(opencode);
  } catch {
    /* status will be updated by the stream */
  }
}
