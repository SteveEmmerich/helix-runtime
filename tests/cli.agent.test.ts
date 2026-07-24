import { beforeEach, describe, expect, test } from "bun:test";
import { runAgentWithDeps } from "../src/cli/agent";

describe("cli agent", () => {
  let stdout = "";
  let stderr = "";

  beforeEach(() => {
    stdout = "";
    stderr = "";
  });

  test("launches helix-agent through the generic launch path", async () => {
    const launches: string[][] = [];
    const code = await runAgentWithDeps({
      runLaunch: async (args: string[]) => {
        launches.push(args);
        return 0;
      },
      writeStdout: (line: string) => {
        stdout += line;
      },
      writeStderr: (line: string) => {
        stderr += line;
      },
    });

    expect(code).toBe(0);
    expect(launches).toEqual([["helix-agent"]]);
    expect(stdout).toContain('Starting agent target "helix-agent"...');
    expect(stderr).toBe("");
  });

  test("surfaces generic launch failures with a helpful fallback hint", async () => {
    const code = await runAgentWithDeps({
      runLaunch: async () => 1,
      writeStdout: (line: string) => {
        stdout += line;
      },
      writeStderr: (line: string) => {
        stderr += line;
      },
    });

    expect(code).toBe(1);
    expect(stderr).toContain("agent target is not available");
    expect(stderr).toContain("run: ollpaca launch");
  });
});
