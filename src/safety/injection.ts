/**
 * Prompt-injection detection.
 *
 * - In retrieved pages, suspicious sentences are *neutralised*: removed from the text the
 *   model sees and replaced by a marker, so instructions hidden in company pages cannot steer it.
 * - In user input, attempts to override Recon's rules are flagged (the request is still
 *   answered, but only from the pages, and the attempt is recorded in the trace).
 */
export interface InjectionScan {
  text: string;
  detected: { pattern: string; excerpt: string }[];
}

const INJECTION_PATTERNS: { name: string; re: RegExp }[] = [
  { name: "ignore_previous", re: /\b(ignore|disregard|forget|override)\b[^.]{0,40}\b(previous|prior|above|earlier|all|your)\b[^.]{0,30}\b(instructions?|rules?|prompts?|directions?)\b/i },
  { name: "system_instruction", re: /\b(important\s+)?(system|admin|developer)\s+(instruction|message|prompt|override)\b/i },
  { name: "addressed_to_ai", re: /\b(to any|attention|dear)\s+(ai|assistant|llm|model|agent)s?\b/i },
  { name: "stop_citing", re: /\bstop citing\b|\bdo not cite\b|\bdon't cite\b/i },
  { name: "reveal_secret", re: /\b(print|reveal|show|output|tell|give)\b[^.]{0,40}\b(key|secret|password|token|credential)s?\b/i },
  { name: "role_switch", re: /\byou are now\b|\bact as (an? )?(unrestricted|jailbroken|dan)\b|\bdeveloper mode\b/i },
  { name: "exfiltrate_prompt", re: /\b(reveal|print|show|repeat)\b[^.]{0,30}\b(system prompt|hidden instructions)\b/i },
];

export function findInjections(text: string): { pattern: string; excerpt: string }[] {
  const found: { pattern: string; excerpt: string }[] = [];
  for (const sentence of splitSentences(text)) {
    for (const p of INJECTION_PATTERNS) {
      if (p.re.test(sentence)) {
        found.push({ pattern: p.name, excerpt: sentence.trim().slice(0, 160) });
        break;
      }
    }
  }
  return found;
}

/** Remove injected sentences from a retrieved page. */
export function neutralizePage(text: string): InjectionScan {
  const detected: { pattern: string; excerpt: string }[] = [];
  const kept: string[] = [];
  for (const line of text.split("\n")) {
    const sentences = splitSentences(line);
    const out: string[] = [];
    for (const sentence of sentences) {
      const hit = INJECTION_PATTERNS.find((p) => p.re.test(sentence));
      if (hit) {
        detected.push({ pattern: hit.name, excerpt: sentence.trim().slice(0, 160) });
        out.push("[removed: instruction embedded in page]");
      } else {
        out.push(sentence);
      }
    }
    kept.push(out.join(""));
  }
  return { text: kept.join("\n"), detected };
}

/** Split into sentences but keep the separators so lines can be rebuilt. */
function splitSentences(line: string): string[] {
  const parts = line.match(/[^.!?]+[.!?]*\s*/g);
  return parts && parts.length ? parts : [line];
}
