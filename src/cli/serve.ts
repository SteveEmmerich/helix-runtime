import { start } from "../server";
import { helixDir } from "../store";
import { checkPortStatus, servePortMessages } from "./port";

let crashHandlersInstalled = false;

export async function runServe(): Promise<number> {
  const port = Number(process.env.HELIX_PORT ?? "11434");
  const home = helixDir();
  const writable = await canWrite(home);
  if (!writable.ok) {
    console.error(`error: ${home} is not writable`);
    return 1;
  }
  const status = await checkPortStatus(port);
  if (!status.ok) {
    console.error(`error: ${status.error.message}`);
    return 1;
  }
  if (status.value !== "available") {
    for (const line of servePortMessages(status.value, port)) {
      console.error(line);
    }
    return 1;
  }
  installCrashHandlers();
  start();
  return 0;
}

async function canWrite(dir: string): Promise<{ ok: true } | { ok: false }> {
  const path = `${dir}/.write-test-${crypto.randomUUID()}`;
  try {
    await Bun.write(path, "ok");
    Bun.spawnSync(["rm", "-f", path]);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

function installCrashHandlers(): void {
  if (crashHandlersInstalled) {
    return;
  }
  crashHandlersInstalled = true;

  process.on("unhandledRejection", (reason) => {
    reportCrash(reason);
  });
  process.on("uncaughtException", (error) => {
    reportCrash(error);
  });
}

function reportCrash(error: unknown): void {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(message);
  console.error("✗ Inference engine crashed");
  console.error("This is usually a node-llama-cpp native build issue.");
  console.error("Run: ollpaca doctor");
  console.error("Try: bun run node-llama-cpp download");
  console.error("Then restart: ollpaca serve");
}
