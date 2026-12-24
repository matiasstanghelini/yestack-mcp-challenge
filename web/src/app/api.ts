import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Outcome, PagesResponse, Settings, ToolName, Trace, TraceSummary } from "./types";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { "content-type": "application/json" }, ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  return body as T;
}

export const keys = {
  traces: (outcome: Outcome) => ["traces", outcome] as const,
  trace: (id: string | null) => ["trace", id] as const,
  settings: ["settings"] as const,
  pages: ["pages"] as const,
};

/** Server state lives in TanStack Query. */
export function useTraces(outcome: Outcome) {
  return useQuery({
    queryKey: keys.traces(outcome),
    queryFn: () => request<{ traces: TraceSummary[] }>(`/api/traces${outcome === "all" ? "" : `?outcome=${outcome}`}`),
    refetchInterval: 4000,
    select: (d) => d.traces,
  });
}

export function useTrace(id: string | null) {
  return useQuery({
    queryKey: keys.trace(id),
    queryFn: () => request<Trace>(`/api/traces/${id}`),
    enabled: Boolean(id),
  });
}

export function useSettings() {
  return useQuery({ queryKey: keys.settings, queryFn: () => request<Settings>("/api/settings") });
}

export function usePages() {
  return useQuery({ queryKey: keys.pages, queryFn: () => request<PagesResponse>("/api/pages"), staleTime: Infinity });
}

export function useRunTool() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tool, input }: { tool: ToolName; input: Record<string, string> }) =>
      request<Trace>(`/api/tools/${tool}`, { method: "POST", body: JSON.stringify(input) }),
    onSuccess: (trace) => {
      qc.setQueryData(keys.trace(trace.trace_id), trace);
      void qc.invalidateQueries({ queryKey: ["traces"] });
    },
  });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Record<string, unknown>) => request<{ ok: true }>("/api/settings", { method: "PUT", body: JSON.stringify(patch) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.settings }),
  });
}
