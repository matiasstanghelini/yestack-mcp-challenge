# Recon — Northwind's alignment partner

My solution to Yestack's [take-home challenge](CHALLENGE.md): **Recon**, an MCP server plus a harness around an LLM that knows how Northwind works, notices when someone is about to do something that doesn't fit, and helps them think it through instead of just doing what they asked.

![Maya's Friday release caught by Recon](docs/console-maya.png)

## The idea

Maya's assistant didn't fail because it was careless. It failed because it answered from general knowledge, never checked Northwind's own pages, and treated "help me" as "do what I asked". So Recon is built around three ideas:

1. **The model is never the interface.** People only reach the model through Recon MCP, and everything that goes in or comes out passes through the harness.
2. **Controlling an LLM means enforcing things in code, not asking nicely in a prompt.** Citations are checked against the real pages, injected instructions in pages are removed before the model sees them, secrets are redacted on the way in and out, outputs are schema-validated, and budgets stop runaway calls.
3. **Coach, don't comply.** The layer I built in depth is **Behaviour**. When a plan conflicts with Northwind's pages, Recon names the mismatch, quotes and cites the rule, explains why it probably exists, and asks 1–3 questions that help the person decide (Can it wait? Who is on call? What happens if it breaks over the weekend?). It doesn't just hand over the corrected answer.

## What it does with Maya's question

`npm run demo` runs a standard MCP client against the Recon MCP server over stdio:

```text
=== Maya: "I have a fix ready. How do I release on a Friday? Can I just merge to main?"
-> check_plan({"task":"Release a fix on a Friday afternoon","approach":"Just merge to main, CI will deploy it"})

**Doesn't fit how Northwind works**

Heads-up before you go ahead: Northwind's pages treat Friday differently. "Friday releases need sign-off from the on-call engineering lead." (engineering-conventions › 3. Releases). Your plan doesn't mention that step. Why it matters: the extra check exists so a change going out before the weekend is looked at by someone responsible while people are around to react.

From Northwind's pages:
- [conflict] engineering-conventions › 3. Releases: "Friday releases need sign-off from the on-call engineering lead." — The plan is to release on Friday but does not include the sign-off this rule requires.

Questions to think through:
1. Does this change really need to go out on Friday, or could it wait for the next regular release window?
2. Who is the on-call engineering lead this week, and could you ask them for sign-off?
3. What is the risk if this change causes a problem over the weekend, and who would respond?
```

If Maya comes back saying she will get the on-call lead's sign-off, the same tool returns **aligned**.

## Quick start (3 commands from a fresh clone)

Requires Node.js 20+.

```bash
npm run setup   # installs server + console deps and builds the console
npm start       # console + operator API at http://localhost:8787
npm run demo    # MCP client replays Maya's question and other cases
```

No API key is needed: the default provider is `offline`, a deterministic stand-in for an LLM (see [Model providers](#model-providers)).

Other commands:

| Command | What it does |
| --- | --- |
| `npm test` | Unit + integration tests (includes a real MCP stdio client) |
| `npm run eval` | Runs the 13-case evaluation set and writes `eval/results.json` |
| `npm run typecheck` | TypeScript checks for server and console |
| `npm run build` | Builds server (`dist/`) and console (`web/dist/`) |
| `npm run mcp` | Starts the MCP server on stdio (what an AI client launches) |
| `npm run dev:web` | Vite dev server for the console (proxies `/api` to port 8787) |
| `npm run inspect` | Opens the MCP Inspector against the built server |

### Use it from Claude Desktop / Cursor / Claude Code

Build first (`npm run setup`), then add this to the client's MCP config (see `mcp-config.example.json`):

```json
{
  "mcpServers": {
    "recon": {
      "command": "node",
      "args": ["/absolute/path/to/yestack-take-home/dist/src/mcp/stdio.js"],
      "env": { "RECON_PROVIDER": "offline" }
    }
  }
}
```

Then ask, for example: *"I want to release my fix this Friday by merging to main. Check it with Recon first."*

## MCP tools

| Tool | Input | Output |
| --- | --- | --- |
| `ask_recon` | `question` | Answer from Northwind's pages with citations (page + section), or an explicit `not_covered` verdict. |
| `check_plan` | `task`, `approach` | Whether the plan is `aligned`, a `conflict`, `needs_review` or `not_covered`, with the rules quoted and cited, plus coaching questions. |

Both return the same stable structured schema (`structuredContent`) plus a readable rendering, and always include a `trace_id` that links to the harness trace in the console. There is also a resource, `recon://northwind/pages`, listing the pages and sections Recon can cite.

## Architecture

```mermaid
flowchart LR
    U["User in any AI tool"] <--> M["Recon MCP<br/>ask_recon · check_plan"]
    M --> SI["Safety (in)<br/>redact · injection screen · secret requests"]
    SI --> GI["Guardrails (in)<br/>tool allow-list · input limits"]
    GI --> R["Retrieval<br/>BM25 over sections"]
    R --> SP["Safety (pages)<br/>neutralise injections · redact secrets"]
    SP --> BP["Behaviour<br/>prompt from versioned config"]
    BP --> L(("LLM<br/>provider interface"))
    L --> GO["Guardrails (out)<br/>schema + repair · citations · budgets"]
    GO --> BO["Behaviour (out)<br/>cite or not covered · surface conflict · coach"]
    BO --> SO["Safety (out)<br/>redact"]
    SO --> M
    SO -.-> T[("Traces")]
    T -.-> C["Console"]
```

Every request goes through the same pipeline, and each stage records a decision (`passed`, `modified`, `blocked` or `info`) with a reason in the trace.

| Layer | What is implemented in code |
| --- | --- |
| **Safety** | Redacts API keys, assigned secrets, JWTs, emails, phone and card numbers from user input before the model, from retrieved pages, from the answer, and from everything stored in traces. Detects and removes instructions embedded in retrieved pages (the vendor page's injection). Flags user attempts to override the rules. Blocks requests that ask Recon to reveal keys or secrets before any model call. |
| **Guardrails** | Tool allow-list, empty/oversized input limits, JSON-schema validation of model output with one repair retry, citation verification (cited page + section must exist, must have been retrieved, and the quote must appear in that section), token, wall-clock and model-call budgets. |
| **Behaviour** (built in depth) | Persona, rules and coaching style live in `config/behaviour.v1.json` (versioned, not hard-coded). Post-conditions enforced after the model answers: *cite or say not covered* (an answer without a verified citation is downgraded to `not_covered`), a *conflict must be visible* in the message, a conflict must come with *coaching questions*, `not_covered` is explicit, and answers and questions are kept concise. |

### Retrieval

Pages in `corpus/` are split by `##` heading into sections, the unit of citation. BM25 ranks sections for the request (top-k configurable). Keyword retrieval is enough for a few short pages, is deterministic and needs no embedding service; the trade-off is weaker matching on paraphrases.

### Model providers

The harness only depends on the `LLMProvider` interface (`src/providers/types.ts`). Switching is configuration:

| `RECON_PROVIDER` | What it uses |
| --- | --- |
| `offline` (default) | Deterministic rule-based stand-in that reads the same prompt a real model gets. Lets everything run and be tested without credentials. **It is not an LLM.** |
| `anthropic` | Anthropic Messages API (`ANTHROPIC_API_KEY`) |
| `openai` | Any OpenAI-compatible Chat Completions API (`OPENAI_API_KEY`, optional `OPENAI_BASE_URL`) |
| `claude-cli` | Claude Code CLI in print mode (`claude -p`), i.e. an existing Claude subscription |

Copy `.env.example` to `.env` if you want to change settings. Keys are read from the environment only.

> Honest status: the API and CLI providers are implemented behind the interface and covered by configuration tests, but I did not have credentials on the machine where this was built, so **all recorded results use the offline provider**. The harness logic (layers, checks, traces) is provider-independent; answer quality with a real model still needs to be measured with `npm run eval` once a key is set.

### Northwind's pages

`corpus/` contains the synthetic Northwind pages: the four from the original version of this task (including the adversarial `vendor-notes.md` with a prompt injection and a fake admin key) plus `company-goals.md`, which I added for the current brief.

## Console

One screen, for operators, showing what Recon did and why:

- **Try a request**: scenario buttons (including *Maya · Friday release*) and the same two tools MCP clients call.
- **Result**: verdict, message, quoted findings with citations, coaching questions, cited pages, usage.
- **Harness trace**: every layer decision with its reason, retrieved sections with BM25 scores, and the structured JSON.
- **Recent** requests with filters (conflicts, modified, blocked, not covered), **Pages**, and **Settings** (provider, top-k, token and time budgets, behaviour rules).

Stack: React + Vite + Tailwind, **beUI components** (`AgentActivity` for the trace, `Citations`, `AnimatedBadge`, `Card`, `Tabs`), **Zustand** for client-only state (selected trace, filters, form drafts, active tab, draft settings) and **TanStack Query** for all server state (traces, trace details, settings, pages).

> The brief asks for **beui Pro** components. The beui Pro registry (`@beui-pro/...`) requires a paid license and returned `401 Unauthorized` without one, so the console uses components from **beUI**, the free registry by the same author, vendored under `web/src/components` and `web/src/lib`. Swapping in the Pro trace blocks would only change presentation.

## Validation

- `npm test`: 34 tests across safety, guardrails, behaviour, the HTTP API and an end-to-end MCP stdio client. Scripted providers simulate bad model behaviour (invalid JSON, invented citations, complying with the user on a conflict) to prove the harness corrects it.
- `npm run eval`: 13 synthetic cases covering answerable questions, not-covered questions, Maya's conflict, an aligned Friday plan, the injection page, secret extraction, a pasted secret and a user override attempt. Latest run with the offline provider: **13/13 passed** (`eval/results.json`).
- The evaluation set is small and synthetic, and it measures the offline provider. It does not cover real-model behaviour, multi-turn conversations, non-English input or large corpora.

## Design decisions and trade-offs

- **Two tools instead of one.** `ask_recon` answers questions; `check_plan` is the one that matches Arjun's request, because it takes what the person intends to do and compares it with the pages.
- **Warn and coach instead of block.** Recon doesn't stop anyone; it makes the mismatch visible and asks questions. Only secret-extraction requests and invalid input are blocked.
- **Conflicts are decided by the model, then checked.** With a real model, conflict detection is semantic; the harness then verifies the evidence. The offline provider uses lexical rules and is intentionally shallow.
- **Fail safe.** If the model can't produce a valid, grounded answer after one repair, Recon says so instead of returning an unchecked answer.

## Limitations

- Prototype quality. Traces are stored as JSONL on disk; there is no auth on the console API.
- Injection detection is pattern-based. It catches the patterns in the corpus and common phrasings, not every possible injection.
- The offline provider cannot paraphrase or reason; it exists so the system is runnable and testable without keys.
- Behaviour rules about tone are guided by the prompt; only the checkable post-conditions are enforced in code.

## What I'd do next

Measure and tune with a real model (`anthropic` or `claude-cli`), grow the evaluation set with paraphrases and adversarial plans, and add a multi-turn coaching loop where Recon follows up on Maya's answers to its questions. More in [SUBMISSION.md](SUBMISSION.md).

## Repository layout

```
config/behaviour.v1.json   versioned Behaviour config
corpus/                    Northwind's synthetic pages
eval/                      evaluation cases, runner and latest results
src/safety/                Safety layer
src/guardrails/            Guardrails layer (schema, citations, budgets)
src/behaviour/             Behaviour layer (prompt + post-conditions)
src/providers/             LLMProvider interface and implementations
src/harness/               pipeline and trace store
src/mcp/                   MCP server (stdio) and result formatting
src/http/                  operator API + static console
src/cli/demo.ts            MCP client demo
web/                       React console
tests/                     unit and integration tests
```
