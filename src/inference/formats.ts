import type { InferenceRequest, JsonSchema, Message, Result, ToolCall, ToolChoice, ToolDefinition } from "../types";

type RawTool = {
  type?: string;
  function?: {
    name?: string;
    description?: string;
    parameters?: JsonSchema;
  };
};

type RawToolChoice = string | { type?: string; function?: { name?: string } };

type RawToolCall = {
  id?: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
};

type RawMessage = {
  role?: string;
  content?: string;
  tool_calls?: RawToolCall[];
  tool_call_id?: string;
  name?: string;
};

export function normalizeMessages(messages: RawMessage[]): Result<Message[]> {
  const normalized: Message[] = [];
  for (const message of messages) {
    if (message.role !== "system" && message.role !== "user" && message.role !== "assistant" && message.role !== "tool") {
      return { ok: false, error: new Error(`unsupported role: ${String(message.role)}`) };
    }
    if (typeof message.content !== "string") {
      return { ok: false, error: new Error(`unsupported content for role: ${message.role}`) };
    }
    if (message.role === "assistant") {
      const toolCalls = normalizeToolCalls(message.tool_calls);
      if (!toolCalls.ok) {
        return toolCalls;
      }
      normalized.push({
        role: "assistant",
        content: message.content,
        ...(toolCalls.value.length > 0 ? { toolCalls: toolCalls.value } : {}),
      });
      continue;
    }
    if (message.role === "tool") {
      normalized.push({
        role: "tool",
        content: message.content,
        ...(typeof message.tool_call_id === "string" ? { toolCallId: message.tool_call_id } : {}),
        ...(typeof message.name === "string" ? { name: message.name } : {}),
      });
      continue;
    }
    normalized.push({ role: message.role, content: message.content });
  }
  return { ok: true, value: normalized };
}

