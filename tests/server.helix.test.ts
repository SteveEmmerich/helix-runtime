import { describe, expect, test } from "bun:test";
import { createServer } from "../src/server";

describe("helix native stubs", () => {
  const app = createServer();

  test("POST /helix/v1/agent/run returns 501", async () => {
    const res = await app.handle(new Request("http://localhost/helix/v1/agent/run", { method: "POST" }));
    expect(res.status).toBe(501);
  });

  test("GET /helix/v1/agent/ls returns 501", async () => {
    const res = await app.handle(new Request("http://localhost/helix/v1/agent/ls"));
    expect(res.status).toBe(501);
  });

  test("POST /helix/v1/agent/spawn returns 501", async () => {
    const res = await app.handle(new Request("http://localhost/helix/v1/agent/spawn", { method: "POST" }));
    expect(res.status).toBe(501);
  });

  test("GET /helix/v1/agent/:id/status returns 501", async () => {
    const res = await app.handle(new Request("http://localhost/helix/v1/agent/abc/status"));
    expect(res.status).toBe(501);
  });
});
