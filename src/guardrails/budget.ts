/** Per-request budget: tokens, wall-clock time and model calls (agent steps). */
export class Budget {
  readonly started = Date.now();
  inputTokens = 0;
  outputTokens = 0;
  modelCalls = 0;
  private readonly controller = new AbortController();
  private readonly timer: NodeJS.Timeout;

  constructor(readonly maxTokens: number, readonly timeoutMs: number, readonly maxModelCalls = 2) {
    this.timer = setTimeout(() => this.controller.abort(), timeoutMs);
    this.timer.unref?.();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get elapsedMs(): number {
    return Date.now() - this.started;
  }

  get totalTokens(): number {
    return this.inputTokens + this.outputTokens;
  }

  /** Throws if another model call would exceed the step or token budget. */
  assertCanCall(): void {
    if (this.modelCalls >= this.maxModelCalls) throw new BudgetExceeded(`model call limit reached (${this.maxModelCalls})`);
    if (this.totalTokens >= this.maxTokens) throw new BudgetExceeded(`token budget exhausted (${this.totalTokens}/${this.maxTokens})`);
    if (this.signal.aborted) throw new BudgetExceeded(`time budget exhausted (${this.timeoutMs} ms)`);
  }

  record(input: number, output: number): void {
    this.modelCalls++;
    this.inputTokens += input;
    this.outputTokens += output;
  }

  remainingOutputTokens(cap = 1200): number {
    return Math.max(64, Math.min(cap, this.maxTokens - this.totalTokens));
  }

  dispose(): void {
    clearTimeout(this.timer);
  }
}

export class BudgetExceeded extends Error {}
