import { Elysia } from "elysia";

// PHASE-STUB: Phase 3 — Helix-native agent routes are scaffolded until agent runtime lands.
export const helixRoutes = new Elysia({ prefix: "/helix/v1" })
  .post("/agent/run", ({ set }) => notImplemented(set))
  .get("/agent/ls", ({ set }) => notImplemented(set))
  .post("/agent/spawn", ({ set }) => notImplemented(set))
  .get("/agent/:id/status", ({ set }) => notImplemented(set));

function notImplemented(set: { status?: number | string }): { error: string } {
  set.status = 501;
  return { error: "Not Implemented" };
}
