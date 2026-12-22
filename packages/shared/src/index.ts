import { z } from "zod";

/* ------------------------------------------------------------------ */
/* Core domain types                                                   */
/* ------------------------------------------------------------------ */

export type ThreadStatus = "idle" | "working" | "error" | "interrupted" | "missing";
export type AccessMode = "full" | "ask";
export type RightPanelTab = "changes" | "git" | "terminal" | "browser";

export interface ModelRef {
  id: string;
  providerID: string;
  variant?: string;
}

export interface AppSettings {
  theme: "dark";
  defaultModel: ModelRef | null;
  defaultAgent: string;
  defaultAccessMode: AccessMode;
  lastProjectId: string | null;
  lastThreadId: string | null;
}

export interface ProjectDTO {
  id: string;
  name: string;
  path: string;
  icon: string | null;
  color: string | null;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number | null;
  threadCount: number;
  lastActivityAt: number | null;
}

export interface ThreadDTO {
  id: string;
  projectId: string | null;
  sessionId: string | null;
  title: string;
  model: ModelRef | null;
  agent: string;
  accessMode: AccessMode;
  status: ThreadStatus;
  draft: string;
  lastMessageAt: number | null;
  createdAt: number;
  updatedAt: number;
  pinnedAt: number | null;
  archivedAt: number | null;
  cost: number | null;
}

/* ------------------------------------------------------------------ */
/* Normalized OpenCode catalog types                                   */
/* ------------------------------------------------------------------ */

export interface ModelDTO {
  key: string;
  id: string;
  modelID: string;
  providerID: string;
  providerName: string;
  name: string;
  variants: string[];
  status: string;
  enabled: boolean;
  contextLimit: number | null;
  inputCost: number | null;
  outputCost: number | null;
  reasoning: boolean;
  tools: boolean;
}

export interface AgentDTO {
  id: string;
  name: string;
  description: string | null;
  mode: string;
  hidden: boolean;
  color: string | null;
}

export interface CommandDTO {
  name: string;
  description: string | null;
}

export interface SkillDTO {
  name: string;
  description: string | null;
}

export interface CatalogDTO {
  models: ModelDTO[];
  defaultModelKey: string | null;
  agents: AgentDTO[];
  commands: CommandDTO[];
  skills: SkillDTO[];
}

export interface OpenCodeStatus {
  state: "connected" | "connecting" | "disconnected";
  version: string | null;
  url: string | null;
  error: string | null;
  updatedAt: number;
}

export interface BootstrapDTO {
  projects: ProjectDTO[];
  threads: ThreadDTO[];
  settings: AppSettings;
  opencode: OpenCodeStatus;
  user: { name: string };
}

/* ------------------------------------------------------------------ */
/* OpenCode raw-ish message and event shapes                           */
/* ------------------------------------------------------------------ */

export interface SessionMessage {
  id: string;
  type: string;
  time?: { created?: number; completed?: number; ran?: number; streamed?: number };
  text?: string;
  content?: AssistantContent[];
  agent?: string;
  model?: ModelRef;
  error?: { message?: string; type?: string; status?: number; response?: { body?: string } };
  cost?: number;
  tokens?: TokenUsage;
  finish?: string;
  outcome?: string;
  [key: string]: unknown;
}

export type AssistantContent =
  | { type: "text"; text: string; state?: unknown }
  | { type: "reasoning"; text: string; time?: { created?: number; completed?: number } }
  | {
      type: "tool";
      id: string;
      name: string;
      executed?: boolean;
      state: ToolState;
      time?: { created?: number; ran?: number; completed?: number };
    };

export type ToolState =
  | { status: "streaming"; input: string }
  | { status: "running"; input: Record<string, unknown>; metadata?: Record<string, unknown> }
  | {
      status: "completed";
      input: Record<string, unknown>;
      content: Array<{ type?: string; text?: string; [key: string]: unknown }>;
      metadata?: Record<string, unknown>;
    }
  | {
      status: "error";
      input: Record<string, unknown>;
      error: { message?: string; type?: string };
      content?: Array<{ type?: string; text?: string; [key: string]: unknown }>;
    };

export interface TokenUsage {
  input?: number;
  output?: number;
  reasoning?: number;
  cache?: { read?: number; write?: number };
}

export interface PermissionRequest {
  id: string;
  sessionID: string;
  action: string;
  resources: string[];
  save?: string[];
  metadata?: Record<string, unknown>;
  source?: unknown;
  message?: string;
}

export interface FormField {
  name?: string;
  key?: string;
  label?: string;
  type?: string;
  description?: string;
  required?: boolean;
  options?: Array<{ value?: string; label?: string; description?: string } | string>;
  default?: unknown;
  [key: string]: unknown;
}

export interface FormInfo {
  id: string;
  sessionID: string;
  title: string;
  fields: FormField[];
  metadata?: unknown;
}

