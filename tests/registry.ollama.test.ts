import { afterEach, describe, expect, mock, test } from "bun:test";
import { pull as pullOllama } from "../src/registry/ollama";
import { getModel, resetModelStoreForTests } from "../src/store/models";
import { readText, rm, tempHome } from "./support";
import type { ModelRef } from "../src/types";

describe("Ollama registry", () => {
  const home = tempHome("ollama-registry");

  afterEach(async () => {
    resetModelStoreForTests();
    delete process.env.HELIX_HOME;
    globalThis.fetch = originalFetch;
    await rm(home);
  });

  test("downloads layers in order, concatenates, emits progress, and registers", async () => {
    process.env.HELIX_HOME = home;
    mockOllamaFetch();
    const events = [];

    for await (const event of pullOllama(ref())) {
      events.push(event);
    }

    expect(await readText(`${home}/models/ollama/llama3.2/3b/model.gguf`)).toBe("firstsecond");
    expect(events.filter((event) => event.status === "pulling layer")).toEqual([
      { status: "pulling layer", layer: 1, totalLayers: 2, completed: 5, total: 11, percent: 45 },
      { status: "pulling layer", layer: 2, totalLayers: 2, completed: 11, total: 11, percent: 100 },
    ]);
    expect(events.at(-1)).toEqual({ status: "success" });
    expect(getModel("llama3.2:3b").ok).toBe(true);
  });
});

const originalFetch = globalThis.fetch;

function ref(): ModelRef {
  return { registry: "ollama", org: "library", name: "llama3.2", tag: "3b" };
}

function mockOllamaFetch(): void {
  globalThis.fetch = mock(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/manifests/")) {
      return Response.json({ layers: [{ digest: "sha256:first", size: 5 }, { digest: "sha256:second", size: 6 }] });
    }
    if (url.includes("sha256:first")) {
      return new Response("first", { headers: { "content-length": "5" } });
    }
    return new Response("second", { headers: { "content-length": "6" } });
  }) as unknown as typeof fetch;
}
