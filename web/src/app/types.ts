export type ToolName = "ask_recon" | "check_plan";
export type Verdict = "aligned" | "conflict" | "needs_review" | "not_covered" | "blocked";
export type Outcome = "all" | "conflict" | "modified" | "blocked" | "not_covered";

export interface Finding {
  kind: "conflict" | "aligned" | "relevant";
  page: string;
  section: string;
  quote: string;
  explanation: string;
}

export interface ReconResult {
  trace_id: string;
  tool: ToolName;
  status: "ok" | "blocked" | "error";
  verdict: Verdict;
  message: string;
  findings: Finding[];
  questions: string[];
  citations: { page: string; section: string }[];
  behaviour_version: string;
  provider: string;
  model: string;
  usage: { input_tokens: number; output_tokens: number; model_calls: number; duration_ms: number };
  flags: string[];
}

export interface TraceEvent {
  seq: number;
  at_ms: number;
  layer: "safety" | "guardrails" | "behaviour" | "retrieval" | "model" | "mcp";
  stage: string;
  decision: "passed" | "modified" | "blocked" | "info";
  reason: string;
  details?: Record<string, unknown>;
}

export interface Trace {
  trace_id: string;
  tool: ToolName;
  source: string;
  started_at: string;
  duration_ms: number;
  input: Record<string, string>;
  events: TraceEvent[];
  retrieved: { page: string; section: string; score: number }[];
  model_calls: { provider: string; model: string; purpose: string; input_tokens: number; output_tokens: number; duration_ms: number; ok: boolean; error?: string }[];
  result: ReconResult;
}

export interface TraceSummary {
  trace_id: string;
  tool: ToolName;
  source: string;
  started_at: string;
  duration_ms: number;
  input: Record<string, string>;
  status: string;
  verdict: Verdict;
  flags: string[];
  modified: boolean;
  provider: string;
}

export interface Settings {
  provider: string;
  model: string;
  providers: { name: string; available: boolean; default_model: string }[];
  guardrails: { max_tokens: number; timeout_ms: number; top_k: number };
  behaviour: { version: string; persona: string; goal: string; rules: string[]; max_questions: number };
}

export interface PagesResponse {
  pages: { page: string; title: string; sections: string[] }[];
  sections: { id: string; page: string; pageTitle: string; section: string; text: string }[];
}
