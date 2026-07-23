import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { runLaunch } from "../src/cli/launch";

describe("cli launch", () => {
  const originalError = console.error;
  let output = "";

  beforeEach(() => {
    output = "";
    console.error = (...args: unknown[]) => {
      output += `${args.join(" ")}\n`;
    };
  });

  afterEach(() => {
    console.error = originalError;
  });

  test("prints a generic launch stub when no target is provided", () => {
    const code = runLaunch([]);

    expect(code).toBe(1);
    expect(output).toContain("ollpaca launch is not available in Phase 1");
    expect(output).toContain("planned: generic launch targets");
  });

  test("keeps launch target handling generic", () => {
    const code = runLaunch(["helix-agent"]);

    expect(code).toBe(1);
    expect(output).toContain('launch target "helix-agent" is not configured yet');
    expect(output).not.toContain("special");
  });
});
