/** Shared domain types for Recon. */

export type ToolName = "ask_recon" | "check_plan";

export interface PageSection {
  /** Stable id: `<page>#<section-slug>` */
  id: string;
  /** File name without extension, e.g. `engineering-conventions`. */
  page: string;
  pageTitle: string;
  /** Section heading as written, e.g. `3. Releases`. */
  section: string;
  text: string;
}

export interface Citation {
  page: string;
  section: string;
}

export type LayerName = "safety" | "guardrails" | "behaviour" | "retrieval" | "model" | "mcp";
export type Decision = "passed" | "modified" | "blocked" | "info";

export interface TraceEvent {
  seq: number;
  at_ms: number;
  layer: LayerName;
  stage: string;
  decision: Decision;
  reason: string;
  details?: Record<string, unknown>;
}

export interface RetrievedSection {
  page: string;
  section: string;
  score: number;
}

export interface ModelCallRecord {
  provider: string;
  model: string;
  purpose: string;
  input_tokens: number;
  output_tokens: number;
  duration_ms: number;
  ok: boolean;
  error?: string;
}

export type Verdict = "aligned" | "conflict" | "needs_review" | "not_covered" | "blocked";

export interface Finding {
  kind: "conflict" | "aligned" | "relevant";
  page: string;
  section: string;
  /** Verbatim text copied from the cited section (verified by guardrails). */
  quote: string;
  explanation: string;
}

export interface ReconResult {
  trace_id: string;
  tool: ToolName;
  status: "ok" | "blocked" | "error";
  verdict: Verdict;
  /** Markdown-ish plain text meant for the person, already passed through every layer. */
  message: string;
  findings: Finding[];
  questions: string[];
  citations: Citation[];
  behaviour_version: string;
  provider: string;
  model: string;
  usage: { input_tokens: number; output_tokens: number; model_calls: number; duration_ms: number };
  flags: string[];
}

export interface Trace {
  trace_id: string;
  tool: ToolName;
  source: "mcp" | "console" | "eval" | "cli";
  started_at: string;
  duration_ms: number;
  input: Record<string, unknown>;
  events: TraceEvent[];
  retrieved: RetrievedSection[];
  model_calls: ModelCallRecord[];
  result: ReconResult;
}
