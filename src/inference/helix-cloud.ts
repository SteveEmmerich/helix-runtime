import type { CompletionChunk, Result, ToolChoice, ToolDefinition } from "../types";

export async function startHelixCloudCompletion(args: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: Array<Record<string, unknown>>;
  temperature?: number;
  maxTokens?: number;
  tools?: ToolDefinition[];
  toolChoice?: ToolChoice;
}): Promise<Result<AsyncGenerator<CompletionChunk>>> {
  const body: {
    model: string;
    messages: Array<Record<string, unknown>>;
    stream: true;
    temperature?: number;
    max_tokens?: number;
    tools?: ToolDefinition[];
    tool_choice?: ToolChoice;
  } = {
    model: args.model,
    messages: args.messages,
    stream: true,
  };
  if (typeof args.temperature === "number") {
    body.temperature = args.temperature;
  }
  if (typeof args.maxTokens === "number") {
    body.max_tokens = args.maxTokens;
  }
  if (args.tools && args.tools.length > 0) {
    body.tools = args.tools;
  }
  if (args.toolChoice !== undefined) {
    body.tool_choice = args.toolChoice;
  }

  try {
    const response = await fetch(`${trimBaseUrl(args.baseUrl)}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${args.apiKey}`,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      return { ok: false, error: new Error(await responseError(response, "Helix cloud request failed")) };
    }
    if (!response.body) {
      return { ok: false, error: new Error("Helix cloud did not return a response body") };
    }
    return { ok: true, value: sseTokens(response) };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

async function responseError(response: Response, prefix: string): Promise<string> {
  const text = await response.text();
  return text ? `${prefix}: ${text}` : `${prefix}: HTTP ${response.status}`;
}

async function* sseTokens(response: Response): AsyncGenerator<CompletionChunk> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();

  while (true) {
    const read = await reader.read();
    if (read.done) {
      break;
    }
    buffer += decoder.decode(read.value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    for (const event of events) {
      const line = event
        .split("\n")
        .find((part) => part.startsWith("data: "));
      if (!line) {
        continue;
      }
      const payload = line.slice(6);
      if (payload === "[DONE]") {
        for (const call of [...toolCalls.entries()].sort(([a], [b]) => a - b).map(([, value]) => value)) {
          yield { type: "tool_call", toolCall: { id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } } };
        }
        return;
      }
      const chunk = JSON.parse(payload) as {
        choices?: Array<{
          delta?: {
            content?: string;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
          finish_reason?: string | null;
        }>;
      };
      const choice = chunk.choices?.[0];
      const token = choice?.delta?.content;
      if (typeof token === "string" && token.length > 0) {
        yield { type: "text", text: token };
      }
      for (const toolCall of choice?.delta?.tool_calls ?? []) {
        const index = typeof toolCall.index === "number" ? toolCall.index : 0;
        const current = toolCalls.get(index) ?? { id: toolCall.id ?? `call_${index}`, name: "", arguments: "" };
        toolCalls.set(index, {
          id: toolCall.id ?? current.id,
          name: toolCall.function?.name ?? current.name,
          arguments: current.arguments + (toolCall.function?.arguments ?? ""),
        });
      }
      if (choice?.finish_reason === "tool_calls") {
        for (const call of [...toolCalls.entries()].sort(([a], [b]) => a - b).map(([, value]) => value)) {
          yield { type: "tool_call", toolCall: { id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } } };
        }
        toolCalls.clear();
      }
    }
  }
}

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
