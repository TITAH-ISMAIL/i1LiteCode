export type DiffLineKind = "add" | "del" | "ctx" | "hunk" | "meta";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldNo?: number;
  newNo?: number;
}

export interface PatchSection {
  file?: string;
  lines: DiffLine[];
}

export interface DiffStats {
  additions: number;
  deletions: number;
}

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

/** Split text into display lines, ignoring a single trailing newline. */
export function splitContentLines(value: string): string[] {
  const normalized = normalizeNewlines(value ?? "");
  if (!normalized) return [];
  const lines = normalized.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function cleanCode(value: string): string {
  return splitContentLines(value).join("\n");
}

export function diffStats(lines: DiffLine[]): DiffStats {
  let additions = 0;
  let deletions = 0;
  for (const line of lines) {
    if (line.kind === "add") additions += 1;
    else if (line.kind === "del") deletions += 1;
  }
  return { additions, deletions };
}

interface DiffOp {
  kind: "ctx" | "add" | "del";
  text: string;
}

function lcsOps(a: string[], b: string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((text) => ({ kind: "add", text }));
  if (m === 0) return a.map((text) => ({ kind: "del", text }));

  // Keep memory bounded for very large replacements.
  if (n * m > 2_500_000) {
    return [
      ...a.map((text): DiffOp => ({ kind: "del", text })),
      ...b.map((text): DiffOp => ({ kind: "add", text })),
    ];
  }

  const dp: Uint32Array[] = new Array(n + 1);
  dp[n] = new Uint32Array(m + 1);
  for (let i = n - 1; i >= 0; i -= 1) {
    const row = new Uint32Array(m + 1);
    const next = dp[i + 1]!;
    for (let j = m - 1; j >= 0; j -= 1) {
      row[j] = a[i] === b[j] ? next[j + 1]! + 1 : Math.max(next[j]!, row[j + 1]!);
    }
    dp[i] = row;
  }

  const raw: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      raw.push({ kind: "ctx", text: a[i]! });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      raw.push({ kind: "del", text: a[i]! });
      i += 1;
    } else {
      raw.push({ kind: "add", text: b[j]! });
      j += 1;
    }
  }
  while (i < n) {
    raw.push({ kind: "del", text: a[i]! });
    i += 1;
  }
  while (j < m) {
    raw.push({ kind: "add", text: b[j]! });
    j += 1;
  }

  // Keep changed blocks tidy: all removals first, then all additions.
  const grouped: DiffOp[] = [];
  let k = 0;
  while (k < raw.length) {
    const op = raw[k]!;
    if (op.kind === "ctx") {
      grouped.push(op);
      k += 1;
      continue;
    }
    const dels: DiffOp[] = [];
    const adds: DiffOp[] = [];
    while (k < raw.length && raw[k]!.kind !== "ctx") {
      const item = raw[k]!;
      if (item.kind === "del") dels.push(item);
      else adds.push(item);
      k += 1;
    }
    grouped.push(...dels, ...adds);
  }
  return grouped;
}

/** Build a line diff between two snippets of text. */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = splitContentLines(oldText);
  const b = splitContentLines(newText);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const middleA = a.slice(prefix, a.length - suffix);
  const middleB = b.slice(prefix, b.length - suffix);
  const ops: DiffOp[] = [
    ...a.slice(0, prefix).map((text): DiffOp => ({ kind: "ctx", text })),
    ...lcsOps(middleA, middleB),
    ...a.slice(a.length - suffix).map((text): DiffOp => ({ kind: "ctx", text })),
  ];

  const result: DiffLine[] = [];
  let oldNo = 1;
  let newNo = 1;
  for (const op of ops) {
    if (op.kind === "ctx") {
      result.push({ kind: "ctx", text: op.text, oldNo: oldNo++, newNo: newNo++ });
    } else if (op.kind === "del") {
      result.push({ kind: "del", text: op.text, oldNo: oldNo++ });
    } else {
      result.push({ kind: "add", text: op.text, newNo: newNo++ });
    }
  }
  return result;
}

function cleanPatchPath(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let value = raw.trim();
  if (value.startsWith('"') && value.endsWith('"') && value.length > 1) {
    value = value.slice(1, -1);
  }
  const tab = value.indexOf("\t");
  if (tab >= 0) value = value.slice(0, tab);
  if (value === "/dev/null") return undefined;
  if (value.startsWith("a/") || value.startsWith("b/")) value = value.slice(2);
  return value || undefined;
}

