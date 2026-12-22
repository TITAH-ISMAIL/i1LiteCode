import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
} from "solid-js";
import type { AccessMode, ModelRef, ThreadDTO } from "@i1litecode/shared";
import {
  ArrowUp,
  ChevronRight,
  FileCode,
  FileText,
  Folder,
  LoaderCircle,
  Paperclip,
  Search,
  Square,
  Terminal,
  X,
} from "lucide-solid";
import { api } from "../lib/api";
import { shortPath } from "../lib/format";
import {
  catalog,
  changeAccessMode,
  changeThreadAgent,
  changeThreadModel,
  composerProject,
  createThreadForComposer,
  currentDirectory,
  effectiveDefaultModel,
  opencode,
  projectForThread,
  selectThread,
  setRightPanel,
  settings,
  updateDraftLocal,
} from "../stores/app";
import {
  chat,
  prepareNewThreadChat,
  sendCommand,
  sendPrompt,
  stopThread,
} from "../stores/chat";
import {
  activeAnnotationId,
  annotationsForKey,
  clearAnnotations,
  composerKey,
  focusAnnotation,
  formatAnnotationsForPrompt,
  removeAnnotation,
  retagAnnotations,
} from "../stores/browser";
import { toastError } from "../stores/toasts";
import { AccessPicker, AgentPicker, ModelPicker, VariantPicker } from "./Pickers";

export interface ComposerSuggestion {
  text: string;
  nonce: number;
}

interface ComposerProps {
  thread?: ThreadDTO | null;
  variant?: "home" | "thread";
  autoFocus?: boolean;
  suggestion?: ComposerSuggestion | null;
}

interface FileEntry {
  path: string;
  type: string;
}

