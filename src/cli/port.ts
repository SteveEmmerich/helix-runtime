import type { Result } from "../types";

export type PortStatus = "available" | "ollpaca" | "other-service" | "unknown-process";

type PortCheckDeps = {
  connect: (port: number) => Promise<Result<void>>;
  fetchVersion: (port: number) => Promise<Result<unknown>>;
};

export async function checkPortStatus(port: number, deps: PortCheckDeps = defaultDeps()): Promise<Result<PortStatus>> {
  const connected = await deps.connect(port);
  if (!connected.ok) {
    return { ok: true, value: "available" };
  }

  const version = await deps.fetchVersion(port);
  if (!version.ok) {
    return { ok: true, value: "unknown-process" };
  }

  const body = version.value as { name?: unknown; version?: unknown };
  if (body.name === "ollpaca" || body.name === "helix") {
    return { ok: true, value: "ollpaca" };
  }
  if (typeof body.version === "string") {
    return { ok: true, value: "other-service" };
  }
  return { ok: true, value: "unknown-process" };
}

export function servePortMessages(status: Exclude<PortStatus, "available">, port: number): string[] {
  if (status === "ollpaca") {
    return [`ollpaca is already running on port ${port}`, "run: ollpaca doctor  to check status"];
  }
  if (status === "other-service") {
    return [
      `error: port ${port} is in use by another service (Ollama or other)`,
      "stop it first: ollama stop",
      `or run ollpaca on a different port: HELIX_PORT=${port + 1} ollpaca serve`,
    ];
  }
  return [`error: port ${port} is in use by an unknown process`, `try: lsof -i :${port}  to identify it`];
}

export function doctorPortResult(status: PortStatus): Result<string> {
  if (status === "available") {
    return { ok: true, value: "available" };
  }
  if (status === "ollpaca") {
    return { ok: true, value: "ollpaca already serving" };
  }
  if (status === "other-service") {
    return { ok: false, error: new Error("in use by another service (ollama stop)") };
  }
  return { ok: false, error: new Error("in use by unknown process") };
}

function defaultDeps(): PortCheckDeps {
  return {
    connect: connectPort,
    fetchVersion,
  };
}

async function connectPort(port: number): Promise<Result<void>> {
  try {
    const socket = await Bun.connect({
      hostname: "127.0.0.1",
      port,
      socket: {
        data() {
          return;
        },
      },
    });
    socket.end();
    return { ok: true, value: undefined };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

async function fetchVersion(port: number): Promise<Result<unknown>> {
  try {
    const response = await fetch(`http://localhost:${port}/api/version`);
    if (!response.ok) {
      return { ok: false, error: new Error(`version check failed: ${response.status}`) };
    }
    return { ok: true, value: await response.json() };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
