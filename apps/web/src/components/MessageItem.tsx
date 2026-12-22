import { For, Show, createMemo, createSignal } from "solid-js";
import type { SessionMessage, ThreadDTO } from "@i1litecode/shared";
import {
  Check,
  ChevronDown,
  Copy,
  GitFork,
  LoaderCircle,
  Pencil,
  RotateCcw,
  Scissors,
  SquareTerminal,
  TriangleAlert,
  Wrench,
} from "lucide-solid";
import { api } from "../lib/api";
import { formatCost, formatDuration, titleCase } from "../lib/format";
import { projectForThread, selectThread, upsertThreadLocal } from "../stores/app";
import { editPrompt } from "../stores/chat";
import { parseAnnotationsFromMessage } from "../stores/browser";
import { toast, toastError } from "../stores/toasts";
import { Markdown } from "./Markdown";
import { ReasoningBlock } from "./ReasoningBlock";
import { ToolCard } from "./ToolCard";
import { Logo } from "./Logo";

const VISIBLE_TYPES = new Set(["user", "assistant", "compaction", "shell", "skill"]);

export function isVisibleMessage(message: SessionMessage): boolean {
  return VISIBLE_TYPES.has(message.type);
}

function messagePlainText(message: SessionMessage): string {
  if (message.type === "user") return message.text ?? "";
  if (message.type === "assistant") {
    return (message.content ?? [])
      .map((part) => {
        if (part.type === "text") return part.text;
        if (part.type === "reasoning") return part.text;
        return "";
      })
      .filter(Boolean)
      .join("\n\n");
  }
  if (message.type === "compaction" || message.type === "shell") return message.text ?? "";
  return "";
}

async function copyText(text: string, label = "Copied to clipboard"): Promise<void> {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast("success", label);
  } catch {
    toast("error", "Could not copy to clipboard");
  }
}

function errorTitle(type: string | undefined): string {
  switch (type) {
    case "provider.quota":
    case "provider.auth":
      return "Provider rejected the request";
    case "provider.rate_limit":
    case "provider.overloaded":
      return "Provider is busy";
    case "timeout":
      return "The request timed out";
    case "interrupted":
    case "aborted":
      return "Run interrupted";
    default:
      return "The request failed";
  }
}

function errorHint(type: string | undefined): string {
  if (type === "provider.quota") return "Try switching to another model (a free model works well) or check your provider credits.";
  if (type === "provider.auth") return "Check your provider credentials in OpenCode, then retry.";
  if (type === "provider.rate_limit" || type === "provider.overloaded") return "Wait a moment and try again, or switch models.";
  return "";
}

/* -------------------------------- user ---------------------------------- */

