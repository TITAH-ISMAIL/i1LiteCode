import { For, Show, createMemo, createSignal } from "solid-js";
import type { AssistantContent } from "@i1litecode/shared";
import {
  AlertCircle,
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  FileCode,
  FileText,
  Globe,
  ListTree,
  LoaderCircle,
  Pencil,
  Search,
  SquareTerminal,
  Wrench,
} from "lucide-solid";
import { formatDuration, titleCase } from "../lib/format";
import { FileChangeCard, isFileChangeTool } from "./FileChangeCard";

type ToolPart = Extract<AssistantContent, { type: "tool" }>;

interface ToolMeta {
  label: string;
  icon: any;
}

const TOOL_META: Record<string, ToolMeta> = {
  bash: { label: "Terminal", icon: SquareTerminal },
  shell: { label: "Terminal", icon: SquareTerminal },
  read: { label: "Read file", icon: FileText },
  write: { label: "Write file", icon: FileCode },
  edit: { label: "Edit file", icon: Pencil },
  multiedit: { label: "Edit files", icon: Pencil },
  patch: { label: "Apply patch", icon: FileCode },
  apply_patch: { label: "Apply patch", icon: FileCode },
  glob: { label: "Find files", icon: Search },
  grep: { label: "Search code", icon: Search },
  list: { label: "List files", icon: FileText },
  ls: { label: "List files", icon: FileText },
  webfetch: { label: "Fetch URL", icon: Globe },
  websearch: { label: "Web search", icon: Globe },
  web_search: { label: "Web search", icon: Globe },
  task: { label: "Subagent", icon: ListTree },
  subagent: { label: "Subagent", icon: ListTree },
  todowrite: { label: "Update todos", icon: CircleCheck },
  todoread: { label: "Read todos", icon: CircleCheck },
};

function metaFor(name: string): ToolMeta {
  return TOOL_META[name.toLowerCase()] ?? { label: titleCase(name || "Tool"), icon: Wrench };
}

function inputRecord(part: ToolPart): Record<string, unknown> | null {
  const state = part.state;
  if (state.status === "streaming") return null;
  return state.input ?? {};
}

function summaryFor(part: ToolPart): string {
  const state = part.state;
  if (state.status === "streaming") {
    const raw = (state.input ?? "").replace(/\s+/g, " ").trim();
    if (!raw) return "Preparing input…";
    // Try to pull a readable hint out of partial JSON.
    const match = /"(?:command|filePath|file_path|path|pattern|query|url|description)"\s*:\s*"([^"]{1,120})/.exec(raw);
    return match?.[1] ?? raw.slice(0, 80);
  }
  const input = state.input ?? {};
  const keys = [
    "command",
    "cmd",
    "filePath",
    "file_path",
    "path",
    "pattern",
    "query",
    "url",
    "description",
    "prompt",
    "title",
    "name",
  ];
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) {
      const compact = value.replace(/\s+/g, " ").trim();
      return compact.length > 140 ? `${compact.slice(0, 140)}…` : compact;
    }
  }
  const firstString = Object.values(input).find((value) => typeof value === "string" && value.trim());
  if (typeof firstString === "string") {
    const compact = firstString.replace(/\s+/g, " ").trim();
    return compact.length > 120 ? `${compact.slice(0, 120)}…` : compact;
  }
  return "";
}

function prettyJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function outputText(part: ToolPart): string {
  const state = part.state;
  if (state.status === "completed" || state.status === "error") {
    if (!state.content?.length) return "";
    return state.content
      .map((item) => {
        if (typeof item?.text === "string") return item.text;
        if (typeof item === "string") return item;
        return prettyJson(item);
      })
      .filter(Boolean)
      .join("\n");
  }
  if (state.status === "running" && state.metadata) {
    const metadata = state.metadata as Record<string, unknown>;
    if (typeof metadata.output === "string") return metadata.output;
  }
  return "";
}

