import { Elysia, t } from "elysia";
import { normalizeOllamaChatBody, ollamaGenerateToInference, toOllamaToolCall } from "../inference/formats";
import { getVisibleModel, listVisibleModels, routeModeFromHeader, startStructuredCompletion, tagsPayloadModel } from "../inference/router";
import { pull as pullRegistry } from "../registry";
import { deleteModel, getModel } from "../store/models";
import type { CompletionChunk, Message, PullProgress, RouteMode, ToolCall, ToolDefinition } from "../types";

const messageSchema = t.Object({
  role: t.Union([t.Literal("system"), t.Literal("user"), t.Literal("assistant"), t.Literal("tool")]),
  content: t.String(),
  tool_calls: t.Optional(
    t.Array(
      t.Object({
        id: t.Optional(t.String()),
        type: t.Optional(t.Literal("function")),
        function: t.Object({
          name: t.String(),
          arguments: t.String(),
        }),
      }),
    ),
  ),
  tool_call_id: t.Optional(t.String()),
  name: t.Optional(t.String()),
});

const toolSchema = t.Object({
  type: t.Literal("function"),
  function: t.Object({
    name: t.String(),
    description: t.Optional(t.String()),
    parameters: t.Any(),
  }),
});

export const ollamaRoutes = new Elysia({ prefix: "/api" })
  .get("/version", () => ({ version: "0.1.0", name: "ollpaca" }))
  .post(
    "/chat",
    async ({ body, request, set }) => {
      const routeMode = routeModeFromHeader(request.headers.get("x-helix-route"));
      const stream = body.stream ?? true;
      const normalized = normalizeOllamaChatBody(body);
      if (!normalized.ok) {
        set.status = 400;
        return { error: normalized.error.message };
      }
      if (!stream) {
        return collectOllamaCompletion(normalized.value.model, normalized.value.messages, "chat", routeMode, (status) => {
          set.status = status;
        }, normalized.value.tools);
      }
      const started = await startStructuredCompletion({
        model: normalized.value.model,
        messages: normalized.value.messages,
        routeMode,
        ...(normalized.value.tools ? { tools: normalized.value.tools } : {}),
      });
      if (!started.ok) {
        set.status = started.error.status;
        return { error: started.error.message };
      }
      return ndjson(ollamaCompletion(started.value.model, started.value.stream, normalized.value.messages, "chat"));
    },
    { body: t.Object({ model: t.String(), messages: t.Array(messageSchema), stream: t.Optional(t.Boolean()), tools: t.Optional(t.Array(toolSchema)) }) },
  )
  .post(
    "/generate",
    async ({ body, request, set }) => {
      const normalized = ollamaGenerateToInference(body);
      const routeMode = routeModeFromHeader(request.headers.get("x-helix-route"));
      const stream = body.stream ?? true;
      if (!stream) {
        return collectOllamaCompletion(normalized.model, normalized.messages, "generate", routeMode, (status) => {
          set.status = status;
        });
      }
      const started = await startStructuredCompletion({
        model: normalized.model,
        messages: normalized.messages,
        routeMode,
      });
      if (!started.ok) {
        set.status = started.error.status;
        return { error: started.error.message };
      }
      return ndjson(ollamaCompletion(started.value.model, started.value.stream, normalized.messages, "generate"));
    },
    { body: t.Object({ model: t.String(), prompt: t.String(), stream: t.Optional(t.Boolean()) }) },
  )
  .get("/tags", () => {
    const models = listVisibleModels();
    return {
      models: models.ok ? models.value.map(tagsPayloadModel) : [],
    };
  })
  .post(
    "/pull",
    ({ body }) => {
      return ndjson(progressToNdjson(pullRegistry(body.model)));
    },
    { body: t.Object({ model: t.String(), stream: t.Optional(t.Boolean()) }) },
  )
  .post(
    "/show",
    ({ body, set }) => {
      const model = getVisibleModel(body.model);
      if (!model.ok) {
        set.status = 404;
        return { error: "model not found" };
      }
      return {
        license: "",
        modelfile: "",
        parameters: "",
        template: "",
        details: model.value.details,
      };
    },
    { body: t.Object({ model: t.String() }) },
  )
  .post(
    "/copy",
    ({ set }) => {
      set.status = 200;
      return new Response(null, { status: 200 });
    },
    { body: t.Object({ source: t.String(), destination: t.String() }) },
  )
  .delete(
    "/delete",
    ({ body, set }) => {
      const model = findDeleteModel(body.model);
      if (!model.ok) {
        set.status = 404;
        return { error: "model not found" };
      }
      const deleted = deleteModel(model.value.id);
      if (!deleted.ok) {
        set.status = 500;
        return { error: deleted.error.message };
      }
      Bun.spawnSync(["rm", "-f", model.value.path]);
      return { status: "success" };
    },
    { body: t.Object({ model: t.String() }) },
  );

