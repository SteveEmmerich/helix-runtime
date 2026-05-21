import { Database } from "bun:sqlite";
import type { ModelManifest, Result } from "../types";
import { dbPath, ensureDir, parentDir } from "./index";

let db: Database | undefined;
let activePath: string | undefined;

export function listModels(): Result<ModelManifest[]> {
  try {
    const rows = database().query("SELECT id, name, tag, path, size, registry, pulledAt, backend FROM models ORDER BY pulledAt DESC").all();
    return { ok: true, value: rows.map(rowToManifest) };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export function getModel(id: string): Result<ModelManifest> {
  try {
    const row = database().query("SELECT id, name, tag, path, size, registry, pulledAt, backend FROM models WHERE id = $1").get(id);
    if (!row) {
      return { ok: false, error: new Error(`model not found: ${id}`) };
    }
    return { ok: true, value: rowToManifest(row) };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export function registerModel(manifest: ModelManifest): Result<void> {
  try {
    database()
      .query(
        "INSERT OR REPLACE INTO models (id, name, tag, path, size, registry, pulledAt, backend) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      )
      .run(manifest.id, manifest.name, manifest.tag, manifest.path, manifest.size, manifest.registry, manifest.pulledAt, manifest.backend);
    return { ok: true, value: undefined };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export function deleteModel(id: string): Result<void> {
  try {
    database().query("DELETE FROM models WHERE id = $1").run(id);
    return { ok: true, value: undefined };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export function resetModelStoreForTests(): void {
  db?.close();
  db = undefined;
  activePath = undefined;
}

export function modelDigest(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  return `sha256:${Math.abs(hash).toString(16).padStart(64, "0")}`;
}

export function parseParameterSize(nameOrTag: string): string {
  const match = nameOrTag.match(/(\d+\.?\d*b)/i);
  return match ? match[1]!.toUpperCase() : "";
}

export function parseQuantization(path: string): string {
  const match = path.match(/(Q\d+_[A-Z_]+)/i);
  return match ? match[1]!.toUpperCase() : "Q4_K_M";
}

export function parseFamily(name: string): string {
  const normalized = name.toLowerCase();
  if (normalized.includes("llama")) return "llama";
  if (normalized.includes("qwen")) return "qwen2";
  if (normalized.includes("mistral")) return "mistral";
  if (normalized.includes("gemma")) return "gemma";
  if (normalized.includes("phi")) return "phi";
  return "llama";
}

function database(): Database {
  const path = dbPath();
  if (db && activePath === path) {
    return db;
  }
  db?.close();
  ensureDir(parentDir(path));
  db = new Database(path);
  activePath = path;
  db.query(
    "CREATE TABLE IF NOT EXISTS models (id TEXT PRIMARY KEY, name TEXT NOT NULL, tag TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, registry TEXT NOT NULL, pulledAt TEXT NOT NULL, backend TEXT NOT NULL)",
  ).run();
  return db;
}

function rowToManifest(row: unknown): ModelManifest {
  const value = row as ModelManifest;
  return {
    id: value.id,
    name: value.name,
    tag: value.tag,
    path: value.path,
    size: Number(value.size),
    registry: value.registry,
    pulledAt: value.pulledAt,
    backend: value.backend,
  };
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
