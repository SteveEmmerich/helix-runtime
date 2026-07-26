import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdir, rm } from "./support";

const loadLlamaModel = mock(async () => ({
  createContext: mock(async () => ({
    getSequence: mock(() => ({})),
  })),
}));
const getLlamaMock = mock(async (_options?: unknown) => ({
  loadModel: loadLlamaModel,
}));

let promptShouldReject = false;
let useTokenIds = false;
let fireBothCallbacks = false;
let emitEmptyChunk = false;
const promptOptionsSeen: unknown[] = [];
const promptMock = mock(async (_prompt: string, options: { onTextChunk?: (chunk: string) => void; onToken?: (tokens: number[]) => void; maxTokens?: number }) => {
  promptOptionsSeen.push(options);
  if (promptShouldReject) {
    throw new Error("boom");
  }
  if (fireBothCallbacks) {
    options.onToken?.([1]);
    options.onTextChunk?.("Hello");
    options.onToken?.([3]);
    options.onTextChunk?.("!");
    return;
  }
  if (emitEmptyChunk) {
    options.onTextChunk?.("Hello");
    options.onTextChunk?.("");
    options.onTextChunk?.("!");
    return;
  }
  if (useTokenIds) {
    options.onToken?.([1]);
    options.onToken?.([2]);
    options.onToken?.([3]);
    return;
  }
  for (const token of ["Hello", " world", "!"]) {
    options.onTextChunk?.(token);
  }
});

const LlamaChatSession = mock(function LlamaChatSession() {
  return { prompt: promptMock };
});

mock.module("node-llama-cpp", () => ({
  getLlama: getLlamaMock,
  LlamaChatSession,
}));

describe("inference engine", () => {
  const home = `${import.meta.dir}/tmp-engine`;
  const modelPath = `${home}/model.gguf`;

  afterEach(async () => {
    await rm(home);
    loadLlamaModel.mockClear();
    getLlamaMock.mockClear();
    promptMock.mockClear();
    LlamaChatSession.mockClear();
    promptOptionsSeen.length = 0;
    promptShouldReject = false;
    useTokenIds = false;
    fireBothCallbacks = false;
    emitEmptyChunk = false;
    const engine = await import("../src/inference/engine");
    engine.clearModelCache();
  });

  test("loadModel returns ok false for nonexistent path", async () => {
    const { loadModel } = await importActualEngine();
    const result = await loadModel(`${home}/missing.gguf`);
    expect(result.ok).toBe(false);
  });

  test("model cache prevents double-loading", async () => {
    await mkdir(home);
    await Bun.write(modelPath, "fake");
    const { loadModel } = await importActualEngine();

    const first = await loadModel(modelPath);
    const second = await loadModel(modelPath);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(loadLlamaModel).toHaveBeenCalledTimes(1);
  });

  test("loadModel disables source-build fallback for metal", async () => {
    await mkdir(home);
    await Bun.write(modelPath, "fake");
    const { loadModel } = await importActualEngine();

    const result = await loadModel(modelPath);

    expect(result.ok).toBe(true);
    expect(getLlamaMock).toHaveBeenCalledWith(
      expect.objectContaining({
        gpu: "metal",
        build: "never",
        skipDownload: true,
        usePrebuiltBinaries: true,
      }),
    );
  });

  test("complete yields chunks in order", async () => {
    const { complete } = await importActualEngine();
    const chunks: string[] = [];

    for await (const chunk of complete(session(), [{ role: "user", content: "hello" }])) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual(["Hello", " world", "!"]);
    expect(promptMock).toHaveBeenCalledWith("hello", expect.objectContaining({ onTextChunk: expect.any(Function) }));
  });

  test("complete yields decoded strings from token id arrays", async () => {
    useTokenIds = true;
    const { complete } = await importActualEngine();
    const chunks: string[] = [];

    for await (const chunk of complete(session(), [{ role: "user", content: "hello" }])) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual(["Hello", " world", "!"]);
    for (const chunk of chunks) {
      expect(typeof chunk).toBe("string");
      expect(Array.isArray(chunk)).toBe(false);
    }
  });

  test("complete does not duplicate tokens when both callbacks fire", async () => {
    fireBothCallbacks = true;
    const { complete } = await importActualEngine();
    const chunks: string[] = [];

    for await (const chunk of complete(session(), [{ role: "user", content: "hello" }])) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual(["Hello", "!"]);
  });

  test("complete skips empty text chunks", async () => {
    emitEmptyChunk = true;
    const { complete } = await importActualEngine();
    const chunks: string[] = [];

    for await (const chunk of complete(session(), [{ role: "user", content: "hello" }])) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual(["Hello", "!"]);
  });

  test("complete returns done after all tokens are yielded", async () => {
    const { complete } = await importActualEngine();
    const generator = complete(session(), [{ role: "user", content: "hello" }]);

    expect(await generator.next()).toEqual({ value: "Hello", done: false });
    expect(await generator.next()).toEqual({ value: " world", done: false });
    expect(await generator.next()).toEqual({ value: "!", done: false });
    expect(await generator.next()).toEqual({ value: undefined, done: true });
  });

  test("complete does not pass maxTokens when omitted", async () => {
    const { complete } = await importActualEngine();
    const chunks: string[] = [];

    for await (const chunk of complete(session(), [{ role: "user", content: "hello" }], {})) {
      chunks.push(chunk);
    }

    expect(chunks).toHaveLength(3);
    expect((promptOptionsSeen[0] as { maxTokens?: number }).maxTokens).toBeUndefined();
  });

  test("non-streaming callers can collect all chunks", async () => {
    const { complete } = await importActualEngine();
    let output = "";

    for await (const chunk of complete(session(), [{ role: "user", content: "hello" }])) {
      output += chunk;
    }

    expect(output).toBe("Hello world!");
  });

  test("complete yields an error when given a loaded model without a real file path", async () => {
    const { complete } = await importActualEngine();
    const chunks: string[] = [];

    for await (const chunk of complete(modelOnlySession("/tmp/missing-model.gguf"), [{ role: "user", content: "hello" }])) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual(['[error: model file not found: /tmp/missing-model.gguf]']);
  });

  test("prompt errors yield an error string instead of throwing", async () => {
    promptShouldReject = true;
    const { complete } = await importActualEngine();
    const chunks: string[] = [];

    for await (const chunk of complete(session(), [{ role: "user", content: "hello" }])) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual(["[inference error: boom]"]);
  });
});

function session() {
  return {
    model: { id: "m", path: "/tmp/model.gguf", backend: "cpu", raw: {} },
    raw: {
      getSequence: mock(() => ({ model: { detokenize: (tokens: number[]) => tokens.map((token) => ({ 1: "Hello", 2: " world", 3: "!" })[token] ?? "").join("") } })),
      model: { detokenize: (tokens: number[]) => tokens.map((token) => ({ 1: "Hello", 2: " world", 3: "!" })[token] ?? "").join("") },
    },
  } as const;
}

function modelOnlySession(path: string) {
  return {
    id: "m",
    path,
    backend: "cpu",
    raw: {},
  } as const;
}

function importActualEngine() {
  return import(new URL(`../src/inference/engine.ts?engine-test=${crypto.randomUUID()}`, import.meta.url).href);
}
