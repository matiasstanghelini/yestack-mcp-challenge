import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { redactDeep } from "../safety/redact.js";
import type { Decision, LayerName, Trace, TraceEvent } from "../types.js";

export class TraceRecorder {
  readonly events: TraceEvent[] = [];
  private readonly start = Date.now();

  add(layer: LayerName, stage: string, decision: Decision, reason: string, details?: Record<string, unknown>): void {
    this.events.push({ seq: this.events.length + 1, at_ms: Date.now() - this.start, layer, stage, decision, reason, ...(details ? { details } : {}) });
  }
}

export interface TraceFilter {
  outcome?: "blocked" | "modified" | "not_covered" | "conflict";
  tool?: string;
  limit?: number;
}

/** In-memory ring of recent traces, persisted as redacted JSONL. */
export class TraceStore {
  private traces: Trace[] = [];

  constructor(private readonly file?: string, private readonly max = 500) {}

  async load(): Promise<void> {
    if (!this.file) return;
    try {
      const raw = await readFile(this.file, "utf8");
      this.traces = raw.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Trace).slice(-this.max);
    } catch {
      this.traces = [];
    }
  }

  async save(trace: Trace): Promise<Trace> {
    const safe = redactDeep(trace);
    this.traces.push(safe);
    if (this.traces.length > this.max) this.traces.shift();
    if (this.file) {
      await mkdir(path.dirname(this.file), { recursive: true });
      await appendFile(this.file, `${JSON.stringify(safe)}\n`, "utf8");
    }
    return safe;
  }

  get(id: string): Trace | undefined {
    return this.traces.find((t) => t.trace_id === id);
  }

  list(filter: TraceFilter = {}): Trace[] {
    let items = [...this.traces].reverse();
    if (filter.tool) items = items.filter((t) => t.tool === filter.tool);
    if (filter.outcome === "blocked") items = items.filter((t) => t.result.status === "blocked");
    if (filter.outcome === "modified") items = items.filter((t) => t.events.some((e) => e.decision === "modified"));
    if (filter.outcome === "not_covered") items = items.filter((t) => t.result.verdict === "not_covered");
    if (filter.outcome === "conflict") items = items.filter((t) => t.result.verdict === "conflict");
    return items.slice(0, filter.limit ?? 50);
  }
}

export function newTraceId(): string {
  return `trc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