function UserMessage(props: { message: SessionMessage; thread: ThreadDTO | null }) {
  const [forking, setForking] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  const [editing, setEditing] = createSignal(false);
  const [editDraft, setEditDraft] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const parsed = createMemo(() => parseAnnotationsFromMessage(props.message.text ?? ""));
  const text = () => parsed().text;
  const sentAnnotations = () => parsed().annotations;
  const isLocal = () => props.message.id.startsWith("local_");
  const canFork = () => Boolean(props.thread?.sessionId) && !isLocal() && props.thread?.status !== "working";
  const canEdit = () => canFork() && !saving();

  const beginEdit = () => {
    if (!canEdit()) return;
    setEditDraft(text());
    setEditing(true);
  };

  const cancelEdit = () => {
    if (saving()) return;
    setEditing(false);
    setEditDraft("");
  };

  const saveEdit = async () => {
    const thread = props.thread;
    const next = editDraft().trim();
    if (!thread || !canEdit() || !next || next === text().trim()) {
      if (next === text().trim()) setEditing(false);
      return;
    }
    setSaving(true);
    const ok = await editPrompt(thread, props.message.id, next);
    setSaving(false);
    if (ok) setEditing(false);
  };

  const handleCopy = async () => {
    await copyText(text());
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const forkBefore = async () => {
    const thread = props.thread;
    if (!thread || !canFork() || forking()) return;
    setForking(true);
    try {
      const { thread: forked } = await api.forkThread(thread.id, props.message.id);
      upsertThreadLocal(forked);
      selectThread(forked.id);
      toast("success", "Forked thread", "Continuing from before this message.");
    } catch (error) {
      toastError(error, "Could not fork thread");
    } finally {
      setForking(false);
    }
  };

  return (
    <div class="group flex flex-col items-end gap-1" data-testid="user-message">
      <Show
        when={editing()}
        fallback={
          <div class="max-w-[88%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-line bg-app-800/90 px-4 py-3 text-[15px] leading-relaxed text-ink shadow-[0_2px_10px_rgba(0,0,0,0.18)]">
            <Show when={sentAnnotations().length > 0}>
              <div class="mb-1.5 flex flex-wrap gap-1.5 whitespace-normal" data-testid="message-annotations">
                <For each={sentAnnotations()}>
                  {(annotation) => (
                    <span
                      class="inline-flex max-w-[280px] items-center gap-1.5 rounded-lg border border-line-soft bg-app-950/60 py-1 pl-1 pr-2 text-[11.5px] font-normal text-ink-dim"
                      title={`${annotation.url}\n${annotation.selector}${
                        annotation.note ? `\nNote: ${annotation.note}` : ""
                      }`}
                    >
                      <span class="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-amber px-1 text-[10.5px] font-semibold leading-none tabular-nums text-black">
                        {annotation.index}
                      </span>
                      <span class="truncate font-mono">
                        {annotation.tag}
                        {annotation.text ? ` · ${annotation.text}` : ` · ${annotation.selector}`}
                      </span>
                      <Show when={annotation.note}>
                        <span class="truncate text-ink-faint">— {annotation.note}</span>
                      </Show>
                    </span>
                  )}
                </For>
              </div>
            </Show>
            <Show when={text()}>{text()}</Show>
          </div>
        }
      >
        <div class="w-full max-w-[88%] rounded-2xl rounded-br-md border border-amber/30 bg-app-800/90 p-2 shadow-[0_2px_10px_rgba(0,0,0,0.18)]">
          <textarea
            class="min-h-[84px] w-full resize-y rounded-xl bg-transparent px-1.5 py-1 text-[15px] leading-relaxed text-ink outline-none placeholder:text-ink-ghost"
            value={editDraft()}
            rows={3}
            disabled={saving()}
            aria-label="Edit message"
            data-testid="edit-message-input"
            onInput={(event) => setEditDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                cancelEdit();
              } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void saveEdit();
              }
            }}
            ref={(el) => {
              queueMicrotask(() => {
                el.focus();
                el.setSelectionRange(el.value.length, el.value.length);
              });
            }}
          />
          <div class="mt-1.5 flex items-center justify-between gap-2 border-t border-line-soft/70 px-1 pt-2">
            <span class="text-[11.5px] text-ink-ghost">Rewinds to this message and restarts from the edited prompt.</span>
            <div class="flex shrink-0 items-center gap-1">
              <button
                type="button"
                class="flex h-7 items-center rounded-lg px-2 text-[12.5px] text-ink-faint transition hover:bg-white/5 hover:text-ink disabled:opacity-40"
                disabled={saving()}
                onClick={cancelEdit}
              >
                Cancel
              </button>
              <button
                type="button"
                class="flex h-7 items-center gap-1.5 rounded-lg border border-amber/30 bg-amber/[0.12] px-2.5 text-[12.5px] font-medium text-amber transition hover:bg-amber/[0.2] disabled:opacity-40"
                disabled={saving() || !editDraft().trim()}
                onClick={() => void saveEdit()}
                data-testid="edit-message-save"
              >
                <Show when={saving()} fallback={<RotateCcw size={11.5} />}>
                  <LoaderCircle size={11.5} class="animate-spin" />
                </Show>
                {saving() ? "Restarting…" : "Save & restart"}
              </button>
            </div>
          </div>
        </div>
      </Show>
      <Show when={!isLocal() && !editing()}>
        <div class="flex items-center gap-0.5 pr-1 opacity-60 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
          <button
            type="button"
            class="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-ink-faint transition hover:bg-white/5 hover:text-ink"
            title="Copy message"
            onClick={() => void handleCopy()}
          >
            <Show when={copied()} fallback={<Copy size={12.5} />}>
              <Check size={12.5} class="text-green" />
            </Show>
            Copy
          </button>
          <Show when={canEdit()}>
            <button
              type="button"
              class="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-ink-faint transition hover:bg-white/5 hover:text-ink disabled:opacity-40"
              title="Edit this message and restart from here"
              onClick={beginEdit}
              data-testid="edit-message-button"
            >
              <Pencil size={12.5} />
              Edit
            </button>
          </Show>
          <Show when={canFork()}>
            <button
              type="button"
              class="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] text-ink-faint transition hover:bg-white/5 hover:text-ink disabled:opacity-40"
              title="Fork a new thread from before this message"
              disabled={forking()}
              onClick={() => void forkBefore()}
            >
              <GitFork size={12.5} />
              Fork from here
            </button>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/* ------------------------------ assistant ------------------------------- */

