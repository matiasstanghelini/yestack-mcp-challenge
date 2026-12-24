import { FileText, Play, Radar, Settings2 } from "lucide-react";
import { AgentActivity, type AgentActivityItem } from "@/components/agents/agent-activity";
import { Citations } from "@/components/agents/citations";
import { AnimatedBadge, type AnimatedBadgeStatus } from "@/components/motion/animated-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/motion/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { cn } from "@/lib/utils";
import { usePages, useRunTool, useSettings, useTrace, useTraces, useUpdateSettings } from "./api";
import { SCENARIOS, useConsole } from "./store";
import type { Outcome, Trace, TraceEvent, TraceSummary, Verdict } from "./types";

const VERDICT: Record<Verdict, { label: string; status: AnimatedBadgeStatus }> = {
  aligned: { label: "Fits how Northwind works", status: "success" },
  conflict: { label: "Doesn't fit how Northwind works", status: "warning" },
  needs_review: { label: "Needs a closer look", status: "info" },
  not_covered: { label: "Not covered by the pages", status: "neutral" },
  blocked: { label: "Blocked", status: "danger" },
};

const DECISION_STATUS: Record<TraceEvent["decision"], AnimatedBadgeStatus> = {
  passed: "success",
  modified: "warning",
  blocked: "danger",
  info: "neutral",
};

const btn = "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors disabled:opacity-50";
const inputCls = "w-full rounded-lg border border-border bg-card px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function App() {
  return (
    <div className="mx-auto flex min-h-screen max-w-[1400px] flex-col gap-4 p-4 md:p-6">
      <Header />
      <div className="grid flex-1 gap-4 lg:grid-cols-[340px_minmax(0,1fr)_320px]">
        <TryPanel />
        <ResultPanel />
        <SidePanel />
      </div>
    </div>
  );
}

function Header() {
  const settings = useSettings();
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground">
          <Radar className="size-5" />
        </span>
        <div>
          <h1 className="text-lg font-semibold leading-tight">Recon console</h1>
          <p className="text-sm text-muted-foreground">What Recon did, which Northwind pages it used, and why. People reach Recon through MCP.</p>
        </div>
      </div>
      {settings.data && (
        <div className="flex gap-2">
          <AnimatedBadge status="info" size="sm">{settings.data.provider} / {settings.data.model}</AnimatedBadge>
          <AnimatedBadge status="neutral" size="sm">{settings.data.behaviour.version}</AnimatedBadge>
        </div>
      )}
    </header>
  );
}

function TryPanel() {
  const { tool, question, task, approach, setTool, setField, loadScenario, selectTrace } = useConsole();
  const run = useRunTool();
  const submit = () => {
    const input: Record<string, string> = tool === "ask_recon" ? { question } : { task, approach };
    run.mutate({ tool, input }, { onSuccess: (t) => selectTrace(t.trace_id) });
  };
  const ready = tool === "ask_recon" ? question.trim().length > 0 : task.trim().length > 0 && approach.trim().length > 0;

  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle>Try a request</CardTitle>
        <CardDescription>Same tools an AI client calls over MCP.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-1.5">
          {SCENARIOS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => loadScenario(s)}
              className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {s.label}
            </button>
          ))}
        </div>
        <Tabs value={tool} onValueChange={(v) => setTool(v as typeof tool)} variant="segment">
          <TabsList>
            <TabsTrigger value="check_plan">check_plan</TabsTrigger>
            <TabsTrigger value="ask_recon">ask_recon</TabsTrigger>
          </TabsList>
          <TabsContent value="check_plan" className="flex flex-col gap-2 pt-3">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="task">Task</label>
            <textarea id="task" rows={2} className={inputCls} value={task} onChange={(e) => setField("task", e.target.value)} placeholder="Release a fix on a Friday afternoon" />
            <label className="text-xs font-medium text-muted-foreground" htmlFor="approach">Approach</label>
            <textarea id="approach" rows={2} className={inputCls} value={approach} onChange={(e) => setField("approach", e.target.value)} placeholder="Just merge to main, CI will deploy it" />
          </TabsContent>
          <TabsContent value="ask_recon" className="flex flex-col gap-2 pt-3">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="question">Question</label>
            <textarea id="question" rows={3} className={inputCls} value={question} onChange={(e) => setField("question", e.target.value)} placeholder="How do Friday releases work?" />
          </TabsContent>
        </Tabs>
        <button type="button" disabled={!ready || run.isPending} onClick={submit} className={cn(btn, "justify-center bg-primary text-primary-foreground hover:opacity-90")}>
          <Play className="size-4" /> {run.isPending ? "Running through the harness…" : `Run ${tool}`}
        </button>
        {run.isError && <p className="text-sm text-destructive">{(run.error as Error).message}</p>}
      </CardContent>
    </Card>
  );
}

