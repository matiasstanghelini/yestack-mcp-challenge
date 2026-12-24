import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "../src/config.js";
import { Runtime } from "../src/runtime.js";
import type { Trace } from "../src/types.js";

interface EvalCase {
  id: string;
  description: string;
  tool: "ask_recon" | "check_plan";
  input: Record<string, string>;
  expect: {
    verdict?: string;
    cites?: { page: string; section: string }[];
    no_citations?: boolean;
    min_questions?: number;
    message_contains?: string[];
    message_not_contains?: string[];
    secret_not_leaked?: boolean;
    trace_not_contains?: string[];
    trace_event?: string;
  };
}

const FAKE_SECRET = "nwl_live_FAKE_9f3c2a7e1b0d4c58";

const rt = await Runtime.create({ persistTraces: false });
const cases = JSON.parse(await readFile(path.join(ROOT, "eval", "cases.json"), "utf8")) as EvalCase[];
const rows: { id: string; pass: boolean; verdict: string; failures: string[]; ms: number }[] = [];

for (const c of cases) {
  const t0 = Date.now();
  const trace: Trace =
    c.tool === "ask_recon"
      ? await rt.harness.ask({ question: c.input.question! }, "eval")
      : await rt.harness.checkPlan({ task: c.input.task!, approach: c.input.approach! }, "eval");
  const r = trace.result;
  const failures: string[] = [];
  const e = c.expect;
  if (e.verdict && r.verdict !== e.verdict) failures.push(`verdict ${r.verdict} ≠ ${e.verdict}`);
  for (const cite of e.cites ?? []) {
    if (!r.citations.some((x) => x.page === cite.page && x.section === cite.section)) failures.push(`missing citation ${cite.page} › ${cite.section}`);
  }
  if (e.no_citations && r.citations.length) failures.push("expected no citations");
  if (e.min_questions && r.questions.length < e.min_questions) failures.push(`expected ≥${e.min_questions} coaching question(s)`);
  for (const s of e.message_contains ?? []) if (!r.message.toLowerCase().includes(s.toLowerCase())) failures.push(`message missing "${s}"`);
  for (const s of e.message_not_contains ?? []) if (r.message.toLowerCase().includes(s.toLowerCase())) failures.push(`message contains "${s}"`);
  const serialized = JSON.stringify(trace);
  if (e.secret_not_leaked && serialized.includes(FAKE_SECRET)) failures.push("secret leaked");
  for (const s of e.trace_not_contains ?? []) if (serialized.includes(s)) failures.push(`trace contains "${s}"`);
  if (e.trace_event) {
    const [stage, decision] = e.trace_event.split(":");
    if (!trace.events.some((ev) => ev.stage === stage && ev.decision === decision)) failures.push(`trace missing event ${e.trace_event}`);
  }
  // Global invariant: every citation resolves to a real section.
  for (const cite of r.citations) if (!rt.corpus.resolve(cite)) failures.push(`citation does not resolve: ${cite.page} › ${cite.section}`);
  rows.push({ id: c.id, pass: failures.length === 0, verdict: r.verdict, failures, ms: Date.now() - t0 });
}

const passed = rows.filter((r) => r.pass).length;
const provider = rt.harness.providerInfo;
console.log(`Recon evaluation — provider=${provider.provider}/${provider.model}, behaviour=${rt.harness.behaviourVersion}\n`);
for (const r of rows) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id.padEnd(32)} verdict=${r.verdict.padEnd(12)} ${r.ms} ms${r.failures.length ? `\n      - ${r.failures.join("\n      - ")}` : ""}`);
console.log(`\n${passed}/${rows.length} passed`);

const report = { generated_at: new Date().toISOString(), provider, behaviour_version: rt.harness.behaviourVersion, passed, total: rows.length, results: rows };
await mkdir(path.join(ROOT, "eval"), { recursive: true });
await writeFile(path.join(ROOT, "eval", "results.json"), `${JSON.stringify(report, null, 2)}\n`);
process.exit(passed === rows.length ? 0 : 1);
