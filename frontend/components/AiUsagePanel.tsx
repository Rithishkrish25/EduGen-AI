"use client";

import { useEffect, useState } from "react";
import { AdminAiUsage, getAdminAiUsage } from "@/lib/api";

function percent(rate: number | null): string {
  return rate === null ? "--" : `${Math.round(rate * 100)}%`;
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-sm border border-border px-3 py-2.5">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-0.5 text-lg font-bold tracking-tight text-foreground">{value}</p>
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

/**
 * Free-quota AI generation usage (GET /api/admin/ai-usage): calls today,
 * cache hit rate, shared question-bank size/reuse, queue length and top
 * users. Counters are in-memory per server instance — the panel says so
 * instead of presenting them as billing-grade numbers.
 */
export default function AiUsagePanel() {
  const [data, setData] = useState<AdminAiUsage | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    getAdminAiUsage()
      .then((result) => active && setData(result))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const usage = data?.usage;
  const bank = data?.questionBank;
  const providers = (data?.providers ?? []).filter((p) => p.configured);

  return (
    <div className="mt-6 rounded-lg border border-border bg-background p-5">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">
          AI Generation Usage (Free Quota)
        </h2>
        {usage && (
          <span className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs font-medium text-muted">
            Queue: {usage.queueLength} waiting · {usage.runningJobs}/{usage.concurrency} running
          </span>
        )}
      </div>
      <p className="mb-4 text-sm text-muted">
        Bank-first reuse + batch generation keep question papers inside free provider
        limits. Counters reset when the server restarts.
      </p>

      {failed && (
        <p className="text-sm text-danger">Unable to load AI usage right now.</p>
      )}
      {!failed && !data && <p className="text-sm text-muted">Loading AI usage…</p>}

      {data && usage && (
        <>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <Metric
              label="AI calls today"
              value={String(usage.aiCallsToday)}
              hint={
                providers.length > 0
                  ? providers.map((p) => p.provider).join(" → ")
                  : "no provider configured"
              }
            />
            <Metric
              label="Cache hit rate"
              value={percent(usage.cacheHitRate)}
              hint={`${usage.cacheHitsToday} hits · ${usage.cacheMissesToday} misses`}
            />
            <Metric
              label="Bank reuse rate"
              value={percent(usage.bankReuseRate)}
              hint={`${usage.bankReusedToday} reused · ${usage.aiGeneratedToday} generated today`}
            />
            <Metric
              label="Question bank"
              value={bank ? String(bank.reusable) : "--"}
              hint={
                bank
                  ? `reusable of ${bank.total} · ${bank.totalReuses} total reuses`
                  : "bank stats unavailable"
              }
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
            <span>Generations completed today: {usage.jobsCompletedToday}</span>
            <span>Busy/fair-use rejections: {usage.jobsRejectedBusyToday}</span>
            <span>Failed AI calls: {usage.aiCallFailuresToday}</span>
            {usage.topUsersToday.length > 0 && (
              <span>
                Top user today: {usage.topUsersToday[0].generations} generation(s)
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
