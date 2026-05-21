export type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E };

export type JsonSchema =
  | { type: "string"; enum?: string[]; description?: string }
  | { type: "number"; description?: string }
  | { type: "integer"; description?: string }
  | { type: "boolean"; description?: string }
  | { type: "array"; items: JsonSchema; description?: string }
  | {
      type: "object";
      properties?: Record<string, JsonSchema>;
      required?: string[];
      description?: string;
    }
  | { type: "null" };

export type Registry = "hf" | "ollama" | "helix" | "local";

export type ModelRef = {
  registry: Registry;
  org: string;
  name: string;
  tag: string;
  filename?: string;
};

export type HardwareBackend = "metal" | "cuda" | "cpu";

export type ModelManifest = {
  id: string;
  name: string;
  tag: string;
  path: string;
  size: number;
  registry: Registry;
  pulledAt: string;
  backend: HardwareBackend;
};

export type ToolDefinition = {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters: JsonSchema;
  };
};

export type ToolChoice =
  | "auto"
  | "none"
  | "required"
  | {
      type: "function";
      function: {
        name: string;
      };
    };

export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type Message =
  | {
      role: "system" | "user";
      content: string;
      toolCalls?: never;
      toolCallId?: never;
      name?: never;
    }
  | {
      role: "assistant";
      content: string;
      toolCalls?: ToolCall[];
      toolCallId?: never;
      name?: never;
    }
  | {
      role: "tool";
      content: string;
      toolCallId?: string;
      name?: string;
      toolCalls?: never;
    };

export type InferenceRequest = {
  model: string;
  messages: Message[];
  stream: boolean;
  temperature?: number;
  maxTokens?: number;
  tools?: ToolDefinition[];
  toolChoice?: ToolChoice;
};

export type InferenceResponse = {
  id: string;
  model: string;
  content: string;
  promptTokens: number;
  completionTokens: number;
  finishReason: "stop" | "length";
};

export type PullProgress = {
  status: string;
  completed?: number;
  total?: number;
  percent?: number;
  layer?: number;
  totalLayers?: number;
};

export type RouteMode = "auto" | "local" | "helix-cloud" | "ollama-remote";

export type LoadedModel = {
  id: string;
  path: string;
  backend: HardwareBackend;
  raw: unknown;
};

export type ChatSession = {
  model: LoadedModel;
  raw: unknown;
};

export type CompletionChunk =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "tool_call";
      toolCall: ToolCall;
    };
