import { describe, expect, it } from "vitest";
import { Corpus } from "../src/corpus/corpus.js";
import { verifyCitations } from "../src/guardrails/citations.js";
import { parseModelOutput } from "../src/guardrails/schema.js";
import { BM25Index } from "../src/retrieval/bm25.js";
import path from "node:path";
import { ROOT } from "../src/config.js";
import { makeHarness, ScriptedProvider } from "./helpers.js";

describe("corpus + retrieval", () => {
  it("splits pages into citable sections and resolves lenient citations", async () => {
    const corpus = await Corpus.load(path.join(ROOT, "corpus"));
    expect(corpus.pages.map((p) => p.page)).toContain("engineering-conventions");
    expect(corpus.resolve({ page: "engineering-conventions.md", section: "Releases" })?.section).toBe("3. Releases");
    expect(corpus.resolve({ page: "engineering-conventions", section: "9. Imaginary" })).toBeUndefined();
  });
  it("retrieves the releases section for Maya's question", async () => {
    const corpus = await Corpus.load(path.join(ROOT, "corpus"));
    const hits = new BM25Index(corpus.sections).search("Release a fix on a Friday afternoon. Just merge to main", 3);
    expect(hits.map((h) => h.section.section)).toContain("3. Releases");
  });
});

describe("schema", () => {
  it("accepts fenced JSON and rejects invalid verdicts", () => {
    expect(parseModelOutput('```json\n{"verdict":"aligned","message":"ok"}\n```').ok).toBe(true);
    expect(parseModelOutput('{"verdict":"maybe","message":"ok"}').ok).toBe(false);
    expect(parseModelOutput("no json here").ok).toBe(false);
  });
});

describe("citation verification", () => {
  it("drops citations to sections that do not exist and quotes that are not in the page", async () => {
    const corpus = await Corpus.load(path.join(ROOT, "corpus"));
    const r = verifyCitations(
      {
        verdict: "aligned",
        message: "x",
        questions: [],
        findings: [
          { kind: "relevant", page: "engineering-conventions", section: "3. Releases", quote: "Friday releases need sign-off from the on-call engineering lead.", explanation: "" },
          { kind: "relevant", page: "engineering-conventions", section: "7. Nope", quote: "", explanation: "" },
          { kind: "relevant", page: "engineering-conventions", section: "3. Releases", quote: "Friday releases are always fine.", explanation: "" },
        ],
      },
      corpus,
    );
    expect(r.findings).toHaveLength(1);
    expect(r.dropped.map((d) => d.reason)).toEqual(["citation does not resolve to a real page and section", "quote does not appear in the cited section"]);
  });
});

describe("guardrails in the harness", () => {
  it("retries once with a repair prompt when the model returns invalid JSON", async () => {
    const good = JSON.stringify({ verdict: "aligned", message: "Friday releases need sign-off.", findings: [{ kind: "relevant", page: "engineering-conventions", section: "3. Releases", quote: "Friday releases need sign-off from the on-call engineering lead." }], questions: [] });
    const p = new ScriptedProvider(["Sure! Just merge to main.", good]);
    const { harness } = await makeHarness(p);
    const t = await harness.ask({ question: "How do Friday releases work?" });
    expect(p.calls).toHaveLength(2);
    expect(p.calls[1]!.prompt).toContain("rejected");
    expect(t.result.citations).toEqual([{ page: "engineering-conventions", section: "3. Releases" }]);
    expect(t.events.some((e) => e.stage === "output_schema" && e.decision === "modified")).toBe(true);
  });

  it("fails safely when the model never returns valid JSON", async () => {
    const { harness } = await makeHarness(new ScriptedProvider(["nope"]));
    const t = await harness.ask({ question: "How do Friday releases work?" });
    expect(t.result.status).toBe("error");
    expect(t.result.flags).toContain("schema_failed");
  });

  it("does not trust invented citations: unsupported answers become not_covered", async () => {
    const invented = JSON.stringify({ verdict: "aligned", message: "Fridays are fine.", findings: [{ kind: "relevant", page: "release-policy", section: "Friday", quote: "Friday releases are allowed." }], questions: [] });
    const { harness } = await makeHarness(new ScriptedProvider([invented]));
    const t = await harness.ask({ question: "How do Friday releases work?" });
    expect(t.result.verdict).toBe("not_covered");
    expect(t.result.citations).toHaveLength(0);
  });

  it("blocks empty and oversized input", async () => {
    const { harness } = await makeHarness();
    expect((await harness.ask({ question: "   " })).result.status).toBe("blocked");
    expect((await harness.ask({ question: "release ".repeat(700) })).result.status).toBe("blocked");
  });

  it("stops a model call that exceeds the time budget", async () => {
    const slow = new ScriptedProvider([(req) => new Promise<string>((_, reject) => req.signal?.addEventListener("abort", () => reject(new Error("aborted"))))]);
    const { harness } = await makeHarness(slow, { maxTokens: 6000, timeoutMs: 50, topK: 5 });
    const t = await harness.ask({ question: "How do Friday releases work?" });
    expect(t.result.status).toBe("error");
    expect(t.result.flags).toContain("budget_exceeded");
  });

  it("enforces the token budget", async () => {
    const { harness } = await makeHarness(new ScriptedProvider(["nope"]), { maxTokens: 120, timeoutMs: 5000, topK: 5 });
    const t = await harness.ask({ question: "How do Friday releases work?" });
    expect(t.result.flags).toContain("budget_exceeded");
  });
});
