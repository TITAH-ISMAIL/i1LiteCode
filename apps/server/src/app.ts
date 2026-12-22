import fs from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { ZodError } from "zod";
import { config } from "./config.js";
import { openDatabase } from "./db/index.js";
import { Repo } from "./db/repo.js";
import { EventBridge } from "./events/bridge.js";
import { errorMessage, errorStatus, HttpError } from "./http.js";
import { gateway, type OpenCodeGateway } from "./opencode/gateway.js";
import { registerBrowserRoutes } from "./routes/browser.js";
import { registerProjectRoutes } from "./routes/projects.js";
import { registerSystemRoutes } from "./routes/system.js";
import { registerThreadRoutes } from "./routes/threads.js";

export interface BuildAppOptions {
  repo?: Repo;
  gateway?: OpenCodeGateway;
  bridge?: EventBridge;
  logger?: boolean;
  serveStatic?: boolean;
  startBridge?: boolean;
}

export async function buildApp(options: BuildAppOptions = {}) {
  const repo = options.repo ?? new Repo(openDatabase(config.dbPath));
  const oc = options.gateway ?? gateway;
  const bridge = options.bridge ?? new EventBridge(repo, oc);

  const app = Fastify({
    logger: options.logger === false ? false : { level: process.env.LOG_LEVEL ?? "info" },
    bodyLimit: 5 * 1024 * 1024,
  });

  const ctx = { repo, gateway: oc, bridge };

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      const detail = error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; ");
      reply.status(400).send({ error: { message: `Invalid request — ${detail}`, code: "invalid_request" } });
      return;
    }
    const status = errorStatus(error);
    const message = errorMessage(error);
    if (status >= 500) request.log.error({ err: error }, "Request failed");
    else if (error instanceof HttpError) request.log.debug({ err: error }, "Request rejected");
    reply.status(status).send({
      error: { message, code: error instanceof HttpError ? error.code ?? "request_failed" : "request_failed" },
    });
  });

  await registerSystemRoutes(app, ctx);
  await registerProjectRoutes(app, ctx);
  await registerBrowserRoutes(app);
  await registerThreadRoutes(app, ctx);

  const shouldServeStatic = options.serveStatic ?? (config.isProduction || fs.existsSync(path.join(config.webDist, "index.html")));
  if (shouldServeStatic && fs.existsSync(path.join(config.webDist, "index.html"))) {
    await app.register(fastifyStatic, {
      root: config.webDist,
      prefix: "/",
      wildcard: false,
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith("/api/")) {
        reply.status(404).send({ error: { message: "Not found", code: "not_found" } });
        return;
      }
      reply.type("text/html; charset=utf-8").send(fs.createReadStream(path.join(config.webDist, "index.html")));
    });
  } else {
    app.setNotFoundHandler((request, reply) => {
      reply.status(404).send({
        error: {
          message: request.url.startsWith("/api/")
            ? "Not found"
            : "Web build not found. Run `npm run build` or use the Vite dev server on port 5173.",
          code: "not_found",
        },
      });
    });
  }

  if (options.startBridge !== false) {
    bridge.start();
    app.addHook("onClose", async () => {
      await bridge.stop();
    });
  }

  return { app, repo, gateway: oc, bridge };
}
