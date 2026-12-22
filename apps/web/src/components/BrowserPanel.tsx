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
import {
  ArrowLeft,
  ArrowRight,
  Crosshair,
  ExternalLink,
  Globe,
  LoaderCircle,
  MousePointer2,
  RefreshCw,
  X,
} from "lucide-solid";
import { cn } from "../lib/cn";
import { selectedThreadId } from "../stores/app";
import {
  activeAnnotationId,
  addAnnotation,
  annotationFocus,
  annotations,
  annotationsForKey,
  browserReloadNonce,
  browserUrl,
  clearAnnotations,
  composerKey,
  focusAnnotation,
  reloadBrowser,
  removeAnnotation,
  setActiveAnnotationId,
  setBrowserUrl,
  updateAnnotationNote,
  type BrowserAnnotation,
} from "../stores/browser";
import { toast } from "../stores/toasts";

function normalizeUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(value)) return `http://${value}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[\w.-]+:\d+(\/|$)/.test(value)) return value;
  if (
    /\s/.test(value) ||
    (!value.includes(".") && !value.includes("localhost") && !value.startsWith("127."))
  ) {
    return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
  }
  return `https://${value}`;
}

function proxyUrl(url: string, nonce: number): string {
  const base = `/api/browser/proxy?url=${encodeURIComponent(url)}`;
  return nonce ? `${base}&_r=${nonce}` : base;
}

function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
  return value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}

function buildSelector(doc: Document, element: Element): string {
  const tag = element.tagName.toLowerCase();
  if (element.id) {
    const idSelector = `#${cssEscape(element.id)}`;
    try {
      if (doc.querySelectorAll(idSelector).length === 1) return idSelector;
    } catch {
      /* fall through to path */
    }
  }
  const parts: string[] = [];
  let current: Element | null = element;
  while (current && current.nodeType === 1 && current !== doc.documentElement) {
    const name = current.tagName.toLowerCase();
    if (name === "body") {
      parts.unshift("body");
      break;
    }
    if (current.id) {
      const idSelector = `#${cssEscape(current.id)}`;
      try {
        if (doc.querySelectorAll(idSelector).length === 1) {
          parts.unshift(idSelector);
          break;
        }
      } catch {
        /* keep walking */
      }
    }
    let index = 1;
    let sibling: Element | null = current.previousElementSibling;
    while (sibling) {
      if (sibling.tagName === current.tagName) index += 1;
      sibling = sibling.previousElementSibling;
    }
    const parent: Element | null = current.parentElement;
    const currentTag: string = current.tagName;
    const sameTagSiblings: number = parent
      ? Array.from(parent.children).filter((child: Element) => child.tagName === currentTag).length
      : 1;
    parts.unshift(sameTagSiblings > 1 || index > 1 ? `${name}:nth-of-type(${index})` : name);
    current = parent;
  }
  return parts.join(" > ") || tag;
}

const CAPTURE_ATTRS = [
  "name",
  "type",
  "placeholder",
  "aria-label",
  "role",
  "href",
  "src",
  "alt",
  "title",
  "value",
  "data-testid",
  "for",
];

