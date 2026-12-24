import { existsSync } from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { z } from "zod";
import { ROOT } from "../config.js";
import { redact } from "../safety/redact.js";
import { Runtime } from "../runtime.js";

const askBody = z.object({ question: z.string().min(1) });
const planBody = z.object({ task: z.string().min(1), approach: z.string().min(1) });
const settingsBody = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  max_tokens: z.number().int().positive().max(200000).optional(),
  timeout_ms: z.number().int().positive().max(600000).optional(),
  top_k: z.number().int().min(1).max(12).optional(),
});

/** Operator API for the console. Users reach Recon through MCP; this is for inspecting it. */
export function createHttpApp(rt: Runtime): Hono {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true, provider: rt.harness.providerInfo, behaviour_version: rt.harness.behaviourVersion }));

  app.get("/api/settings", (c) =>
    c.json({
      provider: rt.currentProvider,
      model: rt.harness.providerInfo.model,
      providers: rt.providers(),
      guardrails: { max_tokens: rt.harness.settings.maxTokens, timeout_ms: rt.harness.settings.timeoutMs, top_k: rt.harness.settings.topK },
      behaviour: rt.behaviour,
    }),
  );

  app.put("/api/settings", async (c) => {
    const parsed = settingsBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, 400);
    const b = parsed.data;
    if (b.provider) {
      const r = rt.setProvider(b.provider, b.model);
      if (!r.ok) return c.json({ error: r.error }, 400);
    }
    const options: Partial<{ maxTokens: number; timeoutMs: number; topK: number }> = {};
    if (b.max_tokens !== undefined) options.maxTokens = b.max_tokens;
    if (b.timeout_ms !== undefined) options.timeoutMs = b.timeout_ms;
    if (b.top_k !== undefined) options.topK = b.top_k;
    rt.harness.update({ options });
    return c.json({ ok: true });
  });

  app.get("/api/pages", (c) => c.json({ pages: rt.corpus.pages, sections: rt.corpus.sections.map((s) => ({ ...s, text: redact(s.text).text })) }));

  app.post("/api/tools/ask_recon", async (c) => {
    const parsed = askBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "question is required" }, 400);
    return c.json(await rt.harness.ask(parsed.data, "console"));
  });

  app.post("/api/tools/check_plan", async (c) => {
    const parsed = planBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "task and approach are required" }, 400);
    return c.json(await rt.harness.checkPlan(parsed.data, "console"));
  });

  app.get("/api/traces", (c) => {
    const outcome = c.req.query("outcome") as "blocked" | "modified" | "not_covered" | "conflict" | undefined;
    const tool = c.req.query("tool") || undefined;
    const limit = Number(c.req.query("limit") ?? 50);
    const traces = rt.store.list({ outcome: outcome || undefined, tool, limit });
    return c.json({
      traces: traces.map((t) => ({
        trace_id: t.trace_id,
        tool: t.tool,
        source: t.source,
        started_at: t.started_at,
        duration_ms: t.duration_ms,
        input: t.input,
        status: t.result.status,
        verdict: t.result.verdict,
        flags: t.result.flags,
        modified: t.events.some((e) => e.decision === "modified"),
        provider: t.result.provider,
      })),
    });
  });

  app.get("/api/traces/:id", (c) => {
    const t = rt.store.get(c.req.param("id"));
    return t ? c.json(t) : c.json({ error: "trace not found" }, 404);
  });

  const webDist = path.join(ROOT, "web", "dist");
  if (existsSync(webDist)) {
    const rel = path.relative(process.cwd(), webDist) || ".";
    app.use("/*", serveStatic({ root: rel }));
    app.get("/*", serveStatic({ root: rel, path: "index.html" }));
  }
  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const rt = await Runtime.create();
  if (rt.providerWarning) console.error(`[recon] ${rt.providerWarning}`);
  const app = createHttpApp(rt);
  serve({ fetch: app.fetch, port: rt.config.PORT }, (info) => {
    console.error(`[recon] console + API on http://localhost:${info.port} (provider=${rt.harness.providerInfo.provider})`);
  });
}
