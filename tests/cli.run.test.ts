import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { runRun, runRunWithDeps } from "../src/cli/run";

describe("cli run", () => {
  const originalFetch = globalThis.fetch;
  const originalStdout = process.stdout.write;
  const originalStderr = process.stderr.write;
  let stdout = "";
  let stderr = "";

  beforeEach(() => {
    stdout = "";
    stderr = "";
    process.stdout.write = ((chunk: string | Uint8Array) => {
      stdout += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: string | Uint8Array) => {
      stderr += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
      return true;
    }) as typeof process.stderr.write;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.stdout.write = originalStdout;
    process.stderr.write = originalStderr;
    delete process.env.HELIX_PORT;
  });

  test("remote ollama override sends route header", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      if (String(input).endsWith("/api/version")) {
        return Response.json({ version: "0.1.0", name: "ollpaca" });
      }
      return new Response(
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
          'data: {"choices":[{"delta":{"content":" remote"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    }) as unknown as typeof fetch;

    const code = await runRun(["kimi-k2.5", "say", "hi", "--remote=ollama"]);

    expect(code).toBe(0);
    expect(stdout).toContain("Hello remote");
    expect(calls[1]?.init?.headers).toMatchObject({ "x-helix-route": "ollama-remote" });
  });

  test("cloud-suffixed model without override sends normal request", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      if (String(input).endsWith("/api/version")) {
        return Response.json({ version: "0.1.0", name: "ollpaca" });
      }
      return new Response(
        'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
          'data: {"choices":[{"delta":{"content":" cloud"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
          "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    }) as unknown as typeof fetch;

    const code = await runRun(["kimi-k2.5:cloud", "say", "hi"]);

    expect(code).toBe(0);
    const body = JSON.parse(String(calls[1]?.init?.body));
    expect(body.model).toBe("kimi-k2.5:cloud");
    expect(calls[1]?.init?.headers).not.toMatchObject({ "x-helix-route": expect.anything() });
  });

  test("remote 404 prints hosted model guidance", async () => {
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/api/version")) {
        return Response.json({ version: "0.1.0", name: "ollpaca" });
      }
      return new Response(JSON.stringify({ error: { message: "model not found" } }), { status: 404 });
    }) as unknown as typeof fetch;

    const code = await runRun(["kimi-k2.5:cloud", "say", "hi"]);

    expect(code).toBe(1);
  });

  test("interactive mode runs prompts until exit", async () => {
    const prompts: string[] = [];
    const code = await runRunWithDeps(
      ["llama3.2:3b"],
      {
        tryVersion: async () => ({ ok: true }),
        startServer: () => {
          throw new Error("should not start server");
        },
        postPrompt: async (_port, model, prompt) => {
          prompts.push(`${model}:${prompt}`);
          return new Response(
            'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
              'data: {"choices":[{"delta":{"content":" there"}}]}\n\n' +
              'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
              "data: [DONE]\n\n",
            { headers: { "content-type": "text/event-stream" } },
          );
        },
        readLine: async () => (prompts.length === 0 ? "hi" : "exit"),
        writeStdout: (chunk) => {
          stdout += chunk;
        },
        writeStderr: (chunk) => {
          stderr += chunk;
        },
      },
    );

    expect(code).toBe(0);
    expect(prompts).toEqual(["llama3.2:3b:hi"]);
    expect(stdout).toContain("Hello there");
    expect(stdout).toContain("\n");
  });

  test("interactive mode exits cleanly on quit without sending a prompt", async () => {
    const prompts: string[] = [];
    const code = await runRunWithDeps(
      ["llama3.2:3b"],
      {
        tryVersion: async () => ({ ok: true }),
        startServer: () => {
          throw new Error("should not start server");
        },
        postPrompt: async (_port, model, prompt) => {
          prompts.push(`${model}:${prompt}`);
          return new Response(null, { status: 500 });
        },
        readLine: async () => "quit",
        writeStdout: (chunk) => {
          stdout += chunk;
        },
        writeStderr: (chunk) => {
          stderr += chunk;
        },
      },
    );

    expect(code).toBe(0);
    expect(prompts).toEqual([]);
  });

  test("usage message reflects optional prompt form", async () => {
    const code = await runRun([]);

    expect(code).toBe(1);
    expect(stderr).toContain("error: usage ollpaca run <model> [prompt]");
  });
});