export function Composer(props: ComposerProps) {
  const isHome = () => !props.thread;
  let textareaRef: HTMLTextAreaElement | undefined;

  const [localText, setLocalText] = createSignal("");
  const [focused, setFocused] = createSignal(false);
  const [homeSubmitting, setHomeSubmitting] = createSignal(false);
  const [homeModelOverride, setHomeModelOverride] = createSignal<ModelRef | null | undefined>(undefined);
  const [homeAgentOverride, setHomeAgentOverride] = createSignal<string | undefined>(undefined);
  const [homeAccessOverride, setHomeAccessOverride] = createSignal<AccessMode | undefined>(undefined);

  const [slashIndex, setSlashIndex] = createSignal(0);
  const [slashDismissed, setSlashDismissed] = createSignal(false);
  const [fileIndex, setFileIndex] = createSignal(0);
  const [fileDismissed, setFileDismissed] = createSignal(false);
  const [fileResults, setFileResults] = createSignal<FileEntry[]>([]);
  const [fileLoading, setFileLoading] = createSignal(false);
  const [fileSearchedQuery, setFileSearchedQuery] = createSignal("");

  const text = () => (props.thread ? props.thread.draft ?? "" : localText());

  const setText = (value: string) => {
    if (props.thread) updateDraftLocal(props.thread.id, value);
    else setLocalText(value);
  };

  const trimmed = () => text().trim();
  const annotationKey = () => composerKey(props.thread?.id ?? null);
  const annotationItems = createMemo(() => annotationsForKey(annotationKey()));
  const connected = () => opencode().state === "connected";
  const working = () => props.thread?.status === "working";
  const sendingHere = () => Boolean(props.thread && chat.sending && chat.threadId === props.thread.id);

  /* -------------------------- resolved selections ------------------------- */

  const model = (): ModelRef | null => {
    if (props.thread) return props.thread.model ?? effectiveDefaultModel();
    const override = homeModelOverride();
    return override !== undefined ? override : effectiveDefaultModel();
  };
  const agent = (): string => {
    if (props.thread) return props.thread.agent;
    return homeAgentOverride() ?? settings().defaultAgent ?? "build";
  };
  const accessMode = (): AccessMode => {
    if (props.thread) return props.thread.accessMode;
    return homeAccessOverride() ?? settings().defaultAccessMode ?? "full";
  };

  const handleModelChange = (next: ModelRef) => {
    if (props.thread) void changeThreadModel(props.thread.id, next);
    else setHomeModelOverride(next);
  };
  const handleAgentChange = (next: string) => {
    if (props.thread) void changeThreadAgent(props.thread.id, next);
    else setHomeAgentOverride(next);
  };
  const handleAccessChange = (next: AccessMode) => {
    if (props.thread) void changeAccessMode(props.thread.id, next);
    else setHomeAccessOverride(next);
  };

  const directory = () => {
    if (props.thread) return projectForThread(props.thread)?.path ?? null;
    return composerProject()?.path ?? currentDirectory();
  };

  /* ----------------------------- slash menu ------------------------------ */

  const slashQuery = createMemo(() => {
    const value = text();
    if (!value.startsWith("/") || /\s/.test(value)) return null;
    return value.slice(1).toLowerCase();
  });

  const slashCommands = createMemo(() => {
    const query = slashQuery();
    if (query === null) return [];
    const commands = catalog().commands;
    if (!query) return commands;
    return commands.filter(
      (command) =>
        command.name.toLowerCase().includes(query) ||
        (command.description ?? "").toLowerCase().includes(query),
    );
  });

  const slashOpen = () =>
    focused() && slashQuery() !== null && !slashDismissed() && slashCommands().length > 0;

  const activeSlashIndex = () => {
    const length = slashCommands().length;
    if (length === 0) return 0;
    return Math.min(slashIndex(), length - 1);
  };

  const selectSlash = (name: string) => {
    setText(`/${name} `);
    setSlashIndex(0);
    setSlashDismissed(true);
    queueMicrotask(() => {
      textareaRef?.focus();
      const length = textareaRef?.value.length ?? 0;
      textareaRef?.setSelectionRange(length, length);
    });
  };

  /* ----------------------------- file mention ---------------------------- */

  const mentionMatch = createMemo(() => {
    const value = text();
    const match = /(?:^|\s)@([^\s@]*)$/.exec(value);
    if (!match) return null;
    const query = match[1] ?? "";
    if (!query) return null;
    return { query, start: value.length - query.length - 1 };
  });

  let searchTimer: number | undefined;

  createEffect(() => {
    const match = mentionMatch();
    const dir = directory();
    if (searchTimer) window.clearTimeout(searchTimer);
    if (!match) {
      setFileResults([]);
      setFileLoading(false);
      setFileSearchedQuery("");
      return;
    }
    const query = match.query;
    setFileLoading(true);
    searchTimer = window.setTimeout(async () => {
      try {
        const result = await api.findFiles(dir, query);
        if (mentionMatch()?.query !== query) return;
        setFileResults(result.entries.slice(0, 14));
        setFileSearchedQuery(query);
      } catch {
        if (mentionMatch()?.query !== query) return;
        setFileResults([]);
        setFileSearchedQuery(query);
      } finally {
        if (mentionMatch()?.query === query) setFileLoading(false);
      }
    }, 180);
  });

  onCleanup(() => {
    if (searchTimer) window.clearTimeout(searchTimer);
  });

  const fileOpen = () => focused() && mentionMatch() !== null && !fileDismissed();
  const activeFileIndex = () => {
    const length = fileResults().length;
    if (length === 0) return 0;
    return Math.min(fileIndex(), length - 1);
  };

  const insertFileMention = (entry: FileEntry) => {
    const match = mentionMatch();
    if (!match) return;
    const value = text();
    const next = `${value.slice(0, match.start)}@${entry.path} `;
    setText(next);
    setFileDismissed(true);
    setFileResults([]);
    queueMicrotask(() => {
      textareaRef?.focus();
      const length = textareaRef?.value.length ?? 0;
      textareaRef?.setSelectionRange(length, length);
    });
  };

  /* ------------------------------- geometry ------------------------------ */

  createEffect(
    on(text, (value) => {
      setSlashDismissed(false);
      setFileDismissed(false);
      setSlashIndex(0);
      setFileIndex(0);
      if (!textareaRef) return;
      textareaRef.style.height = "auto";
      const max = props.variant === "home" ? 260 : 200;
      textareaRef.style.height = `${Math.min(textareaRef.scrollHeight, max)}px`;
    }),
  );

  createEffect(
    on(
      () => props.suggestion,
      (suggestion) => {
        if (!suggestion) return;
        setLocalText(suggestion.text);
        setSlashDismissed(true);
        setFileDismissed(true);
        queueMicrotask(() => {
          textareaRef?.focus();
          const length = textareaRef?.value.length ?? 0;
          textareaRef?.setSelectionRange(length, length);
        });
      },
    ),
  );

  createEffect(
    on(
      () => props.thread?.id,
      () => {
        if (props.autoFocus) queueMicrotask(() => textareaRef?.focus());
      },
      { defer: true },
    ),
  );

  onMount(() => {
    if (props.autoFocus) queueMicrotask(() => textareaRef?.focus());
  });

  /* -------------------------------- submit ------------------------------- */

  const parseCommand = () => {
    const value = trimmed();
    const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(value);
    if (!match) return null;
    const name = match[1];
    if (!catalog().commands.some((command) => command.name === name)) return null;
    return { name, args: match[2] ?? "" };
  };

  const canSubmit = () => {
    if (!trimmed() && annotationItems().length === 0) return false;
    if (!connected()) return false;
    if (isHome()) return !homeSubmitting();
    return !sendingHere() && !working();
  };

  const submit = async () => {
    if (!canSubmit()) return;
    const key = annotationKey();
    const attached = annotationItems().slice();
    const value = trimmed() || (attached.length ? "Please look at the annotated browser elements." : "");
    const command = parseCommand();
    const thread = props.thread;

    if (!thread) {
      setHomeSubmitting(true);
      setSlashDismissed(true);
      setFileDismissed(true);
      try {
        const created = await createThreadForComposer(composerProject()?.id ?? null, {
          model: model(),
          agent: agent(),
          accessMode: accessMode(),
        });
        const annotated = command ? value : formatAnnotationsForPrompt(value, attached, key);
        retagAnnotations(key, created.id);
        prepareNewThreadChat(created);
        setLocalText("");
        selectThread(created.id, { url: "replace" });
        if (command) {
          void sendCommand(created, command.name, command.args, value);
        } else {
          void sendPrompt(created, annotated, { restoreText: value }).then((ok) => {
            if (ok) clearAnnotations(created.id);
          });
        }
      } catch (error) {
        toastError(error, "Could not start thread");
        setHomeSubmitting(false);
      }
      return;
    }

    setSlashDismissed(true);
    setFileDismissed(true);
    if (command) {
      await sendCommand(thread, command.name, command.args, value);
    } else {
      const annotated = formatAnnotationsForPrompt(value, attached, key);
      const ok = await sendPrompt(thread, annotated, { restoreText: value });
      if (ok) clearAnnotations(key);
    }
    textareaRef?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;

    if (fileOpen() && mentionMatch()) {
      const length = fileResults().length;
      if (event.key === "ArrowDown" && length > 0) {
        event.preventDefault();
        setFileIndex((index) => (index + 1) % length);
        return;
      }
      if (event.key === "ArrowUp" && length > 0) {
        event.preventDefault();
        setFileIndex((index) => (index - 1 + length) % length);
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && length > 0) {
        event.preventDefault();
        const entry = fileResults()[activeFileIndex()];
        if (entry) insertFileMention(entry);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setFileDismissed(true);
        return;
      }
    }

    if (slashOpen()) {
      const length = slashCommands().length;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSlashIndex((index) => (index + 1) % length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSlashIndex((index) => (index - 1 + length) % length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const command = slashCommands()[activeSlashIndex()];
        if (command) selectSlash(command.name);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setSlashDismissed(true);
        return;
      }
    }

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  const handleInput = (event: InputEvent & { currentTarget: HTMLTextAreaElement }) => {
    setText(event.currentTarget.value);
    setSlashDismissed(false);
    setFileDismissed(false);
    setSlashIndex(0);
    setFileIndex(0);
  };

  const insertAtMention = () => {
    const value = text();
    const needsSpace = value.length > 0 && !/\s$/.test(value);
    setText(`${value}${needsSpace ? " " : ""}@`);
    setFileDismissed(false);
    queueMicrotask(() => textareaRef?.focus());
  };

  const handleStop = () => {
    if (props.thread) void stopThread(props.thread);
  };

  const sendDisabledReason = () => {
    if (sendingHere()) return "Sending…";
    if (!connected()) return "OpenCode is disconnected";
    if (!trimmed() && annotationItems().length === 0) return "Write a message first";
    if (working()) return "Agent is working";
    return "";
  };

  return (
    <div class="relative w-full">
      {/* Slash command menu */}
      <Show when={slashOpen()}>
        <div class="menu-surface absolute bottom-full left-0 z-30 mb-2 w-full max-w-[480px] animate-scale-in overflow-hidden">
          <div class="flex items-center gap-1.5 border-b border-line-soft px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
            <Terminal size={11} />
            Commands
          </div>
          <div class="max-h-[260px] overflow-y-auto p-1.5 scrollbar-thin">
            <For each={slashCommands()}>
              {(command, index) => (
                <button
                  type="button"
                  class={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                    index() === activeSlashIndex() ? "bg-white/[0.07]" : "hover:bg-white/[0.045]"
                  }`}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setSlashIndex(index())}
                  onClick={() => selectSlash(command.name)}
                >
                  <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-line bg-app-800 text-[10px] text-ink-faint">
                    /
                  </span>
                  <span class="min-w-0 flex-1">
                    <span class="block font-mono text-[13px] font-medium text-ink">/{command.name}</span>
                    <Show when={command.description}>
                      <span class="block truncate text-[12px] text-ink-faint">{command.description}</span>
                    </Show>
                  </span>
                  <ChevronRight size={12} class="shrink-0 text-ink-ghost" />
                </button>
              )}
            </For>
          </div>
          <div class="flex items-center justify-between border-t border-line-soft px-3 py-1.5 text-[11px] text-ink-ghost">
            <span>↑↓ navigate · ↵ insert · esc close</span>
          </div>
        </div>
      </Show>

      {/* File mention menu */}
      <Show when={fileOpen()}>
        <div class="menu-surface absolute bottom-full left-0 z-30 mb-2 w-full max-w-[480px] animate-scale-in overflow-hidden">
          <div class="flex items-center gap-1.5 border-b border-line-soft px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
            <Search size={11} />
            Mention a file
            <span class="ml-auto font-mono text-[11px] font-normal normal-case tracking-normal text-ink-faint">
              {directory() ? shortPath(directory()!) : "scratch"}
            </span>
          </div>
          <div class="max-h-[260px] overflow-y-auto p-1.5 scrollbar-thin">
            <Show when={fileLoading() && fileResults().length === 0}>
              <div class="flex items-center gap-2 px-2 py-3 text-[13px] text-ink-faint">
                <LoaderCircle size={13} class="animate-spin" />
                Searching files…
              </div>
            </Show>
            <Show when={!fileLoading() && fileResults().length === 0 && fileSearchedQuery() === mentionMatch()?.query}>
              <div class="px-2 py-4 text-center text-[13px] text-ink-faint">
                No files match “{mentionMatch()?.query}”.
              </div>
            </Show>
            <For each={fileResults()}>
              {(entry, index) => (
                <button
                  type="button"
                  class={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                    index() === activeFileIndex() ? "bg-white/[0.07]" : "hover:bg-white/[0.045]"
                  }`}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setFileIndex(index())}
                  onClick={() => insertFileMention(entry)}
                >
                  <Show
                    when={!entry.path.endsWith("/") && /\.[a-z0-9]+$/i.test(entry.path)}
                    fallback={<Folder size={13} class="shrink-0 text-ink-faint" />}
                  >
                    <Show
                      when={/\.(ts|tsx|js|jsx|json|css|html|md|py|go|rs|sh|yml|yaml|sql)$/i.test(entry.path)}
                      fallback={<FileText size={13} class="shrink-0 text-ink-faint" />}
                    >
                      <FileCode size={13} class="shrink-0 text-ink-faint" />
                    </Show>
                  </Show>
                  <span class="truncate font-mono text-[13px] text-ink">{entry.path}</span>
                </button>
              )}
            </For>
          </div>
          <div class="flex items-center justify-between border-t border-line-soft px-3 py-1.5 text-[11px] text-ink-ghost">
            <span>↑↓ navigate · ↵ insert · esc close</span>
          </div>
        </div>
      </Show>

      {/* Composer card */}
      <div
        class={`relative rounded-[16px] border bg-[#080808] transition-colors duration-150 ${
          focused() ? "border-[#2c2c2c]" : "border-[#1c1c1c]"
        }`}
      >
        <Show when={annotationItems().length > 0}>
          <div class="flex flex-wrap items-center gap-1.5 px-3 pb-1 pt-2.5" data-testid="composer-annotations">
            <For each={annotationItems()}>
              {(annotation, index) => (
                <div
                  class={`inline-flex max-w-[280px] items-center gap-1 rounded-lg border py-1 pl-1 pr-1 transition ${
                    activeAnnotationId() === annotation.id
                      ? "border-amber/40 bg-amber/[0.08]"
                      : "border-[#2a2a2a] bg-[#111] hover:border-[#3a3a3a]"
                  }`}
                  data-testid="annotation-chip"
                >
                  <button
                    type="button"
                    class="flex min-w-0 items-center gap-1.5 text-left"
                    title={`${annotation.selector}${annotation.text ? `\n${annotation.text}` : ""}${
                      annotation.note.trim() ? `\nNote: ${annotation.note.trim()}` : ""
                    }`}
                    onClick={() => {
                      setRightPanel("browser");
                      focusAnnotation(annotation.id);
                    }}
                  >
                    <span class="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-amber px-1 text-[10.5px] font-semibold leading-none tabular-nums text-black">
                      {index() + 1}
                    </span>
                    <span class="truncate font-mono text-[11.5px] text-ink-dim">
                      {annotation.tag}
                      {annotation.text ? ` · ${annotation.text}` : annotation.selector}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-ink-ghost transition hover:bg-white/[0.08] hover:text-ink"
                    title="Remove annotation"
                    aria-label="Remove annotation"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => removeAnnotation(annotation.id)}
                  >
                    <X size={11} />
                  </button>
                </div>
              )}
            </For>
          </div>
        </Show>
        <textarea
          ref={textareaRef}
          rows={1}
          value={text()}
          placeholder={
            props.variant === "home"
              ? "Ask anything. @ files, $ skills, / commands"
              : working()
                ? "Agent is working. Press stop to interrupt…"
                : "Ask a follow-up or describe the next change…"
          }
          class={`block max-h-[260px] w-full resize-none overflow-y-auto bg-transparent px-4 pt-3.5 pb-1.5 text-[#f5f5f5] outline-none placeholder:font-normal placeholder:text-[#9c9c9c] scrollbar-thin ${
            props.variant === "home" ? "min-h-[66px] text-[15px] leading-relaxed" : "min-h-[56px] text-[15px] leading-relaxed"
          }`}
          aria-label="Message"
          data-testid="composer-input"
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />

        <div class="flex items-center gap-0.5 px-2.5 pb-2.5 pt-0.5">
          <button
            type="button"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#a5a5a5] transition hover:bg-white/[0.05] hover:text-ink"
            title="Mention a file with @"
            aria-label="Mention a file"
            onMouseDown={(event) => event.preventDefault()}
            onClick={insertAtMention}
          >
            <Paperclip size={16} />
          </button>

          <div class="ml-auto flex min-w-0 items-center gap-0.5">
            <ModelPicker
              value={model()}
              onChange={handleModelChange}
              placement="top"
              align="right"
              hideVariantBadge
            />
            <VariantPicker value={model()} onChange={handleModelChange} placement="top" align="right" />
            <AgentPicker value={agent()} onChange={handleAgentChange} placement="top" align="right" />

            <Show
              when={!working()}
              fallback={
                <button
                  type="button"
                  class="ml-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#242424] text-[#e5e5e5] transition hover:bg-[#2f2f2f] disabled:opacity-50"
                  title="Stop agent"
                  aria-label="Stop agent"
                  data-testid="composer-stop"
                  disabled={sendingHere()}
                  onClick={handleStop}
                >
                  <Show when={sendingHere()} fallback={<Square size={11} fill="currentColor" />}>
                    <LoaderCircle size={14} class="animate-spin" />
                  </Show>
                </button>
              }
            >
              <button
                type="button"
                class={`ml-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
                  canSubmit()
                    ? "bg-[#f5f5f5] text-black hover:bg-white"
                    : "bg-[#242424] text-[#a5a5a5]"
                }`}
                title={
                  isHome() && homeSubmitting()
                    ? "Creating thread…"
                    : canSubmit()
                      ? "Send message (Enter)"
                      : sendDisabledReason()
                }
                aria-label="Send message"
                data-testid="composer-send"
                disabled={!canSubmit()}
                onClick={() => void submit()}
              >
                <Show
                  when={isHome() && homeSubmitting()}
                  fallback={<ArrowUp size={16} strokeWidth={2.3} />}
                >
                  <LoaderCircle size={15} class="animate-spin" />
                </Show>
              </button>
            </Show>
          </div>
        </div>
      </div>

      {/* Access mode sits under the composer, right aligned (i1LiteCode layout) */}
      <div class="mt-1.5 flex items-center justify-end px-0.5">
        <AccessPicker value={accessMode()} onChange={handleAccessChange} placement="top" align="right" />
      </div>
    </div>
  );
}
