"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AnalyzedTopic,
  fetchWeakTopics,
  WeakTopicsResult,
} from "@/lib/weakTopics";

function TopicBar({ topic }: { topic: AnalyzedTopic }) {
  const barClass =
    topic.status === "weak"
      ? "bg-accent"
      : topic.status === "improving"
        ? "bg-primary"
        : "bg-success";
  const badge =
    topic.status === "weak"
      ? "Needs revision"
      : topic.status === "improving"
        ? "Improving"
        : "Strong";
  return (
    <li className="rounded-md border border-border bg-background px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 text-sm font-semibold text-foreground">{topic.topic}</p>
        <p className="text-sm font-bold text-primary">
          {topic.accuracy}%
          <span className="ml-2 text-xs font-medium text-muted">
            {topic.correct}/{topic.total} correct
          </span>
        </p>
      </div>
      <p className="mt-0.5 text-xs text-muted">
        {topic.subjectCode ? `${topic.subjectCode} · ` : ""}
        {topic.subjectName ?? "Subject"} · {badge}
      </p>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-surface-muted"
        role="progressbar"
        aria-valuenow={topic.accuracy}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${topic.topic} accuracy ${topic.accuracy}%`}
      >
        <div
          className={`h-full rounded-full ${barClass}`}
          style={{ width: `${Math.min(100, Math.max(2, topic.accuracy))}%` }}
        />
      </div>
      <Link
        href={topic.subjectHref}
        className="mt-2 inline-block text-xs font-medium text-primary hover:underline"
      >
        Open subject — AI Notes &amp; Quiz tabs &rarr;
      </Link>
    </li>
  );
}

export default function WeakTopicsPanel() {
  const [result, setResult] = useState<WeakTopicsResult | null>(null);
  const [doneSteps, setDoneSteps] = useState<Set<string>>(new Set());

  useEffect(() => {
    let active = true;
    fetchWeakTopics()
      .then((data) => {
        if (active) setResult(data);
      })
      .catch(() => {
        /* fetchWeakTopics never throws; guard anyway so dashboard is safe */
      });
    return () => {
      active = false;
    };
  }, []);

  const toggleStep = (id: string) =>
    setDoneSteps((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const shownTopics =
    result && result.status !== "insufficient_data"
      ? [...result.weakTopics, ...result.improvingTopics]
      : [];

  return (
    <section
      aria-label="Weak topic analysis"
      className="mt-8 overflow-hidden rounded-lg border border-border bg-background"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      <div className="border-b border-border bg-navy px-5 py-4 text-navy-foreground">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-xs font-semibold uppercase tracking-widest text-accent">
              Weak-Topic Analysis
            </span>
            <h2 className="mt-1 text-lg font-bold tracking-tight">
              Where to revise next
            </h2>
          </div>
          {result?.isDemo && (
            <span className="rounded-full border border-accent/60 px-2.5 py-1 text-xs font-medium text-accent">
              Demo sample data
            </span>
          )}
        </div>
        {result && result.totalQuestions > 0 && (
          <p className="mt-2 text-sm text-navy-foreground/75">
            Overall accuracy{" "}
            <strong className="text-navy-foreground">{result.overallAccuracy}%</strong>{" "}
            across {result.totalQuestions} questions
            {result.attemptCount ? ` · ${result.attemptCount} submitted attempts` : ""}
          </p>
        )}
      </div>

      <div className="p-5">
        {!result ? (
          <p className="text-sm text-muted">Analysing your quiz topics…</p>
        ) : result.status === "insufficient_data" ? (
          <div className="rounded-md border border-dashed border-border-strong bg-surface-muted px-4 py-5 text-center">
            <p className="text-sm font-medium text-foreground">
              {result.loadFailed
                ? "Weak-topic analysis is unavailable right now."
                : "Not enough quiz data yet."}
            </p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted">{result.message}</p>
            <Link
              href="/student/subjects"
              className="mt-3 inline-block rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
            >
              Go to My Subjects &amp; Quizzes
            </Link>
          </div>
        ) : (
          <>
            <p className="text-sm text-muted">{result.message}</p>

            {shownTopics.length > 0 ? (
              <ul className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
                {shownTopics.map((topic) => (
                  <TopicBar
                    key={`${topic.subjectId ?? ""}-${topic.topic}`}
                    topic={topic}
                  />
                ))}
              </ul>
            ) : (
              <p className="mt-4 rounded-md border border-border bg-surface-muted px-4 py-3 text-sm text-foreground">
                No weak or improving topics — everything analysed is strong. Keep it up.
              </p>
            )}

            {result.strongTopics.length > 0 && (
              <p className="mt-4 text-xs text-muted">
                Strong:{" "}
                {result.strongTopics
                  .map((t) => `${t.topic} (${t.accuracy}%)`)
                  .join(" · ")}
              </p>
            )}

            <h3 className="mt-6 text-base font-semibold text-foreground">
              Revision plan
            </h3>
            <p className="mt-0.5 text-xs text-muted">
              Tick steps off as you finish them — {doneSteps.size}/
              {result.revisionPlan.length} done this session.
            </p>
            <ul className="mt-3 flex flex-col gap-2">
              {result.revisionPlan.map((step) => {
                const done = doneSteps.has(step.id);
                return (
                  <li
                    key={step.id}
                    className="flex items-start gap-3 rounded-md border border-border px-3 py-2.5"
                  >
                    <input
                      type="checkbox"
                      checked={done}
                      onChange={() => toggleStep(step.id)}
                      aria-label={`Mark done: ${step.label}`}
                      className="mt-1 h-4 w-4 shrink-0 accent-[#0b2545]"
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-medium ${
                          done ? "text-muted line-through" : "text-foreground"
                        }`}
                      >
                        {step.label}
                        <span className="ml-2 text-xs font-normal text-accent-hover">
                          ~{step.estimatedMinutes} min
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs text-muted">{step.detail}</p>
                    </div>
                    <Link
                      href={step.href}
                      className="shrink-0 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-primary hover:border-primary/40 hover:bg-primary/5"
                    >
                      Start
                    </Link>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
