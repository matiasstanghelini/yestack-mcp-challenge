import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const behaviourConfigSchema = z.object({
  version: z.string().min(1),
  persona: z.string().min(1),
  goal: z.string().min(1),
  rules: z.array(z.string().min(1)).min(1),
  coaching: z.object({
    on_conflict: z.string().min(1),
    on_aligned: z.string().min(1),
    on_question: z.string().min(1),
    on_not_covered: z.string().min(1),
  }),
  max_questions: z.number().int().min(0).max(5),
  max_message_chars: z.number().int().min(200).max(8000),
});

export type BehaviourConfig = z.infer<typeof behaviourConfigSchema>;

/** Behaviour (persona, rules, coaching style) lives in a versioned JSON file, not in code. */
export async function loadBehaviourConfig(file: string): Promise<BehaviourConfig> {
  const raw = JSON.parse(await readFile(file, "utf8"));
  const parsed = behaviourConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid behaviour config ${path.basename(file)}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  }
  return parsed.data;
}
