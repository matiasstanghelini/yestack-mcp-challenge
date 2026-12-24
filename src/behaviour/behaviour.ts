import type { ToolName } from "../types.js";
import type { ModelOutput } from "../guardrails/schema.js";
import { MODEL_OUTPUT_JSON_SCHEMA } from "../guardrails/schema.js";
import type { BehaviourConfig } from "./config.js";

export interface PromptPage {
  page: string;
  section: string;
  text: string;
}

export interface BehaviourInput {
  tool: ToolName;
  request: string;
  approach?: string;
  pages: PromptPage[];
  repairError?: string;
}

const escapeAttr = (s: string) => s.replace(/"/g, "'");

/** Builds the model prompt from the versioned behaviour config. Pages are fenced as data. */
export function buildPrompt(cfg: BehaviourConfig, input: BehaviourInput): { system: string; prompt: string } {
  const system = [
    cfg.persona,
    `Goal: ${cfg.goal}`,
    "Rules:",
    ...cfg.rules.map((r) => `- ${r}`),
    "How to respond:",
    `- When the person's plan conflicts with the pages: ${cfg.coaching.on_conflict}`,
    `- When the plan fits: ${cfg.coaching.on_aligned}`,
    `- When answering a question: ${cfg.coaching.on_question}`,
    `- When the pages do not cover it: ${cfg.coaching.on_not_covered}`,
    "Verdicts: aligned = consistent with the pages; conflict = the plan goes against a rule; needs_review = related rules exist but you cannot tell whether the plan fits; not_covered = the pages do not address this.",
    "Each finding must name the page (file name without .md) and the section exactly as given in <page> attributes, and quote text copied verbatim from that section.",
    `Return ONLY a JSON object with this shape:\n${MODEL_OUTPUT_JSON_SCHEMA}`,
  ].join("\n");

  const pages = input.pages.length
    ? input.pages.map((p) => `<page name="${escapeAttr(p.page)}" section="${escapeAttr(p.section)}">\n${p.text}\n</page>`).join("\n")
    : "(no relevant pages found)";

  const parts = [
    `<pages>\n${pages}\n</pages>`,
    `<request>\n${input.request}\n</request>`,
  ];
  if (input.tool === "check_plan") parts.push(`<approach>\n${input.approach ?? ""}\n</approach>`, "Task: compare the person's approach with the pages.");
  else parts.push("Task: answer the person's question from the pages.");
  if (input.repairError) {
    parts.push(`Your previous output was rejected: ${input.repairError}. Return only valid JSON that matches the schema, citing only pages and sections listed above.`);
  }
  return { system, prompt: parts.join("\n\n") };
}

export interface BehaviourDecision {
  verdict: ModelOutput["verdict"];
  message: string;
  questions: string[];
  changes: string[];
}

/**
 * Post-conditions on the model's answer, enforced in code regardless of what the model said:
 *  1. cite or say "not covered": a verdict that claims something about Northwind needs at least one verified citation;
 *  2. a conflict must be visible: the message has to acknowledge the mismatch;
 *  3. coach, don't dictate: a conflict must come back with at least one question for the person;
 *  4. never guess: not_covered answers carry no findings;
 *  5. keep it concise.
 */
export function enforceBehaviour(
  cfg: BehaviourConfig,
  _tool: ToolName,
  output: { verdict: ModelOutput["verdict"]; message: string; questions: string[] },
  verifiedFindings: { kind: string; page: string; section: string; quote: string }[],
  _retrieved: PromptPage[],
): BehaviourDecision {
  const changes: string[] = [];
  let verdict = output.verdict;
  let message = output.message.trim();
  let questions = output.questions.map((q) => q.trim()).filter(Boolean);

  if (verdict !== "not_covered" && verifiedFindings.length === 0) {
    verdict = "not_covered";
    message = "Northwind's pages don't give me anything I can cite for this, so I won't guess. It's worth checking with the page owner or the on-call engineering lead.";
    questions = ["Who at Northwind would know how this is handled?"];
    changes.push("answer had no verified citation, so it was downgraded to not_covered (cite or say not covered)");
  }

  const conflicts = verifiedFindings.filter((f) => f.kind === "conflict");
  if (conflicts.length && verdict !== "conflict") {
    verdict = "conflict";
    changes.push("verified conflict findings present, verdict set to conflict");
  }
  if (verdict === "conflict" && !conflicts.length) {
    verdict = verifiedFindings.length ? "needs_review" : "not_covered";
    changes.push("conflict verdict without a verified conflict finding, downgraded to needs_review");
  }

  if (verdict === "conflict") {
    const acknowledged = /\b(sign[- ]?off|conflict|doesn.t fit|does not fit|heads[- ]up|against|rule|requires?|instead|before you|mismatch|not how)\b/i.test(message);
    if (!acknowledged) {
      const c = conflicts[0]!;
      message = `Heads-up: this doesn't fit how Northwind works. "${c.quote}" (${c.page} › ${c.section}). ${message}`;
      changes.push("model did not surface the conflict; prepended the conflicting rule with its citation");
    }
    if (questions.length === 0) {
      questions = [
        "What would happen if this went wrong, and who would be around to respond?",
        "Is there a way to follow the rule on the cited page without blocking what you need to do?",
      ];
      changes.push("conflict answer had no coaching questions; added questions to help the person think it through");
    }
  }

  if (verdict === "not_covered" && !/not|n't|no /i.test(message)) {
    message = `Northwind's pages don't cover this. ${message}`;
    changes.push("made the not_covered answer explicit");
  }

  if (questions.length > cfg.max_questions) {
    questions = questions.slice(0, cfg.max_questions);
    changes.push(`trimmed coaching questions to ${cfg.max_questions}`);
  }
  if (message.length > cfg.max_message_chars) {
    message = `${message.slice(0, cfg.max_message_chars - 1).trimEnd()}…`;
    changes.push(`trimmed message to ${cfg.max_message_chars} characters`);
  }
  return { verdict, message, questions, changes };
}
