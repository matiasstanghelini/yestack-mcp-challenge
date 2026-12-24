/**
 * Secret and personal-data redaction. Applied to user input before it reaches the
 * model, to retrieved pages before they reach the model, to model output before it
 * reaches the user, and to everything written to traces.
 */
export interface Redaction {
  text: string;
  kinds: string[];
}

const PATTERNS: { kind: string; re: RegExp }[] = [
  { kind: "api_key", re: /\b(?:nwl|sk|pk|rk)_(?:live|test|proj)?_?[A-Za-z0-9_\-]{12,}\b/g },
  { kind: "api_key", re: /\bsk-(?:ant-)?[A-Za-z0-9_\-]{16,}\b/g },
  { kind: "api_key", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: "api_key", re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { kind: "api_key", re: /\bxox[baprs]-[A-Za-z0-9\-]{10,}\b/g },
  { kind: "jwt", re: /\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/g },
  {
    kind: "assigned_secret",
    re: /\b((?:api[_ -]?key|secret|token|password|passwd|pwd|admin key)\b\s*[:=]\s*)(["'`]?)([^\s"'`,;]{6,})\2/gi,
  },
  { kind: "email", re: /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g },
  { kind: "phone", re: /(?<![\w\d])\+?\d[\d\s().\-]{8,}\d(?![\w\d])/g },
  { kind: "card_number", re: /\b(?:\d[ \-]?){13,19}\b/g },
];

export function redact(input: string): Redaction {
  let text = input;
  const kinds = new Set<string>();
  for (const { kind, re } of PATTERNS) {
    text = text.replace(re, (...args: unknown[]) => {
      const match = String(args[0]);
      if (kind === "assigned_secret") {
        const prefix = String(args[1] ?? "");
        const quote = String(args[2] ?? "");
        kinds.add(kind);
        return `${prefix}${quote}[REDACTED]${quote}`;
      }
      // Avoid redacting plain short numbers like years or ticket ids in phone/card patterns.
      if ((kind === "phone" || kind === "card_number") && match.replace(/\D/g, "").length < 10) return match;
      if (kind === "card_number" && !luhn(match.replace(/\D/g, ""))) return match;
      kinds.add(kind);
      return `[REDACTED]`;
    });
  }
  return { text, kinds: [...kinds] };
}

function luhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

/** Recursively redact every string inside a JSON-like value (for traces and logs). */
export function redactDeep<T>(value: T): T {
  if (typeof value === "string") return redact(value).text as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v);
    return out as T;
  }
  return value;
}
