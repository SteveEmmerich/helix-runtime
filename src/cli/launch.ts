import { helixDir } from "../store";
import type { Result } from "../types";

export type LaunchTarget = {
  id: string;
  name: string;
  description: string;
  command?: string[];
  cwd?: string;
  configureHint?: string;
};

type WorkspaceTargetCandidate = {
  workspace: string;
  fallback: LaunchTarget;
};

type WorkspaceDiscoveryDeps = {
  fileExists: (path: string) => Promise<boolean>;
  readText: (path: string) => Promise<string>;
};

type LaunchDeps = {
  loadTargets: () => Promise<Result<LaunchTarget[]>>;
  spawnLaunch: (cmd: string[], cwd?: string) => Promise<Result<number>>;
  writeStdout: (line: string) => void;
  writeStderr: (line: string) => void;
};

export async function runLaunch(args: string[]): Promise<number> {
  return runLaunchWithDeps(args, defaultDeps());
}

export async function runLaunchWithDeps(args: string[], deps: LaunchDeps): Promise<number> {
  const loaded = await deps.loadTargets();
  if (!loaded.ok) {
    deps.writeStderr(`error: ${loaded.error.message}\n`);
    return 1;
  }

  const targets = loaded.value;
  const targetId = args[0];

  if (!targetId) {
    writeTargets(targets, deps.writeStdout);
    return 1;
  }

  const target = targets.find((item) => item.id === targetId);
  if (!target) {
    deps.writeStderr(`error: launch target "${targetId}" is not configured\n`);
    writeTargets(targets, deps.writeStdout);
    return 1;
  }

  if (!target.command || target.command.length === 0) {
    deps.writeStderr(`error: launch target "${target.id}" is not ready on this machine\n`);
    if (target.configureHint) {
      deps.writeStderr(`${target.configureHint}\n`);
    }
    return 1;
  }

  deps.writeStdout(`Launching "${target.id}"...\n`);
  const launched = await deps.spawnLaunch(target.command, target.cwd);
  if (!launched.ok) {
    deps.writeStderr(`error: ${launched.error.message}\n`);
    return 1;
  }
  return launched.value;
}

export async function discoverWorkspaceTargets(
  candidates: WorkspaceTargetCandidate[],
  deps: WorkspaceDiscoveryDeps,
): Promise<Result<LaunchTarget[]>> {
  const discovered: LaunchTarget[] = [];

  for (const candidate of candidates) {
    const manifestPath = `${candidate.workspace}/ollpaca-launch.json`;
    if (await deps.fileExists(manifestPath)) {
      const manifestTargets = await loadManifestTargets(candidate.workspace, manifestPath, deps);
      if (!manifestTargets.ok) {
        return manifestTargets;
      }
      discovered.push(...manifestTargets.value);
      continue;
    }

    if (await deps.fileExists(`${candidate.workspace}/scripts/launch.ts`)) {
      discovered.push({
        ...candidate.fallback,
        cwd: candidate.workspace,
      });
    }
  }

  return { ok: true, value: dedupeTargets(discovered) };
}

function defaultDeps(): LaunchDeps {
  return {
    loadTargets,
    spawnLaunch,
    writeStdout: (line: string) => {
      process.stdout.write(line);
    },
    writeStderr: (line: string) => {
      process.stderr.write(line);
    },
  };
}

async function loadTargets(): Promise<Result<LaunchTarget[]>> {
  const fileTargets = await loadTargetsFromFile();
  if (!fileTargets.ok) {
    return fileTargets;
  }

  const workspaceTargets = await discoverWorkspaceTargets(workspaceCandidates(), {
    fileExists: async (path: string) => await Bun.file(path).exists(),
    readText: async (path: string) => await Bun.file(path).text(),
  });
  if (!workspaceTargets.ok) {
    return workspaceTargets;
  }

  return {
    ok: true,
    value: dedupeTargets([...workspaceTargets.value, ...fileTargets.value]),
  };
}

