/**
 * Student weak-topic analysis (pure logic + fetch helper).
 *
 * Pure entry point (unit-testable, no I/O):
 *   analyzeWeakTopics(entries, options?) -> WeakTopicsAnalysis
 * where each entry is one topic aggregate, matching the existing
 * TopicSummaryEntry shape from lib/api.ts ({ topic, correct, total })
 * plus optional subject identity. Duplicate topic entries (e.g. the same
 * topic across several quiz attempts) are merged before scoring.
 *
 * Classification: accuracy < 60% = weak, 60–79% = improving, >= 80% = strong.
 * Fewer than `minQuestions` answered questions overall (default 5) is
 * reported honestly as "insufficient_data" instead of guessing.
 */
import { API_BASE_URL } from "./api";
import { isDemoActive } from "./demo";

export interface WeakTopicInputEntry {
  topic: string;
  correct: number;
  total: number;
  subjectId?: string | null;
  subjectName?: string | null;
  subjectCode?: string | null;
}

export type WeakTopicStatus = "weak" | "improving" | "strong";

export interface AnalyzedTopic {
  topic: string;
  subjectId: string | null;
  subjectName: string | null;
  subjectCode: string | null;
  correct: number;
  total: number;
  /** 0–100, rounded to a whole number. */
  accuracy: number;
  status: WeakTopicStatus;
  /** Subject page (AI Notes / Quiz tabs live there), or the subjects list. */
  subjectHref: string;
}

export type RevisionAction =
  | "revise_notes"
  | "practice_quiz"
  | "review_subject"
  | "take_quiz";

export interface RevisionStep {
  id: string;
  topic: string | null;
  subjectName: string | null;
  action: RevisionAction;
  label: string;
  detail: string;
  href: string;
  priority: "high" | "medium" | "low";
  estimatedMinutes: number;
}

export type WeakTopicsState =
  | "insufficient_data"
  | "weak_topics_found"
  | "on_track";

export interface WeakTopicsAnalysis {
  status: WeakTopicsState;
  totalQuestions: number;
  totalCorrect: number;
  /** 0–100 whole number, or null when nothing has been answered yet. */
  overallAccuracy: number | null;
  attemptCount: number | null;
  /** Every analysed topic, weakest first. */
  topics: AnalyzedTopic[];
  weakTopics: AnalyzedTopic[];
  improvingTopics: AnalyzedTopic[];
  strongTopics: AnalyzedTopic[];
  revisionPlan: RevisionStep[];
  message: string;
}

export interface AnalyzeWeakTopicsOptions {
  weakThreshold?: number;
  strongThreshold?: number;
  minQuestions?: number;
  maxWeakTopics?: number;
  attemptCount?: number | null;
}

export interface WeakTopicsResult extends WeakTopicsAnalysis {
  isDemo: boolean;
  /** True when the live request failed; panel shows a graceful empty state. */
  loadFailed: boolean;
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "topic";
}

function subjectHref(subjectId: string | null): string {
  return subjectId
    ? `/student/subjects/${encodeURIComponent(subjectId)}`
    : "/student/subjects";
}

