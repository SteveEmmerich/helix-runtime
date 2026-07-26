import { detectBackend } from "../inference/hardware";
import { dbPath, helixDir } from "../store";
import { listModels } from "../store/models";
import type { HardwareBackend, ModelManifest, Result } from "../types";
import { checkPortStatus, doctorPortResult, type PortStatus } from "./port";

type DoctorCheck = {
  label: string;
  run: () => Promise<Result<string>>;
};

type DoctorDeps = {
  bunVersion: string;
  detectBackend: () => Result<HardwareBackend>;
  architecture: () => { platform: string; arch: string };
  helixDir: () => string;
  dbPath: () => string;
  listModels: () => Result<ModelManifest[]>;
  portStatus: (port: number) => Promise<Result<PortStatus>>;
  nodeLlamaBinary: () => Promise<Result<string>>;
  nodeLlamaLoaded: () => Promise<Result<string>>;
  writeTemp: (dir: string) => Promise<Result<string>>;
  write: (line: string) => void;
};

export async function runDoctor(): Promise<number> {
  return runDoctorWithDeps(defaultDeps());
}

export async function verifyNodeLlamaBinary(): Promise<Result<string>> {
  return nodeLlamaBinary();
}

export async function runDoctorWithDeps(deps: DoctorDeps): Promise<number> {
  const models = deps.listModels();
  const modelCount = models.ok ? models.value.length : 0;
  const checks: DoctorCheck[] = [
    { label: "Bun runtime", run: async () => ({ ok: true, value: deps.bunVersion }) },
    {
      label: "Architecture",
      run: async () => architectureResult(deps.architecture()),
    },
    {
      label: "Backend",
      run: async () => {
        const backend = deps.detectBackend();
        if (!backend.ok) return backend;
        return { ok: true, value: backend.value === "metal" ? "metal (Apple Silicon)" : backend.value };
      },
    },
    {
      label: "Helix home",
      run: async () => {
        const dir = deps.helixDir();
        const writable = await deps.writeTemp(dir);
        if (!writable.ok) return writable;
        return { ok: true, value: `${dir} (writable)` };
      },
    },
    {
      label: "Database",
      run: async () => {
        if (!models.ok) return models;
        return { ok: true, value: `${deps.dbPath()} (${modelCount} ${modelCount === 1 ? "model" : "models"})` };
      },
    },
    {
      label: "Port 11434",
      run: async () => {
        const status = await deps.portStatus(11434);
        return status.ok ? doctorPortResult(status.value) : status;
      },
    },
    { label: "llama.cpp binary", run: () => deps.nodeLlamaBinary() },
    { label: "node-llama-cpp", run: () => deps.nodeLlamaLoaded() },
    {
      label: modelCount === 0 ? "No models pulled" : "Models",
      run: async () => (modelCount === 0 ? { ok: false, error: new Error("run: ollpaca pull llama3.2:3b") } : { ok: true, value: `${modelCount} available` }),
    },
  ];

  deps.write("ollpaca doctor");
  deps.write("────────────────────────────────");
  let issues = 0;
  for (const check of checks) {
    const result = await check.run();
    if (result.ok) {
      deps.write(`✓ ${check.label.padEnd(18)} ${result.value}`);
    } else {
      issues += 1;
      deps.write(`✗ ${check.label.padEnd(18)} ${result.error.message}`);
    }
  }
  deps.write("────────────────────────────────");
  deps.write(issues === 0 ? "No issues found." : `${issues} ${issues === 1 ? "issue" : "issues"} found. Run ollpaca pull to get started.`);
  return issues === 0 ? 0 : 1;
}

function defaultDeps(): DoctorDeps {
  return {
    bunVersion: Bun.version,
    detectBackend,
    architecture: () => ({ platform: process.platform, arch: process.arch }),
    helixDir,
    dbPath,
    listModels,
    portStatus: checkPortStatus,
    nodeLlamaBinary,
    nodeLlamaLoaded,
    writeTemp,
    write: (line: string) => console.log(line),
  };
}

