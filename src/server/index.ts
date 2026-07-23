import { cors } from "@elysiajs/cors";
import { Elysia } from "elysia";
import { detectBackend } from "../inference/hardware";
import { listModels } from "../store/models";
import { helixRoutes } from "./helix";
import { ollamaRoutes } from "./ollama";
import { openAiRoutes } from "./openai";

type HelixServer = ReturnType<typeof buildServer>;

export function createServer(): HelixServer {
  return buildServer();
}

export function start(): ReturnType<HelixServer["listen"]> {
  const port = Number(process.env.HELIX_PORT ?? "11434");
  const backend = detectBackend();
  const models = listModels();
  const modelCount = models.ok ? models.value.length : 0;
  const server = createServer().listen(port);
  console.error("⬡ Ollpaca runtime v0.1.0");
  console.error(`✓ Backend: ${backend.ok ? backend.value : "cpu"}`);
  console.error(`✓ Models: ${modelCount} available (run ollpaca ls to list)`);
  console.error(`✓ Serving on http://localhost:${port}`);
  if (process.env.OPEN_WEBUI_URL) {
    console.error(`✓ Open WebUI: ${process.env.OPEN_WEBUI_URL}`);
  }
  console.error("✓ OpenAI compat:  /v1/chat/completions");
  console.error("✓ Ollama compat:  /api/chat");
  console.error("✓ Helix native:   /helix/v1/");
  return server;
}

function buildServer() {
  return new Elysia()
    .use(
      cors({
        origin: true,
        methods: ["GET", "POST", "DELETE", "OPTIONS", "HEAD"],
        allowedHeaders: ["Content-Type", "Authorization"],
        credentials: false,
      }),
    )
    .onError(({ code, error, set }) => {
      if (code === "VALIDATION") {
        set.status = 400;
        return { error: "bad_request", message: error.message };
      }
      set.status = 500;
      return { error: "internal_error", message: error instanceof Error ? error.message : String(error) };
    })
    .get("/", () => ({ status: "ok", name: "ollpaca", version: "0.1.0" }))
    .use(openAiRoutes)
    .use(ollamaRoutes)
    .use(helixRoutes);
}
