import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import {
  createProjectSchema,
  updateProjectSchema,
} from "@i1litecode/shared";
import { z } from "zod";
import { config } from "../config.js";
import { HttpError, errorMessage } from "../http.js";
import type { AppContext } from "../services/sessions.js";

const COLORS = ["#60a5fa", "#a78bfa", "#f472b6", "#fb923c", "#4ade80", "#2dd4bf", "#facc15"];

export function expandHome(input: string): string {
  if (input === "~") return os.homedir();
  if (input.startsWith("~/")) return path.join(os.homedir(), input.slice(2));
  return input;
}

function colorFor(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) | 0;
  return COLORS[Math.abs(hash) % COLORS.length];
}

async function canonicalDirectory(input: string): Promise<string> {
  const expanded = path.resolve(expandHome(input));
  let real: string;
  try {
    real = await fs.realpath(expanded);
  } catch {
    throw new HttpError(400, `Directory does not exist: ${expanded}`);
  }
  const stat = await fs.stat(real);
  if (!stat.isDirectory()) throw new HttpError(400, `Not a directory: ${real}`);
  return real;
}

function safeRelative(base: string, target: string): boolean {
  const relative = path.relative(base, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

const execFileAsync = promisify(execFile);

interface GitCommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

function cleanGitMessage(raw: string): string {
  const lines = raw
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0 && !line.trim().startsWith("hint:"));
  return lines
    .join("\n")
    .replace(/^(fatal|error):\s*/i, "")
    .trim();
}

async function runGit(directory: string, args: string[], allowFailure = false): Promise<GitCommandResult> {
  try {
    const result = await execFileAsync("git", args, {
      cwd: directory,
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
    });
    return { code: 0, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? "") };
  } catch (error) {
    const failure = error as { code?: unknown; stdout?: unknown; stderr?: unknown; message?: unknown };
    const stdout = failure.stdout == null ? "" : String(failure.stdout);
    const stderr = failure.stderr == null ? "" : String(failure.stderr);
    const code = typeof failure.code === "number" ? failure.code : 1;
    const detail =
      cleanGitMessage(stderr || stdout || (typeof failure.message === "string" ? failure.message : "")) ||
      "Git command failed";
    if (allowFailure) return { code, stdout, stderr: detail };
    throw new HttpError(400, detail);
  }
}

async function isGitRepository(directory: string): Promise<boolean> {
  const result = await runGit(directory, ["rev-parse", "--is-inside-work-tree"], true);
  return result.code === 0 && result.stdout.trim() === "true";
}

