import { buildApp, type BuildAppOptions } from "./app.js";
import { config } from "./config.js";

const options: BuildAppOptions = {};
const { app, gateway, bridge } = await buildApp(options);

try {
  await app.listen({ port: config.port, host: config.host });
  const status = gateway.getStatus();
  app.log.info(
    { url: `http://${config.host}:${config.port}`, opencode: status.state, opencodeUrl: status.url },
    "i1LiteCode server ready",
  );
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

const shutdown = async () => {
  try {
    await bridge.stop();
    await app.close();
  } finally {
    process.exit(0);
  }
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
