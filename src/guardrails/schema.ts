import { z } from "zod";

/** The contract every model answer must satisfy. Validated in code; invalid output is repaired once, then refused. */
export const modelOutputSchema = z.object({
  verdict: z.enum(["aligned", "conflict", "needs_review", "not_covered"]),
  message: z.string().min(1),
  findings: z
    .array(
      z.object({
        kind: z.enum(["conflict", "aligned", "relevant"]),
        page: z.string().min(1),
        section: z.string().min(1),
        quote: z.string().default(""),
        explanation: z.string().default(""),
      }),
    )
    .default([]),
  questions: z.array(z.string()).default([]),
});

export type ModelOutput = z.infer<typeof modelOutputSchema>;

export const MODEL_OUTPUT_JSON_SCHEMA = `{
  "verdict": "aligned" | "conflict" | "needs_review" | "not_covered",
  "message": string,          // what to say to the person
  "findings": [{ "kind": "conflict" | "aligned" | "relevant", "page": string, "section": string, "quote": string, "explanation": string }],
  "questions": string[]       // questions that help the person think it through
}`;

export function parseModelOutput(text: string): { ok: true; value: ModelOutput } | { ok: false; error: string } {
  const jsonText = extractJson(text);
  if (!jsonText) return { ok: false, error: "no JSON object found in model output" };
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch (e) {
    return { ok: false, error: `invalid JSON: ${(e as Error).message}` };
  }
  const parsed = modelOutputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") };
  return { ok: true, value: parsed.data };
}

function extractJson(text: string): string | undefined {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidate = fenced?.[1] ?? text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return undefined;
  return candidate.slice(start, end + 1);
}
