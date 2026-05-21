import type { ModelRef, PullProgress } from "../types";
import { detectBackend } from "../inference/hardware";
import { modelPath, ensureDir, parentDir } from "../store";
import { registerModel } from "../store/models";

export async function* pull(ref: ModelRef): AsyncGenerator<PullProgress> {
  try {
    const filename = ref.filename ?? (yield* selectFilename(ref));
    if (!filename) {
      yield { status: "error: no Q4_K_M GGUF found" };
      return;
    }

    const resolved = { ...ref, filename };
    const destination = modelPath(resolved);
    ensureDir(parentDir(destination));
    const url = `https://huggingface.co/${ref.org}/${ref.name}/resolve/main/${filename}`;
    const response = await fetch(url);
    if (!response.ok) {
      yield { status: `error: download failed (${response.status})` };
      return;
    }

    const total = Number(response.headers.get("content-length") ?? "0");
    const bytes = await response.arrayBuffer();
    await Bun.write(destination, bytes);
    if (total > 0) {
      yield { status: "downloading", layer: 1, totalLayers: 1, completed: bytes.byteLength, total, percent: Math.round((bytes.byteLength / total) * 100) };
    }

    const backend = detectBackend();
    registerModel({
      id: `hf/${ref.org}/${ref.name}:${ref.tag}`,
      name: ref.name,
      tag: ref.tag,
      path: destination,
      size: bytes.byteLength,
      registry: "hf",
      pulledAt: new Date().toISOString(),
      backend: backend.ok ? backend.value : "cpu",
    });
    yield { status: "success" };
  } catch (error) {
    yield { status: `error: ${error instanceof Error ? error.message : String(error)}` };
  }
}

async function* selectFilename(ref: ModelRef): AsyncGenerator<PullProgress, string | undefined> {
  yield { status: "pulling manifest" };
  const response = await fetch(`https://huggingface.co/api/models/${ref.org}/${ref.name}`);
  if (!response.ok) {
    return undefined;
  }
  const data = (await response.json()) as { siblings?: Array<{ rfilename?: string }> };
  return data.siblings?.map((sibling) => sibling.rfilename).find((name): name is string => Boolean(name?.toLowerCase().includes("q4_k_m") && name.toLowerCase().endsWith(".gguf")));
}
