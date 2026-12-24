import { loadBehaviourConfig } from "../src/behaviour/config.js";
import { ROOT } from "../src/config.js";
import { Corpus } from "../src/corpus/corpus.js";
import { Harness } from "../src/harness/harness.js";
import { TraceStore } from "../src/harness/trace.js";
import { OfflineProvider } from "../src/providers/offline.js";
import type { LLMProvider, LLMRequest, LLMResponse } from "../src/providers/types.js";
import path from "node:path";

export async function makeHarness(provider: LLMProvider = new OfflineProvider(), opts = { maxTokens: 6000, timeoutMs: 5000, topK: 5 }) {
  const corpus = await Corpus.load(path.join(ROOT, "corpus"));
  const behaviour = await loadBehaviourConfig(path.join(ROOT, "config", "behaviour.v1.json"));
  const store = new TraceStore();
  return { harness: new Harness(corpus, behaviour, provider, opts, store), store, corpus };
}

/** Scripted provider that returns canned outputs, to test how the harness handles bad model behaviour. */
export class ScriptedProvider implements LLMProvider {
  readonly name = "scripted";
  readonly model = "scripted";
  calls: LLMRequest[] = [];
  constructor(private readonly outputs: (string | ((req: LLMRequest) => string | Promise<string>))[]) {}
  async complete(req: LLMRequest): Promise<LLMResponse> {
    this.calls.push(req);
    const next = this.outputs[Math.min(this.calls.length - 1, this.outputs.length - 1)]!;
    const text = typeof next === "function" ? await next(req) : next;
    return { text, inputTokens: 100, outputTokens: 50 };
  }
}
