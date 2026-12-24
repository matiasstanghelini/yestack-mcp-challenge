import type { ReconResult } from "../types.js";

/** Human-readable rendering for MCP clients, alongside the structured JSON. */
export function renderResult(r: ReconResult): string {
  const label: Record<ReconResult["verdict"], string> = {
    aligned: "Fits how Northwind works",
    conflict: "Doesn't fit how Northwind works",
    needs_review: "Needs a closer look",
    not_covered: "Not covered by Northwind's pages",
    blocked: "Blocked",
  };
  const lines = [`**${label[r.verdict]}**`, "", r.message];
  if (r.findings.length) {
    lines.push("", "From Northwind's pages:");
    for (const f of r.findings) lines.push(`- [${f.kind}] ${f.page} › ${f.section}: "${f.quote}"${f.explanation ? ` — ${f.explanation}` : ""}`);
  }
  if (r.questions.length) {
    lines.push("", "Questions to think through:");
    r.questions.forEach((q, i) => lines.push(`${i + 1}. ${q}`));
  }
  lines.push("", `_trace_id: ${r.trace_id}_`);
  return lines.join("\n");
}
