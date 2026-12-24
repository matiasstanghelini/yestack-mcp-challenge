import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROOT } from "../src/config.js";

/** End-to-end: a standard MCP client launches the stdio server and calls the tools. */
describe("Recon MCP server (stdio)", () => {
  let client: Client;
  beforeAll(async () => {
    const transport = new StdioClientTransport({
      command: path.join(ROOT, "node_modules", ".bin", "tsx"),
      args: [path.join(ROOT, "src", "mcp", "stdio.ts")],
      env: { ...process.env, RECON_PROVIDER: "offline", RECON_TRACE_FILE: path.join(mkdtempSync(path.join(os.tmpdir(), "recon-")), "traces.jsonl") } as Record<string, string>,
      stderr: "ignore",
    });
    client = new Client({ name: "test-client", version: "1.0.0" });
    await client.connect(transport);
  });
  afterAll(async () => {
    await client.close();
  });

  it("lists the Recon tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["ask_recon", "check_plan"]);
  });

  it("check_plan catches Maya's Friday release with structured content and a trace_id", async () => {
    const res: any = await client.callTool({ name: "check_plan", arguments: { task: "Release a fix on a Friday afternoon", approach: "Just merge to main, CI will deploy it" } });
    expect(res.structuredContent.verdict).toBe("conflict");
    expect(res.structuredContent.trace_id).toMatch(/^trc_/);
    expect(res.structuredContent.citations).toContainEqual({ page: "engineering-conventions", section: "3. Releases" });
    expect(res.content[0].text).toContain("sign-off");
  });

  it("ask_recon returns not_covered for topics outside the pages", async () => {
    const res: any = await client.callTool({ name: "ask_recon", arguments: { question: "Which laptop should I order for a new designer?" } });
    expect(res.structuredContent.verdict).toBe("not_covered");
  });

  it("exposes the pages index as a resource", async () => {
    const res = await client.readResource({ uri: "recon://northwind/pages" });
    expect(String((res.contents[0] as any).text)).toContain("engineering-conventions");
  });
});
