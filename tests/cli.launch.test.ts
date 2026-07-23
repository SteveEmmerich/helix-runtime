import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { runLaunchWithDeps } from "../src/cli/launch";

let stdout = "";
let stderr = "";

describe("cli launch", () => {

  beforeEach(() => {
    stdout = "";
    stderr = "";
  });

  afterEach(() => {});

  test("lists available launch targets when no target is provided", async () => {
    const code = await runLaunchWithDeps([], deps());

    expect(code).toBe(1);
    expect(stdout).toContain("Available launch targets:");
    expect(stdout).toContain("helix-agent");
    expect(stdout).toContain("openclaw");
  });

  test("launches a configured target through generic registry data", async () => {
    const launches: Array<{ cmd: string[]; cwd?: string }> = [];
    const code = await runLaunchWithDeps(
      ["helix-agent"],
      deps({
        targets: [
          target("helix-agent", ["bun", "run", "scripts/launch.ts"], "/tmp/helix-agent"),
          target("openclaw", ["bun", "run", "openclaw.ts"]),
        ],
        spawnLaunch: async (cmd, cwd) => {
          launches.push({ cmd, cwd });
          return { ok: true, value: 0 };
        },
      }),
    );

    expect(code).toBe(0);
    expect(stdout).toContain('Launching "helix-agent"...');
    expect(launches).toEqual([{ cmd: ["bun", "run", "scripts/launch.ts"], cwd: "/tmp/helix-agent" }]);
  });

  test("unknown target prints available targets", async () => {
    const code = await runLaunchWithDeps(["ghost-agent"], deps());

    expect(code).toBe(1);
    expect(stderr).toContain('launch target "ghost-agent" is not configured');
    expect(stdout).toContain("Available launch targets:");
  });

  test("configured target failure is surfaced cleanly", async () => {
    const code = await runLaunchWithDeps(
      ["helix-agent"],
      deps({
        targets: [target("helix-agent", ["bun", "run", "scripts/launch.ts"])],
        spawnLaunch: async () => ({ ok: false, error: new Error("missing workspace") }),
      }),
    );

    expect(code).toBe(1);
    expect(stderr).toContain("missing workspace");
  });
});

function deps(options?: {
  targets?: LaunchTarget[];
  spawnLaunch?: (cmd: string[], cwd?: string) => Promise<{ ok: true; value: number } | { ok: false; error: Error }>;
}) {
  return {
    loadTargets: async () => ({ ok: true as const, value: options?.targets ?? [target("helix-agent", ["bun", "run", "scripts/launch.ts"]), target("openclaw", ["bun", "run", "openclaw.ts"])] }),
    spawnLaunch:
      options?.spawnLaunch ??
      (async () => ({
        ok: true as const,
        value: 0,
      })),
    writeStdout: (line: string) => {
      stdout += line;
    },
    writeStderr: (line: string) => {
      stderr += line;
    },
  };
}

type LaunchTarget = {
  id: string;
  name: string;
  description: string;
  command: string[];
  cwd?: string;
};

function target(id: string, command: string[], cwd?: string): LaunchTarget {
  return {
    id,
    name: id,
    description: `${id} target`,
    command,
    cwd,
  };
}
