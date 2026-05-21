import type { ModelRef, PullProgress } from "../types";

// PHASE-STUB: Phase 4 — helix registry pull will target Helixcloud.
export async function* pull(_ref: ModelRef): AsyncGenerator<PullProgress> {
  yield { status: "error: helix registry is not implemented" };
}
