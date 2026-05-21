import { complete, createSession, loadModel } from "./engine";
import { toOpenAiMessage, toOpenAiTool, toOllamaMessage, toOllamaTool } from "./formats";
import { startHelixCloudCompletion } from "./helix-cloud";
import { startOllamaRemoteCompletion } from "./ollama-remote";
import { getModel, listModels, modelDigest, parseFamily, parseParameterSize, parseQuantization } from "../store/models";
import type { CompletionChunk, Message, ModelManifest, Result, RouteMode, ToolChoice, ToolDefinition } from "../types";

type VisibleModel = {
  id: string;
  ownedBy: string;
  size: number;
  modifiedAt: string;
  details: {
    format: string;
    family: string;
    families: string[];
    parameter_size: string;
    quantization_level: string;
  };
};

type CompletionRequest = {
  model: string;
  messages: Message[];
  temperature?: number;
  maxTokens?: number;
  routeMode: RouteMode;
  tools?: ToolDefinition[];
  toolChoice?: ToolChoice;
};

type RouteError = Error & { status: number };

type RuntimeConfig = {
  helixCloudBaseUrl: string | undefined;
  helixCloudApiKey: string | undefined;
  ollamaRemoteBaseUrl: string | undefined;
  ollamaApiKey: string | undefined;
  ollamaFallback: boolean;
  cloudModels: string[];
};

export async function startCompletion(request: CompletionRequest): Promise<Result<{ stream: AsyncGenerator<string>; model: string }, RouteError>> {
  const started = await startStructuredCompletion(request);
  if (!started.ok) {
    return started;
  }
  return {
    ok: true,
    value: {
      model: started.value.model,
      stream: textOnly(started.value.stream),
    },
  };
}

export async function startStructuredCompletion(
  request: CompletionRequest,
): Promise<Result<{ stream: AsyncGenerator<CompletionChunk>; model: string }, RouteError>> {
  const resolution = resolveRequest(request.model, request.routeMode);
  if (!resolution.ok) {
    return resolution;
  }

  if (resolution.value.kind === "local") {
    const loaded = await loadModel(resolution.value.manifest.path);
    if (!loaded.ok) {
      return { ok: false, error: routeError(500, loaded.error.message) };
    }
    const session = await createSession(loaded.value);
    if (!session.ok) {
      return { ok: false, error: routeError(500, session.error.message) };
    }
    return {
      ok: true,
      value: {
        model: resolution.value.id,
        stream: localStructuredStream(
          complete(session.value, request.messages, completionOpts(request.temperature, request.maxTokens)),
        ),
      },
    };
  }

  if (resolution.value.kind === "helix-cloud") {
    const primary = await startHelixCloud(
      resolution.value.baseModel,
      request.messages,
      request.temperature,
      request.maxTokens,
      request.tools,
      request.toolChoice,
    );
    if (primary.ok) {
      return { ok: true, value: { model: resolution.value.id, stream: primary.value } };
    }
    if (!config().ollamaFallback) {
      return { ok: false, error: routeError(502, primary.error.message) };
    }
    const fallback = await startOllamaRemote(resolution.value.baseModel, request.messages, request.tools);
    if (fallback.ok) {
      return { ok: true, value: { model: resolution.value.id, stream: fallback.value } };
    }
    return { ok: false, error: routeError(502, fallback.error.message) };
  }

  const remote = await startOllamaRemote(resolution.value.baseModel, request.messages, request.tools);
  if (!remote.ok) {
    return { ok: false, error: routeError(statusForRemoteError(remote.error.message), remote.error.message) };
  }
  return { ok: true, value: { model: resolution.value.id, stream: remote.value } };
}

export function listVisibleModels(): Result<VisibleModel[]> {
  const local = listModels();
  if (!local.ok) {
    return local;
  }
  const items = local.value.map(toVisibleLocalModel);
  for (const model of config().cloudModels) {
    items.push(toVisibleCloudModel(model));
  }
  return { ok: true, value: dedupeVisibleModels(items) };
}

export function getVisibleModel(modelId: string): Result<VisibleModel> {
  const normalized = stripProviderPrefix(stripCloudSuffix(modelId));
  const exactLocal = findLocalManifest(modelId);
  if (exactLocal.ok) {
    return { ok: true, value: toVisibleLocalModel(exactLocal.value) };
  }

  const cloudMatch = config().cloudModels.find((model) => model === normalized);
  if (cloudMatch) {
    return { ok: true, value: toVisibleCloudModel(cloudMatch) };
  }

  return { ok: false, error: routeError(404, `model not found: ${modelId}`) };
}

export function routeModeFromHeader(header: string | null): RouteMode {
  if (header === "local" || header === "helix-cloud" || header === "ollama-remote") {
    return header;
  }
  return "auto";
}

