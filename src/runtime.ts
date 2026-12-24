import { loadBehaviourConfig, type BehaviourConfig } from "./behaviour/config.js";
import { loadConfig, PROVIDERS, type ProviderName, type ReconConfig } from "./config.js";
import { Corpus } from "./corpus/corpus.js";
import { Harness } from "./harness/harness.js";
import { TraceStore } from "./harness/trace.js";
import { availableProviders, createProvider } from "./providers/index.js";

/** Wires config, corpus, behaviour, provider, harness and trace store together. Shared by MCP, HTTP and eval. */
export class Runtime {
  providerWarning?: string;
  currentProvider: ProviderName;

  private constructor(
    readonly config: ReconConfig,
    readonly corpus: Corpus,
    public behaviour: BehaviourConfig,
    readonly store: TraceStore,
    readonly harness: Harness,
  ) {
    this.currentProvider = config.RECON_PROVIDER;
  }

  static async create(opts: { env?: NodeJS.ProcessEnv; persistTraces?: boolean } = {}): Promise<Runtime> {
    const config = loadConfig(opts.env);
    const [corpus, behaviour] = await Promise.all([Corpus.load(config.corpusDir), loadBehaviourConfig(config.behaviourConfig)]);
    const store = new TraceStore(opts.persistTraces === false ? undefined : config.traceFile);
    await store.load();
    const { provider, warning } = createProvider(config);
    const harness = new Harness(corpus, behaviour, provider, { maxTokens: config.RECON_MAX_TOKENS, timeoutMs: config.RECON_TIMEOUT_MS, topK: config.RECON_TOP_K }, store);
    const rt = new Runtime(config, corpus, behaviour, store, harness);
    rt.providerWarning = warning;
    if (warning) rt.currentProvider = "offline";
    return rt;
  }

  providers() {
    return availableProviders(this.config);
  }

  setProvider(name: string, model?: string): { ok: true } | { ok: false; error: string } {
    if (!(PROVIDERS as readonly string[]).includes(name)) return { ok: false, error: `Unknown provider ${name}` };
    const { provider, warning } = createProvider(this.config, { provider: name as ProviderName, model });
    if (warning) return { ok: false, error: warning };
    this.harness.update({ provider });
    this.currentProvider = name as ProviderName;
    return { ok: true };
  }

  async setBehaviourFile(file: string): Promise<void> {
    this.behaviour = await loadBehaviourConfig(file);
    this.harness.update({ behaviour: this.behaviour });
  }
}
