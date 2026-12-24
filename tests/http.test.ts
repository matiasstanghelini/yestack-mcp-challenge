import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createHttpApp } from "../src/http/server.js";
import { Runtime } from "../src/runtime.js";

describe("console API", () => {
  let app: ReturnType<typeof createHttpApp>;
  beforeAll(async () => {
    const rt = await Runtime.create({ env: { RECON_PROVIDER: "offline", RECON_TRACE_FILE: path.join(mkdtempSync(path.join(os.tmpdir(), "recon-http-")), "t.jsonl") } });
    app = createHttpApp(rt);
  });
  const post = (p: string, body: unknown) => app.request(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("runs check_plan and serves the trace", async () => {
    const res = await post("/api/tools/check_plan", { task: "Release on Friday", approach: "Just merge to main" });
    expect(res.status).toBe(200);
    const trace: any = await res.json();
    expect(trace.result.verdict).toBe("conflict");
    const got = await app.request(`/api/traces/${trace.trace_id}`);
    expect(got.status).toBe(200);
  });

  it("filters traces by conflict and not_covered", async () => {
    await post("/api/tools/ask_recon", { question: "Which laptop should I order for a new designer?" });
    const conflicts: any = await (await app.request("/api/traces?outcome=conflict")).json();
    expect(conflicts.traces.length).toBeGreaterThan(0);
    expect(conflicts.traces.every((t: any) => t.verdict === "conflict")).toBe(true);
    const nc: any = await (await app.request("/api/traces?outcome=not_covered")).json();
    expect(nc.traces.every((t: any) => t.verdict === "not_covered")).toBe(true);
  });

  it("validates input and settings", async () => {
    expect((await post("/api/tools/ask_recon", {})).status).toBe(400);
    const bad = await app.request("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "anthropic" }) });
    expect(bad.status).toBe(400); // no key configured
    const ok = await app.request("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "offline", top_k: 4 }) });
    expect(ok.status).toBe(200);
    const s: any = await (await app.request("/api/settings")).json();
    expect(s.guardrails.top_k).toBe(4);
    expect(s.behaviour.version).toBe("behaviour-1.0.0");
  });

  it("returns 404 for unknown traces", async () => {
    expect((await app.request("/api/traces/nope")).status).toBe(404);
  });
});
