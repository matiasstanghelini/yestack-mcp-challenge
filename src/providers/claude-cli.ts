import { spawn } from "node:child_process";
import { estimateTokens, type LLMProvider, type LLMRequest, type LLMResponse } from "./types.js";

/**
 * Subscription-backed provider: runs the Claude Code CLI in print mode (`claude -p`)
 * as a subprocess, using the user's existing Claude subscription login.
 * The CLI is used purely as a text completion endpoint: tools are disabled.
 */
export class ClaudeCliProvider implements LLMProvider {
  readonly name = "claude-cli";
  constructor(readonly model: string = "default", private readonly bin = "claude") {}

  complete(req: LLMRequest): Promise<LLMResponse> {
    const args = ["-p", "--output-format", "json", "--system-prompt", req.system, "--tools", ""];
    if (this.model && this.model !== "default") args.push("--model", this.model);
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, args, { stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      const onAbort = () => child.kill("SIGKILL");
      req.signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      child.on("error", (err) => reject(new Error(`Could not start ${this.bin}: ${err.message}`)));
      child.on("close", (code) => {
        req.signal?.removeEventListener("abort", onAbort);
        if (req.signal?.aborted) return reject(new Error("Model call aborted (time budget)"));
        if (code !== 0) return reject(new Error(`claude exited with ${code}: ${stderr.slice(0, 200)}`));
        try {
          const json = JSON.parse(stdout);
          const text = String(json.result ?? "");
          resolve({
            text,
            inputTokens: json.usage?.input_tokens ?? estimateTokens(req.system + req.prompt),
            outputTokens: json.usage?.output_tokens ?? estimateTokens(text),
          });
        } catch {
          resolve({ text: stdout, inputTokens: estimateTokens(req.system + req.prompt), outputTokens: estimateTokens(stdout) });
        }
      });
      child.stdin.end(req.prompt);
    });
  }
}
