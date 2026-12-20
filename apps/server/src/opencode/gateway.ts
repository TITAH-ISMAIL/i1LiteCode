import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { OpenCode } from "@opencode/client";
import type { OpenCodeClient } from "@opencode/client";
import type {
  AgentDTO,
  CatalogDTO,
  CommandDTO,
  FormInfo,
  ModelDTO,
  ModelRef,
  OpenCodeStatus,
  PermissionRequest,
  SessionMessage,
  SkillDTO,
} from "@i1litecode/shared";
import { config, serviceConfigPath } from "../config.js";

interface ServiceRegistration {
  hostname?: string;
  port?: number;
  password?: string;
}

interface Endpoint {
  url: string;
  headers: Record<string, string>;
}

export class OpenCodeUnavailableError extends Error {
  constructor(message = "OpenCode server is not available") {
    super(message);
    this.name = "OpenCodeUnavailableError";
  }
}

function basicAuth(password: string): string {
  return `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return "Unknown error";
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class OpenCodeGateway {
  private client: OpenCodeClient | null = null;
  private endpoint: Endpoint | null = null;
  private status: OpenCodeStatus = {
    state: "connecting",
    version: null,
    url: null,
    error: null,
    updatedAt: Date.now(),
  };
  private connecting: Promise<void> | null = null;

  getStatus(): OpenCodeStatus {
    return { ...this.status };
  }

  private setStatus(patch: Partial<OpenCodeStatus>): void {
    this.status = { ...this.status, ...patch, updatedAt: Date.now() };
  }

  private async readRegistration(): Promise<ServiceRegistration | null> {
    try {
      const raw = await fs.readFile(serviceConfigPath(), "utf8");
      const parsed = JSON.parse(raw) as ServiceRegistration;
      if (typeof parsed.port !== "number" || parsed.port <= 0) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private async spawnService(): Promise<void> {
    try {
      const child = spawn(config.opencodeBin, ["serve", "--service"], {
        detached: true,
        stdio: "ignore",
        env: process.env,
      });
      child.unref();
    } catch {
      /* discovery below reports the failure */
    }
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await sleep(500);
      const registration = await this.readRegistration();
      if (registration) return;
    }
  }

  private async resolveEndpoint(): Promise<Endpoint> {
    if (config.opencodeUrl) {
      const headers: Record<string, string> = {};
      if (config.opencodePassword) headers.Authorization = basicAuth(config.opencodePassword);
      return { url: config.opencodeUrl, headers };
    }

    let registration = await this.readRegistration();
    if (!registration) {
      await this.spawnService();
      registration = await this.readRegistration();
    }
    if (!registration) {
      throw new OpenCodeUnavailableError(
        `No OpenCode service registration found at ${serviceConfigPath()} and auto-start did not complete`,
      );
    }

    const host =
      !registration.hostname || registration.hostname === "0.0.0.0" || registration.hostname === "::"
        ? "127.0.0.1"
        : registration.hostname;
    const url = `http://${host}:${registration.port}`;
    const headers: Record<string, string> = {};
    if (registration.password) headers.Authorization = basicAuth(registration.password);
    return { url, headers };
  }

  async connect(force = false): Promise<void> {
    if (this.client && this.status.state === "connected" && !force) return;
    if (this.connecting) return this.connecting;

    this.connecting = (async () => {
      this.setStatus({ state: "connecting", error: null });
      try {
        const endpoint = await this.resolveEndpoint();
        const client = OpenCode.make({ baseUrl: endpoint.url, headers: endpoint.headers });
        const info = await client.server.info();
        this.endpoint = endpoint;
        this.client = client;
        this.setStatus({
          state: "connected",
          version: info?.version ?? null,
          url: endpoint.url,
          error: null,
        });
      } catch (error) {
        this.client = null;
        this.endpoint = null;
        this.setStatus({
          state: "disconnected",
          error: errorMessage(error),
        });
        throw error instanceof OpenCodeUnavailableError
          ? error
          : new OpenCodeUnavailableError(`Could not connect to OpenCode: ${errorMessage(error)}`);
      } finally {
        this.connecting = null;
      }
    })();

    return this.connecting;
  }

  async clientOrThrow(): Promise<OpenCodeClient> {
    if (!this.client || this.status.state !== "connected") {
      await this.connect();
    }
    if (!this.client) throw new OpenCodeUnavailableError();
    return this.client;
  }

  getClient(): OpenCodeClient | null {
    return this.client;
  }

  markDisconnected(reason: string): void {
    this.setStatus({ state: "disconnected", error: reason });
  }

  markConnected(): void {
    this.setStatus({ state: "connected", error: null });
  }

  /** Reconnect after an error and return the fresh client. */
  async reconnect(): Promise<OpenCodeClient> {
    await this.connect(true);
    const client = this.client;
    if (!client) throw new OpenCodeUnavailableError();
    return client;
  }

  /* ------------------------- event stream -------------------------- */

  async *events(): AsyncIterable<Record<string, unknown>> {
    const client = await this.clientOrThrow();
    const stream = client.event.subscribe();
    for await (const event of stream) {
      yield event as unknown as Record<string, unknown>;
    }
  }

  /* --------------------------- sessions ---------------------------- */

  async createSession(input: {
    directory: string;
    title?: string;
    model?: ModelRef | null;
    agent?: string | null;
  }) {
    const client = await this.clientOrThrow();
    const session = await client.session.create({
      title: input.title ?? null,
      agent: input.agent ?? null,
      model: input.model
        ? { id: input.model.id, providerID: input.model.providerID, ...(input.model.variant ? { variant: input.model.variant } : {}) }
        : null,
      location: { directory: input.directory },
    });
    return session;
  }

  async getSession(sessionId: string) {
    const client = await this.clientOrThrow();
    return client.session.get({ sessionID: sessionId });
  }

  async activeSessions(): Promise<Record<string, { type: string }>> {
    const client = await this.clientOrThrow();
    return client.session.active();
  }

  async listMessages(sessionId: string): Promise<SessionMessage[]> {
    const client = await this.clientOrThrow();
    const messages: SessionMessage[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 25; page += 1) {
      const result = await client.message.list({
        sessionID: sessionId,
        limit: 200,
        ...(cursor ? { cursor } : { order: "asc" as const }),
      });
      const data = (result?.data ?? []) as unknown as SessionMessage[];
      messages.push(...data);
      const next = result?.cursor?.next ?? null;
      if (!next) break;
      cursor = next;
    }
    // The API returns ascending order when requested; sort defensively by creation time while
    // preserving the server order for equal timestamps.
    return messages
      .map((message, index) => ({ message, index }))
      .sort((a, b) => {
        const ta = a.message.time?.created ?? 0;
        const tb = b.message.time?.created ?? 0;
        return ta === tb ? a.index - b.index : ta - tb;
      })
      .map((entry) => entry.message);
  }

  async prompt(
    sessionId: string,
    input: {
      text: string;
      delivery?: "steer" | "queue";
      files?: Array<{ uri: string; name?: string; description?: string }>;
      skills?: Array<{ id: string; name?: string }>;
    },
  ) {
    const client = await this.clientOrThrow();
    return client.session.prompt({
      sessionID: sessionId,
      text: input.text,
      delivery: input.delivery,
      files: input.files as never,
      skills: input.skills as never,
    });
  }

  async command(
    sessionId: string,
    input: {
      name: string;
      text: string;
      delivery?: "steer" | "queue";
      files?: Array<{ uri: string; name?: string; description?: string }>;
      skills?: Array<{ id: string; name?: string }>;
    },
  ) {
    const client = await this.clientOrThrow();
    await client.session.command({
      sessionID: sessionId,
      name: input.name,
      text: input.text,
      delivery: input.delivery,
      files: input.files as never,
      skills: input.skills as never,
    });
  }

  async interrupt(sessionId: string) {
    const client = await this.clientOrThrow();
    return client.session.interrupt({ sessionID: sessionId });
  }

  async renameSession(sessionId: string, title: string) {
    const client = await this.clientOrThrow();
    await client.session.update({ sessionID: sessionId, title });
  }

  async deleteSession(sessionId: string) {
    const client = await this.clientOrThrow();
    await client.session.remove({ sessionID: sessionId });
  }

  async switchModel(sessionId: string, model: ModelRef) {
    const client = await this.clientOrThrow();
    await client.session.switchModel({
      sessionID: sessionId,
      model: { id: model.id, providerID: model.providerID, ...(model.variant ? { variant: model.variant } : {}) },
    });
  }

  async switchAgent(sessionId: string, agent: string) {
    const client = await this.clientOrThrow();
    await client.session.switchAgent({ sessionID: sessionId, agent });
  }

  async forkSession(sessionId: string, before?: string | null) {
    const client = await this.clientOrThrow();
    return client.session.fork({ sessionID: sessionId, ...(before ? { before } : {}) });
  }

  async compactSession(sessionId: string) {
    const client = await this.clientOrThrow();
    return client.session.compact({ sessionID: sessionId });
  }

  async stageRevert(sessionId: string, messageID: string, files?: boolean) {
    const client = await this.clientOrThrow();
    return client.session.revert.stage({ sessionID: sessionId, messageID, ...(files !== undefined ? { files } : {}) });
  }

  async clearRevert(sessionId: string) {
    const client = await this.clientOrThrow();
    await client.session.revert.clear({ sessionID: sessionId });
  }

  async commitRevert(sessionId: string) {
    const client = await this.clientOrThrow();
    await client.session.revert.commit({ sessionID: sessionId });
  }

  async sessionDiff(sessionId: string) {
    const client = await this.clientOrThrow();
    return client.session.diff({ sessionID: sessionId });
  }

  /* ---------------------- permissions & forms ---------------------- */

  async listPermissions(sessionId: string): Promise<PermissionRequest[]> {
    const client = await this.clientOrThrow();
    return (await client.permission.list({ sessionID: sessionId })) as unknown as PermissionRequest[];
  }

  async replyPermission(sessionId: string, requestId: string, decision: "once" | "always" | "reject", message?: string | null) {
    const client = await this.clientOrThrow();
    await client.permission.reply({
      sessionID: sessionId,
      requestID: requestId,
      decision,
      ...(message ? { message } : {}),
    });
  }

  async listForms(sessionId: string): Promise<FormInfo[]> {
    const client = await this.clientOrThrow();
    return (await client.session.form.list({ sessionID: sessionId })) as unknown as FormInfo[];
  }

  async replyForm(sessionId: string, formId: string, answer: Record<string, unknown>) {
    const client = await this.clientOrThrow();
    await client.session.form.reply({ sessionID: sessionId, formID: formId, answer: answer as never });
  }

  async cancelForm(sessionId: string, formId: string) {
    const client = await this.clientOrThrow();
    await client.session.form.cancel({ sessionID: sessionId, formID: formId });
  }

  /* ---------------------------- catalog ---------------------------- */

  async catalog(directory?: string): Promise<CatalogDTO> {
    const client = await this.clientOrThrow();
    const location = directory ? { directory } : undefined;

    const [modelsResult, defaultResult, agentsResult, commandsResult, skillsResult, providersResult] =
      await Promise.allSettled([
        client.model.list({ location }),
        client.model.default({ location }),
        client.agent.list({ location }),
        client.command.list({ location }),
        client.skill.list({ location }),
        Promise.resolve(client.provider.list({})),
      ]);

    const providerNames = new Map<string, string>();
    if (providersResult.status === "fulfilled") {
      const raw = providersResult.value as unknown as { data?: Array<{ id: string; name?: string }> } | Array<{ id: string; name?: string }>;
      const list = Array.isArray(raw) ? raw : (raw?.data ?? []);
      for (const provider of list) {
        if (provider?.id && provider.name) providerNames.set(provider.id, provider.name);
      }
    }

    const models: ModelDTO[] = [];
    if (modelsResult.status === "fulfilled") {
      const raw = modelsResult.value as unknown as { data?: any[] };
      for (const model of raw?.data ?? []) {
        if (!model?.id || !model?.providerID) continue;
        const cost = Array.isArray(model.cost) ? model.cost[0] : null;
        models.push({
          key: `${model.providerID}/${model.id}`,
          id: model.id,
          modelID: model.modelID ?? model.id,
          providerID: model.providerID,
          providerName: providerNames.get(model.providerID) ?? model.providerID,
          name: model.name ?? model.id,
          variants: Array.isArray(model.variants) ? model.variants.map((variant: any) => String(variant.id ?? variant)) : [],
          status: model.status ?? "active",
          enabled: model.enabled !== false,
          contextLimit: model.limit?.context ?? null,
          inputCost: cost?.input ?? null,
          outputCost: cost?.output ?? null,
          reasoning: Boolean(model.capabilities?.reasoning || (Array.isArray(model.variants) && model.variants.length > 0)),
          tools: model.capabilities?.tools !== false,
        });
      }
    }
    models.sort((a, b) => {
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
      return `${a.providerName} ${a.name}`.localeCompare(`${b.providerName} ${b.name}`);
    });

    let defaultModelKey: string | null = null;
    if (defaultResult.status === "fulfilled") {
      const raw = defaultResult.value as unknown as { data?: { id?: string; providerID?: string } | null };
      if (raw?.data?.id && raw?.data?.providerID) defaultModelKey = `${raw.data.providerID}/${raw.data.id}`;
    }

    const agents: AgentDTO[] = [];
    if (agentsResult.status === "fulfilled") {
      const raw = agentsResult.value as unknown as { data?: any[] };
      for (const agent of raw?.data ?? []) {
        agents.push({
          id: agent.id,
          name: agent.name ?? agent.id,
          description: agent.description ?? null,
          mode: agent.mode ?? "all",
          hidden: Boolean(agent.hidden),
          color: typeof agent.color === "string" ? agent.color : null,
        });
      }
    }

    const commands: CommandDTO[] = [];
    if (commandsResult.status === "fulfilled") {
      const raw = commandsResult.value as unknown as { data?: any[] };
      for (const command of raw?.data ?? []) {
        commands.push({ name: command.name, description: command.description ?? null });
      }
    }

    const skills: SkillDTO[] = [];
    if (skillsResult.status === "fulfilled") {
      const raw = skillsResult.value as unknown as { data?: any[] };
      for (const skill of raw?.data ?? []) {
        skills.push({ name: skill.name ?? skill.id, description: skill.description ?? null });
      }
    }

    return { models, defaultModelKey, agents, commands, skills };
  }

  async defaultModel(directory?: string): Promise<ModelRef | null> {
    const client = await this.clientOrThrow();
    const raw = (await client.model.default({ location: directory ? { directory } : undefined })) as unknown as {
      data?: { id?: string; providerID?: string } | null;
    };
    if (raw?.data?.id && raw?.data?.providerID) {
      return { id: raw.data.id, providerID: raw.data.providerID };
    }
    return null;
  }

  /* ---------------------- files, VCS, dialogs ---------------------- */

  async findFiles(directory: string | undefined, query: string, limit = 20) {
    const client = await this.clientOrThrow();
    const result = await client.file.find({
      ...(directory ? { location: { directory } } : {}),
      query,
      type: "file",
      limit,
    });
    return (result as unknown as { data?: Array<{ path: string; type: string }> })?.data ?? [];
  }

  async listFiles(directory: string, targetPath?: string) {
    const client = await this.clientOrThrow();
    const result = await client.file.list({
      location: { directory },
      ...(targetPath ? { path: targetPath } : {}),
    });
    return (result as unknown as { data?: Array<{ path: string; type: string }> })?.data ?? [];
  }

  async vcsInfo(directory: string) {
    const client = await this.clientOrThrow();
    return client.vcs.get({ location: { directory } });
  }

  async vcsStatus(directory: string) {
    const client = await this.clientOrThrow();
    const result = await client.vcs.status({ location: { directory } });
    return (result as unknown as { data?: Array<Record<string, unknown>> })?.data ?? [];
  }

  async vcsDiff(directory: string, mode: "working" | "branch" | "committed" = "working", context = 3) {
    const client = await this.clientOrThrow();
    const result = await client.vcs.diff({ location: { directory }, mode, context });
    return (result as unknown as { data?: Array<Record<string, unknown>> })?.data ?? [];
  }

  async vcsBranches(directory: string) {
    const client = await this.clientOrThrow();
    const result = await client.vcs.branch.list({ location: { directory } });
    return (result as unknown as { data?: string[] })?.data ?? [];
  }

  async vcsInit(directory: string) {
    const client = await this.clientOrThrow();
    await client.vcs.init({ location: { directory } });
  }
}

export const gateway = new OpenCodeGateway();
