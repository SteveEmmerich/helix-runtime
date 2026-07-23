import { start } from "../server";

export async function runRun(args: string[]): Promise<number> {
  const options = parseRunArgs(args);
  const model = options.model;
  const prompt = options.prompt;
  if (!model || !prompt) {
    console.error("error: usage ollpaca run <model> <prompt>");
    return 1;
  }

  const port = Number(process.env.HELIX_PORT ?? "11434");
  const version = await tryVersion(port);
  if (!version.ok) {
    console.error("⬡ Starting Ollpaca server...");
    start();
  }

  const response = await tryPostPrompt(port, model, prompt, options.routeHeader);

  if (!response.ok || !response.body) {
    if (response.status === 404) {
      if (options.routeHeader === "ollama-remote" || model.endsWith(":cloud")) {
        console.error(`error: model "${model}" not available`);
      } else {
        console.error(`error: model "${model}" not found locally`);
        console.error(`run: ollpaca pull ${model}`);
      }
      return 1;
    }
    console.error(`error: request failed (${response.status})`);
    return 1;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const read = await reader.read();
    if (read.done) {
      break;
    }
    buffer += decoder.decode(read.value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      if (part === "data: [DONE]") {
        continue;
      }
      if (part.startsWith("data: ")) {
        const chunk = JSON.parse(part.slice(6));
        const token = chunk.choices?.[0]?.delta?.content;
        if (token) {
          process.stdout.write(token);
        }
      }
    }
  }
  process.stdout.write("\n");
  return 0;
}

function postPrompt(port: number, model: string, prompt: string, routeHeader?: "helix-cloud" | "ollama-remote"): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (routeHeader) {
    headers["x-helix-route"] = routeHeader;
  }
  return fetch(`http://localhost:${port}/v1/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], stream: true }),
  });
}

async function tryPostPrompt(port: number, model: string, prompt: string, routeHeader?: "helix-cloud" | "ollama-remote"): Promise<Response> {
  try {
    return await postPrompt(port, model, prompt, routeHeader);
  } catch {
    return new Response(null, { status: 503 });
  }
}

async function tryVersion(port: number): Promise<{ ok: true } | { ok: false }> {
  try {
    const response = await fetch(`http://localhost:${port}/api/version`);
    return response.ok ? { ok: true } : { ok: false };
  } catch {
    return { ok: false };
  }
}

function parseRunArgs(args: string[]): { model: string; prompt: string; routeHeader?: "helix-cloud" | "ollama-remote" } {
  let routeHeader: "helix-cloud" | "ollama-remote" | undefined;
  const positional: string[] = [];
  for (const arg of args) {
    if (arg.startsWith("--remote=")) {
      const value = arg.slice("--remote=".length);
      if (value === "ollama") {
        routeHeader = "ollama-remote";
      } else if (value === "cloud" || value === "helix" || value === "helix-cloud") {
        routeHeader = "helix-cloud";
      }
      continue;
    }
    positional.push(arg);
  }
  const parsed: { model: string; prompt: string; routeHeader?: "helix-cloud" | "ollama-remote" } = {
    model: positional[0] ?? "",
    prompt: positional.slice(1).join(" "),
  };
  if (routeHeader) {
    parsed.routeHeader = routeHeader;
  }
  return parsed;
}
