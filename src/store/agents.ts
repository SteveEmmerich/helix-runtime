import type { Result } from "../types";

export function listAgents(): Result<[]> {
  return { ok: true, value: [] };
}
