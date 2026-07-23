import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { startE2EServer, type E2EServer } from "./helpers";

describe("Open WebUI e2e", () => {
  let server: E2EServer;

  beforeAll(async () => {
    server = await startE2EServer();
  });

  afterAll(async () => {
    await server.cleanup();
  });

  test("GET / health check", async () => {
    const res = await fetch(`${server.baseUrl}/`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ status: "ok", name: "ollpaca" });
    expect(typeof body.version).toBe("string");
  });

  test("GET /api/version version check", async () => {
    const res = await fetch(`${server.baseUrl}/api/version`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(typeof body.version).toBe("string");
    expect(body.version.length).toBeGreaterThan(0);
  });

  test("GET /api/tags model list", async () => {
    const res = await fetch(`${server.baseUrl}/api/tags`);
    const body = await res.json();
    const model = body.models[0];

    expect(res.status).toBe(200);
    expect(Array.isArray(body.models)).toBe(true);
    expect(model).toContainKeys(["name", "model", "modified_at", "size", "digest", "details"]);
    expect(model.details).toContainKeys(["format", "family", "families", "parameter_size", "quantization_level"]);
    expect(model.digest).toStartWith("sha256:");
    expect(model.size).toBeGreaterThan(0);
  });

  test("POST /api/show model info", async () => {
    const res = await post(`${server.baseUrl}/api/show`, { model: "llama3.2:3b" });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.details).toContainKeys(["format", "family", "families", "parameter_size", "quantization_level"]);
  });

  test("POST /api/show unknown model", async () => {
    const res = await post(`${server.baseUrl}/api/show`, { model: "doesnotexist:latest" });
    expect(res.status).toBe(404);
  });

  test("POST /api/chat non-streaming", async () => {
    const res = await post(`${server.baseUrl}/api/chat`, { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }], stream: false });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.message.role).toBe("assistant");
    expect(body.message.content.length).toBeGreaterThan(0);
    expect(body.done).toBe(true);
  });

  test("POST /api/chat streaming response headers", async () => {
    const res = await post(`${server.baseUrl}/api/chat`, { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }], stream: true });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toContain("application/x-ndjson");
    expect(res.headers.get("connection")).toBe("keep-alive");
  });

  test("POST /api/chat streaming chunk format", async () => {
    const res = await post(`${server.baseUrl}/api/chat`, { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }], stream: true });
    const chunks = await ndjson(res);
    const final = chunks.at(-1)!;

    for (const chunk of chunks.slice(0, -1)) {
      expect(typeof chunk.model).toBe("string");
      expect(Number.isNaN(Date.parse(chunk.created_at))).toBe(false);
      expect(chunk.message.role).toBe("assistant");
      expect(typeof chunk.message.content).toBe("string");
      expect(Array.isArray(chunk.message.content)).toBe(false);
      expect("response" in chunk).toBe(false);
      expect(chunk.done).toBe(false);
    }
    expect(final.done).toBe(true);
    expect(final.total_duration).toBeGreaterThan(0);
    expect(typeof final.eval_count).toBe("number");
    expect(typeof final.prompt_eval_count).toBe("number");
    expect(final.message.content).toBe("");
  });

  test("POST /api/chat streaming token content", async () => {
    const res = await post(`${server.baseUrl}/api/chat`, { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }], stream: true });
    const chunks = await ndjson(res);
    const content = chunks.filter((chunk) => !chunk.done).map((chunk) => chunk.message.content).join("");

    for (const chunk of chunks.filter((item) => !item.done)) {
      expect(Array.isArray(chunk.message.content)).toBe(false);
    }
    expect(content).toBe("Hello from Helix!");
  });

  test("POST /api/generate streaming token content", async () => {
    const res = await post(`${server.baseUrl}/api/generate`, { model: "llama3.2:3b", prompt: "hi", stream: true });
    const chunks = await ndjson(res);
    const content = chunks.filter((chunk) => !chunk.done).map((chunk) => chunk.response ?? chunk.message.content).join("");

    expect(res.status).toBe(200);
    expect(content).toBe("Hello from Helix!");
    expect(chunks.at(-1)!.done).toBe(true);
  });

  test("POST /v1/chat/completions non-streaming", async () => {
    const res = await post(`${server.baseUrl}/v1/chat/completions`, { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }] });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.choices[0].message.role).toBe("assistant");
    expect(body.choices[0].message.content.length).toBeGreaterThan(0);
    expect(body.choices[0].finish_reason).toBe("stop");
    expect(body.usage).toContainKeys(["prompt_tokens", "completion_tokens", "total_tokens"]);
  });

  test("POST /v1/chat/completions streaming SSE", async () => {
    const res = await post(`${server.baseUrl}/v1/chat/completions`, { model: "llama3.2:3b", messages: [{ role: "user", content: "hi" }], stream: true });
    const text = await res.text();
    const lines = text.split("\n").filter((line) => line.startsWith("data: "));
    const data = lines.map((line) => line.slice("data: ".length));
    const jsonChunks = data.filter((line) => line !== "[DONE]").map((line) => JSON.parse(line));

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toContain("text/event-stream");
    for (const chunk of jsonChunks.slice(0, -1)) {
      expect(typeof chunk.choices[0].delta.content).toBe("string");
    }
    expect(jsonChunks.at(-1).choices[0].finish_reason).toBe("stop");
    expect(data.at(-1)).toBe("[DONE]");
  });

  test("POST /v1/chat/completions malformed body", async () => {
    const res = await post(`${server.baseUrl}/v1/chat/completions`, { model: "llama3.2:3b" });
    expect([400, 422]).toContain(res.status);
  });

  test("POST /v1/chat/completions unknown model", async () => {
    const res = await post(`${server.baseUrl}/v1/chat/completions`, { model: "ghost:latest", messages: [{ role: "user", content: "hi" }] });
    expect(res.status).toBe(404);
  });

  test("POST /api/copy returns 200", async () => {
    const res = await post(`${server.baseUrl}/api/copy`, { source: "llama3.2:3b", destination: "my-llama:latest" });
    expect(res.status).toBe(200);
  });

  test("DELETE /api/delete removes model from manifest", async () => {
    const res = await fetch(`${server.baseUrl}/api/delete`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "ollama/llama3.2:3b" }),
    });
    const tags = await fetch(`${server.baseUrl}/api/tags`).then((response) => response.json());

    expect(res.status).toBe(200);
    expect(tags.models).toHaveLength(0);
  });

  test("OPTIONS preflight", async () => {
    const res = await fetch(`${server.baseUrl}/api/chat`, {
      method: "OPTIONS",
      headers: { origin: "http://localhost:3000", "access-control-request-method": "POST", "access-control-request-headers": "Content-Type" },
    });

    expect([200, 204]).toContain(res.status);
    expect(res.headers.has("access-control-allow-origin")).toBe(true);
    expect(res.headers.has("access-control-allow-methods")).toBe(true);
    expect(res.headers.has("access-control-allow-headers")).toBe(true);
  });

  test("GET /api/tags with Origin header", async () => {
    const res = await fetch(`${server.baseUrl}/api/tags`, { headers: { origin: "http://localhost:3000" } });

    expect(res.status).toBe(200);
    expect(["*", "http://localhost:3000"]).toContain(res.headers.get("access-control-allow-origin") ?? "");
  });
});

function post(url: string, body: unknown): Promise<Response> {
  return fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

type OllamaChunk = {
  model: string;
  created_at: string;
  message: { role: string; content: string };
  response?: string;
  done: boolean;
  total_duration?: number;
  eval_count?: number;
  prompt_eval_count?: number;
};

async function ndjson(res: Response): Promise<OllamaChunk[]> {
  const text = await res.text();
  return text.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}
