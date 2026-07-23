import { describe, expect, test } from "bun:test";
import { formatProgressLine, runPullWithRegistry } from "../src/cli/pull";
import type { PullProgress } from "../src/types";

describe("cli pull", () => {
  test("progress bar renders correctly", () => {
    expect(formatProgressLine({ status: "pulling layer", layer: 1, totalLayers: 5, completed: 80, total: 100, percent: 80 })).toBe(
      "pulling layer 1/5 ████████░░  80%  80 B / 100 B",
    );
  });

  test("success message on completion", async () => {
    const output: string[] = [];
    const code = await runPullWithRegistry(["llama3.2:3b"], fakePull([{ status: "success" }]), (line) => output.push(line), missingModel);

    expect(code).toBe(0);
    expect(output.join("")).toContain("✓ pulled llama3.2:3b\n");
  });

  test("success message includes total size after progress", async () => {
    const output: string[] = [];
    const code = await runPullWithRegistry(
      ["llama3.2:3b"],
      fakePull([{ status: "pulling layer", layer: 1, totalLayers: 1, completed: 100, total: 100, percent: 100 }, { status: "success" }]),
      (line) => output.push(line),
      missingModel,
    );

    expect(code).toBe(0);
    expect(output.join("")).toContain("✓ pulled llama3.2:3b  (100 B)\n");
  });

  test("error message on failed pull", async () => {
    const output: string[] = [];
    const code = await runPullWithRegistry(["llama3.2:3b"], fakePull([{ status: "error: nope" }]), (line) => output.push(line), missingModel);

    expect(code).toBe(1);
    expect(output.join("")).toContain("error: nope\n");
  });

  test("already-pulled model prints skip message", async () => {
    const output: string[] = [];
    const code = await runPullWithRegistry(["llama3.2:3b"], fakePull([{ status: "success" }]), (line) => output.push(line), okModel);

    expect(code).toBe(0);
    expect(output.join("")).toBe("✓ llama3.2:3b already pulled — use ollpaca pull --force to re-pull\n");
  });

  test("--force bypasses already-pulled skip", async () => {
    const output: string[] = [];
    const code = await runPullWithRegistry(["--force", "llama3.2:3b"], fakePull([{ status: "success" }]), (line) => output.push(line), okModel);

    expect(code).toBe(0);
    expect(output.join("")).toContain("✓ pulled llama3.2:3b");
  });

  test("malformed ref prints usage hint", async () => {
    const output: string[] = [];
    const code = await runPullWithRegistry(["badref"], fakePull([]), (line) => output.push(line));

    expect(code).toBe(1);
    expect(output.join("")).toContain('error: could not parse model ref "badref"\n');
    expect(output.join("")).toContain("usage: ollpaca pull hf://org/repo\n");
  });

  test("mid-stream error prints failed file or layer", async () => {
    const output: string[] = [];
    const code = await runPullWithRegistry(["llama3.2:3b"], fakePull([{ status: "error: layer sha256:a failed" }]), (line) => output.push(line), missingModel);

    expect(code).toBe(1);
    expect(output.join("")).toContain("error: layer sha256:a failed\n");
  });

  test("runPullWithRegistry uses carriage returns for in-progress layers and newline on completion", async () => {
    const output: string[] = [];
    const code = await runPullWithRegistry(
      ["llama3.2:3b"],
      fakePull([
        { status: "pulling manifest" },
        { status: "pulling layer", layer: 1, totalLayers: 2, completed: 80, total: 100, percent: 80 },
        { status: "pulling layer", layer: 1, totalLayers: 2, completed: 100, total: 100, percent: 100 },
        { status: "success" },
      ]),
      (line) => output.push(line),
      missingModel,
    );

    expect(code).toBe(0);
    expect(output.join("")).toContain("pulling manifest...\n");
    expect(output.join("")).toContain("\rpulling layer 1/2 ████████░░  80%  80 B / 100 B");
    expect(output.join("")).toContain("\rpulling layer 1/2 ██████████ 100%  100 B / 100 B\n");
  });
});

function fakePull(events: PullProgress[]): (ref: string) => AsyncGenerator<PullProgress> {
  return async function* (_ref: string): AsyncGenerator<PullProgress> {
    for (const event of events) {
      yield event;
    }
  };
}

function okModel() {
  return {
    ok: true as const,
    value: {
      id: "llama3.2:3b",
      name: "llama3.2",
      tag: "3b",
      path: "/tmp/model.gguf",
      size: 1,
      registry: "ollama" as const,
      pulledAt: new Date().toISOString(),
      backend: "cpu" as const,
    },
  };
}

function missingModel() {
  return { ok: false as const, error: new Error("missing") };
}
