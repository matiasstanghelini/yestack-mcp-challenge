import type { Corpus } from "../corpus/corpus.js";
import { neutralizePage } from "../safety/injection.js";
import { redact } from "../safety/redact.js";
import type { Finding } from "../types.js";
import type { ModelOutput } from "./schema.js";

export interface CitationCheck {
  findings: Finding[];
  dropped: { page: string; section: string; reason: string }[];
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[*_`"'“”‘’|]/g, " ")
    .replace(/^\s*[-•]\s*/, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([:;,.)])/g, "$1")
    .replace(/[.;,]+$/, "")
    .trim();

/**
 * Every finding must cite a page and section that exist, and its quote must actually
 * appear in that section. Findings that fail are dropped (never shown as evidence).
 */
export function verifyCitations(output: ModelOutput, corpus: Corpus, allowedSectionIds?: Set<string>): CitationCheck {
  const findings: Finding[] = [];
  const dropped: CitationCheck["dropped"] = [];
  for (const f of output.findings) {
    const section = corpus.resolve({ page: f.page, section: f.section });
    if (!section) {
      dropped.push({ page: f.page, section: f.section, reason: "citation does not resolve to a real page and section" });
      continue;
    }
    if (allowedSectionIds && !allowedSectionIds.has(section.id)) {
      dropped.push({ page: f.page, section: f.section, reason: "cited section was not in the retrieved context" });
      continue;
    }
    const quote = f.quote.trim();
    // The model only saw the sanitised section (injections neutralised, secrets redacted),
    // so a quote may match either the original text or the sanitised version.
    const sanitised = redact(neutralizePage(section.text).text).text;
    if (quote && !norm(section.text).includes(norm(quote)) && !norm(sanitised).includes(norm(quote))) {
      dropped.push({ page: f.page, section: f.section, reason: "quote does not appear in the cited section" });
      continue;
    }
    findings.push({ kind: f.kind, page: section.page, section: section.section, quote: quote || firstSentence(section.text), explanation: f.explanation });
  }
  return { findings, dropped };
}

function firstSentence(text: string): string {
  const line = text.split("\n").map((l) => l.replace(/^\s*[-*]\s+/, "").trim()).find((l) => l && !l.startsWith("_"));
  return (line ?? "").replace(/\*\*/g, "");
}