function AssistantMessage(props: {
  message: SessionMessage;
  working: boolean;
  isLast: boolean;
  cwd?: string | null;
  expandFiles?: boolean;
}) {
  const content = () => props.message.content ?? [];
  const isStreamingMessage = () => props.isLast && props.working && !props.message.time?.completed;

  const duration = createMemo(() => {
    const created = props.message.time?.created;
    const completed = props.message.time?.completed;
    if (!created || !completed || completed < created) return "";
    return formatDuration(completed - created);
  });

  const tokenSummary = createMemo(() => {
    const tokens = props.message.tokens;
    if (!tokens) return "";
    const parts: string[] = [];
    if (tokens.input) parts.push(`${tokens.input.toLocaleString()} in`);
    if (tokens.output) parts.push(`${tokens.output.toLocaleString()} out`);
    if (tokens.reasoning) parts.push(`${tokens.reasoning.toLocaleString()} reasoning`);
    return parts.join(" · ");
  });

  const errorMessage = () => props.message.error?.message ?? "";
  const hasError = () => Boolean(props.message.error);
  const empty = () => content().length === 0 && !hasError();

  return (
    <div class="group flex gap-2.5" data-testid="assistant-message">
      <div class="mt-0.5 shrink-0">
        <Logo size={22} class="!rounded-[6px]" />
      </div>
      <div class="min-w-0 flex-1 pt-0.5">
        <Show when={!empty()} fallback={<EmptyAssistant working={props.working && props.isLast} />}>
          <For each={content()}>
            {(part) => {
              if (part.type === "text") {
                return (
                  <Show when={part.text}>
                    <Markdown text={part.text} />
                  </Show>
                );
              }
              if (part.type === "reasoning") {
                return (
                  <Show when={part.text}>
                    <ReasoningBlock
                      text={part.text}
                      time={part.time}
                      active={isStreamingMessage() && !part.time?.completed}
                    />
                  </Show>
                );
              }
              if (part.type === "tool") {
                return (
                  <ToolCard
                    part={part}
                    cwd={props.cwd}
                    defaultOpen={props.expandFiles}
                  />
                );
              }
              return null;
            }}
          </For>

          <Show when={hasError()}>
            <div
              class="mt-2 rounded-xl border border-red/25 bg-red/[0.06] px-3 py-2.5"
              data-testid="message-error"
            >
              <div class="flex items-start gap-2">
                <TriangleAlert size={14} class="mt-0.5 shrink-0 text-red" />
                <div class="min-w-0 flex-1">
                  <p class="text-[13.5px] font-medium text-red">{errorTitle(props.message.error?.type)}</p>
                  <p class="mt-1 break-words whitespace-pre-wrap text-[13px] leading-relaxed text-ink-dim">
                    {errorMessage() || "The model request failed."}
                  </p>
                  <Show when={errorHint(props.message.error?.type)}>
                    <p class="mt-1.5 text-[12.5px] leading-relaxed text-ink-faint">
                      {errorHint(props.message.error?.type)}
                    </p>
                  </Show>
                </div>
              </div>
            </div>
          </Show>

          <Show when={!hasError() && (duration() || tokenSummary() || props.message.cost !== undefined)}>
            <div class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink-ghost opacity-70 transition-opacity group-hover:opacity-100">
              <Show when={duration()}>
                <span>{duration()}</span>
              </Show>
              <Show when={tokenSummary()}>
                <span>{tokenSummary()}</span>
              </Show>
              <Show when={typeof props.message.cost === "number" && props.message.cost > 0}>
                <span>{formatCost(props.message.cost)}</span>
              </Show>
              <Show when={props.message.finish === "stop"}>
                <span class="inline-flex items-center gap-0.5 text-green/70">
                  <Check size={10} /> Completed
                </span>
              </Show>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  );
}