function fileFromDiffGit(line: string): string | undefined {
  const match = /^diff --git (?:a\/)?(.+?) (?:b\/)?(.+)$/.exec(line.trim());
  if (!match) return undefined;
  return cleanPatchPath(match[2] ?? match[1]);
}

function parseAgentPatch(text: string): PatchSection[] {
  const rawLines = normalizeNewlines(text).split("\n");
  // Drop trailing newline artifacts.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") rawLines.pop();

  const sections: PatchSection[] = [];
  let current: PatchSection | null = null;
  let sectionKind: "add" | "update" | "delete" | null = null;

  const pushLine = (line: DiffLine) => {
    if (!current) {
      current = { lines: [] };
      sections.push(current);
    }
    current.lines.push(line);
  };

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (trimmed === "*** Begin Patch" || trimmed === "*** End Patch") continue;
    if (trimmed.startsWith("*** Environment ID:")) continue;
    if (trimmed === "*** End of File") continue;

    if (trimmed.startsWith("*** Add File: ")) {
      const file = cleanPatchPath(trimmed.slice("*** Add File: ".length));
      current = { file, lines: [] };
      sections.push(current);
      sectionKind = "add";
      continue;
    }
    if (trimmed.startsWith("*** Delete File: ")) {
      const file = cleanPatchPath(trimmed.slice("*** Delete File: ".length));
      current = { file, lines: [{ kind: "meta", text: "File deleted" }] };
      sections.push(current);
      sectionKind = "delete";
      continue;
    }
    if (trimmed.startsWith("*** Update File: ")) {
      const file = cleanPatchPath(trimmed.slice("*** Update File: ".length));
      current = { file, lines: [] };
      sections.push(current);
      sectionKind = "update";
      continue;
    }
    if (trimmed.startsWith("*** Move to: ")) {
      const moved = cleanPatchPath(trimmed.slice("*** Move to: ".length));
      if (moved) {
        pushLine({ kind: "meta", text: `Moved to ${moved}` });
        if (current && sectionKind !== "add" && current.lines.length <= 1) current.file = moved;
      }
      continue;
    }

    if (!current) continue;

    if (trimmed.startsWith("@@")) {
      pushLine({ kind: "hunk", text: trimmed });
      continue;
    }

    if (sectionKind === "add") {
      if (raw.startsWith("+")) pushLine({ kind: "add", text: raw.slice(1) });
      else if (raw.startsWith(" ")) pushLine({ kind: "add", text: raw.slice(1) });
      else if (raw === "") pushLine({ kind: "add", text: "" });
      else pushLine({ kind: "add", text: raw });
      continue;
    }

    if (sectionKind === "delete") {
      if (raw.startsWith("-")) pushLine({ kind: "del", text: raw.slice(1) });
      else if (raw.startsWith(" ")) pushLine({ kind: "del", text: raw.slice(1) });
      else if (raw !== "") pushLine({ kind: "del", text: raw });
      continue;
    }

    // Update hunk lines.
    if (raw.startsWith("-")) pushLine({ kind: "del", text: raw.slice(1) });
    else if (raw.startsWith("+")) pushLine({ kind: "add", text: raw.slice(1) });
    else if (raw.startsWith(" ")) pushLine({ kind: "ctx", text: raw.slice(1) });
    else if (raw === "") pushLine({ kind: "ctx", text: "" });
    else pushLine({ kind: "ctx", text: raw });
  }

  return sections.filter((section) => section.lines.length > 0 || section.file);
}

