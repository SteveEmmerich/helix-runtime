import { start } from "../server";

export async function runRun(args: string[]): Promise<number> {
  return runRunWithDeps(args, defaultDeps());
}

type RunDeps = {
  tryVersion: (port: number) => Promise<{ ok: true } | { ok: false }>;
  startServer: () => void;
  postPrompt: (port: number, model: string, prompt: string, routeHeader?: "helix-cloud" | "ollama-remote") => Promise<Response>;
  readLine: () => Promise<string | null>;
  writeStdout: (chunk: string) => void;
  writeStderr: (chunk: string) => void;
};

export async function runRunWithDeps(args: string[], deps: RunDeps): Promise<number> {
  const options = parseRunArgs(args);
  const model = options.model;
  const prompt = options.prompt;
  if (!model) {
    deps.writeStderr("error: usage ollpaca run <model> [prompt]\n");
    return 1;
  }

  const port = Number(process.env.HELIX_PORT ?? "11434");
  const version = await deps.tryVersion(port);
  if (!version.ok) {
    deps.writeStderr("⬡ Starting Ollpaca server...\n");
    deps.startServer();
  }

  if (!prompt) {
    return interactiveRun(port, model, options.routeHeader, deps);
  }

  return streamPrompt(port, model, prompt, options.routeHeader, deps);
}

async function interactiveRun(
  port: number,
  model: string,
  routeHeader: "helix-cloud" | "ollama-remote" | undefined,
  deps: RunDeps,
): Promise<number> {
  while (true) {
    const line = await deps.readLine();
    if (line === null) {
      return 0;
    }
    const prompt = line.trim();
    if (!prompt) {
      continue;
    }
    if (prompt === "exit" || prompt === "quit") {
      return 0;
    }
    const code = await streamPrompt(port, model, prompt, routeHeader, deps);
    if (code !== 0) {
      return code;
    }
  }
}

async function streamPrompt(
  port: number,
  model: string,
  prompt: string,
  routeHeader: "helix-cloud" | "ollama-remote" | undefined,
  deps: RunDeps,
): Promise<number> {
  const response = await deps.postPrompt(port, model, prompt, routeHeader);

  if (!response.ok || !response.body) {
    if (response.status === 404) {
      if (routeHeader === "ollama-remote" || model.endsWith(":cloud")) {
        deps.writeStderr(`error: model "${model}" not available\n`);
      } else {
        deps.writeStderr(`error: model "${model}" not found locally\n`);
        deps.writeStderr(`run: ollpaca pull ${model}\n`);
      }
      return 1;
    }
    deps.writeStderr(`error: request failed (${response.status})\n`);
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
          deps.writeStdout(token);
        }
      }
    }
  }
  deps.writeStdout("\n");
  return 0;
}

function defaultDeps(): RunDeps {
  return {
    tryVersion,
    startServer: () => {
      start();
    },
    postPrompt: tryPostPrompt,
    readLine: readLineFromStdin,
    writeStdout: (chunk: string) => {
      process.stdout.write(chunk);
    },
    writeStderr: (chunk: string) => {
      process.stderr.write(chunk);
    },
  };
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

async function readLineFromStdin(): Promise<string | null> {
  const line = prompt("> ");
  return Promise.resolve(line);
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