async function writeTemp(dir: string): Promise<Result<string>> {
  const path = `${dir}/.doctor-${crypto.randomUUID()}`;
  try {
    await Bun.write(path, "ok");
    Bun.spawnSync(["rm", "-f", path]);
    return { ok: true, value: dir };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

async function nodeLlamaLoaded(): Promise<Result<string>> {
  try {
    await import("node-llama-cpp");
    return { ok: true, value: "loaded" };
  } catch (error) {
    return { ok: false, error: toError(error) };
  }
}

async function nodeLlamaBinary(): Promise<Result<string>> {
  const baseDir = "node_modules/node-llama-cpp";
  const binsDir = `${baseDir}/bins`;
  const binFiles = listFiles(binsDir);
  if (!binFiles.ok) {
    return binFiles;
  }

  const expectedPackage = expectedBinaryPackage();
  const packageFiles = expectedPackage ? listFiles(`node_modules/${expectedPackage}`) : { ok: true as const, value: [] as string[] };
  if (!packageFiles.ok) {
    return packageFiles;
  }

  const candidateFiles = packageFiles.value.length > 0 ? packageFiles.value : binFiles.value;
  if (candidateFiles.length === 0 || onlyMovedMarkers(candidateFiles)) {
    const localBuildFiles = listFiles(`${baseDir}/llama/localBuilds`);
    if (localBuildFiles.ok && localBuildFiles.value.some((path) => path.includes("x86_64"))) {
      return { ok: false, error: new Error("wrong arch (x86_64) — reinstall Bun for arm64") };
    }
    if (expectedPackage) {
      return { ok: false, error: new Error(`optional package missing (${expectedPackage}) — run: bun install`) };
    }
    return { ok: false, error: new Error("not found — run: bun install") };
  }

  const detected = detectBinaryTarget(candidateFiles);
  if (!detected.ok) {
    return detected;
  }
  return { ok: true, value: detected.value };
}

function architectureResult(architecture: { platform: string; arch: string }): Result<string> {
  if (architecture.platform === "darwin" && architecture.arch !== "arm64") {
    return { ok: false, error: new Error("running under Rosetta — reinstall Bun for Apple Silicon") };
  }
  return { ok: true, value: architecture.arch };
}

function listFiles(dir: string): Result<string[]> {
  const result = Bun.spawnSync(["find", dir, "-type", "f"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    const stderr = result.stderr.toString().trim();
    if (stderr.includes("No such file or directory")) {
      return { ok: true, value: [] };
    }
    return { ok: false, error: new Error(stderr || `failed to inspect ${dir}`) };
  }
  const output = result.stdout.toString().trim();
  return { ok: true, value: output ? output.split("\n") : [] };
}

function expectedBinaryPackage(): string | null {
  if (process.platform === "darwin" && process.arch === "arm64") {
    return "@node-llama-cpp/mac-arm64-metal";
  }
  if (process.platform === "darwin" && process.arch === "x64") {
    return "@node-llama-cpp/mac-x64";
  }
  if (process.platform === "linux" && process.arch === "x64") {
    return "@node-llama-cpp/linux-x64";
  }
  if (process.platform === "linux" && process.arch === "arm64") {
    return "@node-llama-cpp/linux-arm64";
  }
  if (process.platform === "win32" && process.arch === "x64") {
    return "@node-llama-cpp/win-x64";
  }
  if (process.platform === "win32" && process.arch === "arm64") {
    return "@node-llama-cpp/win-arm64";
  }
  return null;
}

function onlyMovedMarkers(paths: string[]): boolean {
  return paths.length > 0 && paths.every((path) => path.endsWith(".moved.txt"));
}

function detectBinaryTarget(paths: string[]): Result<string> {
  const normalized = paths.map((path) => path.toLowerCase());
  const archInfo = inspectArch(paths);
  if (!archInfo.ok) {
    return archInfo;
  }
  if (normalized.some((path) => path.includes("x86_64")) || archInfo.value.includes("x86_64")) {
    return { ok: false, error: new Error("wrong arch (x86_64) — reinstall Bun for arm64") };
  }
  if (normalized.some((path) => path.includes("mac-arm64-metal"))) {
    return { ok: true, value: "mac-arm64-metal" };
  }
  if (normalized.some((path) => path.includes("mac") && path.includes("arm64") && path.includes("metal"))) {
    return { ok: true, value: "mac-arm64-metal" };
  }
  if (normalized.some((path) => path.includes("linux") && path.includes("cuda"))) {
    return { ok: true, value: "linux-cuda" };
  }
  if (normalized.some((path) => path.includes("linux") && path.includes("cpu"))) {
    return { ok: true, value: "linux-cpu" };
  }
  return { ok: true, value: basename(paths[0] ?? "unknown") };
}

function inspectArch(paths: string[]): Result<string> {
  if (paths.length === 0) {
    return { ok: true, value: "" };
  }
  const result = Bun.spawnSync(["file", paths[0]!], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    return { ok: true, value: "" };
  }
  return { ok: true, value: result.stdout.toString() };
}

function basename(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
