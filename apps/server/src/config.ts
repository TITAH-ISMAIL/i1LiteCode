import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, "../../..");

function envNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  port: envNumber(process.env.PORT, 8787),
  host: process.env.HOST ?? "127.0.0.1",
  dbPath: process.env.I1LITECODE_DB_PATH ?? path.join(repoRoot, "data", "i1litecode.db"),
  webDist: path.resolve(here, "../../web/dist"),
  opencodeUrl: process.env.OPENCODE_URL?.replace(/\/+$/, "") ?? null,
  opencodePassword: process.env.OPENCODE_PASSWORD ?? null,
  opencodeConfigDir:
    process.env.OPENCODE_CONFIG_DIR ??
    path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"), "opencode"),
  opencodeBin: process.env.OPENCODE_BIN ?? "opencode",
  allowProcessLaunch: process.env.I1LITECODE_ALLOW_PROCESS_LAUNCH !== "0",
  isProduction: process.env.NODE_ENV === "production",
  scratchDir:
    process.env.I1LITECODE_SCRATCH_DIR ??
    path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share"), "i1litecode", "scratch"),
};

export function serviceConfigPath(): string {
  return path.join(config.opencodeConfigDir, "service.json");
}
