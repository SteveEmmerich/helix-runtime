import type { ModelRef, PullProgress } from "../types";
import { detectBackend } from "../inference/hardware";
import { modelPath, ensureDir, parentDir } from "../store";
import { registerModel } from "../store/models";

type OllamaManifest = {
  layers?: Array<{ digest: string; size?: number }>;
};

export async function* pull(ref: ModelRef): AsyncGenerator<PullProgress> {
  try {
    const repoName = ref.org ? `${ref.org}/${ref.name}` : ref.name;
    yield { status: "pulling manifest" };
    const manifestResponse = await fetch(`https://registry.ollama.ai/v2/${repoName}/manifests/${ref.tag}`);
    if (!manifestResponse.ok) {
      yield { status: `error: manifest failed (${manifestResponse.status})` };
      return;
    }
    const manifest = (await manifestResponse.json()) as OllamaManifest;
    const destination = modelPath(ref);
    ensureDir(parentDir(destination));
    const chunks: Uint8Array[] = [];
    let completed = 0;
    const total = manifest.layers?.reduce((sum, layer) => sum + (layer.size ?? 0), 0) ?? 0;

    const layers = manifest.layers ?? [];
    for (const [index, layer] of layers.entries()) {
      const response = await fetch(`https://registry.ollama.ai/v2/${repoName}/blobs/${layer.digest}`);
      if (!response.ok) {
        yield { status: `error: layer failed (${response.status})` };
        return;
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      chunks.push(bytes);
      completed += bytes.byteLength;
      yield {
        status: "pulling layer",
        layer: index + 1,
        totalLayers: layers.length,
        completed,
        total: total || completed,
        percent: total ? Math.round((completed / total) * 100) : 100,
      };
    }

    const output = new Uint8Array(completed);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    await Bun.write(destination, output);

    const backend = detectBackend();
    registerModel({
      id: `${ref.name}:${ref.tag}`,
      name: ref.name,
      tag: ref.tag,
      path: destination,
      size: completed,
      registry: "ollama",
      pulledAt: new Date().toISOString(),
      backend: backend.ok ? backend.value : "cpu",
    });
    yield { status: "success" };
  } catch (error) {
    yield { status: `error: ${error instanceof Error ? error.message : String(error)}` };
  }
}
