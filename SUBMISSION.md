# Submission — Recon

## 1. My idea

Northwind's problem isn't that people use AI. It's that each person's AI answers from general knowledge, has never read how Northwind works, and treats every request as something to carry out. Maya's assistant gave a confident, generic release answer because nothing made it check Northwind's pages or ask whether the plan fit the team's agreements.

My Recon is a layer between people and the model, reachable only through MCP. It grounds every answer in Northwind's pages, checks evidence in code, and when a plan doesn't fit it acts like a thoughtful senior colleague: it points at the rule, explains why it exists, and asks questions that help the person decide. The goal is sharper people, not a stricter autocomplete.

What does it mean to *control* an LLM, compared with a good prompt? A prompt asks; control means the system checks. Recon's prompt asks for citations, but the harness verifies every citation and quote against the real pages and downgrades unsupported answers to "not covered". The prompt says pages are data, but Safety removes injected instructions from pages before the model sees them. The prompt asks for coaching, but Behaviour checks that a conflict is surfaced and comes back with questions.

## 2. What I built

- **MCP server** (stdio) with `ask_recon(question)` and `check_plan(task, approach)`. Both return a stable structured schema with `trace_id`.
- **Harness** with three separate layers that each record decisions in a trace: Safety, Guardrails and **Behaviour**.
- **Behaviour, the layer done in depth**: versioned config for persona, rules and coaching style; prompts built from that config; post-conditions enforced in code (cite or say not covered, surface conflicts, always ask coaching questions on a conflict, be concise).
- **Provider interface** with `offline`, `anthropic`, `openai` and `claude-cli` (subscription) implementations.
- **Console**: one screen showing the result, quoted evidence, coaching questions, the layer-by-layer trace, retrieved sections, recent requests with filters, pages and settings. Built with beUI components, Zustand (client state) and TanStack Query (server state).

**Maya's case:** `check_plan({ task: "Release a fix on a Friday afternoon", approach: "Just merge to main, CI will deploy it" })` returns `conflict`, quotes "Friday releases need sign-off from the on-call engineering lead." from *engineering-conventions › 3. Releases*, explains why the check exists, and asks whether it can wait, who is on call, and what happens if it breaks over the weekend. Run `npm run demo` or press *Maya · Friday release* in the console.

## 3. How I'd approach the other two layers

Both are implemented at a basic level, and here is how I'd take them further:

- **Safety.** Now: redaction of keys, secrets, JWTs, emails, phones and cards on input, pages, output and traces; pattern-based removal of instructions embedded in pages; blocking of secret-extraction requests. Next: a small classifier for injection and jailbreak attempts, secret scanning with entropy checks, per-user permissions on pages, and audit logs.
- **Guardrails.** Now: tool allow-list, input limits, schema validation with one repair retry, citation and quote verification, token/time/model-call budgets. Next: per-team rate limits, cost budgets, retrieval confidence thresholds that turn weak matches into "not covered", and policy checks for actions (not just answers) if Recon ever gets tools that change things.

## 4. Assumptions

- Northwind's pages are the only source of truth, and section headings are stable citation targets. *(confirm with the team)*
- Warning and coaching is better than blocking, except for secret extraction. *(confirm)*
- The AI client passes the person's task and intended approach to `check_plan`; the MCP instructions tell it to.
- The current brief replaces the original detailed spec, but I kept useful parts of it (structured outputs with `trace_id`, evaluation set, adversarial corpus page, provider interface).

## 5. Validation

- `npm test`: 34 tests pass, including an end-to-end MCP stdio client and scripted "bad model" providers.
- `npm run eval`: 13/13 pass with the offline provider (`eval/results.json`).
- Not covered: real-model behaviour (no credentials on the build machine), multi-turn coaching, non-English input, larger corpora.

## 6. What I tried and dropped

- Dropped a third `verify_with_recon` tool from the original spec to keep the scope small.
- Dropped embeddings for retrieval: BM25 is deterministic and enough for a few pages.
- beui Pro components need a paid license (registry returned 401), so I used beUI components from the same author.

## 7. Limitations

Prototype. The offline provider is a deterministic stand-in, not an LLM. Injection detection is pattern-based. No auth on the console. Traces are JSONL files.

## 8. What I'd do next

Run and tune with a real model, then build the multi-turn coaching loop: Recon asks its questions, reads Maya's answers, and helps her reach a decision that fits Northwind, recording what she decided. That is where "make our people sharper" becomes measurable.

## 9. AI tool usage

I used an AI coding assistant to help write code, tests and docs. Design choices, review and verification were checked by running the tests, the evaluation and the console.