export function analyzeWeakTopics(
  entries: WeakTopicInputEntry[],
  options: AnalyzeWeakTopicsOptions = {}
): WeakTopicsAnalysis {
  const weakThreshold = options.weakThreshold ?? 60;
  const strongThreshold = options.strongThreshold ?? 80;
  const minQuestions = options.minQuestions ?? 5;
  const maxWeakTopics = options.maxWeakTopics ?? 5;

  const merged = new Map<string, AnalyzedTopic>();
  for (const entry of entries ?? []) {
    const total = Math.max(0, Math.floor(Number(entry?.total) || 0));
    if (total === 0) continue;
    const correct = Math.min(total, Math.max(0, Math.floor(Number(entry.correct) || 0)));
    const topic = (entry.topic ?? "").trim() || "General";
    const subjectId = entry.subjectId ?? null;
    const key = `${subjectId ?? ""}|${topic.toLowerCase()}`;
    const existing = merged.get(key);
    if (existing) {
      existing.correct += correct;
      existing.total += total;
    } else {
      merged.set(key, {
        topic,
        subjectId,
        subjectName: entry.subjectName ?? null,
        subjectCode: entry.subjectCode ?? null,
        correct,
        total,
        accuracy: 0,
        status: "weak",
        subjectHref: subjectHref(subjectId),
      });
    }
  }

  const topics = Array.from(merged.values())
    .map((t) => {
      const accuracy = Math.round((t.correct / t.total) * 100);
      const status: WeakTopicStatus =
        accuracy < weakThreshold ? "weak" : accuracy < strongThreshold ? "improving" : "strong";
      return { ...t, accuracy, status };
    })
    .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total || a.topic.localeCompare(b.topic));

  const totalQuestions = topics.reduce((sum, t) => sum + t.total, 0);
  const totalCorrect = topics.reduce((sum, t) => sum + t.correct, 0);
  const overallAccuracy =
    totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : null;

  const weakTopics = topics.filter((t) => t.status === "weak").slice(0, maxWeakTopics);
  const improvingTopics = topics.filter((t) => t.status === "improving");
  const strongTopics = topics.filter((t) => t.status === "strong");

  const insufficient = totalQuestions < minQuestions;
  const status: WeakTopicsState = insufficient
    ? "insufficient_data"
    : weakTopics.length > 0
      ? "weak_topics_found"
      : "on_track";

  const revisionPlan: RevisionStep[] = [];
  if (insufficient) {
    revisionPlan.push({
      id: "take-first-quiz",
      topic: null,
      subjectName: null,
      action: "take_quiz",
      label: "Take a subject quiz",
      detail: `Answer at least ${minQuestions} quiz questions so weak topics can be identified reliably.`,
      href: "/student/subjects",
      priority: "high",
      estimatedMinutes: 15,
    });
  } else {
    for (const t of weakTopics.slice(0, 3)) {
      revisionPlan.push({
        id: `${slug(t.topic)}-notes`,
        topic: t.topic,
        subjectName: t.subjectName,
        action: "revise_notes",
        label: `Revise ${t.topic} notes`,
        detail: `Open the subject and use the AI Notes tab for ${t.topic} (${t.correct}/${t.total} correct so far).`,
        href: t.subjectHref,
        priority: "high",
        estimatedMinutes: 25,
      });
      revisionPlan.push({
        id: `${slug(t.topic)}-quiz`,
        topic: t.topic,
        subjectName: t.subjectName,
        action: "practice_quiz",
        label: `Retake a ${t.topic} practice quiz`,
        detail: `Use the Quiz tab in the subject page and aim for ${weakThreshold}% or above.`,
        href: t.subjectHref,
        priority: "high",
        estimatedMinutes: 15,
      });
    }
    for (const t of improvingTopics.slice(0, 2)) {
      revisionPlan.push({
        id: `${slug(t.topic)}-practice`,
        topic: t.topic,
        subjectName: t.subjectName,
        action: "practice_quiz",
        label: `Push ${t.topic} past ${strongThreshold}%`,
        detail: `Currently ${t.accuracy}% (${t.correct}/${t.total}). One focused practice quiz should lift it.`,
        href: t.subjectHref,
        priority: "medium",
        estimatedMinutes: 15,
      });
    }
    if (revisionPlan.length === 0) {
      revisionPlan.push({
        id: "keep-momentum",
        topic: null,
        subjectName: null,
        action: "review_subject",
        label: "Keep the momentum going",
        detail: "No weak topics right now. Try a harder quiz or revise the next unit.",
        href: "/student/subjects",
        priority: "low",
        estimatedMinutes: 20,
      });
    }
  }

  const message = insufficient
    ? "Not enough quiz data yet — attempt a few quizzes and your weak topics will appear here."
    : weakTopics.length > 0
      ? `${weakTopics.length} topic${weakTopics.length === 1 ? "" : "s"} below ${weakThreshold}% need revision first.`
      : "No weak topics — every analysed topic is at or above the target.";

  return {
    status,
    totalQuestions,
    totalCorrect,
    overallAccuracy,
    attemptCount: options.attemptCount ?? null,
    topics,
    weakTopics,
    improvingTopics,
    strongTopics,
    revisionPlan,
    message,
  };
}

/* ------------------------------------------------------------------ */
/* Demo sample + fetch helper                                          */
/* ------------------------------------------------------------------ */

/** Realistic sample aggregates, tied to the demo subjects so links work. */
export const DEMO_WEAK_TOPIC_ENTRIES: WeakTopicInputEntry[] = [
  { topic: "Model Evaluation — Performance Metrics and Hyperparameter Tuning", correct: 3, total: 10, subjectId: "demo-sub-ml", subjectName: "Deep Learning", subjectCode: "AD3501" },
  { topic: "Normalization", correct: 4, total: 9, subjectId: "demo-sub-dbms", subjectName: "Database Management Systems", subjectCode: "CS3402" },
  { topic: "TCP Congestion Control", correct: 5, total: 10, subjectId: "demo-sub-cn", subjectName: "Computer Networks", subjectCode: "CS3591" },
  { topic: "Convolutional Neural Networks — Pooling and Convolution Variants", correct: 7, total: 10, subjectId: "demo-sub-ml", subjectName: "Deep Learning", subjectCode: "AD3501" },
  { topic: "Deep Networks Basics — Overfitting and Regularization", correct: 9, total: 10, subjectId: "demo-sub-ml", subjectName: "Deep Learning", subjectCode: "AD3501" },
  { topic: "SQL Joins", correct: 8, total: 10, subjectId: "demo-sub-dbms", subjectName: "Database Management Systems", subjectCode: "CS3402" },
];

function emptyResult(loadFailed: boolean): WeakTopicsResult {
  return { ...analyzeWeakTopics([]), isDemo: false, loadFailed };
}

/**
 * Never throws: demo mode returns the sample analysis, real mode calls
 * GET /student/weak-topics, and any failure resolves to an empty
 * insufficient-data result so the dashboard cannot crash.
 */
export async function fetchWeakTopics(): Promise<WeakTopicsResult> {
  if (isDemoActive()) {
    return {
      ...analyzeWeakTopics(DEMO_WEAK_TOPIC_ENTRIES, { attemptCount: 6 }),
      isDemo: true,
      loadFailed: false,
    };
  }
  try {
    const response = await fetch(`${API_BASE_URL}/student/weak-topics`, {
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
    });
    if (!response.ok) return emptyResult(true);
    const data = (await response.json().catch(() => null)) as {
      analysis?: WeakTopicsAnalysis;
      entries?: WeakTopicInputEntry[];
    } | null;
    if (data?.analysis && Array.isArray(data.analysis.topics)) {
      return { ...data.analysis, isDemo: false, loadFailed: false };
    }
    if (Array.isArray(data?.entries)) {
      return { ...analyzeWeakTopics(data.entries), isDemo: false, loadFailed: false };
    }
    return emptyResult(true);
  } catch {
    return emptyResult(true);
  }
}