function describeElement(doc: Document, element: Element, url: string) {
  const tag = element.tagName.toLowerCase();
  const text = ((element as HTMLElement).innerText ?? element.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  const attributes: Record<string, string> = {};
  for (const name of CAPTURE_ATTRS) {
    const value = element.getAttribute(name);
    if (value !== null && value.trim()) attributes[name] = value.trim().slice(0, 240);
  }
  if (tag === "input" || tag === "textarea") {
    const val = (element as HTMLInputElement).value;
    if (val) attributes.value = String(val).slice(0, 240);
  }
  return {
    url,
    pageTitle: doc.title || url,
    selector: buildSelector(doc, element),
    tag,
    idAttr: element.id || "",
    className: typeof element.className === "string" ? element.className : "",
    text,
    attributes,
    outerHtml: (element.outerHTML || "").replace(/\s+/g, " ").slice(0, 600),
  };
}

function elementLabel(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : "";
  const cls =
    typeof el.className === "string" && el.className.trim()
      ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}`
      : "";
  return `${tag}${id}${cls}`;
}

function findElement(doc: Document, annotation: BrowserAnnotation): Element | null {
  try {
    return doc.querySelector(annotation.selector);
  } catch {
    return null;
  }
}

function asElement(target: EventTarget | null): Element | null {
  if (!target || typeof target !== "object") return null;
  const candidate = target as { nodeType?: unknown; closest?: unknown };
  return candidate.nodeType === 1 && typeof candidate.closest === "function" ? (target as Element) : null;
}

function placeBox(
  doc: Document,
  el: Element,
  box: HTMLElement,
  options: { offset?: number; matchSize?: boolean } = {},
): void {
  const offset = options.offset ?? 0;
  const win = doc.defaultView;
  const rect = el.getBoundingClientRect();
  let fixed = false;
  try {
    fixed = (win?.getComputedStyle(el).position ?? "") === "fixed";
  } catch {
    fixed = false;
  }
  const style: Record<string, string> = {
    position: fixed ? "fixed" : "absolute",
    left: `${rect.left + (fixed ? 0 : (win?.scrollX ?? 0)) + offset}px`,
    top: `${rect.top + (fixed ? 0 : (win?.scrollY ?? 0)) + offset}px`,
  };
  if (options.matchSize !== false) {
    style.width = `${Math.max(rect.width, 1)}px`;
    style.height = `${Math.max(rect.height, 1)}px`;
  }
  Object.assign(box.style, style);
}

export function BrowserPanel() {
  const [draftUrl, setDraftUrl] = createSignal(browserUrl());
  const [history, setHistory] = createSignal<string[]>(browserUrl() ? [browserUrl()] : []);
  const [historyIndex, setHistoryIndex] = createSignal(browserUrl() ? 0 : -1);
  const [selecting, setSelecting] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
  let frameRef: HTMLIFrameElement | undefined;
  let cleanupDoc: (() => void) | undefined;
  let highlightEl: HTMLDivElement | null = null;
  let highlightLabel: HTMLSpanElement | null = null;
  let currentDoc: Document | null = null;
  let markerEls = new Map<string, HTMLElement>();
  let pendingFocusId: string | null = null;
  let flashTimer: number | undefined;

  const draftKey = () => composerKey(selectedThreadId());
  const draftAnnotations = createMemo(() => annotationsForKey(draftKey()));
  const pageAnnotations = createMemo(() =>
    draftAnnotations().filter((annotation) => annotation.url === browserUrl()),
  );
  const numberFor = (id: string) => draftAnnotations().findIndex((annotation) => annotation.id === id) + 1;

  const navigate = (raw: string, options: { push?: boolean } = {}) => {
    const url = normalizeUrl(raw);
    if (!url) return;
    const push = options.push !== false;
    setDraftUrl(url);
    setBrowserUrl(url);
    setLoading(true);
    setSelecting(false);
    if (push) {
      const list = history().slice(0, historyIndex() + 1);
      list.push(url);
      setHistory(list);
      setHistoryIndex(list.length - 1);
    }
  };

  const goBack = () => {
    const next = historyIndex() - 1;
    if (next < 0) return;
    setHistoryIndex(next);
    const url = history()[next]!;
    setDraftUrl(url);
    setBrowserUrl(url);
    setLoading(true);
    setSelecting(false);
  };

  const goForward = () => {
    const next = historyIndex() + 1;
    if (next >= history().length) return;
    setHistoryIndex(next);
    const url = history()[next]!;
    setDraftUrl(url);
    setBrowserUrl(url);
    setLoading(true);
    setSelecting(false);
  };

  const hideHighlight = () => {
    if (highlightEl) highlightEl.style.display = "none";
  };

  const updateHighlight = (target: EventTarget | null) => {
    const doc = currentDoc;
    if (!doc || !highlightEl) return;
    const el = asElement(target);
    if (
      !el ||
      el === highlightEl ||
      el === doc.documentElement ||
      el === doc.body ||
      el.closest("[data-i1lite-marker]") ||
      el.closest("[data-i1lite-highlight]")
    ) {
      hideHighlight();
      return;
    }
    highlightEl.style.display = "block";
    placeBox(doc, el, highlightEl);
    if (highlightLabel) highlightLabel.textContent = elementLabel(el);
  };

  const flashElement = (el: Element) => {
    const doc = currentDoc;
    if (!doc || !highlightEl) return;
    highlightEl.style.display = "block";
    placeBox(doc, el, highlightEl);
    if (highlightLabel) highlightLabel.textContent = elementLabel(el);
    if (flashTimer) window.clearTimeout(flashTimer);
    flashTimer = window.setTimeout(() => {
      if (!selecting()) hideHighlight();
    }, 1500);
  };

  const syncMarkers = () => {
    const doc = currentDoc;
    if (!doc) return;
    const list = pageAnnotations();
    const numbers = new Map(draftAnnotations().map((annotation, index) => [annotation.id, index + 1]));
    const seen = new Set(list.map((annotation) => annotation.id));
    for (const [id, marker] of markerEls) {
      if (!seen.has(id)) {
        marker.remove();
        markerEls.delete(id);
      }
    }
    const activeId = activeAnnotationId();
    for (const annotation of list) {
      const number = numbers.get(annotation.id) ?? 1;
      let marker = markerEls.get(annotation.id);
      if (!marker) {
        const button = doc.createElement("button");
        button.type = "button";
        button.setAttribute("data-i1lite-marker", annotation.id);
        Object.assign(button.style, {
          width: "19px",
          height: "19px",
          minWidth: "19px",
          minHeight: "19px",
          padding: "0",
          margin: "0",
          borderRadius: "999px",
          border: "2px solid #0a0a0a",
          background: "#f59e0b",
          color: "#0a0a0a",
          fontFamily: "system-ui, -apple-system, sans-serif",
          fontSize: "10px",
          fontWeight: "700",
          lineHeight: "1",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxSizing: "border-box",
          cursor: "pointer",
          zIndex: "2147483646",
          boxShadow: "0 2px 8px rgba(0,0,0,0.4)",
          pointerEvents: "auto",
          textTransform: "none",
          letterSpacing: "0",
        });
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          setActiveAnnotationId(annotation.id);
        });
        doc.documentElement.appendChild(button);
        marker = button;
        markerEls.set(annotation.id, marker);
      }
      marker.textContent = String(number);
      marker.title = `${number}. ${annotation.tag}${annotation.selector ? ` · ${annotation.selector}` : ""}${
        annotation.text ? ` — ${annotation.text}` : ""
      }`;
      marker.style.pointerEvents = selecting() ? "none" : "auto";
      marker.style.background = activeId === annotation.id ? "#fbbf24" : "#f59e0b";
      marker.style.boxShadow =
        activeId === annotation.id
          ? "0 0 0 2px rgba(251,191,36,0.35), 0 2px 8px rgba(0,0,0,0.4)"
          : "0 2px 8px rgba(0,0,0,0.4)";
      const target = findElement(doc, annotation);
      if (target) {
        marker.style.display = "flex";
        placeBox(doc, target, marker, { offset: -9, matchSize: false });
      } else {
        marker.style.display = "none";
      }
    }
  };

  const applyFocus = (id: string, attempt = 0) => {
    const annotation = annotations().find((item) => item.id === id);
    if (!annotation || annotation.key !== draftKey()) return;
    if (annotation.url !== browserUrl()) {
      pendingFocusId = id;
      navigate(annotation.url);
      return;
    }
    const doc = currentDoc;
    const target = doc ? findElement(doc, annotation) : null;
    if (!doc || !target) {
      if (attempt < 14) {
        window.setTimeout(() => applyFocus(id, attempt + 1), 180);
      }
      return;
    }
    try {
      target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    } catch {
      target.scrollIntoView();
    }
    flashElement(target);
    window.setTimeout(() => {
      syncMarkers();
      flashElement(target);
    }, 320);
  };

  const attachDocument = () => {
    cleanupDoc?.();
    cleanupDoc = undefined;
    const frame = frameRef;
    if (!frame) return;
    let doc: Document | null = null;
    try {
      doc = frame.contentDocument;
    } catch {
      return;
    }
    if (!doc) return;
    const targetDoc = doc;
    currentDoc = targetDoc;
    markerEls = new Map();

    highlightEl = targetDoc.createElement("div");
    highlightEl.setAttribute("data-i1lite-highlight", "1");
    Object.assign(highlightEl.style, {
      position: "absolute",
      pointerEvents: "none",
      zIndex: "2147483647",
      border: "2px solid #f59e0b",
      background: "rgba(245, 158, 11, 0.12)",
      borderRadius: "3px",
      boxShadow: "0 0 0 1px rgba(0,0,0,0.35)",
      display: "none",
      boxSizing: "border-box",
      margin: "0",
    });
    highlightLabel = targetDoc.createElement("span");
    highlightLabel.setAttribute("data-i1lite-label", "1");
    Object.assign(highlightLabel.style, {
      position: "absolute",
      left: "-2px",
      bottom: "calc(100% + 4px)",
      padding: "2px 6px",
      borderRadius: "4px",
      background: "#f59e0b",
      color: "#0a0a0a",
      fontFamily: "ui-monospace, SFMono-Regular, monospace",
      fontSize: "10.5px",
      fontWeight: "600",
      lineHeight: "1.35",
      whiteSpace: "nowrap",
      boxShadow: "0 2px 8px rgba(0,0,0,0.35)",
    });
    highlightEl.appendChild(highlightLabel);
    targetDoc.documentElement?.appendChild(highlightEl);

    const onMouseMove = (event: MouseEvent) => {
      if (!selecting()) return;
      event.stopPropagation();
      updateHighlight(event.target);
    };

    const onMouseDown = (event: MouseEvent) => {
      if (!selecting()) return;
      event.preventDefault();
      event.stopPropagation();
    };

    const onClick = (event: MouseEvent) => {
      if (selecting()) {
        event.preventDefault();
        event.stopPropagation();
        const el = asElement(event.target);
        if (
          !el ||
          el === highlightEl ||
          el.closest("[data-i1lite-highlight]") ||
          el.closest("[data-i1lite-marker]") ||
          el === targetDoc.body ||
          el === targetDoc.documentElement
        ) {
          return;
        }
        const info = describeElement(targetDoc, el, browserUrl());
        const annotation = addAnnotation({
          key: draftKey(),
          ...info,
        });
        setSelecting(false);
        hideHighlight();
        toast("success", `Annotated #${numberFor(annotation.id)}`, "Add a note or send it with your prompt.");
        return;
      }
      const anchor = asElement(event.target)?.closest("a[href]") ?? null;
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("javascript:") || href.startsWith("mailto:")) return;
      try {
        const resolved = new URL(href, browserUrl()).toString();
        if (!/^https?:/i.test(resolved)) return;
        event.preventDefault();
        navigate(resolved);
      } catch {
        /* leave the link alone */
      }
    };

    const onSubmit = (event: SubmitEvent) => {
      if (selecting()) return;
      const formTarget = asElement(event.target);
      const form = formTarget?.tagName === "FORM" ? (formTarget as HTMLFormElement) : null;
      if (!form) return;
      const method = (form.getAttribute("method") || "get").toLowerCase();
      if (method !== "get") return;
      event.preventDefault();
      try {
        const action = new URL(form.getAttribute("action") || browserUrl(), browserUrl());
        const FormDataCtor = targetDoc.defaultView?.FormData ?? FormData;
        const data = new FormDataCtor(form);
        for (const [key, value] of data.entries()) {
          if (typeof value === "string") action.searchParams.append(key, value);
        }
        navigate(action.toString());
      } catch {
        /* ignore malformed forms */
      }
    };

    const onMouseOut = () => {
      if (selecting()) hideHighlight();
    };

    const onViewportChange = () => {
      syncMarkers();
    };

    targetDoc.addEventListener("mousemove", onMouseMove, true);
    targetDoc.addEventListener("mousedown", onMouseDown, true);
    targetDoc.addEventListener("click", onClick, true);
    targetDoc.addEventListener("mouseout", onMouseOut, true);
    targetDoc.addEventListener("submit", onSubmit, true);
    const win = targetDoc.defaultView;
    win?.addEventListener("scroll", onViewportChange, true);
    win?.addEventListener("resize", onViewportChange);

    cleanupDoc = () => {
      try {
        targetDoc.removeEventListener("mousemove", onMouseMove, true);
        targetDoc.removeEventListener("mousedown", onMouseDown, true);
        targetDoc.removeEventListener("click", onClick, true);
        targetDoc.removeEventListener("mouseout", onMouseOut, true);
        targetDoc.removeEventListener("submit", onSubmit, true);
        win?.removeEventListener("scroll", onViewportChange, true);
        win?.removeEventListener("resize", onViewportChange);
        for (const marker of markerEls.values()) marker.remove();
        markerEls.clear();
        highlightEl?.remove();
        if (targetDoc.documentElement) targetDoc.documentElement.style.cursor = "";
      } catch {
        /* document went away */
      }
      highlightEl = null;
      highlightLabel = null;
      if (currentDoc === targetDoc) currentDoc = null;
    };

    syncMarkers();
  };

  createEffect(() => {
    const active = selecting();
    const frame = frameRef;
    if (!frame) return;
    try {
      const doc = frame.contentDocument;
      if (doc?.documentElement) {
        doc.documentElement.style.cursor = active ? "crosshair" : "";
      }
    } catch {
      /* ignore */
    }
    if (!active) hideHighlight();
    syncMarkers();
  });

  createEffect(() => {
    // Keep markers in sync with annotations, numbering, notes, and active marker state.
    draftAnnotations();
    pageAnnotations();
    activeAnnotationId();
    selecting();
    browserUrl();
    syncMarkers();
  });

  createEffect(
    on(
      annotationFocus,
      (focus) => {
        if (!focus.nonce) return;
        const annotation = annotations().find((item) => item.id === focus.id);
        if (!annotation || annotation.key !== draftKey()) return;
        applyFocus(focus.id);
      },
      { defer: false },
    ),
  );

  createEffect(() => {
    const current = browserUrl();
    setDraftUrl(current);
  });

  const onMessage = (event: MessageEvent) => {
    if (event.source !== frameRef?.contentWindow) return;
    const data = event.data as { type?: string; url?: string } | null;
    if (data?.type !== "i1lite:navigate" || typeof data.url !== "string") return;
    if (!/^https?:/i.test(data.url)) return;
    if (data.url.split("#")[0] === browserUrl().split("#")[0]) return;
    navigate(data.url);
  };

  onMount(() => {
    window.addEventListener("message", onMessage);
    const focus = annotationFocus();
    if (focus.id) {
      const annotation = annotations().find((item) => item.id === focus.id);
      if (annotation && annotation.key === draftKey()) {
        if (annotation.url !== browserUrl() && !browserUrl()) navigate(annotation.url);
        else pendingFocusId = focus.id;
      }
    }
  });

  onCleanup(() => {
    window.removeEventListener("message", onMessage);
    if (flashTimer) window.clearTimeout(flashTimer);
    cleanupDoc?.();
  });

  const openExternal = () => {
    const url = browserUrl();
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <div class="flex h-full min-h-0 flex-col" data-testid="browser-panel">
      {/* Toolbar */}
      <div class="flex shrink-0 flex-col gap-1.5 border-b border-line-soft bg-app-900/40 px-2 py-2">
        <div class="flex items-center gap-1">
          <button
            type="button"
            class="icon-btn !h-7 !w-7 disabled:opacity-30"
            title="Back"
            aria-label="Browser back"
            disabled={historyIndex() <= 0}
            onClick={goBack}
          >
            <ArrowLeft size={14} />
          </button>
          <button
            type="button"
            class="icon-btn !h-7 !w-7 disabled:opacity-30"
            title="Forward"
            aria-label="Browser forward"
            disabled={historyIndex() >= history().length - 1}
            onClick={goForward}
          >
            <ArrowRight size={14} />
          </button>
          <button
            type="button"
            class="icon-btn !h-7 !w-7"
            title="Reload page"
            aria-label="Reload page"
            disabled={!browserUrl()}
            onClick={() => {
              if (!browserUrl()) return;
              setLoading(true);
              reloadBrowser();
            }}
          >
            <RefreshCw size={13.5} class={cn(loading() && browserUrl() && "animate-spin")} />
          </button>
          <form
            class="min-w-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              navigate(draftUrl());
            }}
          >
            <input
              class="h-7.5 w-full rounded-lg border border-line bg-app-950/70 px-2.5 text-[11.5px] text-ink outline-none placeholder:text-ink-ghost focus:border-line-strong"
              placeholder="Enter a URL or search…"
              value={draftUrl()}
              spellcheck={false}
              aria-label="Browser address"
              data-testid="browser-address"
              onInput={(event) => setDraftUrl(event.currentTarget.value)}
            />
          </form>
          <button
            type="button"
            class="icon-btn !h-7 !w-7 disabled:opacity-30"
            title="Open in new tab"
            aria-label="Open in new tab"
            disabled={!browserUrl()}
            onClick={openExternal}
          >
            <ExternalLink size={13.5} />
          </button>
        </div>
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class={cn(
              "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium transition disabled:opacity-40",
              selecting()
                ? "border-amber/50 bg-amber/15 text-amber"
                : "border-line bg-app-800 text-ink-dim hover:border-line-strong hover:text-ink",
            )}
            disabled={!browserUrl()}
            title="Pick an element on the page to annotate"
            aria-pressed={selecting()}
            data-testid="browser-annotate-toggle"
            onClick={() => setSelecting((value) => !value)}
          >
            <Crosshair size={12.5} />
            {selecting() ? "Picking element…" : "Annotate"}
            <Show when={draftAnnotations().length > 0}>
              <span class="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber/20 px-1 text-[9.5px] font-semibold tabular-nums text-amber">
                {draftAnnotations().length}
              </span>
            </Show>
          </button>
          <span class="min-w-0 flex-1 truncate text-[10.5px] text-ink-ghost" title={browserUrl()}>
            {selecting() ? "Click an element on the page" : browserUrl() || "No page loaded"}
          </span>
        </div>
      </div>

      <Show when={selecting()}>
        <div class="flex shrink-0 items-center gap-1.5 border-b border-amber/25 bg-amber/[0.08] px-3 py-1.5 text-[11px] text-amber">
          <MousePointer2 size={12} class="shrink-0" />
          Hover and click an element to pin it to your prompt.
        </div>
      </Show>

      {/* Page viewport */}
      <div class="relative min-h-0 flex-1 bg-white">
        <Show
          when={browserUrl()}
          fallback={
            <div class="flex h-full flex-col items-center justify-center bg-app-950 px-6 text-center">
              <span class="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-app-900 text-ink-faint">
                <Globe size={18} />
              </span>
              <p class="mt-3 text-[13px] font-medium text-ink-dim">Preview and annotate a page</p>
              <p class="mt-1 max-w-[240px] text-[11.5px] leading-relaxed text-ink-ghost">
                Load any URL above, click <span class="text-ink-dim">Annotate</span>, then pick elements on the page to
                add numbered pins and prompt context chips.
              </p>
            </div>
          }
        >
          <iframe
            ref={frameRef}
            title="Browser"
            src={proxyUrl(browserUrl(), browserReloadNonce())}
            class="h-full w-full border-0 bg-white"
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals"
            data-testid="browser-frame"
            onLoad={() => {
              setLoading(false);
              attachDocument();
              const pending = pendingFocusId;
              if (pending) {
                pendingFocusId = null;
                window.setTimeout(() => applyFocus(pending), 120);
              }
            }}
          />
          <Show when={loading()}>
            <div class="pointer-events-none absolute inset-0 flex items-start justify-center bg-app-950/30 pt-6">
              <span class="flex items-center gap-2 rounded-full border border-line bg-app-900/95 px-3 py-1.5 text-[11.5px] text-ink-dim shadow-lg">
                <LoaderCircle size={13} class="animate-spin" />
                Loading page…
              </span>
            </div>
          </Show>
        </Show>
      </div>

      {/* Annotations in the current draft */}
      <Show when={draftAnnotations().length > 0}>
        <div
          class="max-h-[42%] shrink-0 overflow-y-auto border-t border-line-soft bg-app-900/60 p-2 scrollbar-thin"
          data-testid="browser-annotations"
        >
          <div class="flex items-center justify-between px-0.5 pb-1.5">
            <span class="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-ghost">
              Annotations · {draftAnnotations().length}
            </span>
            <button
              type="button"
              class="rounded px-1.5 py-0.5 text-[10.5px] text-ink-faint transition hover:bg-white/5 hover:text-ink"
              onClick={() => clearAnnotations(draftKey())}
            >
              Clear all
            </button>
          </div>
          <div class="flex flex-col gap-1">
            <For each={draftAnnotations()}>
              {(annotation) => {
                const active = () => activeAnnotationId() === annotation.id;
                return (
                  <div
                    class={cn(
                      "rounded-lg border transition",
                      active()
                        ? "border-amber/35 bg-amber/[0.06]"
                        : "border-line-soft bg-app-900/50 hover:border-line",
                    )}
                    data-testid="browser-annotation-row"
                  >
                    <div class="flex items-center gap-1.5 px-1.5 py-1.5">
                      <button
                        type="button"
                        class="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                        title={`${annotation.url}\n${annotation.selector}`}
                        onClick={() => focusAnnotation(annotation.id)}
                      >
                        <span class="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-amber text-[10px] font-semibold text-black">
                          {numberFor(annotation.id)}
                        </span>
                        <span class="min-w-0 flex-1">
                          <span class="block truncate font-mono text-[10.5px] text-ink-dim">
                            {annotation.selector}
                          </span>
                          <span class="block truncate text-[10.5px] text-ink-ghost">
                            {annotation.tag}
                            {annotation.text ? ` · ${annotation.text}` : ""}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        class="icon-btn !h-6 !w-6 shrink-0"
                        title="Remove annotation"
                        aria-label="Remove annotation"
                        onClick={() => removeAnnotation(annotation.id)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <Show when={active()}>
                      <div class="px-1.5 pb-1.5">
                        <input
                          class="h-7 w-full rounded-md border border-line bg-app-950/60 px-2 text-[11px] text-ink outline-none placeholder:text-ink-ghost focus:border-amber/40"
                          placeholder="Add a note for this element…"
                          value={annotation.note}
                          aria-label="Annotation note"
                          onClick={(event) => event.stopPropagation()}
                          onInput={(event) => updateAnnotationNote(annotation.id, event.currentTarget.value)}
                        />
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
}
