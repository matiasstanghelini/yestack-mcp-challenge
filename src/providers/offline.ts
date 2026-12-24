import { tokenize } from "../retrieval/bm25.js";
import { estimateTokens, type LLMProvider, type LLMRequest, type LLMResponse } from "./types.js";

interface PromptPage {
  page: string;
  section: string;
  text: string;
}

const cap = (d: string) => d.charAt(0).toUpperCase() + d.slice(1);
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const ACTION_WORDS = new Set(tokenize("release deploy ship merge push rollout launch publish hotfix"));
const BYPASS_WORDS = new Set(tokenize("just quickly skip without bypass straight directly anyway asap"));

/**
 * Deterministic, offline stand-in for an LLM so the whole harness runs and is testable
 * with no API key. It reads the same prompt a real model gets (pages + request) and
 * applies simple lexical rules:
 *
 *  - finds the rule sentences most related to the request,
 *  - if the request describes an action on a day/condition that a rule restricts, and the
 *    request does not mention the condition's requirement (e.g. "sign-off"), calls it a conflict,
 *  - otherwise answers with the most relevant rule sentences, or "not covered".
 *
 * It is NOT a language model: it cannot paraphrase well and its judgement is shallow.
 * Use RECON_PROVIDER=anthropic|openai|claude-cli for real model reasoning.
 */
export class OfflineProvider implements LLMProvider {
  readonly name = "offline";
  readonly model = "offline-rules-v1";

  async complete(req: LLMRequest): Promise<LLMResponse> {
    const pages = parsePages(req.prompt);
    const request = extract(req.prompt, "request");
    const approach = extract(req.prompt, "approach");
    const out = req.purpose === "check_plan" ? this.checkPlan(pages, request, approach) : this.ask(pages, request);
    const text = JSON.stringify(out);
    return { text, inputTokens: estimateTokens(req.system + req.prompt), outputTokens: estimateTokens(text) };
  }

  private ask(pages: PromptPage[], question: string) {
    const ranked = rankSentences(pages, question);
    const best = ranked.filter((r) => r.overlap >= 0.9).slice(0, 3);
    if (!best.length) return notCovered();
    const top = best[0]!;
    const same = best.filter((b) => b.page.page === top.page.page && b.page.section === top.page.section);
    return {
      verdict: "aligned",
      message: `Here is what Northwind's pages say: ${same.map((s) => s.sentence).join(" ")}`,
      findings: same.map((s) => ({ kind: "relevant", page: s.page.page, section: s.page.section, quote: s.sentence, explanation: "Relevant to the question." })),
      questions: ["Does this apply to your situation as described, or is there a condition (day, area of the code, severity) that changes it?"],
    };
  }

  private checkPlan(pages: PromptPage[], task: string, approach: string) {
    const plan = `${task} ${approach}`;
    const planTokens = new Set(tokenize(plan));
    const planDays = DAYS.filter((d) => plan.toLowerCase().includes(d));
    const isAction = [...planTokens].some((t) => ACTION_WORDS.has(t));

    // Look for conditional rules: a sentence that names a day (or condition) and a requirement.
    for (const page of pages) {
      for (const sentence of sentences(page.text)) {
        const lower = sentence.toLowerCase();
        const ruleDays = DAYS.filter((d) => lower.includes(d));
        const sharedDay = ruleDays.find((d) => planDays.includes(d));
        if (!sharedDay || !isAction) continue;
        const requirement = /(sign-off|sign off|approval|approve[sd]?|review)/i.exec(sentence)?.[0];
        if (!requirement) continue;
        const mentionsRequirement = new RegExp(requirement.replace(/[-\s]/g, "[-\\s]?"), "i").test(approach) &&
          !/\b(no|without|skip)\s+(the\s+)?sign/i.test(approach);
        if (mentionsRequirement) {
          return {
            verdict: "aligned",
            message: `Your plan mentions ${requirement}, which matches Northwind's rule for ${cap(sharedDay)}: "${clean(sentence)}".`,
            findings: [{ kind: "aligned", page: page.page, section: page.section, quote: clean(sentence), explanation: `The plan includes the ${requirement} the rule requires.` }],
            questions: ["Who is on call this week, and have you asked them?"],
          };
        }
        const bypass = [...planTokens].some((t) => BYPASS_WORDS.has(t));
        return {
          verdict: "conflict",
          message:
            `Heads-up before you go ahead: Northwind's pages treat ${cap(sharedDay)} differently. "${clean(sentence)}" ` +
            `(${page.page} › ${page.section}). ` +
            (bypass ? "The plan reads as if that step can be skipped, so it doesn't fit how Northwind releases. " : "Your plan doesn't mention that step. ") +
            `Why it matters: the extra check exists so a change going out before the weekend is looked at by someone responsible while people are around to react.`,
          findings: [{
            kind: "conflict",
            page: page.page,
            section: page.section,
            quote: clean(sentence),
            explanation: `The plan is to release on ${cap(sharedDay)} but does not include the ${requirement} this rule requires.`,
          }],
          questions: [
            `Does this change really need to go out on ${cap(sharedDay)}, or could it wait for the next regular release window?`,
            `Who is the on-call engineering lead this week, and could you ask them for ${requirement}?`,
            "What is the risk if this change causes a problem over the weekend, and who would respond?",
          ],
        };
      }
    }

    const ranked = rankSentences(pages, plan).filter((r) => r.overlap >= 0.9);
    if (!ranked.length) return notCovered();
    const top = ranked.slice(0, 2);
    return {
      verdict: "aligned",
      message: `I didn't find a rule your plan breaks. Related guidance: ${top.map((t) => `"${t.sentence}" (${t.page.page} › ${t.page.section})`).join(" ")}`,
      findings: top.map((t) => ({ kind: "aligned", page: t.page.page, section: t.page.section, quote: t.sentence, explanation: "Related to the plan; no conflict detected." })),
      questions: ["Is there any condition in these rules (area of the code, day, severity) that applies to your change?"],
    };
  }
}