async function collectOllamaCompletion(
  modelId: string,
  messages: Message[],
  mode: "chat" | "generate",
  routeMode: RouteMode,
  setStatus: (status: number) => void,
  tools?: ToolDefinition[],
): Promise<Record<string, unknown>> {
  const started = await startStructuredCompletion({
    model: modelId,
    messages,
    routeMode,
    ...(tools ? { tools } : {}),
  });
  if (!started.ok) {
    setStatus(started.error.status);
    return { error: started.error.message };
  }
  const chunks = [];
  for await (const chunk of ollamaCompletion(started.value.model, started.value.stream, messages, mode)) {
    chunks.push(JSON.parse(chunk));
  }
  const final = chunks.at(-1) as Record<string, unknown>;
  const content = chunks
    .slice(0, -1)
    .map((chunk) => {
      const value = chunk as { message?: { content?: string }; response?: string };
      return value.message?.content ?? value.response ?? "";
    })
    .join("");
  const toolCalls = chunks
    .slice(0, -1)
    .flatMap((chunk) => (((chunk as { message?: { tool_calls?: unknown[] } }).message?.tool_calls ?? []) as unknown[]))
    .filter((item) => item !== undefined);

  if (mode === "chat") {
    return {
      ...final,
      message: {
        role: "assistant",
        content,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      },
    };
  }
  return { ...final, response: content };
}

async function* ollamaCompletion(
  modelId: string,
  stream: AsyncGenerator<CompletionChunk>,
  messages: Message[],
  mode: "chat" | "generate",
): AsyncGenerator<string> {
  const startTime = Date.now();
  let completion = "";
  let sawToolCall = false;
  for await (const item of stream) {
    const createdAt = new Date().toISOString();
    const chunk =
      item.type === "text"
        ? mode === "chat"
          ? {
              model: modelId,
              created_at: createdAt,
              message: { role: "assistant" as const, content: item.text },
              done: false,
            }
          : {
              model: modelId,
              created_at: createdAt,
              message: { role: "assistant" as const, content: item.text },
              response: item.text,
              done: false,
            }
        : {
            model: modelId,
            created_at: createdAt,
            message: {
              role: "assistant" as const,
              content: "",
              ...(mode === "chat" ? { tool_calls: [toOllamaToolCall(item.toolCall)] } : {}),
            },
            ...(mode === "generate" ? { response: "" } : {}),
            done: false,
          };
    if (item.type === "text") {
      completion += item.text;
    } else {
      sawToolCall = true;
    }
    yield JSON.stringify(chunk) + "\n";
  }
  const totalDuration = (Date.now() - startTime) * 1_000_000;
  const finalChunk: {
    model: string;
    created_at: string;
    message?: { role: "assistant"; content: string };
    response?: string;
    done: true;
    total_duration: number;
    load_duration: number;
    prompt_eval_count: number;
    prompt_eval_duration: number;
    eval_count: number;
    eval_duration: number;
  } = {
    model: modelId,
    created_at: new Date().toISOString(),
    done: true,
    total_duration: totalDuration,
    load_duration: 0,
    prompt_eval_count: countTokens(messages.map((message) => message.content).join(" ")),
    prompt_eval_duration: 0,
    eval_count: countTokens(completion),
    eval_duration: totalDuration,
  };
  if (mode === "chat") {
    finalChunk.message = { role: "assistant", content: "" };
  } else {
    finalChunk.response = "";
  }
  if (sawToolCall) {
    finalChunk.eval_count = Math.max(finalChunk.eval_count, 0);
  }
  yield JSON.stringify(finalChunk) + "\n";
}

async function* progressToNdjson(progress: AsyncGenerator<PullProgress>): AsyncGenerator<string> {
  for await (const event of progress) {
    yield JSON.stringify(event) + "\n";
  }
}

function ndjson(stream: AsyncGenerator<string>): Response {
  return new Response(
    new ReadableStream({
      async start(controller) {
        for await (const chunk of stream) {
          controller.enqueue(new TextEncoder().encode(chunk));
        }
        controller.close();
      },
    }),
    {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Transfer-Encoding": "chunked",
        Connection: "keep-alive",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

function countTokens(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function findDeleteModel(id: string) {
  const candidates = [id, id.startsWith("ollama/") ? id.slice("ollama/".length) : `ollama/${id}`];
  for (const candidate of candidates) {
    const model = getModel(candidate);
    if (model.ok) {
      return model;
    }
  }
  return { ok: false as const, error: new Error(`model not found: ${id}`) };
}
