import { afterEach, describe, expect, mock, test } from "bun:test";
import { registerModel, resetModelStoreForTests } from "../src/store/models";
import { exists, mkdir, rm, tempHome } from "./support";
import { ollamaToolStream } from "./support/tool-mocks";

mock.module("node-llama-cpp", () => ({
  getLlama: async () => ({
    loadModel: async () => ({
      createContext: async () => ({
        getSequence: () => ({
          model: { detokenize: (tokens: number[]) => tokens.map((token) => ({ 1: "Hello", 2: " world", 3: "!" })[token] ?? "").join("") },
        }),
        model: { detokenize: (tokens: number[]) => tokens.map((token) => ({ 1: "Hello", 2: " world", 3: "!" })[token] ?? "").join("") },
      }),
    }),
  }),
  LlamaChatSession: function LlamaChatSession() {
    return {
      prompt: async (_prompt: string, options: { onTextChunk?: (chunk: string) => void }) => {
        for (const token of ["Hello", " world", "!"]) {
          options.onTextChunk?.(token);
        }
      },
    };
  },
}));

const originalFetch = globalThis.fetch;

describe("Ollama compatibility API", () => {
  const home = tempHome("ollama-server");

  afterEach(async () => {
    resetModelStoreForTests();
    delete process.env.HELIX_HOME;
    delete process.env.HELIX_CLOUD_BASE_URL;
    delete process.env.HELIX_CLOUD_API_KEY;
    delete process.env.HELIX_CLOUD_MODELS;
    delete process.env.HELIX_OLLAMA_REMOTE_BASE_URL;
    delete process.env.HELIX_OLLAMA_FALLBACK;
    delete process.env.OLLAMA_API_KEY;
    await rm(home);
    globalThis.fetch = originalFetch;
  });

  test("POST /api/chat returns newline-delimited JSON", async () => {
    await seedModel(home);
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/api/chat", { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }] }));
    const lines = (await res.text()).trim().split("\n").map((line) => JSON.parse(line));

    expect(res.status).toBe(200);
    expect(lines[0]).toMatchObject({ model: "llama3.2:3b", message: { role: "assistant", content: "Hello" }, done: false });
    expect(lines.at(-1)).toMatchObject({ model: "llama3.2:3b", done: true });
  });

  test("GET /api/version returns version", async () => {
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(new Request("http://localhost/api/version"));
    expect(await res.json()).toMatchObject({ version: "0.1.0", name: "ollpaca" });
  });

  test("GET / returns root health", async () => {
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(new Request("http://localhost/"));
    expect(await res.json()).toMatchObject({ status: "ok", name: "ollpaca", version: "0.1.0" });
  });

  test("POST /api/chat has Open WebUI streaming headers", async () => {
    await seedModel(home);
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/api/chat", { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }] }));

    expect(res.headers.get("content-type")).toBe("application/x-ndjson");
    expect(res.headers.get("transfer-encoding")).toBe("chunked");
    expect(res.headers.get("connection")).toBe("keep-alive");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  test("POST /api/chat final chunk has timing fields", async () => {
    await seedModel(home);
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/api/chat", { model: "llama3.2:3b", messages: [{ role: "user", content: "hi there" }] }));
    const lines = (await res.text()).trim().split("\n").map((line) => JSON.parse(line));
    const final = lines.at(-1);

    expect(final).toMatchObject({
      model: "llama3.2:3b",
      message: { role: "assistant", content: "" },
      done: true,
      load_duration: 0,
      prompt_eval_count: 2,
      prompt_eval_duration: 0,
      eval_count: 2,
    });
    expect(typeof final.total_duration).toBe("number");
    expect(typeof final.eval_duration).toBe("number");
  });

  test("GET /api/tags returns correct shape", async () => {
    await seedModel(home);
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(new Request("http://localhost/api/tags"));
    const body = await res.json();

    expect(body.models[0]).toMatchObject({ name: "llama3.2:3b", model: "llama3.2:3b", size: 123 });
    expect(body.models[0].digest).toStartWith("sha256:");
    expect(body.models[0].details).toEqual({
      format: "gguf",
      family: "llama",
      families: ["llama"],
      parameter_size: "3B",
      quantization_level: "Q4_K_M",
    });
  });

  test("GET /api/tags includes configured cloud models", async () => {
    await seedModel(home);
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(new Request("http://localhost/api/tags"));
    const body = await res.json();
    const cloud = body.models.find((model: { name: string }) => model.name === "kimi-k2.5:cloud");

    expect(cloud).toMatchObject({
      name: "kimi-k2.5:cloud",
      model: "kimi-k2.5:cloud",
      details: {
        family: "llama",
        parameter_size: "2.5",
      },
    });
  });

  test("POST /api/show returns model details", async () => {
    await seedModel(home);
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/api/show", { model: "llama3.2:3b" }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      license: "",
      modelfile: "",
      parameters: "",
      template: "",
      details: {
        format: "gguf",
        family: "llama",
        families: ["llama"],
        parameter_size: "3B",
        quantization_level: "Q4_K_M",
      },
    });
  });

  test("POST /api/show returns 404 for unknown model", async () => {
    process.env.HELIX_HOME = home;
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/api/show", { model: "missing:latest" }));
    expect(res.status).toBe(404);
  });

  test("POST /api/show returns cloud model details", async () => {
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/api/show", { model: "kimi-k2.5:cloud" }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.details).toMatchObject({
      family: "llama",
      families: ["llama"],
      parameter_size: "2.5",
      quantization_level: "CLOUD",
    });
  });

  test("POST /api/chat routes cloud-suffixed models through Helix cloud", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://cloud.helix.test/v1/chat/completions");
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe("kimi-k2.5");
      return new Response(
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
          'data: {"choices":[{"delta":{"content":" cloud"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    }) as unknown as typeof fetch;

    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/api/chat", { model: "kimi-k2.5:cloud", messages: [{ role: "user", content: "hi" }] }));
    const lines = (await res.text()).trim().split("\n").map((line) => JSON.parse(line));

    expect(lines[0]).toMatchObject({ model: "kimi-k2.5:cloud", message: { content: "Hello" }, done: false });
    expect(lines.at(-1)).toMatchObject({ done: true });
  });

  test("POST /api/copy returns 200 with empty body", async () => {
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/api/copy", { source: "a", destination: "b" }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  test("POST /api/pull streams progress lines", async () => {
    process.env.HELIX_HOME = home;
    mockOllamaFetch();
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/api/pull", { model: "llama3.2:3b" }));
    const lines = (await res.text()).trim().split("\n").map((line) => JSON.parse(line));

    expect(lines[0].status).toBe("pulling manifest");
    expect(lines.at(-1).status).toBe("success");
  });

  test("DELETE /api/delete removes model from manifest and disk", async () => {
    await seedModel(home);
    await Bun.write(`${home}/models/ollama/llama3.2/3b/model-Q4_K_M.gguf`, "fake");
    const { createServer } = await import("../src/server");

    const res = await createServer().handle(new Request("http://localhost/api/delete", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: "llama3.2:3b" }) }));

    expect(res.status).toBe(200);
    expect(await exists(`${home}/models/ollama/llama3.2/3b/model-Q4_K_M.gguf`)).toBe(false);
  });

  test("POST /api/chat accepts tools and returns tool_calls", async () => {
    process.env.HELIX_OLLAMA_REMOTE_BASE_URL = "https://ollama.test";
    globalThis.fetch = mock(async () => new Response(ollamaToolStream(), { headers: { "content-type": "application/x-ndjson" } })) as unknown as typeof fetch;

    const { createServer } = await import("../src/server");
    const res = await createServer().handle(
      jsonRequest(
        "/api/chat",
        {
          model: "llama3.2:3b",
          messages: [{ role: "user", content: "weather?" }],
          stream: false,
          tools: [
            {
              type: "function",
              function: {
                name: "get_weather",
                parameters: { type: "object", properties: { city: { type: "string" } } },
              },
            },
          ],
        },
        { "x-helix-route": "ollama-remote" },
      ),
    );

    const body = await res.json();
    expect(body.message.tool_calls[0]).toEqual({
      function: { name: "get_weather", arguments: { city: "Paris" } },
    });
  });

  test("POST /api/chat streaming emits tool call chunks", async () => {
    process.env.HELIX_OLLAMA_REMOTE_BASE_URL = "https://ollama.test";
    globalThis.fetch = mock(async () => new Response(ollamaToolStream(), { headers: { "content-type": "application/x-ndjson" } })) as unknown as typeof fetch;

    const { createServer } = await import("../src/server");
    const res = await createServer().handle(
      jsonRequest(
        "/api/chat",
        {
          model: "llama3.2:3b",
          messages: [{ role: "user", content: "weather?" }],
          stream: true,
          tools: [
            {
              type: "function",
              function: {
                name: "get_weather",
                parameters: { type: "object", properties: { city: { type: "string" } } },
              },
            },
          ],
        },
        { "x-helix-route": "ollama-remote" },
      ),
    );

    const lines = (await res.text()).trim().split("\n").map((line) => JSON.parse(line));
    expect(lines[0].message.tool_calls[0]).toEqual({
      function: { name: "get_weather", arguments: { city: "Paris" } },
    });
    expect(lines.at(-1).done).toBe(true);
  });

  test("POST /api/chat accepts tool result follow-up messages", async () => {
    process.env.HELIX_OLLAMA_REMOTE_BASE_URL = "https://ollama.test";
    globalThis.fetch = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages.at(-1)).toMatchObject({
        role: "tool",
        content: '{"temp":"72F"}',
        tool_call_id: "call_1",
      });
      return new Response(
        `${JSON.stringify({ model: "llama3.2:3b", created_at: new Date().toISOString(), message: { role: "assistant", content: "It is 72F" }, done: false })}\n` +
          `${JSON.stringify({ model: "llama3.2:3b", created_at: new Date().toISOString(), message: { role: "assistant", content: "" }, done: true, total_duration: 1, load_duration: 0, prompt_eval_count: 1, prompt_eval_duration: 0, eval_count: 3, eval_duration: 1 })}\n`,
        { headers: { "content-type": "application/x-ndjson" } },
      );
    }) as unknown as typeof fetch;

    const { createServer } = await import("../src/server");
    const res = await createServer().handle(
      jsonRequest(
        "/api/chat",
        {
          model: "llama3.2:3b",
          stream: false,
          messages: [
            {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: { name: "get_weather", arguments: '{"city":"Paris"}' },
                },
              ],
            },
            {
              role: "tool",
              content: '{"temp":"72F"}',
              tool_call_id: "call_1",
            },
          ],
        },
        { "x-helix-route": "ollama-remote" },
      ),
    );

    const body = await res.json();
    expect(body.message.content).toBe("It is 72F");
  });
});

async function seedModel(home: string): Promise<void> {
  process.env.HELIX_HOME = home;
  await mkdir(`${home}/models/ollama/llama3.2/3b`);
  await Bun.write(`${home}/models/ollama/llama3.2/3b/model-Q4_K_M.gguf`, "fake");
  registerModel({
    id: "llama3.2:3b",
    name: "llama3.2",
    tag: "3b",
    path: `${home}/models/ollama/llama3.2/3b/model-Q4_K_M.gguf`,
    size: 123,
    registry: "ollama",
    pulledAt: "2026-04-21T00:00:00.000Z",
    backend: "cpu",
  });
}

function mockOllamaFetch(): void {
  globalThis.fetch = mock(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/manifests/")) {
      return Response.json({ layers: [{ digest: "sha256:a", size: 5 }] });
    }
    return new Response("hello", { headers: { "content-length": "5" } });
  }) as unknown as typeof fetch;
}

function jsonRequest(path: string, body: unknown, extraHeaders?: Record<string, string>): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(extraHeaders ?? {}) },
    body: JSON.stringify(body),
  });
}
