import { describe, expect, test } from "bun:test";
import { checkPortStatus, doctorPortResult, servePortMessages } from "../src/cli/port";

describe("cli port checks", () => {
  test("available when TCP connect fails", async () => {
    const result = await checkPortStatus(11434, deps({ connect: false }));
    expect(result).toEqual({ ok: true, value: "available" });
  });

  test("detects helix server", async () => {
    const result = await checkPortStatus(11434, deps({ connect: true, body: { name: "helix", version: "0.1.0" } }));
    expect(result).toEqual({ ok: true, value: "helix" });
  });

  test("detects another HTTP service", async () => {
    const result = await checkPortStatus(11434, deps({ connect: true, body: { version: "0.9.0" } }));
    expect(result).toEqual({ ok: true, value: "other-service" });
  });

  test("detects unknown process when HTTP check fails", async () => {
    const result = await checkPortStatus(11434, deps({ connect: true, fetchFails: true }));
    expect(result).toEqual({ ok: true, value: "unknown-process" });
  });

  test("serve messages distinguish conflicts", () => {
    expect(servePortMessages("helix", 11434)).toEqual(["helix is already running on port 11434", "run: helix doctor  to check status"]);
    expect(servePortMessages("other-service", 11434)).toEqual([
      "error: port 11434 is in use by another service (Ollama or other)",
      "stop it first: ollama stop",
      "or run helix on a different port: HELIX_PORT=11435 helix serve",
    ]);
    expect(servePortMessages("unknown-process", 11434)).toEqual(["error: port 11434 is in use by an unknown process", "try: lsof -i :11434  to identify it"]);
  });

  test("doctor result distinguishes port statuses", () => {
    expect(doctorPortResult("available")).toEqual({ ok: true, value: "available" });
    expect(doctorPortResult("helix")).toEqual({ ok: true, value: "helix already serving" });
    expect(doctorPortResult("other-service")).toEqual({ ok: false, error: new Error("in use by another service (ollama stop)") });
    expect(doctorPortResult("unknown-process")).toEqual({ ok: false, error: new Error("in use by unknown process") });
  });
});

function deps(options: { connect: boolean; body?: unknown; fetchFails?: boolean }) {
  return {
    connect: async () => (options.connect ? { ok: true as const, value: undefined } : { ok: false as const, error: new Error("ECONNREFUSED") }),
    fetchVersion: async () => {
      if (options.fetchFails) {
        return { ok: false as const, error: new Error("not http") };
      }
      return { ok: true as const, value: options.body };
    },
  };
}
