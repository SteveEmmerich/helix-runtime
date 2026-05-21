import { afterEach, describe, expect, mock, test } from "bun:test";
import { registerModel, resetModelStoreForTests } from "../src/store/models";
import { mkdir, rm, tempHome } from "./support";
import { openAiToolStream, ollamaToolStream } from "./support/tool-mocks";

mock.module("node-llama-cpp", () => ({
  getLlama: async () => ({
    loadModel: async () => ({
      createContext: async () => ({
        getSequence: () => ({
          model: { detokenize: (tokens: number[]) => tokens.map((token) => ({ 1: "local", 2: " model" })[token] ?? "").join("") },
        }),
        model: { detokenize: (tokens: number[]) => tokens.map((token) => ({ 1: "local", 2: " model" })[token] ?? "").join("") },
      }),
    }),
  }),
  LlamaChatSession: function LlamaChatSession() {
    return {
      prompt: async (_prompt: string, options: { onTextChunk?: (chunk: string) => void }) => {
        for (const token of ["local", " model"]) {
          options.onTextChunk?.(token);
        }
      },
    };
  },
}));

describe("inference router", () => {
  const home = tempHome("router");
  const originalFetch = globalThis.fetch;

  afterEach(async () => {
    resetModelStoreForTests();
    delete process.env.HELIX_HOME;
    delete process.env.HELIX_CLOUD_BASE_URL;
    delete process.env.HELIX_CLOUD_API_KEY;
    delete process.env.HELIX_CLOUD_MODELS;
    delete process.env.HELIX_OLLAMA_REMOTE_BASE_URL;
    delete process.env.OLLAMA_API_KEY;
    delete process.env.HELIX_OLLAMA_FALLBACK;
    globalThis.fetch = originalFetch;
    await rm(home);
  });

  test("local model present uses local engine path", async () => {
    process.env.HELIX_HOME = home;
    await mkdir(`${home}/models/ollama/llama3.2/3b`);
    await Bun.write(`${home}/models/ollama/llama3.2/3b/model.gguf`, "fake");
    registerModel({
      id: "llama3.2:3b",
      name: "llama3.2",
      tag: "3b",
      path: `${home}/models/ollama/llama3.2/3b/model.gguf`,
      size: 1,
      registry: "ollama",
      pulledAt: "2026-04-27T00:00:00.000Z",
      backend: "cpu",
    });

    const { startCompletion } = await import("../src/inference/router");
    const result = await startCompletion({
      model: "llama3.2:3b",
      messages: [{ role: "user", content: "hi" }],
      routeMode: "auto",
    });

    expect(result.ok).toBe(true);
    const tokens = result.ok ? await collect(result.value.stream) : [];
    expect(tokens).toEqual(["local", " model"]);
  });

  test("cloud-suffixed model uses Helix cloud and strips suffix upstream", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://cloud.helix.test/v1/chat/completions");
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe("kimi-k2.5");
      expect(init?.headers).toMatchObject({ Authorization: "Bearer secret" });
      return new Response(
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
          'data: {"choices":[{"delta":{"content":" cloud"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    }) as unknown as typeof fetch;

    const { startCompletion } = await import("../src/inference/router");
    const result = await startCompletion({
      model: "kimi-k2.5:cloud",
      messages: [{ role: "user", content: "hi" }],
      routeMode: "auto",
    });

    expect(result.ok).toBe(true);
    const tokens = result.ok ? await collect(result.value.stream) : [];
    expect(tokens).toEqual(["Hello", " cloud"]);
  });

  test("Helix cloud failure falls back to Ollama remote when enabled", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    process.env.HELIX_OLLAMA_FALLBACK = "true";
    process.env.HELIX_OLLAMA_REMOTE_BASE_URL = "https://ollama.test";
    process.env.OLLAMA_API_KEY = "ollama-secret";

    let calls = 0;
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) {
        return new Response("upstream failed", { status: 502 });
      }
      expect(String(input)).toBe("https://ollama.test/api/chat");
      expect(init?.headers).toMatchObject({ Authorization: "Bearer ollama-secret" });
      return new Response(
        `${JSON.stringify({ message: { content: "Hello" }, done: false })}\n${JSON.stringify({ message: { content: " fallback" }, done: false })}\n${JSON.stringify({ done: true })}\n`,
        { headers: { "content-type": "application/x-ndjson" } },
      );
    }) as unknown as typeof fetch;

    const { startCompletion } = await import("../src/inference/router");
    const result = await startCompletion({
      model: "kimi-k2.5:cloud",
      messages: [{ role: "user", content: "hi" }],
      routeMode: "auto",
    });

    expect(result.ok).toBe(true);
    const tokens = result.ok ? await collect(result.value.stream) : [];
    expect(tokens).toEqual(["Hello", " fallback"]);
  });

  test("Helix cloud failure surfaces error when fallback is disabled", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    globalThis.fetch = mock(async () => new Response("upstream failed", { status: 502 })) as unknown as typeof fetch;

    const { startCompletion } = await import("../src/inference/router");
    const result = await startCompletion({
      model: "kimi-k2.5:cloud",
      messages: [{ role: "user", content: "hi" }],
      routeMode: "auto",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain("upstream failed");
    }
  });

  test("unknown cloud model returns provider-not-found style error", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "qwen3-coder:480b";

    const { startCompletion } = await import("../src/inference/router");
    const result = await startCompletion({
      model: "kimi-k2.5:cloud",
      messages: [{ role: "user", content: "hi" }],
      routeMode: "auto",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain("not available via Helix cloud");
    }
  });

  test("cloud model preserves tool-capable request handling", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    globalThis.fetch = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.tools[0].function.name).toBe("get_weather");
      expect(body.tool_choice).toBe("auto");
      return new Response(openAiToolStream(), { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;

    const { startStructuredCompletion } = await import("../src/inference/router");
    const result = await startStructuredCompletion({
      model: "kimi-k2.5:cloud",
      messages: [{ role: "user", content: "weather?" }],
      routeMode: "auto",
      tools: [
        {
          type: "function",
          function: {
            name: "get_weather",
            parameters: { type: "object", properties: { city: { type: "string" } } },
          },
        },
      ],
      toolChoice: "auto",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const chunks = await collectChunks(result.value.stream);
    expect(chunks).toEqual([
      {
        type: "tool_call",
        toolCall: {
          id: "call_1",
          type: "function",
          function: { name: "get_weather", arguments: '{"city":"Paris"}' },
        },
      },
    ]);
  });

  test("ollama remote fallback preserves tool-capable request handling", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    process.env.HELIX_OLLAMA_FALLBACK = "true";
    process.env.HELIX_OLLAMA_REMOTE_BASE_URL = "https://ollama.test";

    let calls = 0;
    globalThis.fetch = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      if (calls === 1) {
        return new Response("upstream failed", { status: 502 });
      }
      const body = JSON.parse(String(init?.body));
      expect(body.tools[0].function.name).toBe("get_weather");
      return new Response(ollamaToolStream(), { headers: { "content-type": "application/x-ndjson" } });
    }) as unknown as typeof fetch;

    const { startStructuredCompletion } = await import("../src/inference/router");
    const result = await startStructuredCompletion({
      model: "kimi-k2.5:cloud",
      messages: [{ role: "user", content: "weather?" }],
      routeMode: "auto",
      tools: [
        {
          type: "function",
          function: {
            name: "get_weather",
            parameters: { type: "object", properties: { city: { type: "string" } } },
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const chunks = await collectChunks(result.value.stream);
    expect(chunks[0]).toMatchObject({
      type: "tool_call",
      toolCall: {
        type: "function",
        function: { name: "get_weather", arguments: '{"city":"Paris"}' },
      },
    });
  });
});

async function collect(stream: AsyncGenerator<string>): Promise<string[]> {
  const chunks: string[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}

async function collectChunks(stream: AsyncGenerator<unknown>): Promise<unknown[]> {
  const chunks: unknown[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks;
}