function resolveRequest(modelId: string, routeMode: RouteMode): Result<
  | { kind: "local"; id: string; manifest: ModelManifest }
  | { kind: "helix-cloud"; id: string; baseModel: string }
  | { kind: "ollama-remote"; id: string; baseModel: string },
  RouteError
> {
  const cloudSuffix = hasCloudSuffix(modelId);
  const baseModel = stripProviderPrefix(stripCloudSuffix(modelId));

  if (routeMode === "local") {
    const manifest = findLocalManifest(modelId);
    return manifest.ok ? { ok: true, value: { kind: "local", id: normalizeDisplayId(manifest.value.id), manifest: manifest.value } } : { ok: false, error: routeError(404, `model not found: ${modelId}`) };
  }

  if (routeMode === "ollama-remote") {
    return { ok: true, value: { kind: "ollama-remote", id: normalizeRemoteDisplayId(modelId, false), baseModel } };
  }

  if (routeMode === "helix-cloud" || cloudSuffix) {
    if (!config().cloudModels.includes(baseModel)) {
      return { ok: false, error: routeError(404, `model "${baseModel}" not available via Helix cloud`) };
    }
    return { ok: true, value: { kind: "helix-cloud", id: normalizeRemoteDisplayId(modelId, true), baseModel } };
  }

  const local = findLocalManifest(modelId);
  if (local.ok) {
    return { ok: true, value: { kind: "local", id: normalizeDisplayId(local.value.id), manifest: local.value } };
  }

  return { ok: false, error: routeError(404, `model not found: ${modelId}`) };
}

async function startHelixCloud(
  model: string,
  messages: Message[],
  temperature?: number,
  maxTokens?: number,
  tools?: ToolDefinition[],
  toolChoice?: ToolChoice,
): Promise<Result<AsyncGenerator<CompletionChunk>>> {
  const current = config();
  if (!current.helixCloudBaseUrl) {
    return { ok: false, error: new Error("Helix cloud is not configured (set HELIX_CLOUD_BASE_URL)") };
  }
  if (!current.helixCloudApiKey) {
    return { ok: false, error: new Error("Helix cloud is not configured (set HELIX_CLOUD_API_KEY)") };
  }
  const request: {
    baseUrl: string;
    apiKey: string;
    model: string;
    messages: Array<Record<string, unknown>>;
    temperature?: number;
    maxTokens?: number;
    tools?: ToolDefinition[];
    toolChoice?: ToolChoice;
  } = {
    baseUrl: current.helixCloudBaseUrl,
    apiKey: current.helixCloudApiKey,
    model,
    messages: messages.map(toOpenAiMessage),
  };
  if (typeof temperature === "number") {
    request.temperature = temperature;
  }
  if (typeof maxTokens === "number") {
    request.maxTokens = maxTokens;
  }
  if (tools && tools.length > 0) {
    request.tools = tools.map(toOpenAiTool);
  }
  if (toolChoice !== undefined) {
    request.toolChoice = toolChoice;
  }
  return startHelixCloudCompletion(request);
}

async function startOllamaRemote(
  model: string,
  messages: Message[],
  tools?: ToolDefinition[],
): Promise<Result<AsyncGenerator<CompletionChunk>>> {
  const current = config();
  if (!current.ollamaRemoteBaseUrl) {
    return { ok: false, error: new Error("Ollama remote is not configured (set HELIX_OLLAMA_REMOTE_BASE_URL)") };
  }
  const request: {
    baseUrl: string;
    apiKey?: string;
    model: string;
    messages: Array<Record<string, unknown>>;
    tools?: ToolDefinition[];
  } = {
    baseUrl: current.ollamaRemoteBaseUrl,
    model,
    messages: messages.map(toOllamaMessage),
  };
  if (current.ollamaApiKey) {
    request.apiKey = current.ollamaApiKey;
  }
  if (tools && tools.length > 0) {
    request.tools = tools.map(toOllamaTool);
  }
  return startOllamaRemoteCompletion(request);
}

function findLocalManifest(id: string): Result<ModelManifest> {
  const candidates = [
    id,
    stripCloudSuffix(id),
    stripProviderPrefix(id),
    `ollama/${stripProviderPrefix(stripCloudSuffix(id))}`,
    `hf/${stripProviderPrefix(stripCloudSuffix(id))}`,
    `helix/${stripProviderPrefix(stripCloudSuffix(id))}`,
  ];
  for (const candidate of new Set(candidates)) {
    const model = getModel(candidate);
    if (model.ok) {
      return model;
    }
  }
  return { ok: false, error: routeError(404, `model not found: ${id}`) };
}

