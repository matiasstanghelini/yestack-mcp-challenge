import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Repo root, whether running from src/ (tsx) or dist/src (build). */
export const ROOT = path.resolve(here, here.endsWith(`${path.sep}dist${path.sep}src`) || here.includes(`${path.sep}dist${path.sep}`) ? "../.." : "..");

export const PROVIDERS = ["offline", "anthropic", "openai", "claude-cli"] as const;
export type ProviderName = (typeof PROVIDERS)[number];

const envSchema = z.object({
  RECON_PROVIDER: z.enum(PROVIDERS).default("offline"),
  RECON_MODEL: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().optional(),
  RECON_CORPUS_DIR: z.string().optional(),
  RECON_BEHAVIOUR_CONFIG: z.string().optional(),
  RECON_TRACE_FILE: z.string().optional(),
  RECON_MAX_TOKENS: z.coerce.number().int().positive().default(6000),
  RECON_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  RECON_TOP_K: z.coerce.number().int().min(1).max(12).default(5),
  PORT: z.coerce.number().int().positive().default(8787),
});

export type ReconConfig = z.infer<typeof envSchema> & { corpusDir: string; behaviourConfig: string; traceFile: string };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ReconConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const c = parsed.data;
  return {
    ...c,
    corpusDir: c.RECON_CORPUS_DIR ?? path.join(ROOT, "corpus"),
    behaviourConfig: c.RECON_BEHAVIOUR_CONFIG ?? path.join(ROOT, "config", "behaviour.v1.json"),
    traceFile: c.RECON_TRACE_FILE ?? path.join(ROOT, "data", "traces.jsonl"),
  };
}

export const DEFAULT_MODELS: Record<ProviderName, string> = {
  offline: "offline-rules-v1",
  anthropic: "claude-sonnet-4-5",
  openai: "gpt-4.1-mini",
  "claude-cli": "default",
};
