import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { runAgent } from "../src/cli/agent";

describe("cli agent", () => {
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

  test("prints a phase-appropriate stub message", () => {
    const code = runAgent();

    expect(code).toBe(1);
    expect(output).toContain("ollpaca agent is not available in Phase 1");
    expect(output).toContain("run: ollpaca serve");
  });
});
