import type { CompletionChunk, Result, ToolDefinition } from "../types";

export async function startOllamaRemoteCompletion(args: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  messages: Array<Record<string, unknown>>;
  tools?: ToolDefinition[];
}): Promise<Result<AsyncGenerator<CompletionChunk>>> {
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (args.apiKey) {
      headers.Authorization = `Bearer ${args.apiKey}`;
    }
    const response = await fetch(`${trimBaseUrl(args.baseUrl)}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: args.model,
        messages: args.messages,
        stream: true,
        ...(args.tools && args.tools.length > 0 ? { tools: args.tools } : {}),
      }),
    });
    if (!response.ok) {
      return { ok: false, error: new Error(await responseError(response, "Ollama remote request failed")) };
    }
    if (!response.body) {
      return { ok: false, error: new Error("Ollama remote did not return a response body") };
    }
    return { ok: true, value: ndjsonTokens(response) };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

async function responseError(response: Response, prefix: string): Promise<string> {
  const text = await response.text();
  return text ? `${prefix}: ${text}` : `${prefix}: HTTP ${response.status}`;
}

async function* ndjsonTokens(response: Response): AsyncGenerator<CompletionChunk> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const read = await reader.read();
    if (read.done) {
      break;
    }
    buffer += decoder.decode(read.value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) {
        continue;
      }
      const chunk = JSON.parse(line) as {
        done?: boolean;
        message?: {
          content?: string;
          tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }>;
        };
        response?: string;
      };
      if (chunk.done) {
        return;
      }
      for (const toolCall of chunk.message?.tool_calls ?? []) {
        if (toolCall.function?.name) {
          yield {
            type: "tool_call",
            toolCall: {
              id: crypto.randomUUID(),
              type: "function",
              function: {
                name: toolCall.function.name,
                arguments: JSON.stringify(toolCall.function.arguments ?? {}),
              },
            },
          };
        }
      }
      const token = chunk.message?.content ?? chunk.response;
      if (typeof token === "string" && token.length > 0) {
        yield { type: "text", text: token };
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
