export interface LLMRequest {
  system: string;
  prompt: string;
  maxTokens: number;
  signal?: AbortSignal;
  purpose: string;
}

export interface LLMResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Provider interface. The harness only talks to this, so switching model vendor or
 * moving to a subscription-backed CLI is a configuration change (RECON_PROVIDER).
 */
export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  complete(req: LLMRequest): Promise<LLMResponse>;
}

export const estimateTokens = (s: string) => Math.ceil(s.length / 4);
