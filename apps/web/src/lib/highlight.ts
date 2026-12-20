import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import less from "highlight.js/lib/languages/less";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("sh", bash);
hljs.registerLanguage("shell", bash);
hljs.registerLanguage("zsh", bash);
hljs.registerLanguage("c", c);
hljs.registerLanguage("h", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("c++", cpp);
hljs.registerLanguage("cc", cpp);
hljs.registerLanguage("cxx", cpp);
hljs.registerLanguage("hpp", cpp);
hljs.registerLanguage("csharp", csharp);
hljs.registerLanguage("cs", csharp);
hljs.registerLanguage("css", css);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("patch", diff);
hljs.registerLanguage("dockerfile", dockerfile);
hljs.registerLanguage("docker", dockerfile);
hljs.registerLanguage("go", go);
hljs.registerLanguage("ini", ini);
hljs.registerLanguage("toml", ini);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("js", javascript);
hljs.registerLanguage("jsx", javascript);
hljs.registerLanguage("mjs", javascript);
hljs.registerLanguage("cjs", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("jsonc", json);
hljs.registerLanguage("kotlin", kotlin);
hljs.registerLanguage("kt", kotlin);
hljs.registerLanguage("kts", kotlin);
hljs.registerLanguage("less", less);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("md", markdown);
hljs.registerLanguage("mdx", markdown);
hljs.registerLanguage("php", php);
hljs.registerLanguage("python", python);
hljs.registerLanguage("py", python);
hljs.registerLanguage("ruby", ruby);
hljs.registerLanguage("rb", ruby);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("rs", rust);
hljs.registerLanguage("scss", scss);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("tsx", typescript);
hljs.registerLanguage("mts", typescript);
hljs.registerLanguage("cts", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("html", xml);
hljs.registerLanguage("htm", xml);
hljs.registerLanguage("svg", xml);
hljs.registerLanguage("vue", xml);
hljs.registerLanguage("svelte", xml);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("yml", yaml);

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const EXTENSION_LANGUAGE: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonc: "json",
  html: "xml",
  htm: "xml",
  xml: "xml",
  svg: "xml",
  vue: "xml",
  svelte: "xml",
  css: "css",
  scss: "scss",
  sass: "scss",
  less: "less",
  md: "markdown",
  mdx: "markdown",
  markdown: "markdown",
  py: "python",
  pyi: "python",
  go: "go",
  rs: "rust",
  rb: "ruby",
  php: "php",
  java: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  cxx: "cpp",
  cc: "cpp",
  hpp: "cpp",
  hh: "cpp",
  cs: "csharp",
  kt: "kotlin",
  kts: "kotlin",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  fish: "bash",
  yml: "yaml",
  yaml: "yaml",
  sql: "sql",
  toml: "ini",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  diff: "diff",
  patch: "diff",
};

const LANGUAGE_LABEL: Record<string, string> = {
  typescript: "TypeScript",
  javascript: "JavaScript",
  json: "JSON",
  xml: "HTML",
  css: "CSS",
  scss: "SCSS",
  less: "Less",
  markdown: "Markdown",
  python: "Python",
  go: "Go",
  rust: "Rust",
  ruby: "Ruby",
  php: "PHP",
  java: "Java",
  c: "C",
  cpp: "C++",
  csharp: "C#",
  kotlin: "Kotlin",
  bash: "Shell",
  yaml: "YAML",
  sql: "SQL",
  ini: "TOML / INI",
  diff: "Diff",
  dockerfile: "Dockerfile",
};

export function languageForFilename(filename: string | null | undefined): string {
  if (!filename) return "";
  const name = filename.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (!name) return "";
  if (name === "dockerfile" || name.startsWith("dockerfile.")) return "dockerfile";
  const dot = name.lastIndexOf(".");
  const ext = dot >= 0 ? name.slice(dot + 1) : "";
  return EXTENSION_LANGUAGE[ext] ?? "";
}

export function languageLabel(language: string | null | undefined, filename?: string): string {
  if (language && LANGUAGE_LABEL[language]) return LANGUAGE_LABEL[language];
  const resolved = languageForFilename(filename);
  if (resolved && LANGUAGE_LABEL[resolved]) return LANGUAGE_LABEL[resolved];
  if (language) {
    if (language === "text" || language === "plain" || language === "plaintext") return "Plain text";
    return language.charAt(0).toUpperCase() + language.slice(1);
  }
  const ext = filename?.split(".").pop();
  return ext ? ext.toUpperCase() : "Code";
}

function highlightRaw(code: string, language: string): string {
  const normalized = language?.toLowerCase();
  if (normalized && normalized !== "text" && normalized !== "plain" && normalized !== "plaintext") {
    const resolved = hljs.getLanguage(normalized) ? normalized : languageForFilename(normalized);
    if (resolved && hljs.getLanguage(resolved)) {
      try {
        return hljs.highlight(code, { language: resolved, ignoreIllegals: true }).value;
      } catch {
        /* fall back to plain text */
      }
    }
  }
  return escapeHtml(code);
}

/**
 * Split highlight.js output into per-line HTML strings, keeping every open
 * <span> balanced on each line so lines can be rendered with line numbers.
 */
function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [""];
  const stack: string[] = [];
  const openTags = () => stack.join("");
  const closeTags = () => "</span>".repeat(stack.length);

  const append = (value: string) => {
    lines[lines.length - 1] += value;
  };

  const tokens = html.match(/<[^>]+>|[^<]+/g) ?? [];
  for (const token of tokens) {
    if (token.startsWith("<")) {
      if (token.startsWith("</")) {
        stack.pop();
        append(token);
      } else {
        if (!token.endsWith("/>")) stack.push(token);
        append(token);
      }
      continue;
    }
    const parts = token.split("\n");
    for (let i = 0; i < parts.length; i += 1) {
      if (i > 0) {
        append(closeTags());
        lines.push(openTags());
      }
      append(parts[i] ?? "");
    }
  }
  return lines;
}

export function highlightCode(code: string, language = ""): string {
  return highlightRaw(code, language);
}

/** Highlight a whole document and return one balanced HTML fragment per line. */
export function highlightToLines(code: string, language = ""): string[] {
  const normalized = code.replace(/\r\n?/g, "\n");
  const html = highlightRaw(normalized, language);
  return splitHighlightedLines(html);
}

/** Highlight a single line of code (used for diff rows). */
export function highlightLine(line: string, language = ""): string {
  if (!line) return "";
  return highlightRaw(line, language);
}

export { hljs };
