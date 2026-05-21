import { afterEach, describe, expect, mock, test } from "bun:test";
import { registerModel, resetModelStoreForTests } from "../src/store/models";
import { mkdir, rm, tempHome } from "./support";
import { openAiToolStream } from "./support/tool-mocks";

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

describe("OpenAI compatibility API", () => {
  const home = tempHome("openai");

  afterEach(async () => {
    resetModelStoreForTests();
    delete process.env.HELIX_HOME;
    delete process.env.HELIX_CLOUD_BASE_URL;
    delete process.env.HELIX_CLOUD_API_KEY;
    delete process.env.HELIX_CLOUD_MODELS;
    globalThis.fetch = originalFetch;
    await rm(home);
  });

  test("POST /v1/chat/completions with valid payload returns 200", async () => {
    await seedModel(home);
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/v1/chat/completions", { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }] }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.object).toBe("chat.completion");
    expect(body.choices[0].message.content).toBe("Hello world!");
  });

  test("POST missing messages returns 400", async () => {
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/v1/chat/completions", { model: "llama3.2:3b" }));
    expect(res.status).toBe(400);
  });

  test("POST missing model returns 400", async () => {
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/v1/chat/completions", { messages: [{ role: "user", content: "hi" }] }));
    expect(res.status).toBe(400);
  });

  test("stream true returns text/event-stream and OpenAI chunks", async () => {
    await seedModel(home);
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/v1/chat/completions", { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }], stream: true }));

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toContain("text/event-stream");
    const text = await res.text();
    const events = text.trim().split("\n\n");
    const first = JSON.parse(events[0]!.replace("data: ", ""));
    const final = JSON.parse(events.at(-2)!.replace("data: ", ""));

    expect(first.object).toBe("chat.completion.chunk");
    expect(first.choices[0].delta.content).toBe("Hello");
    expect(final.choices[0].finish_reason).toBe("stop");
    expect(final.choices[0].delta).toEqual({});
    expect(events.at(-1)).toBe("data: [DONE]");
  });

  test("GET /v1/models returns OpenAI list shape", async () => {
    await seedModel(home);
    const { createServer } = await import("../src/server");
    const res = await createServer().handle(new Request("http://localhost/v1/models"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.object).toBe("list");
    expect(body.data[0]).toMatchObject({ id: "llama3.2:3b", object: "model", owned_by: "ollama" });
  });

  test("POST cloud-suffixed model routes through Helix cloud", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    globalThis.fetch = mock(async () => {
      return new Response(
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
          'data: {"choices":[{"delta":{"content":" cloud"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    }) as unknown as typeof fetch;

    const { createServer } = await import("../src/server");
    const res = await createServer().handle(jsonRequest("/v1/chat/completions", { model: "kimi-k2.5:cloud", messages: [{ role: "user", content: "hi" }] }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.choices[0].message.content).toBe("Hello cloud");
  });

  test("POST /v1/chat/completions accepts tools and returns tool_calls", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    globalThis.fetch = mock(async () => {
      return new Response(openAiToolStream(), { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;

    const { createServer } = await import("../src/server");
    const res = await createServer().handle(
      jsonRequest("/v1/chat/completions", {
        model: "kimi-k2.5:cloud",
        messages: [{ role: "user", content: "weather?" }],
        tools: [
          {
            type: "function",
            function: {
              name: "get_weather",
              description: "Look up weather",
              parameters: { type: "object", properties: { city: { type: "string" } } },
            },
          },
        ],
        tool_choice: "auto",
      }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.choices[0].finish_reason).toBe("tool_calls");
    expect(body.choices[0].message.tool_calls[0]).toMatchObject({
      id: "call_1",
      type: "function",
      function: {
        name: "get_weather",
        arguments: '{"city":"Paris"}',
      },
    });
  });

  test("POST /v1/chat/completions streaming emits tool call delta chunks", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    globalThis.fetch = mock(async () => {
      return new Response(openAiToolStream(), { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;

    const { createServer } = await import("../src/server");
    const res = await createServer().handle(
      jsonRequest("/v1/chat/completions", {
        model: "kimi-k2.5:cloud",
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
      }),
    );

    const text = await res.text();
    const dataLines = text.split("\n").filter((line) => line.startsWith("data: "));
    const toolChunk = dataLines
      .map((line) => line.replace("data: ", ""))
      .filter((line) => line !== "[DONE]")
      .map((line) => JSON.parse(line))
      .find((chunk) => chunk.choices[0].delta.tool_calls);

    expect(toolChunk.choices[0].delta.tool_calls[0]).toMatchObject({
      id: "call_1",
      type: "function",
      function: {
        name: "get_weather",
        arguments: '{"city":"Paris"}',
      },
    });
  });

  test("POST /v1/chat/completions accepts tool result follow-up messages", async () => {
    process.env.HELIX_CLOUD_BASE_URL = "https://cloud.helix.test";
    process.env.HELIX_CLOUD_API_KEY = "secret";
    process.env.HELIX_CLOUD_MODELS = "kimi-k2.5";
    globalThis.fetch = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages.at(-1)).toMatchObject({
        role: "tool",
        content: '{"temp":"72F"}',
        tool_call_id: "call_1",
      });
      return new Response(
        'data: {"choices":[{"delta":{"content":"It is 72F"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    }) as unknown as typeof fetch;

    const { createServer } = await import("../src/server");
    const res = await createServer().handle(
      jsonRequest("/v1/chat/completions", {
        model: "kimi-k2.5:cloud",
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
      }),
    );

    const body = await res.json();
    expect(body.choices[0].message.content).toBe("It is 72F");
  });
});

async function seedModel(home: string): Promise<void> {
  process.env.HELIX_HOME = home;
  await mkdir(`${home}/models/ollama/llama3.2/3b`);
  await Bun.write(`${home}/models/ollama/llama3.2/3b/model.gguf`, "fake");
  registerModel({
    id: "llama3.2:3b",
    name: "llama3.2",
    tag: "3b",
    path: `${home}/models/ollama/llama3.2/3b/model.gguf`,
    size: 123,
    registry: "ollama",
    pulledAt: "2026-04-21T00:00:00.000Z",
    backend: "cpu",
  });
}

function jsonRequest(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
