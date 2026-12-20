import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import { escapeHtml, hljs } from "./highlight";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false,
  typographer: false,
});

md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  if (!token) return "";
  const info = token.info ? md.utils.unescapeAll(token.info).trim() : "";
  const lang = info.split(/\s+/)[0]?.toLowerCase() || "text";
  let highlighted: string;
  if (lang !== "text" && lang !== "plain" && hljs.getLanguage(lang)) {
    try {
      highlighted = hljs.highlight(token.content, { language: lang, ignoreIllegals: true }).value;
    } catch {
      highlighted = escapeHtml(token.content);
    }
  } else {
    highlighted = escapeHtml(token.content);
  }
  const label = lang === "text" ? "text" : lang;
  return `<div class="code-block"><div class="code-block-head"><span>${escapeHtml(label)}</span><button type="button" class="code-copy" data-code-copy>Copy</button></div><pre><code class="hljs language-${escapeHtml(lang)}">${highlighted}</code></pre></div>`;
};

const defaultLinkOpen =
  md.renderer.rules.link_open ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  if (token) {
    token.attrSet("target", "_blank");
    token.attrSet("rel", "noopener noreferrer");
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

export function renderMarkdown(source: string | null | undefined): string {
  if (!source) return "";
  try {
    const raw = md.render(source);
    return DOMPurify.sanitize(raw, {
      ADD_ATTR: ["target", "data-code-copy"],
    });
  } catch {
    return `<p>${escapeHtml(source)}</p>`;
  }
}

export function stripMarkdown(source: string): string {
  return source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
