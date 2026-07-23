import { afterEach, describe, expect, test } from "bun:test";
import { runDoctorWithDeps } from "../../src/cli/doctor";
import { registerModel, resetModelStoreForTests } from "../../src/store/models";
import { rm, tempHome } from "../support";

describe("CLI e2e", () => {
  const homes: string[] = [];

  afterEach(async () => {
    resetModelStoreForTests();
    delete process.env.HELIX_HOME;
    for (const home of homes.splice(0)) {
      await rm(home);
    }
  });

  test("ollpaca ls empty state", async () => {
    const home = freshHome();
    const result = await runCli(["ls"], home);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("No models pulled yet");
    expect(result.stdout).toContain("ollpaca pull");
  });

  test("ollpaca ls with models", async () => {
    const home = freshHome();
    seedModel(home);
    const result = await runCli(["ls"], home);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("llama3.2");
    expect(result.stdout).toContain("3b");
    expect(result.stdout).toContain("ollama");
  });

  test("ollpaca doctor all green", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps({
      bunVersion: "1.3.2",
      detectBackend: () => ({ ok: true, value: "metal" }),
      architecture: () => ({ platform: "darwin", arch: "arm64" }),
      helixDir: () => "~/.helix",
      dbPath: () => "~/.helix/helix.db",
      listModels: () => ({ ok: true, value: [model()] }),
      portStatus: async () => ({ ok: true, value: "available" }),
      nodeLlamaBinary: async () => ({ ok: true, value: "mac-arm64-metal" }),
      nodeLlamaLoaded: async () => ({ ok: true, value: "loaded" }),
      writeTemp: async () => ({ ok: true, value: "~/.helix" }),
      write: (line) => output.push(line),
    });

    expect(code).toBe(0);
    expect(output.filter((line) => line.startsWith("✓"))).toHaveLength(9);
    expect(output.join("\n")).not.toContain("✗");
  });

  test("ollpaca doctor model missing", async () => {
    const home = freshHome();
    const result = await runCli(["doctor"], home);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("✗");
    expect(result.stdout).toContain("ollpaca pull");
  });

  test("ollpaca pull malformed ref", async () => {
    const home = freshHome();
    const result = await runCli(["pull", "badref"], home);

    expect(result.exitCode).toBe(1);
    expect(`${result.stdout}\n${result.stderr}`).toContain("error");
    expect(result.stdout).toContain("usage:");
  });

  function freshHome(): string {
    const home = tempHome("cli-e2e");
    homes.push(home);
    return home;
  }
});

async function runCli(args: string[], home: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["bun", "run", "src/cli/index.ts", ...args], {
    cwd: `${import.meta.dir}/../..`,
    env: { ...process.env, HELIX_HOME: home },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { exitCode, stdout, stderr };
}

function seedModel(home: string): void {
  process.env.HELIX_HOME = home;
  registerModel(model());
  resetModelStoreForTests();
}

function model() {
  return {
    id: "ollama/llama3.2:3b",
    name: "llama3.2",
    tag: "3b",
    path: "/tmp/helix-test/llama3.2-3b.gguf",
    size: 2_100_000_000,
    registry: "ollama" as const,
    pulledAt: new Date().toISOString(),
    backend: "cpu" as const,
  };
}
