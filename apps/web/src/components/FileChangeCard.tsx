import { For, Show, createMemo, createSignal } from "solid-js";
import type { AssistantContent } from "@i1litecode/shared";
import {
  AlertCircle,
  Check,
  ChevronDown,
  CircleX,
  Copy,
  FileCode,
  FileDiff,
  LoaderCircle,
  Pencil,
} from "lucide-solid";
import {
  cleanCode,
  diffLines,
  diffStats,
  parsePatchText,
  type DiffLine,
} from "../lib/diff";
import { languageForFilename, languageLabel } from "../lib/highlight";
import { cn } from "../lib/cn";
import { toast } from "../stores/toasts";
import { CodeViewer, DiffViewer } from "./CodeView";

type ToolPart = Extract<AssistantContent, { type: "tool" }>;
type FileToolKind = "write" | "edit" | "multiedit" | "patch";

interface FileSection {
  file?: string;
  lines: DiffLine[];
}

interface FileChangeData {
  kind: FileToolKind;
  rawPath?: string;
  rawPaths: string[];
  code?: string;
  sections: FileSection[];
  additions: number;
  deletions: number;
  lineCount?: number;
  copyText?: string;
  copyLabel: string;
  hasData: boolean;
}

/** Expansion overrides survive chat message refreshes (which remount cards). */
const expandOverrides = new Map<string, boolean>();

function fileToolKind(name: string): FileToolKind | null {
  const normalized = (name || "").toLowerCase().replace(/^.*[./]/, "");
  if (normalized === "write" || normalized === "write_file" || normalized === "create_file") return "write";
  if (normalized === "edit" || normalized === "edit_file" || normalized === "str_replace") return "edit";
  if (normalized === "multiedit" || normalized === "multi_edit") return "multiedit";
  if (normalized === "patch" || normalized === "apply_patch") return "patch";
  return null;
}

export function isFileChangeTool(name: string): boolean {
  return fileToolKind(name) !== null;
}

function getString(input: Record<string, unknown> | null | undefined, keys: string[]): string | undefined {
  if (!input) return undefined;
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string") return value;
  }
  return undefined;
}

function pathFromInput(input: Record<string, unknown> | null | undefined): string | undefined {
  return getString(input, ["path", "filePath", "file_path", "filepath", "target_file", "filename"]);
}

function partialPathFromJson(raw: string): string | undefined {
  const match = /"(?:path|filePath|file_path|filepath|target_file)"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(raw);
  if (!match?.[1]) return undefined;
  try {
    return String(JSON.parse(`"${match[1]}"`));
  } catch {
    return match[1];
  }
}

function readEditPair(edit: unknown, fallbackPath?: string): { path?: string; oldText?: string; newText?: string } | null {
  if (!edit || typeof edit !== "object") return null;
  const record = edit as Record<string, unknown>;
  const oldText = getString(record, ["oldString", "old_string", "oldText", "old_text", "before", "target"]);
  const newText = getString(record, ["newString", "new_string", "newText", "new_text", "after", "replacement"]);
  if (oldText === undefined && newText === undefined) return null;
  return {
    path: pathFromInput(record) ?? fallbackPath,
    oldText: oldText ?? "",
    newText: newText ?? "",
  };
}

