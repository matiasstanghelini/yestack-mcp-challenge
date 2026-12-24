import { DEFAULT_MODELS, type ProviderName, type ReconConfig } from "../config.js";
import { ClaudeCliProvider } from "./claude-cli.js";
import { AnthropicProvider, OpenAICompatibleProvider } from "./http.js";
import { OfflineProvider } from "./offline.js";
import type { LLMProvider } from "./types.js";

export * from "./types.js";

export interface ProviderChoice {
  provider: ProviderName;
  model?: string;
}

/** Build a provider from configuration. Missing credentials fall back to offline with a warning. */
export function createProvider(config: ReconConfig, choice?: Partial<ProviderChoice>): { provider: LLMProvider; warning?: string } {
  const name = choice?.provider ?? config.RECON_PROVIDER;
  const model = choice?.model ?? config.RECON_MODEL ?? DEFAULT_MODELS[name];
  switch (name) {
    case "anthropic":
      if (!config.ANTHROPIC_API_KEY) return { provider: new OfflineProvider(), warning: "ANTHROPIC_API_KEY is not set; using offline provider" };
      return { provider: new AnthropicProvider(config.ANTHROPIC_API_KEY, model) };
    case "openai":
      if (!config.OPENAI_API_KEY) return { provider: new OfflineProvider(), warning: "OPENAI_API_KEY is not set; using offline provider" };
      return { provider: new OpenAICompatibleProvider(config.OPENAI_API_KEY, model, config.OPENAI_BASE_URL) };
    case "claude-cli":
      return { provider: new ClaudeCliProvider(model) };
    case "offline":
    default:
      return { provider: new OfflineProvider() };
  }
}

/** Providers that can actually be selected right now (credentials present). */
export function availableProviders(config: ReconConfig): { name: ProviderName; available: boolean; default_model: string }[] {
  return [
    { name: "offline", available: true, default_model: DEFAULT_MODELS.offline },
    { name: "anthropic", available: Boolean(config.ANTHROPIC_API_KEY), default_model: DEFAULT_MODELS.anthropic },
    { name: "openai", available: Boolean(config.OPENAI_API_KEY), default_model: DEFAULT_MODELS.openai },
    { name: "claude-cli", available: true, default_model: DEFAULT_MODELS["claude-cli"] },
  ];
}