async function listGitBranches(directory: string): Promise<string[]> {
  const result = await runGit(directory, ["for-each-ref", "--format=%(refname:short)", "refs/heads"], true);
  if (result.code !== 0) return [];
  return result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

async function gitIdentityArgs(directory: string): Promise<string[]> {
  const args: string[] = [];
  const name = await runGit(directory, ["config", "--get", "user.name"], true);
  if (!name.stdout.trim()) args.push("-c", "user.name=i1LiteCode");
  const email = await runGit(directory, ["config", "--get", "user.email"], true);
  if (!email.stdout.trim()) args.push("-c", "user.email=i1litecode@localhost");
  return args;
}

function validateBranchName(input: string): string {
  const name = input.trim().replace(/^refs\/heads\//, "");
  if (!name || name.startsWith("-")) throw new HttpError(400, "Invalid branch name");
  return name;
}

export async function registerProjectRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { repo, gateway } = ctx;

  app.get("/api/projects", async () => ({ projects: repo.listProjects() }));

  app.get("/api/fs/browse", async (request) => {
    const query = request.query as { path?: string };
    const requested = query.path?.trim();
    let current = path.resolve(expandHome(requested || os.homedir()));
    try {
      current = await fs.realpath(current);
      const stat = await fs.stat(current);
      if (!stat.isDirectory()) throw new Error("not a directory");
    } catch {
      if (requested) throw new HttpError(400, `Cannot open folder: ${requested}`);
      try {
        current = await fs.realpath(os.homedir());
      } catch {
        current = os.homedir();
      }
    }
    let names: string[] = [];
    try {
      const entries = await fs.readdir(current, { withFileTypes: true });
      names = entries
        .filter((entry) => entry.isDirectory() && (!entry.name.startsWith(".") || entry.name === ".config"))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    } catch (error) {
      throw new HttpError(400, `Cannot read directory: ${errorMessage(error)}`);
    }
    const entries: Array<{ name: string; path: string }> = [];
    for (const name of names) {
      const full = path.join(current, name);
      try {
        const stat = await fs.stat(full);
        if (stat.isDirectory()) entries.push({ name, path: full });
      } catch {
        /* unreadable entry: skip */
      }
    }
    const parent = path.dirname(current);
    const places: Array<{ label: string; path: string }> = [];
    const candidates: Array<{ label: string; path: string }> = [
      { label: "Home", path: os.homedir() },
      { label: "Desktop", path: path.join(os.homedir(), "Desktop") },
      { label: "Documents", path: path.join(os.homedir(), "Documents") },
      { label: "Downloads", path: path.join(os.homedir(), "Downloads") },
      { label: "Root", path: "/" },
    ];
    for (const candidate of candidates) {
      try {
        const stat = await fs.stat(candidate.path);
        if (!stat.isDirectory()) continue;
        let resolved = candidate.path;
        try {
          resolved = await fs.realpath(candidate.path);
        } catch {
          /* keep original */
        }
        if (places.some((place) => place.path === resolved)) continue;
        places.push({ label: candidate.label, path: resolved });
      } catch {
        /* location does not exist on this machine */
      }
    }
    return {
      path: current,
      parent: parent === current ? null : parent,
      home: os.homedir(),
      places,
      entries,
    };
  });

  /* Lightweight directory autocomplete for the path input in the add-project dialog. */
  app.get("/api/fs/complete", async (request) => {
    const raw = String((request.query as { path?: string }).path ?? "").trim();
    if (!raw) return { matches: [] };
    const expanded = expandHome(raw);
    const endsWithSlash = raw.endsWith("/");
    const absolute = path.resolve(expanded);
    const base = endsWithSlash ? absolute : path.dirname(absolute);
    const prefix = endsWithSlash ? "" : path.basename(absolute);
    let names: string[] = [];
    try {
      const entries = await fs.readdir(base, { withFileTypes: true });
      names = entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .filter((name) => (prefix.startsWith(".") ? true : !name.startsWith(".")))
        .filter((name) => name.toLowerCase().startsWith(prefix.toLowerCase()))
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
        .slice(0, 10);
    } catch {
      return { matches: [] };
    }
    const matches: Array<{ name: string; path: string }> = [];
    for (const name of names) {
      const full = path.join(base, name);
      try {
        const stat = await fs.stat(full);
        if (stat.isDirectory()) matches.push({ name, path: full });
      } catch {
        /* skip unreadable entries */
      }
    }
    return { matches };
  });

  app.post("/api/projects", async (request, reply) => {
    const input = createProjectSchema.parse(request.body);
    const directory = await canonicalDirectory(input.path);
    const existing = repo.findProjectByPath(directory);
    if (existing) throw new HttpError(409, `Project already exists: ${existing.name}`);
    const name = (input.name?.trim() || path.basename(directory) || directory).slice(0, 80);
    const project = repo.createProject({
      name,
      path: directory,
      color: input.color ?? colorFor(directory),
    });
    reply.status(201);
    return { project };
  });

  app.patch<{ Params: { id: string } }>("/api/projects/:id", async (request) => {
    const input = updateProjectSchema.parse(request.body);
    const project = repo.updateProject(request.params.id, input);
    if (!project) throw new HttpError(404, "Project not found");
    return { project };
  });

  app.delete<{ Params: { id: string } }>("/api/projects/:id", async (request) => {
    const deleted = repo.deleteProject(request.params.id);
    if (!deleted) throw new HttpError(404, "Project not found");
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/open-editor", async (request) => {
    if (!config.allowProcessLaunch) throw new HttpError(403, "Process launching is disabled");
    const project = repo.getProject(request.params.id);
    if (!project) throw new HttpError(404, "Project not found");
    const editor = process.env.I1LITECODE_EDITOR || "code";
    try {
      const child = spawn(editor, [project.path], { detached: true, stdio: "ignore" });
      child.on("error", () => undefined);
      child.unref();
    } catch (error) {
      throw new HttpError(500, `Could not launch ${editor}: ${errorMessage(error)}`);
    }
    return { ok: true, editor, path: project.path };
  });

  /* -------------------------- project scripts ------------------------- */

  app.get<{ Params: { id: string } }>("/api/projects/:id/scripts", async (request) => {
    const project = repo.getProject(request.params.id);
    if (!project) throw new HttpError(404, "Project not found");
    return { scripts: repo.listScripts(project.id) };
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/scripts", async (request, reply) => {
    const project = repo.getProject(request.params.id);
    if (!project) throw new HttpError(404, "Project not found");
    const input = z
      .object({ name: z.string().trim().min(1).max(60), command: z.string().trim().min(1).max(1000) })
      .parse(request.body);
    const script = repo.addScript(project.id, input.name, input.command);
    reply.status(201);
    return { script };
  });

  app.delete<{ Params: { id: string; scriptId: string } }>(
    "/api/projects/:id/scripts/:scriptId",
    async (request) => {
      const deleted = repo.deleteScript(request.params.id, request.params.scriptId);
      if (!deleted) throw new HttpError(404, "Script not found");
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string; scriptId: string } }>(
    "/api/projects/:id/scripts/:scriptId/run",
    async (request) => {
      if (!config.allowProcessLaunch) throw new HttpError(403, "Process launching is disabled");
      const project = repo.getProject(request.params.id);
      if (!project) throw new HttpError(404, "Project not found");
      const script = repo.listScripts(project.id).find((item) => item.id === request.params.scriptId);
      if (!script) throw new HttpError(404, "Script not found");

      return await new Promise<{ exitCode: number | null; output: string; timedOut: boolean }>((resolve) => {
        const child = spawn("bash", ["-lc", script.command], {
          cwd: project.path,
          env: { ...process.env, TERM: "dumb" },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "";
        let timedOut = false;
        const append = (chunk: Buffer) => {
          if (output.length > 120_000) return;
          output += chunk.toString("utf8");
        };
        child.stdout.on("data", append);
        child.stderr.on("data", append);
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
        }, 120_000);
        child.on("error", (error) => {
          clearTimeout(timer);
          output += `\n${errorMessage(error)}`;
          resolve({ exitCode: null, output: output.trim(), timedOut });
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve({ exitCode: code, output: output.trim(), timedOut });
        });
      });
    },
  );

  /* ------------------------------- VCS -------------------------------- */

  app.get<{ Params: { id: string } }>("/api/projects/:id/vcs", async (request) => {
    const project = repo.getProject(request.params.id);
    if (!project) throw new HttpError(404, "Project not found");

    const [repoCheck, infoResult, statusResult, branchesResult] = await Promise.allSettled([
      isGitRepository(project.path),
      gateway.vcsInfo(project.path),
      gateway.vcsStatus(project.path),
      gateway.vcsBranches(project.path),
    ]);

    const localRepo = repoCheck.status === "fulfilled" && repoCheck.value;
    const rawInfo =
      infoResult.status === "fulfilled"
        ? ((infoResult.value as unknown as { data?: Record<string, unknown> })?.data ?? null)
        : null;
    const rawBranch = (rawInfo?.branch ?? null) as { current?: string; default?: string } | null;
    const providerReported =
      rawInfo?.provider === "git" || Boolean(rawBranch?.current) || Boolean(rawBranch?.default);

    // OpenCode returns `{ branch: {} }` for folders that are not under version control.
    // Treat that (and the local git probe) as the source of truth for repo availability.
    const available = Boolean(localRepo || providerReported);
    if (!available) {
      return { info: null, status: [], branches: [], available: false };
    }

    let info: { provider?: string; branch: { current?: string; default?: string } } = {
      ...(rawInfo ?? {}),
      branch: { ...(rawBranch ?? {}) },
    };
    if (!info.provider && localRepo) info = { ...info, provider: "git" };

    // Prefer the local branch probe: OpenCode's VCS state can lag briefly behind
    // branch switches performed through the UI.
    if (localRepo) {
      const head = await runGit(project.path, ["rev-parse", "--abbrev-ref", "HEAD"], true);
      const branch = head.code === 0 ? head.stdout.trim() : "";
      if (branch) {
        info = { ...info, branch: { ...info.branch, current: branch === "HEAD" ? "HEAD (detached)" : branch } };
      }
    }

    let branches =
      branchesResult.status === "fulfilled" ? ((branchesResult.value as string[]) ?? []) : [];
    if (localRepo) branches = await listGitBranches(project.path);

    const status =
      statusResult.status === "fulfilled" ? ((statusResult.value as Array<Record<string, unknown>>) ?? []) : [];
    return { info, status, branches, available: true };
  });

  app.get<{ Params: { id: string }; Querystring: { mode?: string } }>(
    "/api/projects/:id/vcs/diff",
    async (request) => {
      const project = repo.getProject(request.params.id);
      if (!project) throw new HttpError(404, "Project not found");
      if (!(await isGitRepository(project.path))) return { diffs: [] };
      const mode = request.query.mode === "branch" || request.query.mode === "committed" ? request.query.mode : "working";
      try {
        const diffs = await gateway.vcsDiff(project.path, mode);
        return { diffs };
      } catch (error) {
        // Modes like "branch" / "committed" need at least one commit or base ref.
        if (mode !== "working") return { diffs: [] };
        throw error;
      }
    },
  );

  app.post<{ Params: { id: string } }>("/api/projects/:id/vcs/init", async (request) => {
    const project = repo.getProject(request.params.id);
    if (!project) throw new HttpError(404, "Project not found");
    if (await isGitRepository(project.path)) return { ok: true };
    try {
      await gateway.vcsInit(project.path);
    } catch (error) {
      // Fall back to a plain `git init` when OpenCode's provider cannot initialize this folder.
      request.log.warn({ err: error, projectId: project.id }, "OpenCode VCS init failed; falling back to git init");
      await runGit(project.path, ["init"]);
    }
    return { ok: true };
  });

  const commitSchema = z.object({
    message: z.string().trim().min(1).max(500),
    all: z.boolean().optional(),
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/vcs/commit", async (request) => {
    const project = repo.getProject(request.params.id);
    if (!project) throw new HttpError(404, "Project not found");
    const input = commitSchema.parse(request.body ?? {});
    if (!(await isGitRepository(project.path))) throw new HttpError(400, "Not a Git repository");

    if (input.all !== false) await runGit(project.path, ["add", "-A"]);
    const staged = await runGit(project.path, ["diff", "--cached", "--quiet"], true);
    if (staged.code === 0) {
      throw new HttpError(400, "Nothing to commit — stage or modify some files first.");
    }
    const identity = await gitIdentityArgs(project.path);
    await runGit(project.path, [...identity, "commit", "-m", input.message]);
    const head = await runGit(project.path, ["rev-parse", "--short", "HEAD"], true);
    return { ok: true, commit: head.code === 0 ? head.stdout.trim() || null : null };
  });

  const branchSchema = z.object({ name: z.string().trim().min(1).max(200) });

  app.post<{ Params: { id: string } }>("/api/projects/:id/vcs/branch", async (request) => {
    const project = repo.getProject(request.params.id);
    if (!project) throw new HttpError(404, "Project not found");
    const name = validateBranchName(branchSchema.parse(request.body ?? {}).name);
    if (!(await isGitRepository(project.path))) throw new HttpError(400, "Not a Git repository");

    const valid = await runGit(project.path, ["check-ref-format", "--branch", name], true);
    if (valid.code !== 0 || valid.stdout.trim() !== name) {
      throw new HttpError(400, valid.stderr || `Invalid branch name: ${name}`);
    }
    const existing = await runGit(project.path, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`], true);
    if (existing.code === 0) throw new HttpError(409, `Branch “${name}” already exists`);

    let created = await runGit(project.path, ["switch", "-c", name], true);
    if (created.code !== 0) {
      created = await runGit(project.path, ["checkout", "-b", name], true);
    }
    if (created.code !== 0) throw new HttpError(400, created.stderr || "Could not create branch");
    return { ok: true, branch: name };
  });

  const checkoutSchema = z.object({ branch: z.string().trim().min(1).max(200) });

  app.post<{ Params: { id: string } }>("/api/projects/:id/vcs/checkout", async (request) => {
    const project = repo.getProject(request.params.id);
    if (!project) throw new HttpError(404, "Project not found");
    const branch = validateBranchName(checkoutSchema.parse(request.body ?? {}).branch);
    if (!(await isGitRepository(project.path))) throw new HttpError(400, "Not a Git repository");

    const existing = await runGit(project.path, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], true);
    if (existing.code !== 0) throw new HttpError(404, `Branch “${branch}” was not found`);
    const head = await runGit(project.path, ["rev-parse", "--abbrev-ref", "HEAD"], true);
    if (head.code === 0 && head.stdout.trim() === branch) return { ok: true, branch };

    const switched = await runGit(project.path, ["switch", branch], true);
    if (switched.code !== 0) {
      throw new HttpError(400, switched.stderr || `Could not switch to ${branch}`);
    }
    return { ok: true, branch };
  });
}
