import { pull } from "../registry";
import { parseRef } from "../registry";
import { getModel } from "../store/models";
import type { ModelManifest, PullProgress, Result } from "../types";

type Puller = (ref: string) => AsyncGenerator<PullProgress>;
type Writer = (chunk: string) => void;
type ModelGetter = (id: string) => Result<ModelManifest>;

export async function runPull(args: string[]): Promise<number> {
  return runPullWithRegistry(args, pull, (chunk) => process.stdout.write(chunk), getModel);
}

export async function runPullWithRegistry(args: string[], puller: Puller, write: Writer, readModel: ModelGetter = getModel): Promise<number> {
  const force = args.includes("--force");
  const ref = args.find((arg) => arg !== "--force");
  if (!ref) {
    write("error: missing model ref\n");
    writePullUsage(write);
    return 1;
  }

  if (!isCliModelRef(ref)) {
    write(`error: could not parse model ref "${ref}"\n`);
    writePullUsage(write);
    return 1;
  }

  const parsed = parseRef(ref);
  if (!parsed.ok) {
    write(`error: could not parse model ref "${ref}"\n`);
    writePullUsage(write);
    return 1;
  }

  const id = parsed.value.registry === "hf" ? `hf/${parsed.value.org}/${parsed.value.name}:${parsed.value.tag}` : `${parsed.value.name}:${parsed.value.tag}`;
  if (!force && readModel(id).ok) {
    write(`✓ ${ref} already pulled — use ollpaca pull --force to re-pull\n`);
    return 0;
  }

  let failed = false;
  let lastTotal: number | undefined;
  for await (const event of puller(ref)) {
    if (event.status === "success") {
      write(`✓ pulled ${ref}${typeof lastTotal === "number" ? `  (${formatBytes(lastTotal)})` : ""}\n`);
      continue;
    }
    const line = formatProgressLine(event);
    if (event.status.startsWith("error:")) {
      write(`${line}\n`);
    } else if (isProgressEvent(event)) {
      write(`\r${line}`);
      if (event.percent === 100) {
        write("\n");
      }
    } else {
      write(`${line}\n`);
    }
    if (typeof event.total === "number") {
      lastTotal = event.total;
    }
    if (event.status.startsWith("error:")) {
      failed = true;
    }
  }

  return failed ? 1 : 0;
}

export function formatProgressLine(event: PullProgress): string {
  if (typeof event.percent === "number" && typeof event.completed === "number" && typeof event.total === "number") {
    const filled = Math.max(0, Math.min(10, Math.round(event.percent / 10)));
    const bar = `${"█".repeat(filled)}${"░".repeat(10 - filled)}`;
    const layer = typeof event.layer === "number" && typeof event.totalLayers === "number" ? ` ${event.layer}/${event.totalLayers}` : "";
    return `${event.status}${layer} ${bar} ${String(event.percent).padStart(3, " ")}%  ${formatBytes(event.completed)} / ${formatBytes(event.total)}`;
  }
  return event.status.endsWith("...") ? event.status : `${event.status}${event.status.startsWith("error:") ? "" : "..."}`;
}

function isProgressEvent(event: PullProgress): boolean {
  return typeof event.percent === "number" && typeof event.completed === "number" && typeof event.total === "number";
}

function isCliModelRef(ref: string): boolean {
  return ref.startsWith("hf://") || ref.startsWith("ollama://") || ref.startsWith("helix://") || ref.includes(":");
}

function writePullUsage(write: Writer): void {
  write("usage: ollpaca pull hf://org/repo\n");
  write("       ollpaca pull llama3.2:3b\n");
  write("       ollpaca pull helix://agent:tag\n");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(1)} ${units[index]}`;
}