export interface StreamEvent {
  seq: number;
  type: string;
  data: Record<string, unknown>;
  sessionId: string | null;
  at: number;
}

/* ------------------------------------------------------------------ */
/* Helpers shared by server and web                                    */
/* ------------------------------------------------------------------ */

export function modelKey(ref: Pick<ModelRef, "providerID" | "id"> | null | undefined): string {
  if (!ref) return "";
  return `${ref.providerID}/${ref.id}`;
}

export function modelLabel(ref: ModelRef | null | undefined, models: ModelDTO[] = []): string {
  if (!ref) return "Select model";
  const found = models.find((m) => m.providerID === ref.providerID && m.id === ref.id);
  return found ? found.name : `${ref.providerID}/${ref.id}`;
}

export function extractSessionId(event: { data?: Record<string, unknown>; durable?: { aggregateID?: string } }): string | null {
  const data = event.data ?? {};
  const candidates = [
    data.sessionID,
    (data as { info?: { sessionID?: string; id?: string } }).info?.sessionID,
    (data as { part?: { sessionID?: string } }).part?.sessionID,
    (data as { message?: { sessionID?: string } }).message?.sessionID,
    (data as { form?: { sessionID?: string } }).form?.sessionID,
    event.durable?.aggregateID,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.startsWith("ses")) return candidate;
  }
  return null;
}

export function statusFromOutcome(outcome: unknown): ThreadStatus {
  if (outcome === "failed") return "error";
  if (outcome === "interrupted") return "interrupted";
  return "idle";
}

/* ------------------------------------------------------------------ */
/* API input schemas                                                   */
/* ------------------------------------------------------------------ */

const modelRefSchema = z.object({
  id: z.string().min(1),
  providerID: z.string().min(1),
  variant: z.string().min(1).optional(),
});

export const createProjectSchema = z.object({
  path: z.string().min(1),
  name: z.string().min(1).max(80).optional(),
  color: z.string().max(20).optional(),
});

export const updateProjectSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  icon: z.string().max(40).nullable().optional(),
  color: z.string().max(20).nullable().optional(),
});

export const createThreadSchema = z.object({
  projectId: z.string().nullable().optional(),
  title: z.string().min(1).max(200).optional(),
  model: modelRefSchema.nullable().optional(),
  agent: z.string().min(1).optional(),
  accessMode: z.enum(["full", "ask"]).optional(),
});

export const updateThreadSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  draft: z.string().max(100_000).optional(),
  model: modelRefSchema.nullable().optional(),
  agent: z.string().min(1).optional(),
  accessMode: z.enum(["full", "ask"]).optional(),
  pinnedAt: z.number().nullable().optional(),
  archivedAt: z.number().nullable().optional(),
  projectId: z.string().nullable().optional(),
});

export const promptSchema = z.object({
  text: z.string().min(1).max(200_000),
  delivery: z.enum(["steer", "queue"]).optional(),
  files: z
    .array(
      z.object({
        uri: z.string().min(1),
        name: z.string().optional(),
        description: z.string().optional(),
      }),
    )
    .optional(),
  skills: z.array(z.object({ id: z.string().min(1), name: z.string().optional() })).optional(),
});

export const editMessageSchema = z.object({
  text: z.string().min(1).max(200_000),
});

export const commandSchema = z.object({
  name: z.string().min(1),
  text: z.string().max(200_000).default(""),
  delivery: z.enum(["steer", "queue"]).optional(),
});

export const switchModelSchema = z.object({ model: modelRefSchema });
export const switchAgentSchema = z.object({ agent: z.string().min(1) });

export const permissionReplySchema = z.object({
  decision: z.enum(["once", "always", "reject"]),
  message: z.string().max(2000).nullable().optional(),
});

export const formReplySchema = z.object({
  answer: z.record(z.string(), z.unknown()),
});

export const revertStageSchema = z.object({
  messageID: z.string().min(1),
  files: z.boolean().optional(),
});

export const forkSchema = z.object({
  before: z.string().nullable().optional(),
});

export const settingsPatchSchema = z.object({
  defaultModel: modelRefSchema.nullable().optional(),
  defaultAgent: z.string().min(1).optional(),
  defaultAccessMode: z.enum(["full", "ask"]).optional(),
  lastProjectId: z.string().nullable().optional(),
  lastThreadId: z.string().nullable().optional(),
  theme: z.literal("dark").optional(),
});

export const fsBrowseQuerySchema = z.object({
  path: z.string().optional(),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type CreateThreadInput = z.infer<typeof createThreadSchema>;
export type UpdateThreadInput = z.infer<typeof updateThreadSchema>;
export type PromptInput = z.infer<typeof promptSchema>;
export type EditMessageInput = z.infer<typeof editMessageSchema>;
export type CommandInput = z.infer<typeof commandSchema>;
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;
