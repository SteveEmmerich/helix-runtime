import type { ModelRef, PullProgress, Result } from "../types";
import { pull as pullHf } from "./huggingface";
import { pull as pullHelix } from "./helix";
import { pull as pullOllama } from "./ollama";

export function parseRef(ref: string): Result<ModelRef> {
  if (ref.startsWith("hf://")) {
    const body = ref.slice("hf://".length);
    const [path, filename] = body.split(":");
    const parts = (path ?? "").split("/");
    if (parts.length < 2 || !parts[0] || !parts[1]) {
      return { ok: false, error: new Error(`invalid HuggingFace ref: ${ref}`) };
    }
    const value: ModelRef = { registry: "hf", org: parts[0], name: parts.slice(1).join("/"), tag: "latest" };
    if (filename) {
      value.filename = filename;
    }
    return { ok: true, value };
  }

  if (ref.startsWith("ollama://")) {
    return parseOllama(ref.slice("ollama://".length));
  }

  if (ref.startsWith("helix://")) {
    const body = ref.slice("helix://".length);
    const [name, tag = "latest"] = body.split(":");
    if (!name) {
      return { ok: false, error: new Error(`invalid Helix ref: ${ref}`) };
    }
    return { ok: true, value: { registry: "helix", org: "helix", name, tag } };
  }

  return parseOllama(ref);
}

export async function* pull(ref: string): AsyncGenerator<PullProgress> {
  const parsed = parseRef(ref);
  if (!parsed.ok) {
    yield { status: `error: ${parsed.error.message}` };
    return;
  }

  const source = parsed.value.registry;
  const iterator = source === "hf" ? pullHf(parsed.value) : source === "ollama" ? pullOllama(parsed.value) : pullHelix(parsed.value);
  for await (const event of iterator) {
    yield event;
  }
}

function parseOllama(ref: string): Result<ModelRef> {
  const [namePart, tag = "latest"] = ref.split(":");
  if (!namePart) {
    return { ok: false, error: new Error(`invalid Ollama ref: ${ref}`) };
  }
  const parts = namePart.split("/");
  const name = parts.at(-1);
  if (!name) {
    return { ok: false, error: new Error(`invalid Ollama ref: ${ref}`) };
  }
  return { ok: true, value: { registry: "ollama", org: parts.length > 1 ? parts.slice(0, -1).join("/") : "library", name, tag } };
}
