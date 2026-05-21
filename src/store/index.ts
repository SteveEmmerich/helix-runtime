import type { ModelRef } from "../types";

export function helixDir(): string {
  const dir = process.env.HELIX_HOME ?? `${process.env.HOME ?? "."}/.helix`;
  ensureDir(dir);
  return dir;
}

export function modelsDir(): string {
  const dir = `${helixDir()}/models`;
  ensureDir(dir);
  return dir;
}

export function agentsDir(): string {
  const dir = `${helixDir()}/agents`;
  ensureDir(dir);
  return dir;
}

export function dbPath(): string {
  return `${helixDir()}/helix.db`;
}

export function modelPath(ref: ModelRef): string {
  if (ref.registry === "hf") {
    const filename = ref.filename ?? "model.gguf";
    return `${modelsDir()}/hf/${ref.org}/${ref.name}/${filename}`;
  }

  if (ref.registry === "ollama") {
    return `${modelsDir()}/ollama/${ref.name}/${ref.tag}/model.gguf`;
  }

  if (ref.registry === "helix") {
    return `${modelsDir()}/helix/${ref.name}/${ref.tag}/model.gguf`;
  }

  return `${modelsDir()}/local/${ref.name}/${ref.tag}/${ref.filename ?? "model.gguf"}`;
}

export function ensureDir(path: string): void {
  Bun.spawnSync(["mkdir", "-p", path]);
}

export function parentDir(path: string): string {
  const index = path.lastIndexOf("/");
  return index <= 0 ? "." : path.slice(0, index);
}
