"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, CheckCircle2, AlertCircle, Loader2, Wrench } from "lucide-react";
import type { ToolTrace } from "@/types";
import { TOOL_LABELS, cn } from "@/lib/utils";

export function ToolTracePanel({ traces }: { traces: ToolTrace[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!traces || traces.length === 0) return null;

  const hasError = traces.some((t) => t.status === "error");
  const isRunning = traces.some((t) => t.status === "running");

  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-line bg-cream/70">
      <button
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs transition hover:bg-cream"
      >
        <span className="flex items-center gap-2 font-medium text-ink">
          {isRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" />
          ) : hasError ? (
            <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          )}
          <span>
            {isRunning
              ? "Running MCP tools..."
              : `Executed ${traces.length} MCP tool${traces.length > 1 ? "s" : ""}`}
          </span>
          <span className="hidden items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] text-ink-muted border border-line sm:inline-flex">
            <Wrench className="h-2.5 w-2.5" />
            /mcp
          </span>
        </span>
        {expanded ? (
          <ChevronUp className="h-3.5 w-3.5 text-ink-muted" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 text-ink-muted" />
        )}
      </button>

      {expanded && (
        <div className="space-y-1.5 border-t border-line bg-white/80 px-3 py-2.5">
          {traces.map((t, idx) => (
            <div
              key={`${t.tool}-${idx}`}
              className="rounded-lg border border-line/80 bg-cream/40 px-2.5 py-2 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-ink">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      t.status === "error"
                        ? "bg-red-500"
                        : t.status === "running"
                        ? "bg-amber-400 animate-pulse"
                        : "bg-emerald-500"
                    )}
                  />
                  <span>{TOOL_LABELS[t.tool] || t.tool}</span>
                  <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-normal text-ink-muted border border-line">
                    {t.tool}
                  </code>
                </div>
                {t.latency_ms !== undefined && t.latency_ms > 0 && (
                  <span className="text-[10px] text-ink-muted">{t.latency_ms} ms</span>
                )}
              </div>
              {t.input && Object.keys(t.input).length > 0 && (
                <p className="mt-1 font-mono text-[10px] text-ink-muted break-all">
                  in: {JSON.stringify(t.input)}
                </p>
              )}
              {t.output_summary && (
                <p className={cn("mt-1 text-[11px]", t.status === "error" ? "text-red-700" : "text-ink")}>
                  {t.output_summary}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
