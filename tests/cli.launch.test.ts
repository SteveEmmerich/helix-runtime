import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { discoverWorkspaceTargets, runLaunchWithDeps } from "../src/cli/launch";

let stdout = "";
let stderr = "";
const tempWorkspaces: string[] = [];

describe("cli launch", () => {

  beforeEach(() => {
    stdout = "";
    stderr = "";
  });

  afterEach(() => {
    for (const workspace of tempWorkspaces.splice(0)) {
      Bun.spawnSync(["rm", "-rf", workspace]);
    }
  });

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

  test("discovers workspace launch manifest targets", async () => {
    const workspace = tempWorkspace("launch-manifest");
    await Bun.write(
      `${workspace}/ollpaca-launch.json`,
      JSON.stringify({
        targets: [
          {
            id: "helix-agent",
            name: "Helix-Agent",
            description: "First-party agent target",
            command: ["bun", "run", "scripts/launch.ts"],
          },
        ],
      }),
    );

    const result = await discoverWorkspaceTargets(
      [{ workspace, fallback: target("legacy", ["bun", "run", "scripts/launch.ts"]) }],
      {
        fileExists: async (path: string) => await Bun.file(path).exists(),
        readText: async (path: string) => await Bun.file(path).text(),
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value).toEqual([
      {
        id: "helix-agent",
        name: "Helix-Agent",
        description: "First-party agent target",
        command: ["bun", "run", "scripts/launch.ts"],
        cwd: workspace,
      },
    ]);
  });

  test("falls back to workspace heuristic when manifest is absent", async () => {
    const workspace = tempWorkspace("launch-fallback");
    await Bun.write(`${workspace}/scripts-launch-placeholder`, "ok");

    const result = await discoverWorkspaceTargets(
      [{ workspace, fallback: target("helix-agent", ["bun", "run", "scripts/launch.ts"]) }],
      {
        fileExists: async (path: string) => path === `${workspace}/scripts/launch.ts`,
        readText: async () => "",
      },
    );

    expect(result).toEqual({
      ok: true,
      value: [
        {
          id: "helix-agent",
          name: "helix-agent",
          description: "helix-agent target",
          command: ["bun", "run", "scripts/launch.ts"],
          cwd: workspace,
        },
      ],
    });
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

function tempWorkspace(prefix: string): string {
  const workspace = `${import.meta.dir}/tmp-${prefix}-${crypto.randomUUID()}`;
  Bun.spawnSync(["mkdir", "-p", workspace]);
  tempWorkspaces.push(workspace);
  return workspace;
}
