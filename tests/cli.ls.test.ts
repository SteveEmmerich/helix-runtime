import { describe, expect, test } from "bun:test";
import { formatPulled, runLsWithStore } from "../src/cli/ls";
import type { ModelManifest } from "../src/types";

describe("cli ls", () => {
  test("empty manifest prints empty state with hints", () => {
    const output: string[] = [];
    const code = runLsWithStore(() => ({ ok: true, value: [] }), (line) => output.push(line), now());

    expect(code).toBe(0);
    expect(output).toEqual(["No models pulled yet.", "Try: ollpaca pull llama3.2:3b", "     ollpaca pull hf://Qwen/Qwen2.5-Coder-7B-Instruct-GGUF"]);
  });

  test("populated manifest prints formatted table", () => {
    const output: string[] = [];
    const code = runLsWithStore(() => ({ ok: true, value: [manifest("qwen2.5-coder", "7b", 4.1 * 1024 * 1024 * 1024, "hf")] }), (line) => output.push(line), now());

    expect(code).toBe(0);
    expect(output[0]).toBe("NAME                     TAG      SIZE     REGISTRY   PULLED");
    expect(output[1]).toBe("─────────────────────────────────────────────────────────────");
    expect(output[2]).toContain("qwen2.5-coder");
    expect(output[2]).toContain("7b");
    expect(output[2]).toContain("4.1 GB");
    expect(output[2]).toContain("hf");
  });

  test("relative time formatting", () => {
    const base = now();

    expect(formatPulled(new Date(base).toISOString(), base)).toBe("just now");
    expect(formatPulled(new Date(base - 5 * 60 * 1000).toISOString(), base)).toBe("5m ago");
    expect(formatPulled(new Date(base - 2 * 60 * 60 * 1000).toISOString(), base)).toBe("2h ago");
    expect(formatPulled(new Date(base - 25 * 60 * 60 * 1000).toISOString(), base)).toBe("yesterday");
    expect(formatPulled(new Date(base - 3 * 24 * 60 * 60 * 1000).toISOString(), base)).toBe("3 days ago");
  });
});

function now(): number {
  return new Date("2026-04-22T12:00:00.000Z").getTime();
}

function manifest(name: string, tag: string, size: number, registry: "hf" | "ollama"): ModelManifest {
  return {
    id: `${name}:${tag}`,
    name,
    tag,
    path: "/tmp/model.gguf",
    size,
    registry,
    pulledAt: new Date(now() - 2 * 60 * 60 * 1000).toISOString(),
    backend: "cpu",
  };
}
