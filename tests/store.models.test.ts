import { afterEach, describe, expect, test } from "bun:test";
import {
  resetModelStoreForTests,
  registerModel,
  listModels,
  getModel,
  deleteModel,
  modelDigest,
  parseFamily,
  parseParameterSize,
  parseQuantization,
} from "../src/store/models";
import { rm, tempHome } from "./support";
import type { ModelManifest } from "../src/types";

describe("model store", () => {
  const home = tempHome("store");

  afterEach(async () => {
    resetModelStoreForTests();
    delete process.env.HELIX_HOME;
    await rm(home);
  });

  test("registerModel then listModels returns it", () => {
    process.env.HELIX_HOME = home;
    const manifest = modelManifest();

    expect(registerModel(manifest)).toEqual({ ok: true, value: undefined });
    const result = listModels();

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual([manifest]);
    }
  });

  test("getModel by id", () => {
    process.env.HELIX_HOME = home;
    const manifest = modelManifest();
    registerModel(manifest);

    const result = getModel(manifest.id);
    expect(result).toEqual({ ok: true, value: manifest });
  });

  test("deleteModel removes it", () => {
    process.env.HELIX_HOME = home;
    const manifest = modelManifest();
    registerModel(manifest);

    expect(deleteModel(manifest.id)).toEqual({ ok: true, value: undefined });
    const result = getModel(manifest.id);
    expect(result.ok).toBe(false);
  });

  test("getModel on missing id returns ok false", () => {
    process.env.HELIX_HOME = home;
    const result = getModel("missing");
    expect(result.ok).toBe(false);
  });

  test("modelDigest returns consistent sha256-prefixed string", () => {
    const first = modelDigest("llama3.2:3b");
    const second = modelDigest("llama3.2:3b");

    expect(first).toBe(second);
    expect(first).toStartWith("sha256:");
    expect(first.length).toBe(71);
  });

  test("parseParameterSize extracts sizes", () => {
    expect(parseParameterSize("llama3.2:3b")).toBe("3B");
    expect(parseParameterSize("qwen-7b-q4")).toBe("7B");
    expect(parseParameterSize("mixtral-8x7b")).toBe("7B");
    expect(parseParameterSize("latest")).toBe("");
  });

  test("parseQuantization extracts from filenames", () => {
    expect(parseQuantization("/models/model-Q4_K_M.gguf")).toBe("Q4_K_M");
    expect(parseQuantization("/models/model-q5_k_s.gguf")).toBe("Q5_K_S");
    expect(parseQuantization("/models/model.gguf")).toBe("Q4_K_M");
  });

  test("parseFamily returns known families", () => {
    expect(parseFamily("llama3.2")).toBe("llama");
    expect(parseFamily("Qwen2.5-Coder")).toBe("qwen2");
    expect(parseFamily("mistral-small")).toBe("mistral");
    expect(parseFamily("gemma-2")).toBe("gemma");
    expect(parseFamily("phi-4")).toBe("phi");
    expect(parseFamily("unknown")).toBe("llama");
  });
});

function modelManifest(): ModelManifest {
  return {
    id: "hf/Qwen/Qwen2.5:latest",
    name: "Qwen2.5",
    tag: "latest",
    path: "/tmp/model.gguf",
    size: 123,
    registry: "hf",
    pulledAt: "2026-04-21T00:00:00.000Z",
    backend: "cpu",
  };
}
