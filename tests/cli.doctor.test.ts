import { describe, expect, test } from "bun:test";
import { runDoctorWithDeps } from "../src/cli/doctor";
import type { HardwareBackend, ModelManifest, Result } from "../src/types";
import type { PortStatus } from "../src/cli/port";

describe("cli doctor", () => {
  test("all-pass output format exits 0", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(deps({ output, models: [model()] }));

    expect(code).toBe(0);
    expect(output[0]).toBe("ollpaca doctor");
    expect(output).toContain("✓ Bun runtime        1.3.2");
    expect(output).toContain("✓ Architecture       arm64");
    expect(output).toContain("✓ Backend            metal (Apple Silicon)");
    expect(output).toContain("✓ llama.cpp binary   mac-arm64-metal");
    expect(output).toContain("✓ node-llama-cpp     loaded");
    expect(output.at(-1)).toBe("No issues found.");
  });

  test("partial failure output exits 1", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(deps({ output, models: [], llama: { ok: false, error: new Error("missing") } }));

    expect(code).toBe(1);
    expect(output).toContain("✓ Architecture       arm64");
    expect(output).toContain("✗ node-llama-cpp     missing");
    expect(output).toContain("✗ No models pulled   run: ollpaca pull llama3.2:3b");
    expect(output.at(-1)).toBe("2 issues found. Run ollpaca pull to get started.");
  });

  test("backend failure path", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(deps({ output, models: [model()], backend: { ok: false, error: new Error("probe failed") } }));

    expect(code).toBe(1);
    expect(output).toContain("✗ Backend            probe failed");
  });

  test("home writability failure path", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(deps({ output, models: [model()], home: { ok: false, error: new Error("readonly") } }));

    expect(code).toBe(1);
    expect(output).toContain("✗ Helix home         readonly");
  });

  test("database failure path", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(deps({ output, list: { ok: false, error: new Error("db locked") } }));

    expect(code).toBe(1);
    expect(output).toContain("✗ Database           db locked");
  });

  test("port failure path for another service", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(deps({ output, models: [model()], port: { ok: true, value: "other-service" } }));

    expect(code).toBe(1);
    expect(output).toContain("✗ Port 11434         in use by another service (ollama stop)");
  });

  test("port success path when ollpaca is already serving", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(deps({ output, models: [model()], port: { ok: true, value: "ollpaca" } }));

    expect(code).toBe(0);
    expect(output).toContain("✓ Port 11434         ollpaca already serving");
  });

  test("binary missing path", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(
      deps({
        output,
        models: [model()],
        binary: { ok: false, error: new Error("not found — run: bun install") },
      }),
    );

    expect(code).toBe(1);
    expect(output).toContain("✗ llama.cpp binary   not found — run: bun install");
  });

  test("binary missing optional package path", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(
      deps({
        output,
        models: [model()],
        binary: { ok: false, error: new Error("optional package missing (@node-llama-cpp/mac-arm64-metal) — run: bun install") },
      }),
    );

    expect(code).toBe(1);
    expect(output).toContain("✗ llama.cpp binary   optional package missing (@node-llama-cpp/mac-arm64-metal) — run: bun install");
  });

  test("wrong architecture under Rosetta path", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(
      deps({
        output,
        models: [model()],
        architecture: { platform: "darwin", arch: "x64" },
      }),
    );

    expect(code).toBe(1);
    expect(output).toContain("✗ Architecture       running under Rosetta — reinstall Bun for Apple Silicon");
  });

  test("wrong binary architecture path", async () => {
    const output: string[] = [];
    const code = await runDoctorWithDeps(
      deps({
        output,
        models: [model()],
        binary: { ok: false, error: new Error("wrong arch (x86_64) — reinstall Bun for arm64") },
      }),
    );

    expect(code).toBe(1);
    expect(output).toContain("✗ llama.cpp binary   wrong arch (x86_64) — reinstall Bun for arm64");
  });
});

function deps(options: {
  output: string[];
  models?: ModelManifest[];
  list?: Result<ModelManifest[]>;
  backend?: Result<HardwareBackend>;
  architecture?: { platform: string; arch: string };
  home?: Result<string>;
  port?: Result<PortStatus>;
  llama?: Result<string>;
  binary?: Result<string>;
}) {
  return {
    bunVersion: "1.3.2",
    detectBackend: () => options.backend ?? { ok: true as const, value: "metal" as const },
    architecture: () => options.architecture ?? { platform: "darwin", arch: "arm64" },
    helixDir: () => "~/.helix",
    dbPath: () => "~/.helix/helix.db",
    listModels: () => options.list ?? { ok: true as const, value: options.models ?? [model()] },
    portStatus: async () => options.port ?? { ok: true as const, value: "available" as const },
    nodeLlamaLoaded: async () => options.llama ?? { ok: true as const, value: "loaded" },
    nodeLlamaBinary: async () => options.binary ?? { ok: true as const, value: "mac-arm64-metal" },
    writeTemp: async () => options.home ?? { ok: true as const, value: "~/.helix" },
    write: (line: string) => options.output.push(line),
  };
}

function model(): ModelManifest {
  return {
    id: "llama3.2:3b",
    name: "llama3.2",
    tag: "3b",
    path: "/tmp/model.gguf",
    size: 1,
    registry: "ollama",
    pulledAt: "2026-04-22T00:00:00.000Z",
    backend: "metal",
  };
}