function GenericToolCard(props: { part: ToolPart }) {
  const [open, setOpen] = createSignal(props.part.state.status === "error");
  const [showFull, setShowFull] = createSignal(false);

  const meta = createMemo(() => metaFor(props.part.name));
  const summary = createMemo(() => summaryFor(props.part));
  const status = () => props.part.state.status;
  const running = () => status() === "streaming" || status() === "running";

  const duration = () => {
    const time = props.part.time;
    const start = time?.ran ?? time?.created;
    const end = time?.completed;
    if (!start || !end || end < start) return "";
    return formatDuration(end - start);
  };

  const command = () => {
    const input = inputRecord(props.part);
    if (!input) return "";
    const value = input.command ?? input.cmd;
    return typeof value === "string" ? value : "";
  };

  const inputBody = () => {
    const input = inputRecord(props.part);
    if (!input) return "";
    if (command()) return command();
    return prettyJson(input);
  };

  const bodyText = createMemo(() => outputText(props.part));
  const maxBodyChars = 16_000;
  const displayedBody = () => {
    const text = bodyText();
    if (showFull() || text.length <= maxBodyChars) return text;
    return `${text.slice(0, maxBodyChars)}\n…`;
  };

  const Icon = () => {
    const Component = meta().icon;
    return <Component size={13.5} />;
  };

  const errorMessage = () => {
    const state = props.part.state;
    if (state.status === "error") return state.error?.message || state.error?.type || "Tool failed";
    return "";
  };

  return (
    <div
      class={`my-2 overflow-hidden rounded-xl border bg-app-900/55 transition-colors ${
        status() === "error" ? "border-red/25" : "border-line-soft"
      }`}
      data-testid="tool-card"
      data-tool={props.part.name}
    >
      <button
        type="button"
        class="flex w-full items-center gap-2.5 px-2.5 py-2 text-left transition hover:bg-white/[0.025]"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open()}
      >
        <span
          class={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
            status() === "error"
              ? "border-red/25 bg-red/10 text-red"
              : "border-line bg-app-800 text-ink-faint"
          }`}
        >
          <Icon />
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex items-center gap-1.5">
            <span class="shrink-0 text-[13px] font-medium text-ink-dim">{meta().label}</span>
            <Show when={props.part.name}>
              <span class="shrink-0 font-mono text-[10.5px] text-ink-ghost">{props.part.name}</span>
            </Show>
          </span>
          <Show when={summary()}>
            <span class="mt-0.5 block truncate font-mono text-[12px] text-ink-faint">{summary()}</span>
          </Show>
        </span>

        <span class="flex shrink-0 items-center gap-1.5">
          <Show when={status() === "streaming"}>
            <LoaderCircle size={13} class="animate-spin text-ink-faint" />
          </Show>
          <Show when={status() === "running"}>
            <LoaderCircle size={13} class="animate-spin text-accent" />
            <span class="hidden text-[11.5px] text-ink-faint sm:inline">Running</span>
          </Show>
          <Show when={status() === "completed"}>
            <Show when={duration()}>
              <span class="text-[11.5px] tabular-nums text-ink-ghost">{duration()}</span>
            </Show>
            <Check size={13.5} class="text-green/80" />
          </Show>
          <Show when={status() === "error"}>
            <CircleX size={13.5} class="text-red" />
          </Show>
          <ChevronDown
            size={13}
            class={`text-ink-ghost transition-transform duration-150 ${open() ? "rotate-180" : ""}`}
          />
        </span>
      </button>

      <Show when={open()}>
        <div class="border-t border-line-soft/80 bg-app-950/40">
          <Show when={status() !== "streaming" && inputBody()}>
            <div class="px-3 py-2.5">
              <div class="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
                {command() ? "Command" : "Input"}
              </div>
              <pre class="max-h-[190px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line-soft bg-app-950/70 p-2.5 font-mono text-[12.5px] leading-relaxed text-ink-dim scrollbar-thin">
                <Show when={command()} fallback={inputBody()}>
                  <span class="select-none text-ink-ghost">$ </span>
                  {command()}
                </Show>
              </pre>
            </div>
          </Show>

          <Show when={status() === "streaming"}>
            <div class="px-3 py-2.5">
              <div class="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
                Input
              </div>
              <pre class="max-h-[160px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line-soft bg-app-950/70 p-2.5 font-mono text-[12.5px] leading-relaxed text-ink-faint scrollbar-thin">
                {(props.part.state.status === "streaming" ? props.part.state.input : "") || "…"}
              </pre>
            </div>
          </Show>

          <Show when={status() === "error"}>
            <div class="px-3 pb-3">
              <div class="flex items-start gap-2 rounded-lg border border-red/20 bg-red/[0.06] px-2.5 py-2 text-[13px] leading-relaxed text-red/90">
                <AlertCircle size={13.5} class="mt-0.5 shrink-0" />
                <span class="min-w-0 break-words">{errorMessage()}</span>
              </div>
            </div>
          </Show>

          <Show when={bodyText()}>
            <div class="px-3 pb-3">
              <div class="mb-1 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
                <span>{status() === "running" ? "Live output" : "Output"}</span>
                <Show when={bodyText().length > maxBodyChars}>
                  <button
                    type="button"
                    class="font-normal normal-case tracking-normal text-ink-faint transition hover:text-ink"
                    onClick={() => setShowFull((value) => !value)}
                  >
                    {showFull() ? "Collapse" : `Show all (${bodyText().length.toLocaleString()} chars)`}
                  </button>
                </Show>
              </div>
              <pre class="max-h-[280px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line-soft bg-app-950/70 p-2.5 font-mono text-[12.5px] leading-relaxed text-ink-dim scrollbar-thin">
                {displayedBody()}
              </pre>
            </div>
          </Show>

          <Show when={status() === "completed" && !inputBody() && !bodyText()}>
            <div class="px-3 py-3 text-[13px] text-ink-faint">Completed with no output.</div>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** Dispatches file-writing tools to the code/diff card and everything else to the generic card. */
export function ToolCard(props: {
  part: ToolPart;
  cwd?: string | null;
  defaultOpen?: boolean;
}) {
  return (
    <Show
      when={isFileChangeTool(props.part.name)}
      fallback={<GenericToolCard part={props.part} />}
    >
      <FileChangeCard part={props.part} cwd={props.cwd} defaultOpen={props.defaultOpen} />
    </Show>
  );
}
