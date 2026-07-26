import type { ChatSession, LoadedModel, Message, Result } from "../types";
import { detectBackend } from "./hardware";

const modelCache = new Map<string, LoadedModel>();

export async function loadModel(path: string): Promise<Result<LoadedModel>> {
  if (modelCache.has(path)) {
    return { ok: true, value: modelCache.get(path)! };
  }

  if (!(await Bun.file(path).exists())) {
    return { ok: false, error: new Error(`model file not found: ${path}`) };
  }

  const backend = detectBackend();
  if (!backend.ok) {
    return backend;
  }

  try {
    const { getLlama } = await import("node-llama-cpp");
    const llamaOptions =
      backend.value === "metal"
        ? { gpu: "metal" as const, build: "never" as const, skipDownload: true, usePrebuiltBinaries: true }
        : backend.value === "cuda"
          ? { gpu: "cuda" as const, build: "never" as const, skipDownload: true, usePrebuiltBinaries: true }
          : { gpu: false as const, build: "never" as const, skipDownload: true, usePrebuiltBinaries: true };
    const llama = await getLlama(llamaOptions);
    const gpuConfig =
      backend.value === "cpu"
        ? { gpuLayers: 0 }
        : backend.value === "metal"
          ? { gpuLayers: 999 }
          : { gpuLayers: 999 };
    const raw = await llama.loadModel({
      modelPath: path,
      ...gpuConfig,
    });
    const model = { id: path, path, backend: backend.value, raw };
    modelCache.set(path, model);
    return { ok: true, value: model };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function createSession(model: LoadedModel): Promise<Result<ChatSession>> {
  const rawModel = model.raw as { createContext?: () => Promise<unknown> };
  if (!rawModel.createContext) {
    return {
      ok: false,
      error: new Error("loaded model does not expose createContext — check node-llama-cpp version"),
    };
  }

  try {
    const context = await rawModel.createContext();
    return { ok: true, value: { model, raw: context } };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

export async function* complete(session: ChatSession | LoadedModel, messages: Message[], opts?: { temperature?: number; maxTokens?: number }): AsyncGenerator<string> {
  try {
    if (!("model" in session)) {
      const loaded = await loadModel(session.path);
      if (!loaded.ok) {
        yield `[error: ${loaded.error.message}]`;
        return;
      }
      const chatSession = await createSession(loaded.value);
      if (!chatSession.ok) {
        yield `[error: ${chatSession.error.message}]`;
        return;
      }
      for await (const chunk of complete(chatSession.value, messages, opts)) {
        yield chunk;
      }
      return;
    }

    const { LlamaChatSession } = await import("node-llama-cpp");
    const prompt = messages.at(-1)?.content ?? "";
    const systemPrompt = messages.find((message) => message.role === "system")?.content;
    const queue: string[] = [];
    let usingTextChunk = false;
    let tokenFallbackPending = false;
    let tokenFallbackTimer: ReturnType<typeof setTimeout> | undefined;
    const pendingTokenBatches: number[][] = [];
    let finished = false;
    let notify: (() => void) | null = null;

    const contextSequence = (session.raw as { getSequence: () => unknown }).getSequence();
    const chatSession = new (LlamaChatSession as unknown as new (options: { contextSequence: unknown }) => {
      prompt: (prompt: string, options: unknown) => Promise<unknown>;
    })({
      contextSequence,
    });

    const promptOptions: {
      systemPrompt?: string;
      temperature?: number;
      maxTokens?: number;
      onTextChunk: (chunk: string) => void;
      onToken: (tokens: number[]) => void;
    } = {
      onTextChunk: (chunk: string) => {
        usingTextChunk = true;
        pendingTokenBatches.length = 0;
        tokenFallbackPending = false;
        if (tokenFallbackTimer) {
          clearTimeout(tokenFallbackTimer);
          tokenFallbackTimer = undefined;
        }
        if (chunk.length === 0) {
          notify?.();
          notify = null;
          return;
        }
        queue.push(chunk);
        notify?.();
        notify = null;
      },
      onToken: (tokens: number[]) => {
        if (usingTextChunk) {
          return;
        }
        pendingTokenBatches.push(tokens);
        if (!tokenFallbackTimer) {
          tokenFallbackPending = true;
          tokenFallbackTimer = setTimeout(() => {
            tokenFallbackTimer = undefined;
            tokenFallbackPending = false;
            if (!usingTextChunk) {
              for (const batch of pendingTokenBatches.splice(0)) {
                queue.push(decodeTokens(batch, session.raw, contextSequence));
              }
            } else {
              pendingTokenBatches.length = 0;
            }
            notify?.();
            notify = null;
          }, 100);
        }
      },
    };
    if (typeof systemPrompt === "string") {
      promptOptions.systemPrompt = systemPrompt;
    }
    if (typeof opts?.temperature === "number") {
      promptOptions.temperature = opts.temperature;
    }
    if (typeof opts?.maxTokens === "number") {
      promptOptions.maxTokens = opts.maxTokens;
    }

    chatSession
      .prompt(prompt, promptOptions as unknown)
      .then(() => {
        finished = true;
        notify?.();
        notify = null;
      })
      .catch((error: unknown) => {
        queue.push(`[inference error: ${error instanceof Error ? error.message : String(error)}]`);
        finished = true;
        notify?.();
        notify = null;
      });

    while (true) {
      while (queue.length > 0) {
        yield queue.shift()!;
      }
      if (finished && !tokenFallbackPending) {
        return;
      }
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
    }
  } catch (error) {
    yield `[error: ${error instanceof Error ? error.message : String(error)}]`;
  }
}

export function clearModelCache(): void {
  modelCache.clear();
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function decodeTokens(tokens: number[], context: unknown, contextSequence: unknown): string {
  const detokenize = findDetokenizer(contextSequence) ?? findDetokenizer(context);
  if (!detokenize) {
    return tokens.join("");
  }

  const decoded = detokenize(tokens);
  if (typeof decoded === "string") {
    return decoded;
  }
  if (Array.isArray(decoded)) {
    return decoded.join("");
  }
  return String(decoded);
}

function findDetokenizer(source: unknown): ((tokens: number[]) => unknown) | undefined {
  const value = source as {
    detokenize?: unknown;
    model?: { detokenize?: unknown };
    context?: { model?: { detokenize?: unknown } };
  };
  if (typeof value.detokenize === "function") {
    return value.detokenize.bind(source) as (tokens: number[]) => unknown;
  }
  if (typeof value.model?.detokenize === "function") {
    return value.model.detokenize.bind(value.model) as (tokens: number[]) => unknown;
  }
  if (typeof value.context?.model?.detokenize === "function") {
    return value.context.model.detokenize.bind(value.context.model) as (tokens: number[]) => unknown;
  }
  return undefined;
}