function toVisibleLocalModel(model: ModelManifest): VisibleModel {
  const displayId = normalizeDisplayId(model.id);
  return {
    id: displayId,
    ownedBy: model.registry,
    size: model.size,
    modifiedAt: model.pulledAt,
    details: {
      format: "gguf",
      family: parseFamily(model.name),
      families: [parseFamily(model.name)],
      parameter_size: parseParameterSize(`${model.name}:${model.tag}`),
      quantization_level: parseQuantization(model.path),
    },
  };
}

function toVisibleCloudModel(modelId: string): VisibleModel {
  const displayId = `${modelId}:cloud`;
  const family = parseFamily(modelId);
  const parameterSize = parseCloudParameterSize(modelId);
  return {
    id: displayId,
    ownedBy: "helix-cloud",
    size: 1,
    modifiedAt: new Date(0).toISOString(),
    details: {
      format: "cloud",
      family,
      families: [family],
      parameter_size: parameterSize,
      quantization_level: "CLOUD",
    },
  };
}

function dedupeVisibleModels(models: VisibleModel[]): VisibleModel[] {
  const byId = new Map<string, VisibleModel>();
  for (const model of models) {
    byId.set(model.id, model);
  }
  return [...byId.values()];
}

function hasCloudSuffix(modelId: string): boolean {
  return modelId.endsWith(":cloud");
}

function stripCloudSuffix(modelId: string): string {
  return hasCloudSuffix(modelId) ? modelId.slice(0, -":cloud".length) : modelId;
}

function stripProviderPrefix(modelId: string): string {
  for (const prefix of ["ollama/", "hf/", "helix/"]) {
    if (modelId.startsWith(prefix)) {
      return modelId.slice(prefix.length);
    }
  }
  return modelId;
}

function normalizeDisplayId(modelId: string): string {
  return stripProviderPrefix(stripCloudSuffix(modelId));
}

function normalizeRemoteDisplayId(modelId: string, cloud: boolean): string {
  const base = normalizeDisplayId(modelId);
  return cloud ? `${base}:cloud` : base;
}

function completionOpts(temperature: number | undefined, maxTokens: number | undefined): { temperature?: number; maxTokens?: number } {
  const opts: { temperature?: number; maxTokens?: number } = {};
  if (typeof temperature === "number") {
    opts.temperature = temperature;
  }
  if (typeof maxTokens === "number") {
    opts.maxTokens = maxTokens;
  }
  return opts;
}

function parseCloudParameterSize(modelId: string): string {
  const parsed = parseParameterSize(modelId);
  if (parsed) {
    return parsed;
  }
  const match = modelId.match(/(\d+(?:\.\d+)?)/);
  return match ? match[1]! : "";
}

function statusForRemoteError(message: string): number {
  return message.includes("not available") ? 404 : 502;
}

function routeError(status: number, message: string): RouteError {
  return Object.assign(new Error(message), { status });
}

async function* localStructuredStream(stream: AsyncGenerator<string>): AsyncGenerator<CompletionChunk> {
  for await (const chunk of stream) {
    yield { type: "text", text: chunk };
  }
}

async function* textOnly(stream: AsyncGenerator<CompletionChunk>): AsyncGenerator<string> {
  for await (const chunk of stream) {
    if (chunk.type === "text") {
      yield chunk.text;
    }
  }
}

function config(): RuntimeConfig {
  return {
    helixCloudBaseUrl: optionalEnv("HELIX_CLOUD_BASE_URL"),
    helixCloudApiKey: optionalEnv("HELIX_CLOUD_API_KEY"),
    ollamaRemoteBaseUrl: optionalEnv("HELIX_OLLAMA_REMOTE_BASE_URL"),
    ollamaApiKey: optionalEnv("OLLAMA_API_KEY"),
    ollamaFallback: optionalEnv("HELIX_OLLAMA_FALLBACK") === "true",
    cloudModels: parseCloudModels(optionalEnv("HELIX_CLOUD_MODELS")),
  };
}

function parseCloudModels(value: string | undefined): string[] {
  if (!value) {
    return [];
  }
  return value
    .split(",")
    .map((item) => stripProviderPrefix(stripCloudSuffix(item.trim())))
    .filter((item) => item.length > 0);
}

function optionalEnv(name: string): string | undefined {
  const value = process.env[name];
  return value && value.length > 0 ? value : undefined;
}

export function tagsPayloadModel(model: VisibleModel): {
  name: string;
  model: string;
  modified_at: string;
  size: number;
  digest: string;
  details: VisibleModel["details"];
} {
  return {
    name: model.id,
    model: model.id,
    modified_at: model.modifiedAt,
    size: model.size,
    digest: modelDigest(model.id),
    details: model.details,
  };
}
