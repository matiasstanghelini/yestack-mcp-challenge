import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Runtime } from "../runtime.js";
import type { Trace } from "../types.js";
import { renderResult } from "./format.js";

export const SERVER_NAME = "recon";
export const SERVER_VERSION = "1.0.0";

const findingSchema = z.object({
  kind: z.enum(["conflict", "aligned", "relevant"]),
  page: z.string(),
  section: z.string(),
  quote: z.string(),
  explanation: z.string(),
});

export const resultSchema = z.object({
  trace_id: z.string(),
  tool: z.enum(["ask_recon", "check_plan"]),
  status: z.enum(["ok", "blocked", "error"]),
  verdict: z.enum(["aligned", "conflict", "needs_review", "not_covered", "blocked"]),
  message: z.string(),
  findings: z.array(findingSchema),
  questions: z.array(z.string()),
  citations: z.array(z.object({ page: z.string(), section: z.string() })),
  behaviour_version: z.string(),
  provider: z.string(),
  model: z.string(),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number(), model_calls: z.number(), duration_ms: z.number() }),
  flags: z.array(z.string()),
});

function toToolResult(trace: Trace) {
  return {
    content: [
      { type: "text" as const, text: renderResult(trace.result) },
      { type: "text" as const, text: JSON.stringify(trace.result, null, 2) },
    ],
    structuredContent: trace.result as unknown as Record<string, unknown>,
    isError: trace.result.status === "error",
  };
}

/**
 * Recon MCP: the only way people reach the harness. Tools are deliberately small:
 *  - ask_recon: answer a question from Northwind's pages, with citations, or say not covered.
 *  - check_plan: compare what someone is about to do with how Northwind works, and coach.
 */
export function createReconMcpServer(rt: Runtime): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Use Recon before acting on anything that touches Northwind's releases, reviews, incidents or other team agreements. " +
        "Call check_plan with what the person wants to do and how they intend to do it; if Recon reports a conflict, share its explanation and ask the person Recon's questions instead of just proceeding. " +
        "Call ask_recon for questions about how Northwind works. Recon answers only from Northwind's pages.",
    },
  );

  server.registerTool(
    "ask_recon",
    {
      title: "Ask Recon",
      description: "Answer a question about how Northwind works using only Northwind's own pages. Returns a cited answer (page + section) or an explicit 'not_covered' verdict. Never guesses.",
      inputSchema: { question: z.string().min(1).describe("The question about how Northwind works") },
      outputSchema: resultSchema.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ question }) => toToolResult(await rt.harness.ask({ question }, "mcp")),
  );

  server.registerTool(
    "check_plan",
    {
      title: "Check a plan with Recon",
      description:
        "Check what someone is about to do against how Northwind works. Give the task and the approach they intend to take. Returns whether it fits (aligned), conflicts, needs review, or is not covered, with the exact rules quoted and cited, plus questions that help the person think it through.",
      inputSchema: {
        task: z.string().min(1).describe("What the person is trying to do, e.g. 'release a fix on a Friday afternoon'"),
        approach: z.string().min(1).describe("How they intend to do it, e.g. 'merge to main so CI deploys it'"),
      },
      outputSchema: resultSchema.shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ task, approach }) => toToolResult(await rt.harness.checkPlan({ task, approach }, "mcp")),
  );

  server.registerResource(
    "northwind-pages",
    "recon://northwind/pages",
    { title: "Northwind pages index", description: "List of Northwind pages and sections Recon can cite", mimeType: "application/json" },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(rt.corpus.pages, null, 2) }] }),
  );

  return server;
}
