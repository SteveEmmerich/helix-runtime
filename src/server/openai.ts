import { Elysia, t } from "elysia";
import { normalizeOpenAiBody, toOpenAiToolCall } from "../inference/formats";
import { listVisibleModels, routeModeFromHeader, startStructuredCompletion } from "../inference/router";
import type { CompletionChunk, ToolCall } from "../types";

const messageSchema = t.Object({
  role: t.String(),
  content: t.String(),
  tool_calls: t.Optional(
    t.Array(
      t.Object({
        id: t.String(),
        type: t.Literal("function"),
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

const toolChoiceSchema = t.Union([
  t.Literal("auto"),
  t.Literal("none"),
  t.Literal("required"),
  t.Object({
    type: t.Literal("function"),
    function: t.Object({
      name: t.String(),
    }),
  }),
]);

export const openAiRoutes = new Elysia({ prefix: "/v1" })
  .post(
    "/chat/completions",
    async ({ body, request, set }) => {
      const normalized = normalizeOpenAiBody(body);
      if (!normalized.ok) {
        set.status = 400;
        return { error: { message: normalized.error.message, type: "bad_request" } };
      }
      const started = await startStructuredCompletion({
        model: normalized.value.model,
        messages: normalized.value.messages,
        routeMode: routeModeFromHeader(request.headers.get("x-helix-route")),
        ...(typeof normalized.value.temperature === "number" ? { temperature: normalized.value.temperature } : {}),
        ...(typeof normalized.value.maxTokens === "number" ? { maxTokens: normalized.value.maxTokens } : {}),
        ...(normalized.value.tools ? { tools: normalized.value.tools } : {}),
        ...(normalized.value.toolChoice !== undefined ? { toolChoice: normalized.value.toolChoice } : {}),
      });
      if (!started.ok) {
        set.status = started.error.status;
        return { error: { message: started.error.message, type: "not_found" } };
      }

      const id = `chatcmpl-${crypto.randomUUID()}`;
      const created = Math.floor(Date.now() / 1000);

      if (body.stream ?? false) {
        return streamResponse(openAiStream(id, created, started.value.model, started.value.stream));
      }

      const collected = await collectChunks(started.value.stream);
      const promptText = normalized.value.messages.map((message) => message.content).join(" ");

      return {
        id,
        object: "chat.completion",
        created,
        model: started.value.model,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: collected.content,
              ...(collected.toolCalls.length > 0 ? { tool_calls: collected.toolCalls.map(toOpenAiToolCall) } : {}),
            },
            finish_reason: collected.toolCalls.length > 0 ? "tool_calls" : "stop",
          },
        ],
        usage: {
          prompt_tokens: countTokens(promptText),
          completion_tokens: countTokens(collected.content),
          total_tokens: countTokens(promptText) + countTokens(collected.content),
        },
      };
    },
    {
      body: t.Object({
        model: t.String(),
        messages: t.Array(messageSchema),
        stream: t.Optional(t.Boolean()),
        temperature: t.Optional(t.Number()),
        max_tokens: t.Optional(t.Number()),
        tools: t.Optional(t.Array(toolSchema)),
        tool_choice: t.Optional(toolChoiceSchema),
      }),
    },
  )
  .get("/models", () => {
    const models = listVisibleModels();
    return {
      object: "list",
      data: models.ok
        ? models.value.map((model) => ({
            id: model.id,
            object: "model",
            created: Math.floor(new Date(model.modifiedAt).getTime() / 1000),
            owned_by: model.ownedBy,
          }))
        : [],
    };
  });

async function* openAiStream(
  id: string,
  created: number,
  model: string,
  stream: AsyncGenerator<CompletionChunk>,
): AsyncGenerator<string> {
  let toolIndex = 0;
  let finishReason: "stop" | "tool_calls" = "stop";
  for await (const chunk of stream) {
    if (chunk.type === "text") {
      yield `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: { content: chunk.text }, finish_reason: null }] })}\n\n`;
      continue;
    }
    finishReason = "tool_calls";
    yield `data: ${JSON.stringify({
      id,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index: toolIndex,
                ...toOpenAiToolCall(chunk.toolCall),
              },
            ],
          },
          finish_reason: null,
        },
      ],
    })}\n\n`;
    toolIndex += 1;
  }
  yield `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: {}, finish_reason: finishReason }] })}\n\n`;
  yield "data: [DONE]\n\n";
}

function streamResponse(stream: AsyncGenerator<string>): Response {
  return new Response(
    new ReadableStream({
      async start(controller) {
        for await (const chunk of stream) {
          controller.enqueue(new TextEncoder().encode(chunk));
        }
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream; charset=utf-8" } },
  );
}

function countTokens(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

async function collectChunks(
  stream: AsyncGenerator<CompletionChunk>,
): Promise<{ content: string; toolCalls: ToolCall[] }> {
  let content = "";
  const toolCalls: ToolCall[] = [];
  for await (const chunk of stream) {
    if (chunk.type === "text") {
      content += chunk.text;
    } else {
      toolCalls.push(chunk.toolCall);
    }
  }
  return { content, toolCalls };
}