/** Parse a standard unified / git diff patch. */
export function parseUnifiedPatch(patch: string): PatchSection[] {
  const normalized = normalizeNewlines(patch ?? "");
  if (!normalized.trim()) return [];
  if (normalized.includes("*** Begin Patch")) {
    const agent = parseAgentPatch(normalized);
    if (agent.length > 0) return agent;
  }

  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();

  const sections: PatchSection[] = [];
  let current: PatchSection | null = null;
  let sawHunk = false;
  let oldLine = 0;
  let newLine = 0;
  let pendingOldFile: string | undefined;
  let inHunk = false;

  const startSection = (file?: string): PatchSection => {
    current = { file, lines: [] };
    sections.push(current);
    return current;
  };

  const ensureSection = (): PatchSection => {
    if (!current) return startSection(pendingOldFile);
    return current;
  };

  const pushHeaderOrMeta = (index: number) => {
    const line = lines[index]!;
    if (line.startsWith("diff --git ")) {
      const file = fileFromDiffGit(line);
      pendingOldFile = file;
      current = startSection(file);
      inHunk = false;
      sawHunk = false;
      return true;
    }
    if (line.startsWith("--- ")) {
      pendingOldFile = cleanPatchPath(line.slice(4));
      inHunk = false;
      return true;
    }
    if (line.startsWith("+++ ")) {
      const newFile = cleanPatchPath(line.slice(4));
      const file = newFile ?? pendingOldFile;
      if (!current || (current.lines.length > 0 && sawHunk)) {
        current = startSection(file);
      } else {
        current.file = file ?? current.file;
      }
      sawHunk = false;
      inHunk = false;
      return true;
    }
    if (
      line.startsWith("index ") ||
      line.startsWith("new file mode") ||
      line.startsWith("deleted file mode") ||
      line.startsWith("old mode") ||
      line.startsWith("new mode") ||
      line.startsWith("similarity index") ||
      line.startsWith("dissimilarity index") ||
      line.startsWith("rename from") ||
      line.startsWith("rename to") ||
      line.startsWith("copy from") ||
      line.startsWith("copy to") ||
      line.startsWith("Binary files ") ||
      line.startsWith("GIT binary patch")
    ) {
      return true;
    }
    return false;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const hunkMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hunkMatch) {
      const section = ensureSection();
      if (!current) current = section;
      section.lines.push({ kind: "hunk", text: line });
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      inHunk = true;
      sawHunk = true;
      continue;
    }

    if (!inHunk) {
      if (pushHeaderOrMeta(index)) continue;
      if (line.trim() === "") continue;
      // Unknown pre-hunk line: treat as loose patch content below.
      break;
    }

    if (line.startsWith("+")) {
      ensureSection().lines.push({ kind: "add", text: line.slice(1), newNo: newLine });
      newLine += 1;
      continue;
    }
    if (line.startsWith("-")) {
      ensureSection().lines.push({ kind: "del", text: line.slice(1), oldNo: oldLine });
      oldLine += 1;
      continue;
    }
    if (line.startsWith(" ")) {
      ensureSection().lines.push({ kind: "ctx", text: line.slice(1), oldNo: oldLine, newNo: newLine });
      oldLine += 1;
      newLine += 1;
      continue;
    }
    if (line.startsWith("\\")) {
      ensureSection().lines.push({ kind: "meta", text: line.trim() });
      continue;
    }
    if (line === "") {
      // A genuinely blank line inside a hunk is an empty context line.
      const next = lines[index + 1];
      if (
        next === undefined ||
        next.startsWith("diff --git ") ||
        next.startsWith("@@ ") ||
        next.startsWith("--- ") ||
        next.startsWith("+++ ")
      ) {
        continue;
      }
      ensureSection().lines.push({ kind: "ctx", text: "", oldNo: oldLine, newNo: newLine });
      oldLine += 1;
      newLine += 1;
      continue;
    }

    // Some other line ends the hunk; rewind so headers can be parsed again.
    inHunk = false;
    index -= 1;
  }

  const usable = sections.filter((section) => section.lines.length > 0);
  if (usable.length > 0) return usable;
  return parseLoosePatch(normalized);
}

function parseLoosePatch(patch: string): PatchSection[] {
  const lines = normalizeNewlines(patch).split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const section: PatchSection = { file: undefined, lines: [] };
  let oldNo = 1;
  let newNo = 1;
  for (const line of lines) {
    if (line.startsWith("diff --git ") || line.startsWith("index ") || line.startsWith("--- ") || line.startsWith("+++ ")) {
      const file = line.startsWith("+++ ") ? cleanPatchPath(line.slice(4)) : undefined;
      if (file) section.file = file;
      continue;
    }
    if (line.startsWith("@@")) {
      section.lines.push({ kind: "hunk", text: line });
      continue;
    }
    if (line.startsWith("+")) {
      section.lines.push({ kind: "add", text: line.slice(1), newNo: newNo++ });
    } else if (line.startsWith("-")) {
      section.lines.push({ kind: "del", text: line.slice(1), oldNo: oldNo++ });
    } else if (line.startsWith(" ")) {
      section.lines.push({ kind: "ctx", text: line.slice(1), oldNo: oldNo++, newNo: newNo++ });
    } else {
      section.lines.push({ kind: "meta", text: line });
    }
  }
  return section.lines.length > 0 ? [section] : [];
}

/** Parse either an agent patch (`*** Begin Patch`) or a unified diff. */
export function parsePatchText(patch: string): PatchSection[] {
  return parseUnifiedPatch(patch);
}

/** Reconstruct the resulting file text from diff lines (used for copy actions). */
export function newTextFromDiff(lines: DiffLine[]): string {
  return lines
    .filter((line) => line.kind === "add" || line.kind === "ctx")
    .map((line) => line.text)
    .join("\n");
}