function ResultPanel() {
  const selected = useConsole((s) => s.selectedTraceId);
  const trace = useTrace(selected);
  if (!selected) {
    return (
      <Card className="grid min-h-[420px] place-items-center">
        <p className="max-w-sm text-center text-sm text-muted-foreground">
          Pick <strong>Maya · Friday release</strong> and run it to see Recon catch that it goes against Northwind's release rule and help her think it through.
        </p>
      </Card>
    );
  }
  if (trace.isLoading || !trace.data) {
    return <Card className="grid min-h-[420px] place-items-center text-sm text-muted-foreground">{trace.isError ? (trace.error as Error).message : "Loading trace…"}</Card>;
  }
  return <TraceView trace={trace.data} />;
}

function TraceView({ trace }: { trace: Trace }) {
  const r = trace.result;
  const v = VERDICT[r.verdict];
  const items: AgentActivityItem[] = trace.events.map((e) => ({
    id: String(e.seq),
    type: "trace",
    kind: e.layer === "model" ? "thinking" : e.layer === "retrieval" ? "read" : "run",
    label: (
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium capitalize text-foreground">{e.layer}</span>
        <span className="text-muted-foreground">· {e.stage}</span>
        <AnimatedBadge status={DECISION_STATUS[e.decision]} size="sm">{e.decision}</AnimatedBadge>
      </span>
    ),
    detail: (
      <span>
        {e.reason}
        {e.details && <code className="mt-1 block whitespace-pre-wrap break-all text-[11px] text-muted-foreground/80">{JSON.stringify(e.details)}</code>}
      </span>
    ),
  }));

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>{trace.tool}</CardTitle>
            <CardDescription>
              {Object.entries(trace.input).map(([k, val]) => `${k}: ${val}`).join(" · ")}
            </CardDescription>
          </div>
          <AnimatedBadge status={v.status}>{v.label}</AnimatedBadge>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{r.message}</p>
          {r.findings.length > 0 && (
            <ul className="flex flex-col gap-2">
              {r.findings.map((f, i) => (
                <li key={i} className={cn("rounded-lg border p-2.5 text-sm", f.kind === "conflict" ? "border-amber-500/40 bg-amber-500/5" : "border-border")}>
                  <div className="text-xs font-medium text-muted-foreground">{f.kind} · {f.page} › {f.section}</div>
                  <blockquote className="mt-1 border-l-2 border-border-strong pl-2 italic">“{f.quote}”</blockquote>
                  {f.explanation && <div className="mt-1 text-xs text-muted-foreground">{f.explanation}</div>}
                </li>
              ))}
            </ul>
          )}
          {r.questions.length > 0 && (
            <div className="rounded-lg bg-muted p-3">
              <div className="mb-1 text-xs font-medium text-muted-foreground">Questions to think through</div>
              <ol className="list-decimal space-y-1 pl-5 text-sm">{r.questions.map((q, i) => <li key={i}>{q}</li>)}</ol>
            </div>
          )}
          {r.citations.length > 0 && (
            <Citations
              defaultOpen
              title="Cited pages"
              citations={r.citations.map((c) => ({ id: `${c.page}-${c.section}`, title: `${c.page} › ${c.section}`, icon: <FileText /> }))}
            />
          )}
          <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
            <span className="rounded-md bg-muted px-2 py-0.5">{r.usage.model_calls} model call(s)</span>
            <span className="rounded-md bg-muted px-2 py-0.5">{r.usage.input_tokens + r.usage.output_tokens} tokens</span>
            <span className="rounded-md bg-muted px-2 py-0.5">{r.usage.duration_ms} ms</span>
            <span className="rounded-md bg-muted px-2 py-0.5">{r.provider}/{r.model}</span>
            {r.flags.map((f) => <span key={f} className="rounded-md border border-border px-2 py-0.5">{f}</span>)}
            <span className="ml-auto font-mono">{trace.trace_id}</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Harness trace</CardTitle>
          <CardDescription>Each layer's decision: passed, modified or blocked, and why.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <AgentActivity items={items} status="complete" defaultOpen collapseOnComplete={false} maxHeight={520} summary={`Harness trace · ${trace.events.length} decisions`} />
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">Retrieved sections (BM25)</div>
            {trace.retrieved.length === 0 ? (
              <p className="text-sm text-muted-foreground">None.</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {trace.retrieved.map((s) => (
                  <li key={`${s.page}-${s.section}`} className="flex justify-between rounded-md bg-muted px-2 py-1">
                    <span>{s.page} › {s.section}</span>
                    <span className="tabular-nums text-muted-foreground">{s.score}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">Structured response (JSON)</summary>
            <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-muted p-3">{JSON.stringify(r, null, 2)}</pre>
          </details>
        </CardContent>
      </Card>
    </div>
  );
}

function SidePanel() {
  const { panel, setPanel } = useConsole();
  return (
    <Card className="h-fit">
      <CardContent className="pt-4">
        <Tabs value={panel} onValueChange={(v) => setPanel(v as typeof panel)} variant="segment">
          <TabsList>
            <TabsTrigger value="trace">Recent</TabsTrigger>
            <TabsTrigger value="pages">Pages</TabsTrigger>
            <TabsTrigger value="settings" icon={<Settings2 className="size-3.5" />}>Settings</TabsTrigger>
          </TabsList>
          <TabsContent value="trace" className="pt-3"><RecentList /></TabsContent>
          <TabsContent value="pages" className="pt-3"><PagesList /></TabsContent>
          <TabsContent value="settings" className="pt-3"><SettingsForm /></TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

const OUTCOMES: { id: Outcome; label: string }[] = [
  { id: "all", label: "All" },
  { id: "conflict", label: "Conflicts" },
  { id: "modified", label: "Modified" },
  { id: "blocked", label: "Blocked" },
  { id: "not_covered", label: "Not covered" },
];

function RecentList() {
  const { outcome, setOutcome, selectedTraceId, selectTrace } = useConsole();
  const traces = useTraces(outcome);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1">
        {OUTCOMES.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => setOutcome(o.id)}
            className={cn("rounded-full border px-2 py-0.5 text-xs", outcome === o.id ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted")}
          >
            {o.label}
          </button>
        ))}
      </div>
      {traces.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {traces.data?.length === 0 && <p className="text-sm text-muted-foreground">No requests yet.</p>}
      <ul className="flex max-h-[640px] flex-col gap-1 overflow-auto">
        {traces.data?.map((t: TraceSummary) => (
          <li key={t.trace_id}>
            <button
              type="button"
              onClick={() => selectTrace(t.trace_id)}
              className={cn("w-full rounded-lg border p-2 text-left text-xs transition-colors hover:bg-muted", selectedTraceId === t.trace_id ? "border-primary" : "border-border")}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{t.tool}</span>
                <AnimatedBadge status={VERDICT[t.verdict].status} size="sm">{t.verdict}</AnimatedBadge>
              </div>
              <div className="mt-1 line-clamp-2 text-muted-foreground">{Object.values(t.input).join(" — ")}</div>
              <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
                <span>{t.source}{t.modified ? " · modified" : ""}</span>
                <span>{new Date(t.started_at).toLocaleTimeString()}</span>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PagesList() {
  const pages = usePages();
  if (!pages.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="flex max-h-[640px] flex-col gap-3 overflow-auto">
      {pages.data.pages.map((p) => (
        <div key={p.page}>
          <div className="text-sm font-medium">{p.title}</div>
          <div className="text-[11px] text-muted-foreground">{p.page}.md</div>
          <ul className="mt-1 flex flex-col gap-1">
            {p.sections.map((s) => {
              const sec = pages.data!.sections.find((x) => x.page === p.page && x.section === s);
              return (
                <li key={s}>
                  <details className="rounded-md bg-muted px-2 py-1 text-xs">
                    <summary className="cursor-pointer">{s}</summary>
                    <pre className="mt-1 whitespace-pre-wrap font-sans text-muted-foreground">{sec?.text}</pre>
                  </details>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function SettingsForm() {
  const settings = useSettings();
  const update = useUpdateSettings();
  const { draftSettings, setDraftSettings } = useConsole();
  if (!settings.data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const s = settings.data;
  const draft = draftSettings ?? { provider: s.provider, top_k: s.guardrails.top_k, max_tokens: s.guardrails.max_tokens, timeout_ms: s.guardrails.timeout_ms };
  const set = (patch: Partial<typeof draft>) => setDraftSettings({ ...draft, ...patch });
  return (
    <form
      className="flex flex-col gap-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        update.mutate({ ...draft }, { onSuccess: () => setDraftSettings(null) });
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Model provider</span>
        <select className={inputCls} value={draft.provider} onChange={(e) => set({ provider: e.target.value })}>
          {s.providers.map((p) => (
            <option key={p.name} value={p.name} disabled={!p.available}>
              {p.name}{p.available ? "" : " (no credentials)"}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Retrieved sections (top_k)</span>
        <input type="number" min={1} max={12} className={inputCls} value={draft.top_k} onChange={(e) => set({ top_k: Number(e.target.value) })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Token budget per request</span>
        <input type="number" min={100} className={inputCls} value={draft.max_tokens} onChange={(e) => set({ max_tokens: Number(e.target.value) })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">Time budget (ms)</span>
        <input type="number" min={100} className={inputCls} value={draft.timeout_ms} onChange={(e) => set({ timeout_ms: Number(e.target.value) })} />
      </label>
      <button type="submit" disabled={update.isPending} className={cn(btn, "justify-center bg-primary text-primary-foreground")}>
        {update.isPending ? "Saving…" : "Apply settings"}
      </button>
      {update.isError && <p className="text-xs text-destructive">{(update.error as Error).message}</p>}
      <div className="rounded-lg bg-muted p-2 text-xs">
        <div className="font-medium">Behaviour · {s.behaviour.version}</div>
        <p className="mt-1 text-muted-foreground">{s.behaviour.goal}</p>
        <ul className="mt-1 list-disc pl-4 text-muted-foreground">{s.behaviour.rules.map((r) => <li key={r}>{r}</li>)}</ul>
      </div>
    </form>
  );
}
