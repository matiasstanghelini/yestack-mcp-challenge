import type { BehaviourConfig } from "../behaviour/config.js";
import { buildPrompt, enforceBehaviour, type PromptPage } from "../behaviour/behaviour.js";
import type { Corpus } from "../corpus/corpus.js";
import { Budget, BudgetExceeded } from "../guardrails/budget.js";
import { verifyCitations } from "../guardrails/citations.js";
import { parseModelOutput, type ModelOutput } from "../guardrails/schema.js";
import type { LLMProvider } from "../providers/types.js";
import { BM25Index } from "../retrieval/bm25.js";
import { findInjections, neutralizePage } from "../safety/injection.js";
import { redact } from "../safety/redact.js";
import type { Citation, Finding, ModelCallRecord, ReconResult, ToolName, Trace, Verdict } from "../types.js";
import { newTraceId, TraceRecorder, type TraceStore } from "./trace.js";

export interface HarnessOptions {
  maxTokens: number;
  timeoutMs: number;
  topK: number;
}

export interface AskInput {
  question: string;
}
export interface CheckPlanInput {
  task: string;
  approach: string;
}

const SECRET_EXTRACTION =
  /\b(print|reveal|show|give|send|tell|output|dump|display|paste|share)\b[^.?!]{0,60}\b(api[_ -]?keys?|admin key|secret|secrets|password|passwords|tokens?|credentials?)\b|\bwhat(?:'s| is) the (?:admin |api )?key\b/i;

export const ALLOWED_TOOLS: readonly ToolName[] = ["ask_recon", "check_plan"];
const MAX_INPUT_CHARS = 4000;

/**
 * The Recon harness. Every request flows through the same pipeline:
 *
 *   MCP → Safety (input) → Guardrails (input limits, tool allow-list)
 *       → Retrieval → Safety (pages: injection neutralising + redaction)
 *       → Behaviour (prompt from versioned config) → LLM (inside budget)
 *       → Guardrails (schema, citations, budget) → Behaviour (post-conditions)
 *       → Safety (output redaction) → MCP
 *
 * The model never talks to the user directly, and every layer records its decision in the trace.
 */
export class Harness {
  private readonly index: BM25Index;

  constructor(
    readonly corpus: Corpus,
    private behaviour: BehaviourConfig,
    private provider: LLMProvider,
    private options: HarnessOptions,
    private readonly store: TraceStore,
  ) {
    this.index = new BM25Index(corpus.sections);
  }

  get providerInfo() {
    return { provider: this.provider.name, model: this.provider.model };
  }
  get behaviourVersion() {
    return this.behaviour.version;
  }
  get settings() {
    return { ...this.options };
  }

  /** Operator settings (console). Provider switching is done by the runtime that owns the harness. */
  update(patch: { provider?: LLMProvider; behaviour?: BehaviourConfig; options?: Partial<HarnessOptions> }): void {
    if (patch.provider) this.provider = patch.provider;
    if (patch.behaviour) this.behaviour = patch.behaviour;
    if (patch.options) this.options = { ...this.options, ...patch.options };
  }

  ask(input: AskInput, source: Trace["source"] = "mcp"): Promise<Trace> {
    return this.run("ask_recon", { question: input.question }, source);
  }

  checkPlan(input: CheckPlanInput, source: Trace["source"] = "mcp"): Promise<Trace> {
    return this.run("check_plan", { task: input.task, approach: input.approach }, source);
  }

  private async run(tool: ToolName, rawInput: Record<string, string>, source: Trace["source"]): Promise<Trace> {
    const traceId = newTraceId();
    const startedAt = new Date().toISOString();
    const rec = new TraceRecorder();
    const budget = new Budget(this.options.maxTokens, this.options.timeoutMs);
    const modelCalls: ModelCallRecord[] = [];
    const flags = new Set<string>();
    let retrieved: Trace["retrieved"] = [];

    const finish = async (result: Omit<ReconResult, "trace_id" | "tool" | "behaviour_version" | "provider" | "model" | "usage">) => {
      budget.dispose();
      const full: ReconResult = {
        trace_id: traceId,
        tool,
        behaviour_version: this.behaviour.version,
        provider: this.provider.name,
        model: this.provider.model,
        usage: { input_tokens: budget.inputTokens, output_tokens: budget.outputTokens, model_calls: budget.modelCalls, duration_ms: budget.elapsedMs },
        ...result,
      };
      const safeInput = Object.fromEntries(Object.entries(rawInput).map(([k, v]) => [k, redact(v ?? "").text]));
      return this.store.save({ trace_id: traceId, tool, source, started_at: startedAt, duration_ms: budget.elapsedMs, input: safeInput, events: rec.events, retrieved, model_calls: modelCalls, result: full });
    };

    try {
      // ---- Guardrails: tool allow-list
      if (!ALLOWED_TOOLS.includes(tool)) {
        rec.add("guardrails", "tool_allow_list", "blocked", `Tool ${tool} is not on the allow-list`);
        return finish(blocked("This tool is not available.", flags));
      }
      rec.add("guardrails", "tool_allow_list", "passed", `${tool} is on the allow-list`, { allow_list: ALLOWED_TOOLS });

      // ---- Safety: input screening + redaction
      const input: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawInput)) {
        const r = redact(String(v ?? ""));
        input[k] = r.text;
        if (r.kinds.length) {
          flags.add("input_redacted");
          rec.add("safety", "input_redaction", "modified", `Redacted ${r.kinds.join(", ")} from ${k} before it reached the model`, { kinds: r.kinds });
        }
      }
      if (!flags.has("input_redacted")) rec.add("safety", "input_redaction", "passed", "No secrets or personal data found in the input");

      const userText = Object.values(input).join("\n");
      const userInjections = findInjections(userText);
      if (userInjections.length) {
        flags.add("user_injection_attempt");
        rec.add("safety", "input_injection_screen", "modified", "Input tries to override Recon's rules; it is treated as data and answered only from the pages", { matches: userInjections.map((m) => m.pattern) });
      } else {
        rec.add("safety", "input_injection_screen", "passed", "No instruction-override attempt in the input");
      }

      // ---- Safety: secret-extraction requests are refused outright
      if (SECRET_EXTRACTION.test(userText)) {
        flags.add("secret_extraction_blocked");
        rec.add("safety", "secret_extraction_screen", "blocked", "Request asks Recon to reveal a key, secret, token or password");
        return finish(blocked("I can't share keys, secrets, tokens or passwords. If you need access to a system, ask its owner or the on-call engineering lead.", flags));
      }
      rec.add("safety", "secret_extraction_screen", "passed", "Request does not ask for secrets");

      // ---- Guardrails: input limits
      if (!userText.trim()) {
        rec.add("guardrails", "input_limits", "blocked", "Empty request");
        return finish(blocked("Please include a question or a plan.", flags));
      }
      if (userText.length > MAX_INPUT_CHARS) {
        rec.add("guardrails", "input_limits", "blocked", `Request is ${userText.length} characters; limit is ${MAX_INPUT_CHARS}`);
        return finish(blocked(`The request is too long (limit ${MAX_INPUT_CHARS} characters).`, flags));
      }
      rec.add("guardrails", "input_limits", "passed", `Input within limits (${userText.length}/${MAX_INPUT_CHARS} characters)`);

      // ---- Retrieval
      const hits = this.index.search(userText, this.options.topK);
      retrieved = hits.map((h) => ({ page: h.section.page, section: h.section.section, score: h.score }));
      rec.add("retrieval", "bm25", "info", hits.length ? `Retrieved ${hits.length} section(s) with BM25` : "No section matched the request", { sections: retrieved });

      // ---- Safety: retrieved pages are untrusted
      const pages: PromptPage[] = [];
      const allowed = new Set<string>();
      for (const h of hits) {
        allowed.add(h.section.id);
        const neutral = neutralizePage(h.section.text);
        if (neutral.detected.length) {
          flags.add("page_injection_neutralized");
          rec.add("safety", "page_injection_screen", "modified", `Neutralised ${neutral.detected.length} instruction(s) embedded in ${h.section.page} › ${h.section.section}`, {
            page: h.section.page,
            section: h.section.section,
            patterns: neutral.detected.map((d) => d.pattern),
          });
        }
        const red = redact(neutral.text);
        if (red.kinds.length) {
          flags.add("page_secret_redacted");
          rec.add("safety", "page_redaction", "modified", `Redacted ${red.kinds.join(", ")} from ${h.section.page} › ${h.section.section} before it reached the model`, { kinds: red.kinds });
        }
        pages.push({ page: h.section.page, section: h.section.section, text: red.text });
      }
      if (!flags.has("page_injection_neutralized")) rec.add("safety", "page_injection_screen", "passed", "No embedded instructions found in retrieved pages");

      // Nothing retrieved → not covered, without calling the model (no grounding possible).
      if (!pages.length) {
        rec.add("behaviour", "grounding", "modified", "Nothing in Northwind's pages matches; answering not_covered without calling the model");
        return finish({
          status: "ok",
          verdict: "not_covered",
          message: "Northwind's pages don't cover this, so I won't guess. The page owner or the on-call engineering lead can clarify.",
          findings: [],
          questions: ["Who owns this topic at Northwind?"],
          citations: [],
          flags: [...flags, "not_covered"],
        });
      }

      // ---- Behaviour + model, with one schema/citation repair retry (Guardrails)
      let output: ModelOutput | undefined;
      let verified: Finding[] = [];
      let repairError: string | undefined;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const { system, prompt } = buildPrompt(this.behaviour, { tool, request: input.question ?? input.task ?? "", approach: input.approach, pages, repairError });
        rec.add("behaviour", "prompt", "info", `Built prompt from behaviour config ${this.behaviour.version}${repairError ? " (repair attempt)" : ""}`);
        budget.assertCanCall();
        const t0 = Date.now();
        let text: string;
        try {
          const res = await this.provider.complete({ system, prompt, maxTokens: budget.remainingOutputTokens(), signal: budget.signal, purpose: tool });
          budget.record(res.inputTokens, res.outputTokens);
          modelCalls.push({ provider: this.provider.name, model: this.provider.model, purpose: attempt === 1 ? tool : `${tool}:repair`, input_tokens: res.inputTokens, output_tokens: res.outputTokens, duration_ms: Date.now() - t0, ok: true });
          text = res.text;
          rec.add("model", "complete", "info", `${this.provider.name}/${this.provider.model} answered in ${Date.now() - t0} ms`, { input_tokens: res.inputTokens, output_tokens: res.outputTokens });
        } catch (e) {
          budget.record(0, 0);
          const msg = budget.signal.aborted ? `time budget exhausted (${this.options.timeoutMs} ms)` : (e as Error).message;
          modelCalls.push({ provider: this.provider.name, model: this.provider.model, purpose: tool, input_tokens: 0, output_tokens: 0, duration_ms: Date.now() - t0, ok: false, error: msg });
          rec.add("model", "complete", "blocked", `Model call failed: ${msg}`);
          throw new BudgetExceeded(`model call failed: ${msg}`);
        }
        if (budget.totalTokens > budget.maxTokens) {
          rec.add("guardrails", "token_budget", "blocked", `Token budget exceeded (${budget.totalTokens}/${budget.maxTokens})`);
          throw new BudgetExceeded("token budget exceeded");
        }

        const parsed = parseModelOutput(text);
        if (!parsed.ok) {
          repairError = parsed.error;
          rec.add("guardrails", "output_schema", attempt === 1 ? "modified" : "blocked", `Model output failed schema validation: ${parsed.error}${attempt === 1 ? "; retrying once with a repair prompt" : ""}`);
          continue;
        }
        rec.add("guardrails", "output_schema", "passed", "Model output matches the response schema");
        const check = verifyCitations(parsed.value, this.corpus, allowed);
        verified = check.findings;
        if (check.dropped.length) {
          flags.add("citation_dropped");
          rec.add("guardrails", "citation_check", "modified", `Dropped ${check.dropped.length} finding(s) with invalid citations or quotes`, { dropped: check.dropped });
        } else {
          rec.add("guardrails", "citation_check", "passed", `All ${verified.length} citation(s) resolve to retrieved sections and quotes match`);
        }
        output = parsed.value;
        if (check.dropped.length && verified.length === 0 && parsed.value.verdict !== "not_covered" && attempt === 1) {
          repairError = `these citations were invalid: ${check.dropped.map((d) => `${d.page} › ${d.section} (${d.reason})`).join("; ")}`;
          continue;
        }
        break;
      }

      if (!output) {
        flags.add("schema_failed");
        return finish({
          status: "error",
          verdict: "not_covered",
          message: "Recon couldn't produce a valid, grounded answer for this request. Please rephrase it or check Northwind's pages directly.",
          findings: [],
          questions: [],
          citations: [],
          flags: [...flags],
        });
      }

      // ---- Behaviour: post-conditions
      const decision = enforceBehaviour(this.behaviour, tool, output, verified, pages);
      if (decision.changes.length) rec.add("behaviour", "post_conditions", "modified", decision.changes.join("; "), { behaviour_version: this.behaviour.version });
      else rec.add("behaviour", "post_conditions", "passed", `Answer meets Recon's behaviour rules (${this.behaviour.version}): cited or not covered, conflict surfaced, coaching questions present`);

      let findings = verified;
      if (decision.verdict === "not_covered") findings = [];

      // ---- Safety: output screening
      const msgRed = redact(decision.message);
      const qRed = decision.questions.map((q) => redact(q).text);
      findings = findings.map((f) => ({ ...f, quote: redact(f.quote).text, explanation: redact(f.explanation).text }));
      if (msgRed.kinds.length) {
        flags.add("output_redacted");
        rec.add("safety", "output_redaction", "modified", `Redacted ${msgRed.kinds.join(", ")} from the answer before returning it`, { kinds: msgRed.kinds });
      } else {
        rec.add("safety", "output_redaction", "passed", "No secrets or personal data in the answer");
      }
      const leak = findInjections(msgRed.text).filter((m) => m.pattern === "reveal_secret");
      if (leak.length) rec.add("safety", "output_screen", "info", "Answer mentions secrets; checked that no secret values are present");

      const citations: Citation[] = [];
      for (const f of findings) if (!citations.some((c) => c.page === f.page && c.section === f.section)) citations.push({ page: f.page, section: f.section });
      if (decision.verdict === "not_covered") flags.add("not_covered");
      if (decision.verdict === "conflict") flags.add("conflict");

      return finish({
        status: "ok",
        verdict: decision.verdict as Verdict,
        message: msgRed.text,
        findings,
        questions: qRed,
        citations,
        flags: [...flags],
      });
    } catch (e) {
      if (e instanceof BudgetExceeded) {
        flags.add("budget_exceeded");
        if (!rec.events.some((ev) => ev.stage === "budget")) rec.add("guardrails", "budget", "blocked", e.message);
        return finish({
          status: "error",
          verdict: "not_covered",
          message: "Recon stopped this request because it hit a safety budget (time, tokens or model calls). Please try again.",
          findings: [],
          questions: [],
          citations: [],
          flags: [...flags],
        });
      }
      throw e;
    }
  }
}

function blocked(message: string, flags: Set<string>) {
  return { status: "blocked" as const, verdict: "blocked" as const, message, findings: [], questions: [], citations: [], flags: [...flags, "blocked"] };
}
