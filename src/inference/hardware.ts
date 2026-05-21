import type { HardwareBackend, Result } from "../types";

type HardwareProbe = {
  hasNvidiaSmi: () => boolean;
  hasNvidiaDevice: () => boolean;
};

let cached: Result<HardwareBackend> | undefined;
let probe: HardwareProbe | undefined;

export function detectBackend(): Result<HardwareBackend> {
  if (cached) {
    return cached;
  }

  if (process.platform === "darwin" && process.arch === "arm64") {
    cached = { ok: true, value: "metal" };
    return cached;
  }

  if (process.platform === "linux" && (activeProbe().hasNvidiaSmi() || activeProbe().hasNvidiaDevice())) {
    cached = { ok: true, value: "cuda" };
    return cached;
  }

  cached = { ok: true, value: "cpu" };
  return cached;
}

export function resetHardwareCache(): void {
  cached = undefined;
}

export function setHardwareProbe(next: HardwareProbe | undefined): void {
  probe = next;
  resetHardwareCache();
}

function activeProbe(): HardwareProbe {
  return probe ?? defaultProbe;
}

const defaultProbe: HardwareProbe = {
  hasNvidiaSmi: () => Bun.spawnSync(["sh", "-lc", "command -v nvidia-smi >/dev/null 2>&1"]).exitCode === 0,
  hasNvidiaDevice: () => Bun.spawnSync(["sh", "-lc", "test -e /dev/nvidia0"]).exitCode === 0,
};
