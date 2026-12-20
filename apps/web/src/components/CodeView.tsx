import { For, Show, createMemo, createSignal } from "solid-js";
import {
  cleanCode,
  type DiffLine,
} from "../lib/diff";
import {
  escapeHtml,
  highlightLine,
  highlightToLines,
  languageForFilename,
} from "../lib/highlight";
import { cn } from "../lib/cn";

export interface CodeViewerProps {
  code: string;
  filename?: string;
  language?: string;
  maxHeight?: number;
  class?: string;
  initialLineLimit?: number;
}

/** Syntax-highlighted code with a sticky line-number gutter. */
export function CodeViewer(props: CodeViewerProps) {
  const [showAll, setShowAll] = createSignal(false);
  const limit = () => props.initialLineLimit ?? 300;

  const language = createMemo(() => props.language || languageForFilename(props.filename));
  const lines = createMemo(() => {
    const code = cleanCode(props.code);
    if (!code) return [];
    return highlightToLines(code, language());
  });
  const total = () => lines().length;
  const visible = () => (showAll() ? lines() : lines().slice(0, limit()));

  return (
    <div class={cn("code-panel", props.class)} data-testid="code-viewer">
      <Show
        when={total() > 0}
        fallback={<div class="px-3 py-4 text-[11.5px] text-ink-ghost">Empty file</div>}
      >
        <div
          class="code-scroll scrollbar-thin"
          style={{ "max-height": `${props.maxHeight ?? 360}px` }}
        >
          <div class="code-rows">
            <For each={visible()}>
              {(html, index) => (
                <div class="code-line code-line-ctx">
                  <span class="code-gutters">
                    <span class="code-gutter code-gutter-num">{index() + 1}</span>
                  </span>
                  <span class="code-text" innerHTML={html || " "} />
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
      <Show when={total() > limit()}>
        <button type="button" class="code-more" onClick={() => setShowAll((value) => !value)}>
          {showAll() ? "Collapse" : `Show all ${total()} lines`}
        </button>
      </Show>
    </div>
  );
}

export interface DiffViewerProps {
  lines: DiffLine[];
  filename?: string;
  language?: string;
  maxHeight?: number;
  showNumbers?: boolean;
  class?: string;
  initialLineLimit?: number;
}

/** Unified diff rows with syntax highlighting, line numbers, and +/- gutters. */
export function DiffViewer(props: DiffViewerProps) {
  const [showAll, setShowAll] = createSignal(false);
  const limit = () => props.initialLineLimit ?? 400;

  const language = createMemo(() => props.language || languageForFilename(props.filename));
  const rows = createMemo(() =>
    props.lines.map((line, index) => {
      const isCode = line.kind === "add" || line.kind === "del" || line.kind === "ctx";
      return {
        ...line,
        key: index,
        sign: line.kind === "add" ? "+" : line.kind === "del" ? "-" : line.kind === "ctx" ? " " : "",
        html: isCode ? highlightLine(line.text, language()) : escapeHtml(line.text),
      };
    }),
  );
  const total = () => rows().length;
  const visible = () => (showAll() ? rows() : rows().slice(0, limit()));
  const hasContent = () => total() > 0;

  return (
    <div class={cn("code-panel", props.class)} data-testid="diff-viewer">
      <Show
        when={hasContent()}
        fallback={<div class="px-3 py-4 text-[11.5px] text-ink-ghost">No textual changes to display.</div>}
      >
        <div
          class="code-scroll scrollbar-thin"
          style={{ "max-height": `${props.maxHeight ?? 360}px` }}
        >
          <div class="code-rows">
            <For each={visible()}>
              {(row) => (
                <div class={`code-line code-line-${row.kind}`}>
                  <span class="code-gutters">
                    <Show when={props.showNumbers}>
                      <span class="code-gutter code-gutter-narrow">{row.oldNo ?? ""}</span>
                      <span class="code-gutter code-gutter-narrow">{row.newNo ?? ""}</span>
                    </Show>
                    <span class="code-gutter code-gutter-sign">{row.sign}</span>
                  </span>
                  <span class="code-text" innerHTML={row.html || " "} />
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>
      <Show when={total() > limit()}>
        <button type="button" class="code-more" onClick={() => setShowAll((value) => !value)}>
          {showAll() ? "Collapse" : `Show all ${total()} lines`}
        </button>
      </Show>
    </div>
  );
}

/** Single-line highlighted code (used in compact inline previews). */
export function InlineCode(props: { code: string; filename?: string; class?: string }) {
  const html = createMemo(() => {
    const lang = languageForFilename(props.filename);
    return highlightLine(props.code, lang);
  });
  return <code class={props.class} innerHTML={html() || " "} />;
}
