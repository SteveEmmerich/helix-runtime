import { afterEach, describe, expect, test } from "bun:test";
import { detectBackend, resetHardwareCache, setHardwareProbe } from "../src/inference/hardware";

describe("hardware detection", () => {
  const originalPlatform = process.platform;
  const originalArch = process.arch;

  afterEach(() => {
    mockProcess(originalPlatform, originalArch);
    setHardwareProbe(undefined);
    resetHardwareCache();
  });

  test("detects metal on darwin arm64", () => {
    mockProcess("darwin", "arm64");
    const result = detectBackend();
    expect(result).toEqual({ ok: true, value: "metal" });
  });

  test("detects cuda on linux with nvidia-smi", () => {
    mockProcess("linux", "x64");
    setHardwareProbe({ hasNvidiaSmi: () => true, hasNvidiaDevice: () => false });
    const result = detectBackend();
    expect(result).toEqual({ ok: true, value: "cuda" });
  });

  test("falls back to cpu on linux without nvidia", () => {
    mockProcess("linux", "x64");
    setHardwareProbe({ hasNvidiaSmi: () => false, hasNvidiaDevice: () => false });
    const result = detectBackend();
    expect(result).toEqual({ ok: true, value: "cpu" });
  });

  test("always returns Result shape", () => {
    mockProcess("freebsd", "x64");
    const result = detectBackend();
    expect("ok" in result).toBe(true);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(["metal", "cuda", "cpu"]).toContain(result.value);
    }
  });
});

function mockProcess(platform: string, arch: string): void {
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
  Object.defineProperty(process, "arch", { value: arch, configurable: true });
}
