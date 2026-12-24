#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Runtime } from "../runtime.js";
import { createReconMcpServer } from "./server.js";

// stdout is the MCP transport; all logging goes to stderr.
const rt = await Runtime.create();
if (rt.providerWarning) console.error(`[recon] ${rt.providerWarning}`);
console.error(`[recon] MCP server ready (provider=${rt.harness.providerInfo.provider}, behaviour=${rt.harness.behaviourVersion}, sections=${rt.corpus.sections.length})`);
const server = createReconMcpServer(rt);
await server.connect(new StdioServerTransport());