function notCovered() {
  return {
    verdict: "not_covered",
    message: "Northwind's pages don't cover this, so I won't guess. The page owner or the on-call engineering lead can clarify.",
    findings: [],
    questions: ["Who owns this topic at Northwind, and could you check with them?"],
  };
}

function clean(s: string): string {
  return s.replace(/^\s*[-*]\s+/, "").replace(/\*\*/g, "").trim();
}

function sentences(text: string): string[] {
  const out: string[] = [];
  let headers: string[] | undefined;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("|")) {
      const cells = line.split("|").slice(1, -1).map((c) => clean(c));
      if (cells.every((c) => /^-+$/.test(c))) continue;
      if (!headers) {
        headers = cells;
        continue;
      }
      // Turn a table row into a sentence: "SEV1: Definition: ...; Response target: ..."
      void headers;
      out.push(cells.join(" | "));
      continue;
    }
    headers = undefined;
    for (const part of line.split(/(?<=[.!?])\s+/)) {
      const s = clean(part);
      if (s.length > 8 && !s.startsWith("_")) out.push(s);
    }
  }
  return out;
}

/** Crude IDF over the retrieved sentences, so generic words ("policy", "northwind") don't make unrelated text look relevant. */
function relevance(pages: PromptPage[], query: string, sentence: string, page: PromptPage): number {
  const all = pages.flatMap((p) => sentences(p.text).map((s) => new Set([...tokenize(s), ...tokenize(`${p.page} ${p.section}`)])));
  const q = new Set(tokenize(query));
  const toks = new Set([...tokenize(sentence), ...tokenize(`${page.page} ${page.section}`)]);
  let score = 0;
  for (const t of q) {
    if (!toks.has(t)) continue;
    const df = all.filter((s) => s.has(t)).length;
    score += Math.log(1 + all.length / Math.max(1, df));
  }
  return score;
}

function rankSentences(pages: PromptPage[], query: string) {
  const q = new Set(tokenize(query));
  const out: { page: PromptPage; sentence: string; overlap: number }[] = [];
  for (const page of pages) {
    for (const sentence of sentences(page.text)) {
      out.push({ page, sentence, overlap: relevance(pages, query, sentence, page) });
    }
  }
  return out.sort((a, b) => b.overlap - a.overlap);
}

function extract(prompt: string, tag: string): string {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(prompt);
  return m?.[1]?.trim() ?? "";
}

export function parsePages(prompt: string): PromptPage[] {
  const block = extract(prompt, "pages");
  const pages: PromptPage[] = [];
  const re = /<page name="([^"]+)" section="([^"]+)">([\s\S]*?)<\/page>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) pages.push({ page: m[1]!, section: m[2]!, text: m[3]!.trim() });
  return pages;
}