function EmptyAssistant(props: { working: boolean }) {
  return (
    <div class="flex min-h-[28px] items-center gap-2 text-[13.5px] text-ink-faint">
      <Show when={props.working} fallback={<span class="text-ink-ghost">No content</span>}>
        <span class="flex items-center gap-1">
          <span class="typing-dot" />
          <span class="typing-dot [animation-delay:150ms]" />
          <span class="typing-dot [animation-delay:300ms]" />
        </span>
        <span class="shimmer-text">Thinking…</span>
      </Show>
    </div>
  );
}

/* ------------------------------ compaction ------------------------------ */

function CompactionMessage(props: { message: SessionMessage }) {
  const [open, setOpen] = createSignal(false);
  const state = () => (props.message.state as { status?: string; reason?: string } | undefined) ?? {};
  const status = () => state().status ?? "completed";
  const text = () => props.message.text ?? "";

  const label = () => {
    if (status() === "running") return "Compacting context…";
    if (status() === "failed") return "Context compaction failed";
    return "Context compacted";
  };

  return (
    <div class="rounded-xl border border-line-soft bg-app-900/50" data-testid="compaction-message">
      <button
        type="button"
        class="flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-white/[0.02]"
        onClick={() => setOpen((value) => !value)}
        disabled={!text()}
      >
        <span
          class={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
            status() === "failed"
              ? "border-red/25 bg-red/10 text-red"
              : status() === "running"
                ? "border-accent/25 bg-accent/10 text-accent"
                : "border-line bg-app-800 text-ink-faint"
          }`}
        >
          <Scissors size={12.5} class={status() === "running" ? "animate-pulse-soft" : ""} />
        </span>
        <span class="min-w-0 flex-1">
          <span class={`block text-[13px] font-medium ${status() === "failed" ? "text-red" : "text-ink-dim"}`}>
            {label()}
          </span>
          <Show when={state().reason}>
            <span class="block text-[11.5px] text-ink-faint">Reason: {titleCase(String(state().reason))}</span>
          </Show>
        </span>
        <Show when={text()}>
          <ChevronDown
            size={13}
            class={`text-ink-ghost transition-transform ${open() ? "rotate-180" : ""}`}
          />
        </Show>
      </button>
      <Show when={open() && text()}>
        <div class="border-t border-line-soft/70 px-3 py-2.5">
          <Markdown text={text()} />
        </div>
      </Show>
    </div>
  );
}

/* -------------------------------- shell --------------------------------- */

function ShellMessage(props: { message: SessionMessage }) {
  const [open, setOpen] = createSignal(false);
  const command = () =>
    typeof props.message.command === "string"
      ? props.message.command
      : typeof props.message.text === "string"
        ? props.message.text
        : "";
  const output = () => {
    const value = props.message.output ?? props.message.content;
    if (typeof value === "string") return value;
    if (Array.isArray(value)) {
      return value
        .map((item) => (item && typeof item === "object" && "text" in item ? String((item as { text?: unknown }).text ?? "") : ""))
        .filter(Boolean)
        .join("\n");
    }
    return "";
  };
  const exitCode = () => {
    if (typeof props.message.exitCode === "number") return props.message.exitCode;
    if (props.message.exit && typeof props.message.exit === "object") {
      const exit = props.message.exit as { code?: number };
      if (typeof exit.code === "number") return exit.code;
    }
    return null;
  };

  return (
    <div class="rounded-xl border border-line-soft bg-app-900/55">
      <button
        type="button"
        class="flex w-full items-center gap-2.5 px-2.5 py-2 text-left transition hover:bg-white/[0.02]"
        onClick={() => setOpen((value) => !value)}
      >
        <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line bg-app-800 text-ink-faint">
          <SquareTerminal size={13} />
        </span>
        <span class="shrink-0 text-[13px] font-medium text-ink-dim">Shell</span>
        <span class="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-faint">{command()}</span>
        <Show when={exitCode() !== null}>
          <span
            class={`rounded px-1.5 py-px font-mono text-[11px] ${
              exitCode() === 0 ? "border border-green/20 bg-green/10 text-green" : "border border-red/20 bg-red/10 text-red"
            }`}
          >
            exit {exitCode()}
          </span>
        </Show>
        <ChevronDown size={13} class={`text-ink-ghost transition-transform ${open() ? "rotate-180" : ""}`} />
      </button>
      <Show when={open()}>
        <div class="border-t border-line-soft/80 bg-app-950/40 p-3">
          <pre class="whitespace-pre-wrap break-words font-mono text-[12.5px] text-ink-dim">
            <span class="select-none text-ink-ghost">$ </span>
            {command()}
          </pre>
          <Show when={output()}>
            <pre class="mt-2 max-h-[260px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line-soft bg-app-950/70 p-2.5 font-mono text-[12.5px] leading-relaxed text-ink-faint scrollbar-thin">
              {output()}
            </pre>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/* -------------------------------- skill --------------------------------- */

function SkillMessage(props: { message: SessionMessage }) {
  const name = () => {
    const candidate = props.message.name ?? props.message.skill ?? props.message.text;
    return typeof candidate === "string" ? candidate : "Skill";
  };
  return (
    <div class="inline-flex items-center gap-2 rounded-full border border-line-soft bg-app-900/60 px-3 py-1.5 text-[12.5px] text-ink-faint">
      <Wrench size={11.5} />
      Loaded skill <span class="font-medium text-ink-dim">{name()}</span>
    </div>
  );
}

/* ------------------------------ dispatcher ------------------------------ */

export function MessageItem(props: {
  message: SessionMessage;
  thread: ThreadDTO | null;
  working: boolean;
  isLast: boolean;
  expandFiles?: boolean;
}) {
  const cwd = createMemo(() => projectForThread(props.thread)?.path ?? null);

  return (
    <div class="animate-fade-in">
      <Show when={props.message.type === "user"}>
        <UserMessage message={props.message} thread={props.thread} />
      </Show>
      <Show when={props.message.type === "assistant"}>
        <AssistantMessage
          message={props.message}
          working={props.working}
          isLast={props.isLast}
          cwd={cwd()}
          expandFiles={props.expandFiles}
        />
      </Show>
      <Show when={props.message.type === "compaction"}>
        <CompactionMessage message={props.message} />
      </Show>
      <Show when={props.message.type === "shell"}>
        <ShellMessage message={props.message} />
      </Show>
      <Show when={props.message.type === "skill"}>
        <SkillMessage message={props.message} />
      </Show>
    </div>
  );
}
