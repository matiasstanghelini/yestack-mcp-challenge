import { estimateTokens, type LLMProvider, type LLMRequest, type LLMResponse } from "./types.js";

async function postJson(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    // Never include request headers (they carry the key) in errors.
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`Provider HTTP ${res.status}: ${detail}`);
  }
  return res.json();
}

/** Anthropic Messages API. */
export class AnthropicProvider implements LLMProvider {
  readonly name = "anthropic";
  constructor(private readonly apiKey: string, readonly model: string, private readonly baseUrl = "https://api.anthropic.com") {}

  async complete(req: LLMRequest): Promise<LLMResponse> {
    const json = await postJson(
      `${this.baseUrl}/v1/messages`,
      { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" },
      { model: this.model, max_tokens: req.maxTokens, system: req.system, messages: [{ role: "user", content: req.prompt }] },
      req.signal,
    );
    const text = (json.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    return {
      text,
      inputTokens: json.usage?.input_tokens ?? estimateTokens(req.system + req.prompt),
      outputTokens: json.usage?.output_tokens ?? estimateTokens(text),
    };
  }
}

/** Any OpenAI-compatible Chat Completions API (OpenAI, OpenRouter, Groq, local servers...). */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly name = "openai";
  constructor(private readonly apiKey: string, readonly model: string, private readonly baseUrl = "https://api.openai.com/v1") {}

  async complete(req: LLMRequest): Promise<LLMResponse> {
    const json = await postJson(
      `${this.baseUrl.replace(/\/$/, "")}/chat/completions`,
      { authorization: `Bearer ${this.apiKey}` },
      {
        model: this.model,
        max_tokens: req.maxTokens,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.prompt },
        ],
      },
      req.signal,
    );
    const text: string = json.choices?.[0]?.message?.content ?? "";
    return {
      text,
      inputTokens: json.usage?.prompt_tokens ?? estimateTokens(req.system + req.prompt),
      outputTokens: json.usage?.completion_tokens ?? estimateTokens(text),
    };
  }
}
