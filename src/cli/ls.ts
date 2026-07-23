import { listModels } from "../store/models";
import type { ModelManifest, Result } from "../types";

export function runLs(): number {
  return runLsWithStore(listModels, (line) => console.log(line), Date.now());
}

export function runLsWithStore(readModels: () => Result<ModelManifest[]>, write: (line: string) => void, now: number): number {
  const result = readModels();
  if (!result.ok) {
    console.error(`error: ${result.error.message}`);
    return 1;
  }

  if (result.value.length === 0) {
    write("No models pulled yet.");
    write("Try: ollpaca pull llama3.2:3b");
    write("     ollpaca pull hf://Qwen/Qwen2.5-Coder-7B-Instruct-GGUF");
    return 0;
  }

  write(`${pad("NAME", 25)}${pad("TAG", 9)}${pad("SIZE", 9)}${pad("REGISTRY", 11)}PULLED`);
  write("─────────────────────────────────────────────────────────────");
  for (const model of result.value) {
    write(`${pad(model.name, 25)}${pad(model.tag, 9)}${pad(formatSize(model.size), 9)}${pad(model.registry, 11)}${formatPulled(model.pulledAt, now)}`);
  }
  return 0;
}

function pad(value: string, width: number): string {
  return value.length >= width ? `${value.slice(0, width - 1)} ` : value.padEnd(width, " ");
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function formatPulled(iso: string, now = Date.now()): string {
  const ageMs = Math.max(0, now - new Date(iso).getTime());
  const minutes = Math.floor(ageMs / (60 * 1000));
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  if (hours < 48) {
    return "yesterday";
  }
  return `${Math.floor(hours / 24)} days ago`;
}
