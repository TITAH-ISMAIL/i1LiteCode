import { createSignal } from "solid-js";

export interface BrowserAnnotation {
  id: string;
  key: string;
  url: string;
  pageTitle: string;
  selector: string;
  tag: string;
  idAttr: string;
  className: string;
  text: string;
  attributes: Record<string, string>;
  outerHtml: string;
  note: string;
  at: number;
}

export interface SentBrowserAnnotation {
  index: number;
  url: string;
  pageTitle?: string;
  selector: string;
  tag: string;
  text: string;
  note?: string;
  attributes?: Record<string, string>;
  html?: string;
}

export const HOME_COMPOSER_KEY = "__home__";

export const [browserUrl, setBrowserUrl] = createSignal("");
export const [browserReloadNonce, setBrowserReloadNonce] = createSignal(0);
export const [annotations, setAnnotations] = createSignal<BrowserAnnotation[]>([]);
export const [activeAnnotationId, setActiveAnnotationId] = createSignal<string | null>(null);
export const [annotationFocus, setAnnotationFocus] = createSignal<{ id: string; nonce: number }>({
  id: "",
  nonce: 0,
});

let annotationSeq = 0;
let focusSeq = 0;

export function composerKey(threadId: string | null | undefined): string {
  return threadId ?? HOME_COMPOSER_KEY;
}

export function annotationsForKey(key: string, url?: string): BrowserAnnotation[] {
  return annotations().filter((annotation) => annotation.key === key && (!url || annotation.url === url));
}

export function addAnnotation(
  input: Omit<BrowserAnnotation, "id" | "note" | "at"> & { note?: string },
): BrowserAnnotation {
  annotationSeq += 1;
  const annotation: BrowserAnnotation = {
    ...input,
    id: `ann_${Date.now()}_${annotationSeq}`,
    note: input.note ?? "",
    at: Date.now(),
  };
  setAnnotations((current) => [...current, annotation]);
  setActiveAnnotationId(annotation.id);
  return annotation;
}

export function retagAnnotations(fromKey: string, toKey: string): void {
  if (fromKey === toKey) return;
  setAnnotations((current) =>
    current.map((annotation) => (annotation.key === fromKey ? { ...annotation, key: toKey } : annotation)),
  );
}

export function activeAnnotationForKey(key: string): BrowserAnnotation | null {
  const active = activeAnnotationId();
  if (!active) return null;
  return annotations().find((annotation) => annotation.id === active && annotation.key === key) ?? null;
}

export function updateAnnotationNote(id: string, note: string): void {
  setAnnotations((current) =>
    current.map((annotation) => (annotation.id === id ? { ...annotation, note } : annotation)),
  );
}

export function removeAnnotation(id: string): void {
  setAnnotations((current) => current.filter((annotation) => annotation.id !== id));
  setActiveAnnotationId((current) => (current === id ? null : current));
}

export function clearAnnotations(key?: string): void {
  if (!key) {
    setAnnotations([]);
    setActiveAnnotationId(null);
    return;
  }
  const removed = new Set(annotations().filter((annotation) => annotation.key === key).map((a) => a.id));
  setAnnotations((current) => current.filter((annotation) => annotation.key !== key));
  setActiveAnnotationId((current) => (current && removed.has(current) ? null : current));
}

export function focusAnnotation(id: string): void {
  focusSeq += 1;
  setActiveAnnotationId(id);
  setAnnotationFocus({ id, nonce: focusSeq });
}

export function reloadBrowser(): void {
  setBrowserReloadNonce((value) => value + 1);
}

const ANNOTATION_CONTEXT_RE = /\n*<!-- i1lite-browser-annotations\n([\s\S]*?)\n-->\s*$/;

export function formatAnnotationsForPrompt(
  text: string,
  items: BrowserAnnotation[],
  key: string,
): string {
  const list = items.filter((annotation) => annotation.key === key);
  if (list.length === 0) return text;
  const payload = list.map((annotation, index) => ({
    index: index + 1,
    url: annotation.url,
    pageTitle: annotation.pageTitle,
    selector: annotation.selector,
    tag: annotation.tag,
    text: annotation.text,
    ...(annotation.note.trim() ? { note: annotation.note.trim() } : {}),
    attributes: annotation.attributes,
    html: annotation.outerHtml,
  }));
  const marker = `<!-- i1lite-browser-annotations\n${JSON.stringify(payload)}\n-->`;
  return `${text.trimEnd()}${text.trim() ? "\n\n" : ""}${marker}`;
}

export function parseAnnotationsFromMessage(text: string): {
  text: string;
  annotations: SentBrowserAnnotation[];
} {
  const match = ANNOTATION_CONTEXT_RE.exec(text);
  if (!match) return { text, annotations: [] };
  try {
    const parsed = JSON.parse(match[1] ?? "[]") as SentBrowserAnnotation[];
    if (!Array.isArray(parsed)) return { text, annotations: [] };
    const annotations = parsed
      .filter(
        (item) =>
          item &&
          typeof item.selector === "string" &&
          typeof item.tag === "string" &&
          typeof item.url === "string",
      )
      .map((item, index) => ({
        ...item,
        index: typeof item.index === "number" ? item.index : index + 1,
        text: typeof item.text === "string" ? item.text : "",
        note: typeof item.note === "string" ? item.note : "",
      }));
    if (annotations.length === 0) return { text, annotations: [] };
    return {
      text: text.slice(0, match.index).trimEnd(),
      annotations,
    };
  } catch {
    return { text, annotations: [] };
  }
}