function buildFileData(part: ToolPart): FileChangeData {
  const kind = fileToolKind(part.name) ?? "edit";
  const base: FileChangeData = {
    kind,
    rawPaths: [],
    sections: [],
    additions: 0,
    deletions: 0,
    copyLabel: kind === "patch" ? "Copy patch" : "Copy code",
    hasData: false,
  };

  const state = part.state;
  if (state.status === "streaming") {
    return { ...base, rawPath: partialPathFromJson(state.input ?? "") };
  }

  const input = state.input ?? {};

  if (kind === "write") {
    const rawPath = pathFromInput(input);
    const content = getString(input, [
      "content",
      "contents",
      "text",
      "code",
      "newContent",
      "newString",
      "new_string",
    ]);
    if (content === undefined) {
      return { ...base, rawPath, rawPaths: rawPath ? [rawPath] : [] };
    }
    const code = cleanCode(content);
    const lineCount = code === "" ? 0 : code.split("\n").length;
    return {
      ...base,
      rawPath,
      rawPaths: rawPath ? [rawPath] : [],
      code,
      additions: lineCount,
      deletions: 0,
      lineCount,
      copyText: code,
      hasData: true,
    };
  }

  if (kind === "edit" || kind === "multiedit") {
    const rawPath = pathFromInput(input);
    const pairs: Array<{ oldText: string; newText: string }> = [];

    if (Array.isArray(input.edits)) {
      for (const item of input.edits) {
        const pair = readEditPair(item, rawPath);
        if (pair) pairs.push({ oldText: pair.oldText ?? "", newText: pair.newText ?? "" });
      }
    }
    if (pairs.length === 0) {
      const pair = readEditPair(input, rawPath);
      if (pair) pairs.push({ oldText: pair.oldText ?? "", newText: pair.newText ?? "" });
    }

    if (pairs.length === 0) {
      return { ...base, kind, rawPath, rawPaths: rawPath ? [rawPath] : [] };
    }

    const sections: FileSection[] = [];
    let additions = 0;
    let deletions = 0;
    for (const pair of pairs) {
      const lines = diffLines(pair.oldText, pair.newText);
      const stats = diffStats(lines);
      additions += stats.additions;
      deletions += stats.deletions;
      sections.push({ file: rawPath, lines });
    }

    return {
      ...base,
      kind: pairs.length > 1 ? "multiedit" : "edit",
      rawPath,
      rawPaths: rawPath ? [rawPath] : [],
      sections,
      additions,
      deletions,
      copyText: pairs.map((pair) => pair.newText).join("\n\n"),
      hasData: true,
    };
  }

  // Patch / apply_patch
  const rawPath = pathFromInput(input);
  const patchText = getString(input, ["patchText", "patch_text", "patch", "diff", "text", "input"]);
  if (!patchText) {
    return { ...base, kind, rawPath, rawPaths: rawPath ? [rawPath] : [] };
  }
  const sections = parsePatchText(patchText).filter((section) => section.lines.length > 0 || Boolean(section.file));
  const files: string[] = [];
  for (const section of sections) {
    if (section.file && !files.includes(section.file)) files.push(section.file);
  }
  if (files.length === 0 && rawPath) files.push(rawPath);
  let additions = 0;
  let deletions = 0;
  for (const section of sections) {
    const stats = diffStats(section.lines);
    additions += stats.additions;
    deletions += stats.deletions;
  }
  return {
    ...base,
    kind,
    rawPath: rawPath ?? files[0],
    rawPaths: files,
    sections,
    additions,
    deletions,
    copyText: patchText,
    hasData: sections.length > 0,
  };
}

function displayPathFor(rawPath: string | undefined, cwd?: string | null): string {
  if (!rawPath) return "";
  const normalized = rawPath.replace(/\\/g, "/").replace(/\/+/g, "/");
  const cwdNormalized = (cwd ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (cwdNormalized && (normalized === cwdNormalized || normalized.startsWith(`${cwdNormalized}/`))) {
    const relative = normalized.slice(cwdNormalized.length + 1);
    if (relative) return relative;
  }
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length > 3) return `…/${parts.slice(-3).join("/")}`;
  return normalized;
}

export interface FileChangeCardProps {
  part: ToolPart;
  cwd?: string | null;
  defaultOpen?: boolean;
}