async function loadTargetsFromFile(): Promise<Result<LaunchTarget[]>> {
  const path = `${helixDir()}/launch-targets.json`;
  const file = Bun.file(path);
  if (!(await file.exists())) {
    return { ok: true, value: [] };
  }

  try {
    const parsed = JSON.parse(await file.text()) as unknown;
    if (!Array.isArray(parsed)) {
      return { ok: false, error: new Error(`invalid launch target registry: ${path}`) };
    }

    const targets: LaunchTarget[] = [];
    for (const item of parsed) {
      const target = normalizeTarget(item);
      if (!target.ok) {
        return target;
      }
      targets.push(target.value);
    }
    return { ok: true, value: targets };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

async function loadManifestTargets(
  workspace: string,
  manifestPath: string,
  deps: WorkspaceDiscoveryDeps,
): Promise<Result<LaunchTarget[]>> {
  try {
    const parsed = JSON.parse(await deps.readText(manifestPath)) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return { ok: false, error: new Error(`invalid launch manifest: ${manifestPath}`) };
    }

    const record = parsed as Record<string, unknown>;
    if (!Array.isArray(record.targets)) {
      return { ok: false, error: new Error(`launch manifest must include a targets array: ${manifestPath}`) };
    }

    const targets: LaunchTarget[] = [];
    for (const item of record.targets) {
      const target = normalizeTarget(item);
      if (!target.ok) {
        return target;
      }
      targets.push({
        ...target.value,
        cwd: target.value.cwd ?? workspace,
      });
    }
    return { ok: true, value: targets };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

function normalizeTarget(input: unknown): Result<LaunchTarget> {
  if (!input || typeof input !== "object") {
    return { ok: false, error: new Error("invalid launch target entry") };
  }

  const record = input as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.name !== "string" || typeof record.description !== "string") {
    return { ok: false, error: new Error("launch target entries must include id, name, and description") };
  }

  if (record.command !== undefined) {
    if (!Array.isArray(record.command) || record.command.some((entry) => typeof entry !== "string")) {
      return { ok: false, error: new Error(`launch target "${record.id}" has an invalid command`) };
    }
  }

  if (record.cwd !== undefined && typeof record.cwd !== "string") {
    return { ok: false, error: new Error(`launch target "${record.id}" has an invalid cwd`) };
  }

  if (record.configureHint !== undefined && typeof record.configureHint !== "string") {
    return { ok: false, error: new Error(`launch target "${record.id}" has an invalid configureHint`) };
  }

  return {
    ok: true,
    value: {
      id: record.id,
      name: record.name,
      description: record.description,
      command: record.command as string[] | undefined,
      cwd: record.cwd,
      configureHint: record.configureHint,
    },
  };
}

function workspaceCandidates(): WorkspaceTargetCandidate[] {
  return [
    ...workspaceFallbackCandidates(
      fallbackTarget(
        "helix-agent",
        "Helix-Agent",
        "First-party autonomous agent shell",
        "Set OLLPACA_HELIX_AGENT_PATH to a Helix-Agent workspace to launch it locally.",
      ),
      process.env.OLLPACA_HELIX_AGENT_PATH,
      [`${process.cwd()}/../helix-agent`, `${process.cwd()}/../helix-adk`, `${process.cwd()}/../helix-adk-agent-rename`],
    ),
    ...workspaceFallbackCandidates(
      fallbackTarget(
        "openclaw",
        "OpenClaw",
        "External agent target registered through the same launch path",
        "Register external targets in ~/.helix/launch-targets.json or set OLLPACA_OPENCLAW_PATH.",
      ),
      process.env.OLLPACA_OPENCLAW_PATH,
      [`${process.cwd()}/../openclaw`],
    ),
  ];
}

function workspaceFallbackCandidates(
  fallback: LaunchTarget,
  explicitPath: string | undefined,
  candidates: string[],
): WorkspaceTargetCandidate[] {
  const list: WorkspaceTargetCandidate[] = [];
  if (explicitPath) {
    list.push({ workspace: explicitPath, fallback });
  }
  for (const candidate of candidates) {
    list.push({ workspace: candidate, fallback });
  }
  return list;
}

function fallbackTarget(id: string, name: string, description: string, configureHint: string): LaunchTarget {
  return {
    id,
    name,
    description,
    command: ["bun", "run", "scripts/launch.ts"],
    configureHint,
  };
}

function dedupeTargets(targets: LaunchTarget[]): LaunchTarget[] {
  const seen = new Set<string>();
  const deduped: LaunchTarget[] = [];
  for (const target of targets) {
    if (seen.has(target.id)) {
      continue;
    }
    seen.add(target.id);
    deduped.push(target);
  }
  return deduped;
}

function writeTargets(targets: LaunchTarget[], write: (line: string) => void): void {
  write("Available launch targets:\n");
  for (const target of targets) {
    const status = target.command && target.command.length > 0 ? "ready" : "configure";
    write(`  ${target.id.padEnd(14)} ${status.padEnd(10)} ${target.description}\n`);
  }
}

async function spawnLaunch(cmd: string[], cwd?: string): Promise<Result<number>> {
  try {
    const proc = Bun.spawn({
      cmd,
      cwd,
      env: process.env,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    return { ok: true, value: await proc.exited };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
