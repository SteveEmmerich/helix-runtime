import { afterEach, describe, expect, mock, test } from "bun:test";
import { pull as pullHuggingFace } from "../src/registry/huggingface";
import { getModel, resetModelStoreForTests } from "../src/store/models";
import { exists, readText, rm, tempHome } from "./support";
import type { ModelRef } from "../src/types";

describe("HuggingFace registry", () => {
  const home = tempHome("hf");

  afterEach(async () => {
    resetModelStoreForTests();
    delete process.env.HELIX_HOME;
    globalThis.fetch = originalFetch;
    await rm(home);
  });

  test("downloads, emits progress, saves file, and registers manifest", async () => {
    process.env.HELIX_HOME = home;
    mockHfFetch("1234567890");
    const progress = [];

    for await (const event of pullHuggingFace(ref("model-q4_k_m.gguf"))) {
      progress.push(event);
    }

    const path = `${home}/models/hf/Qwen/Qwen2.5-Coder-7B-Instruct-GGUF/model-q4_k_m.gguf`;
    expect(progress).toContainEqual({ status: "downloading", layer: 1, totalLayers: 1, completed: 10, total: 10, percent: 100 });
    expect(progress.at(-1)).toEqual({ status: "success" });
    expect(await exists(path)).toBe(true);
    expect(await readText(path)).toBe("1234567890");
    expect(getModel("hf/Qwen/Qwen2.5-Coder-7B-Instruct-GGUF:latest").ok).toBe(true);
  });

  test("auto-selects Q4_K_M GGUF from model card response", async () => {
    process.env.HELIX_HOME = home;
    let downloadedUrl = "";
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/models/")) {
        return Response.json({ siblings: [{ rfilename: "bad.gguf" }, { rfilename: "chosen-Q4_K_M.gguf" }] });
      }
      downloadedUrl = url;
      return new Response("abc", { headers: { "content-length": "3" } });
    }) as unknown as typeof fetch;

    for await (const _ of pullHuggingFace(ref())) {
      // consume
    }

    expect(downloadedUrl).toContain("chosen-Q4_K_M.gguf");
  });
});

const originalFetch = globalThis.fetch;

function ref(filename?: string): ModelRef {
  const value: ModelRef = {
    registry: "hf",
    org: "Qwen",
    name: "Qwen2.5-Coder-7B-Instruct-GGUF",
    tag: "latest",
  };
  if (filename) {
    value.filename = filename;
  }
  return value;
}

function mockHfFetch(body: string): void {
  globalThis.fetch = mock(async () => new Response(body, { headers: { "content-length": String(body.length) } })) as unknown as typeof fetch;
}