/** i1LiteCode-style inline file card: shows written code and edit diffs in the chat. */
export function FileChangeCard(props: FileChangeCardProps) {
  const status = () => props.part.state.status;
  const running = () => status() === "running" || status() === "streaming";
  const data = createMemo(() => buildFileData(props.part));

  const [open, setOpen] = createSignal<boolean>(
    expandOverrides.get(props.part.id) ??
      Boolean(props.defaultOpen || running() || status() === "error"),
  );
  const [copied, setCopied] = createSignal(false);

  const toggleOpen = () => {
    const next = !open();
    setOpen(next);
    expandOverrides.set(props.part.id, next);
  };

  const primaryPath = () => {
    const value = data();
    return value.rawPath ?? value.rawPaths[0] ?? value.sections.find((section) => section.file)?.file ?? "";
  };

  const primaryDisplay = createMemo(() => displayPathFor(primaryPath(), props.cwd));
  const primaryLanguage = createMemo(() => languageForFilename(primaryPath()));
  const extraFiles = () => Math.max(0, data().rawPaths.length - 1);

  const sublabel = createMemo(() => {
    const value = data();
    const state = status();
    let action: string;
    if (state === "streaming") {
      action = "Preparing…";
    } else if (state === "running") {
      action = value.kind === "write" ? "Writing file…" : value.kind === "patch" ? "Applying patch…" : "Editing file…";
    } else if (state === "error") {
      action = value.kind === "write" ? "Write failed" : value.kind === "patch" ? "Patch failed" : "Edit failed";
    } else if (value.kind === "write") {
      action = "Written";
    } else if (value.kind === "patch") {
      action = "Patch applied";
    } else {
      action = "Edited";
    }
    const parts: string[] = [action];
    if (value.kind === "patch" && value.rawPaths.length > 1) {
      parts.push(`${value.rawPaths.length} files`);
    } else if (primaryLanguage()) {
      parts.push(languageLabel(primaryLanguage(), primaryPath()));
    }
    if (value.kind === "write" && typeof value.lineCount === "number" && value.lineCount > 0) {
      parts.push(`${value.lineCount} line${value.lineCount === 1 ? "" : "s"}`);
    }
    return parts.join(" · ");
  });

  const errorMessage = () => {
    const state = props.part.state;
    if (state.status !== "error") return "";
    return state.error?.message || state.error?.type || "Tool failed";
  };

  const fallbackJson = createMemo(() => {
    if (data().hasData) return "";
    const state = props.part.state;
    if (state.status === "streaming") return "";
    const input = state.input ?? {};
    if (!input || typeof input !== "object" || Object.keys(input).length === 0) return "";
    try {
      return JSON.stringify(input, null, 2);
    } catch {
      return "";
    }
  });

  const copyText = () => data().copyText ?? "";

  const handleCopy = async () => {
    const text = copyText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast("success", data().copyLabel === "Copy patch" ? "Patch copied" : "Code copied");
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      toast("error", "Could not copy to clipboard");
    }
  };

  const sectionHeader = (section: FileSection, index: number, total: number) => {
    const relative = displayPathFor(section.file, props.cwd);
    const label = data().kind === "patch" && relative ? relative : `Edit ${index + 1} of ${total}`;
    return (
      <div class="flex items-center justify-between gap-2 border-b border-[#131313] bg-[#090909] px-3 py-1.5">
        <span class="min-w-0 truncate font-mono text-[10.5px] text-[#8f8f8f]" title={section.file ?? ""}>
          {label}
        </span>
        <Show when={data().kind === "patch" && relative && languageForFilename(section.file)}>
          <span class="shrink-0 text-[10px] text-[#5f5f5f]">
            {languageLabel(languageForFilename(section.file), section.file)}
          </span>
        </Show>
      </div>
    );
  };

  return (
    <div
      class={cn(
        "my-2 overflow-hidden rounded-xl border bg-app-900/55 transition-colors",
        status() === "error" ? "border-red/25" : "border-line-soft",
      )}
      data-testid="file-change-card"
      data-tool={props.part.name}
      data-file={primaryPath()}
    >
      <div class="flex items-center gap-1 py-2 pl-2.5 pr-2">
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          onClick={toggleOpen}
          aria-expanded={open()}
        >
          <span
            class={cn(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded-md border",
              status() === "error"
                ? "border-red/25 bg-red/10 text-red"
                : running()
                  ? "border-line-strong bg-app-800 text-[#d4d4d4]"
                  : "border-[#202020] bg-[#0d0d0d] text-[#a5a5a5]",
            )}
          >
            <Show
              when={data().kind === "write"}
              fallback={
                <Show when={data().kind === "patch"} fallback={<Pencil size={13} />}>
                  <FileDiff size={13} />
                </Show>
              }
            >
              <FileCode size={13} />
            </Show>
          </span>

          <span class="min-w-0 flex-1">
            <span class="flex min-w-0 items-center gap-2">
              <span
                class="truncate font-mono text-[13px] font-medium text-[#ededed]"
                title={primaryPath()}
              >
                {primaryDisplay() || "File change"}
              </span>
              <Show when={extraFiles() > 0}>
                <span class="shrink-0 rounded border border-[#242424] bg-[#101010] px-1.5 py-px font-mono text-[9.5px] text-[#9a9a9a]">
                  +{extraFiles()} file{extraFiles() === 1 ? "" : "s"}
                </span>
              </Show>
            </span>
            <span class="mt-0.5 block truncate text-[11.5px] text-[#7a7a7a]">{sublabel()}</span>
          </span>

          <span class="flex shrink-0 items-center gap-2 pr-1">
            <Show when={data().hasData && data().additions > 0}>
              <span class="font-mono text-[11px] tabular-nums text-[#4ade80]">+{data().additions}</span>
            </Show>
            <Show when={data().hasData && data().deletions > 0}>
              <span class="font-mono text-[11px] tabular-nums text-[#f87171]">−{data().deletions}</span>
            </Show>
            <Show when={status() === "streaming" || status() === "running"}>
              <LoaderCircle size={13} class="animate-spin text-[#a5a5a5]" />
            </Show>
            <Show when={status() === "completed"}>
              <Check size={13} class="text-green/70" />
            </Show>
            <Show when={status() === "error"}>
              <CircleX size={13.5} class="text-red" />
            </Show>
            <ChevronDown
              size={13}
              class={cn(
                "text-[#6b6b6b] transition-transform duration-150",
                open() && "rotate-180",
              )}
            />
          </span>
        </button>

        <Show when={copyText()}>
          <button
            type="button"
            class="icon-btn !h-6 !w-6 shrink-0"
            title={data().copyLabel}
            aria-label={data().copyLabel}
            onClick={() => void handleCopy()}
          >
            <Show when={copied()} fallback={<Copy size={12} />}>
              <Check size={12} class="text-green" />
            </Show>
          </button>
        </Show>
      </div>

      <Show when={open()}>
        <div class="border-t border-[#181818]">
          <Show when={errorMessage()}>
            <div class="p-2.5">
              <div class="flex items-start gap-2 rounded-lg border border-red/20 bg-red/[0.06] px-2.5 py-2 text-[12.5px] leading-relaxed text-red/90">
                <AlertCircle size={13} class="mt-0.5 shrink-0" />
                <span class="min-w-0 break-words">{errorMessage()}</span>
              </div>
            </div>
          </Show>

          <Show
            when={data().hasData}
            fallback={
              <Show
                when={status() === "streaming" || status() === "running"}
                fallback={
                  <Show
                    when={fallbackJson()}
                    fallback={
                      <div class="px-3 py-3 text-[12.5px] text-ink-faint">No code preview available.</div>
                    }
                  >
                    <pre class="max-h-[260px] overflow-auto whitespace-pre-wrap break-words bg-[#070707] p-3 font-mono text-[12.5px] leading-relaxed text-ink-faint scrollbar-thin">
                      {fallbackJson()}
                    </pre>
                  </Show>
                }
              >
                <div class="space-y-2 bg-[#070707] p-3">
                  <Show
                    when={status() === "streaming"}
                    fallback={
                      <div class="flex items-center gap-2 text-[11.5px] text-ink-faint">
                        <LoaderCircle size={12} class="animate-spin" />
                        Preparing file change…
                      </div>
                    }
                  >
                    <div class="skeleton h-2.5 w-2/3 rounded" />
                    <div class="skeleton h-2.5 w-5/6 rounded" />
                    <div class="skeleton h-2.5 w-1/2 rounded" />
                    <div class="skeleton h-2.5 w-3/4 rounded" />
                  </Show>
                </div>
              </Show>
            }
          >
            <Show when={data().kind === "write"}>
              <CodeViewer
                code={data().code ?? ""}
                filename={primaryPath()}
                language={primaryLanguage()}
                maxHeight={380}
              />
            </Show>

            <Show when={data().kind !== "write"}>
              <For each={data().sections}>
                {(section, index) => (
                  <div class={index() > 0 ? "border-t border-[#181818]" : ""}>
                    <Show when={data().sections.length > 1}>
                      {sectionHeader(section, index(), data().sections.length)}
                    </Show>
                    <DiffViewer
                      lines={section.lines}
                      filename={section.file ?? primaryPath()}
                      language={languageForFilename(section.file) || primaryLanguage()}
                      maxHeight={380}
                      showNumbers={false}
                    />
                  </div>
                )}
              </For>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}