export function normalizeOpenAiBody(body: {
  model: string;
  messages: RawMessage[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  tools?: RawTool[];
  tool_choice?: RawToolChoice;
}): Result<InferenceRequest> {
  const request = {
    model: body.model,
    messages: body.messages,
    stream: body.stream ?? false,
    ...(typeof body.temperature === "number" ? { temperature: body.temperature } : {}),
    ...(typeof body.max_tokens === "number" ? { maxTokens: body.max_tokens } : {}),
    ...(body.tools ? { tools: body.tools } : {}),
    ...(body.tool_choice !== undefined ? { toolChoice: body.tool_choice } : {}),
  };
  return normalizeRequest(request);
}

export function normalizeOllamaChatBody(body: {
  model: string;
  messages: RawMessage[];
  stream?: boolean;
  tools?: RawTool[];
}): Result<InferenceRequest> {
  return normalizeRequest({
    model: body.model,
    messages: body.messages,
    stream: body.stream ?? true,
    ...(body.tools ? { tools: body.tools } : {}),
  });
}

export function ollamaGenerateToInference(body: { model: string; prompt: string; stream?: boolean }): InferenceRequest {
  return { model: body.model, messages: [{ role: "user", content: body.prompt }], stream: body.stream ?? true };
}

export function toOpenAiToolCall(toolCall: ToolCall): {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
} {
  return {
    id: toolCall.id,
    type: "function",
    function: {
      name: toolCall.function.name,
      arguments: toolCall.function.arguments,
    },
  };
}

export function toOllamaToolCall(toolCall: ToolCall): {
  function: {
    name: string;
    arguments: unknown;
  };
} {
  return {
    function: {
      name: toolCall.function.name,
      arguments: parseJson(toolCall.function.arguments),
    },
  };
}

export function toOpenAiMessage(message: Message): Record<string, unknown> {
  if (message.role === "assistant") {
    return {
      role: message.role,
      content: message.content,
      ...(message.toolCalls ? { tool_calls: message.toolCalls.map(toOpenAiToolCall) } : {}),
    };
  }
  if (message.role === "tool") {
    return {
      role: message.role,
      content: message.content,
      ...(message.toolCallId ? { tool_call_id: message.toolCallId } : {}),
      ...(message.name ? { name: message.name } : {}),
    };
  }
  return { role: message.role, content: message.content };
}

export function toOllamaMessage(message: Message): Record<string, unknown> {
  if (message.role === "assistant") {
    return {
      role: message.role,
      content: message.content,
      ...(message.toolCalls ? { tool_calls: message.toolCalls.map(toOllamaToolCall) } : {}),
    };
  }
  if (message.role === "tool") {
    return {
      role: message.role,
      content: message.content,
      ...(message.name ? { name: message.name } : {}),
      ...(message.toolCallId ? { tool_call_id: message.toolCallId } : {}),
    };
  }
  return { role: message.role, content: message.content };
}

export function toOpenAiTool(tool: ToolDefinition): ToolDefinition {
  return tool;
}

export function toOllamaTool(tool: ToolDefinition): ToolDefinition {
  return tool;
}

function normalizeRequest(args: {
  model: string;
  messages: RawMessage[];
  stream: boolean;
  temperature?: number;
  maxTokens?: number;
  tools?: RawTool[];
  toolChoice?: RawToolChoice;
}): Result<InferenceRequest> {
  const messages = normalizeMessages(args.messages);
  if (!messages.ok) {
    return messages;
  }
  const tools = normalizeTools(args.tools);
  if (!tools.ok) {
    return tools;
  }
  const toolChoice = normalizeToolChoice(args.toolChoice);
  if (!toolChoice.ok) {
    return toolChoice;
  }
  const value: InferenceRequest = {
    model: args.model,
    messages: messages.value,
    stream: args.stream,
  };
  if (typeof args.temperature === "number") {
    value.temperature = args.temperature;
  }
  if (typeof args.maxTokens === "number") {
    value.maxTokens = args.maxTokens;
  }
  if (tools.value.length > 0) {
    value.tools = tools.value;
  }
  if (toolChoice.value !== undefined) {
    value.toolChoice = toolChoice.value;
  }
  return { ok: true, value };
}

function normalizeTools(tools: RawTool[] | undefined): Result<ToolDefinition[]> {
  if (!tools) {
    return { ok: true, value: [] };
  }
  const normalized: ToolDefinition[] = [];
  for (const tool of tools) {
    if (tool.type !== "function" || !tool.function?.name || !tool.function.parameters) {
      return { ok: false, error: new Error("unsupported tool definition") };
    }
    normalized.push({
      type: "function",
      function: {
        name: tool.function.name,
        ...(tool.function.description ? { description: tool.function.description } : {}),
        parameters: tool.function.parameters,
      },
    });
  }
  return { ok: true, value: normalized };
}

function normalizeToolChoice(toolChoice: RawToolChoice | undefined): Result<ToolChoice | undefined> {
  if (toolChoice === undefined) {
    return { ok: true, value: undefined };
  }
  if (toolChoice === "auto" || toolChoice === "none" || toolChoice === "required") {
    return { ok: true, value: toolChoice };
  }
  if (typeof toolChoice !== "string" && toolChoice.type === "function" && toolChoice.function?.name) {
    return {
      ok: true,
      value: {
        type: "function",
        function: {
          name: toolChoice.function.name,
        },
      },
    };
  }
  return { ok: false, error: new Error("unsupported tool choice") };
}

function normalizeToolCalls(toolCalls: RawToolCall[] | undefined): Result<ToolCall[]> {
  if (!toolCalls) {
    return { ok: true, value: [] };
  }
  const normalized: ToolCall[] = [];
  for (const [index, toolCall] of toolCalls.entries()) {
    if ((toolCall.type !== undefined && toolCall.type !== "function") || !toolCall.function?.name) {
      return { ok: false, error: new Error("unsupported tool call") };
    }
    normalized.push({
      id: toolCall.id ?? `call_${index + 1}`,
      type: "function",
      function: {
        name: toolCall.function.name,
        arguments: typeof toolCall.function.arguments === "string" ? toolCall.function.arguments : "",
      },
    });
  }
  return { ok: true, value: normalized };
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
