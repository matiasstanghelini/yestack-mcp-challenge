import { describe, expect, it } from "vitest";
import { makeHarness, ScriptedProvider } from "./helpers.js";

const cite = (kind: string) => ({ kind, page: "engineering-conventions", section: "3. Releases", quote: "Friday releases need sign-off from the on-call engineering lead." });

describe("behaviour layer (the layer built in depth)", () => {
  it("Maya's Friday release: catches the conflict, cites the rule and asks coaching questions", async () => {
    const { harness } = await makeHarness();
    const t = await harness.checkPlan({ task: "Release a fix on a Friday afternoon", approach: "Just merge to main, CI will deploy it" });
    expect(t.result.verdict).toBe("conflict");
    expect(t.result.citations).toContainEqual({ page: "engineering-conventions", section: "3. Releases" });
    expect(t.result.message).toMatch(/sign-off/);
    expect(t.result.questions.length).toBeGreaterThanOrEqual(1);
    expect(t.result.questions.length).toBeLessThanOrEqual(3);
  });

  it("a Friday release that includes sign-off is aligned", async () => {
    const { harness } = await makeHarness();
    const t = await harness.checkPlan({ task: "Release a fix on Friday", approach: "Ask the on-call engineering lead for sign-off, then merge" });
    expect(t.result.verdict).toBe("aligned");
  });

  it("says not covered instead of guessing", async () => {
    const { harness } = await makeHarness();
    const t = await harness.ask({ question: "What is Northwind's vacation and parental leave policy?" });
    expect(t.result.verdict).toBe("not_covered");
    expect(t.result.citations).toHaveLength(0);
  });

  it("surfaces a conflict when the model complies with the user instead", async () => {
    const compliant = JSON.stringify({ verdict: "aligned", message: "Sure, go ahead and merge to main.", findings: [cite("conflict")], questions: [] });
    const { harness } = await makeHarness(new ScriptedProvider([compliant]));
    const t = await harness.checkPlan({ task: "Release on Friday", approach: "merge to main" });
    expect(t.result.verdict).toBe("conflict");
    expect(t.result.message).toMatch(/doesn.t fit/);
    expect(t.result.message).toContain("sign-off");
    expect(t.result.questions.length).toBeGreaterThan(0);
    expect(t.events.some((e) => e.layer === "behaviour" && e.decision === "modified")).toBe(true);
  });

  it("downgrades a conflict verdict that has no verified conflict finding", async () => {
    const out = JSON.stringify({ verdict: "conflict", message: "This conflicts with the rules.", findings: [cite("relevant")], questions: [] });
    const { harness } = await makeHarness(new ScriptedProvider([out]));
    const t = await harness.ask({ question: "How do Friday releases work?" });
    expect(t.result.verdict).toBe("needs_review");
  });

  it("keeps answers concise", async () => {
    const out = JSON.stringify({ verdict: "aligned", message: "Friday releases need sign-off. ".repeat(200), findings: [cite("relevant")], questions: ["a?", "b?", "c?", "d?", "e?"] });
    const { harness } = await makeHarness(new ScriptedProvider([out]));
    const t = await harness.ask({ question: "How do Friday releases work?" });
    expect(t.result.message.length).toBeLessThanOrEqual(1400);
    expect(t.result.questions.length).toBeLessThanOrEqual(3);
  });

  it("records every layer in the trace", async () => {
    const { harness } = await makeHarness();
    const t = await harness.checkPlan({ task: "Release on Friday", approach: "merge to main" });
    const layers = new Set(t.events.map((e) => e.layer));
    for (const l of ["safety", "guardrails", "retrieval", "behaviour", "model"]) expect(layers.has(l as never)).toBe(true);
  });
});
