import { pool } from "../config/database";

/**
 * Weak-topic analysis for one student, aggregated from the per-question
 * answers of their submitted quiz attempts (quiz_answers.is_correct +
 * quiz_questions.topic_label), grouped by subject + topic.
 * Mirrors frontend/lib/weakTopics.ts: <60% weak, 60–79% improving,
 * >=80% strong, and <5 answered questions = honest insufficient data.
 */

export interface WeakTopicEntry {
  topic: string;
  correct: number;
  total: number;
  subjectId: string | null;
  subjectName: string | null;
  subjectCode: string | null;
}

export type WeakTopicStatus = "weak" | "improving" | "strong";

export interface AnalyzedTopic extends WeakTopicEntry {
  accuracy: number;
  status: WeakTopicStatus;
  subjectHref: string;
}

export interface RevisionStep {
  id: string;
  topic: string | null;
  subjectName: string | null;
  action: "revise_notes" | "practice_quiz" | "review_subject" | "take_quiz";
  label: string;
  detail: string;
  href: string;
  priority: "high" | "medium" | "low";
  estimatedMinutes: number;
}

export interface WeakTopicsAnalysis {
  status: "insufficient_data" | "weak_topics_found" | "on_track";
  totalQuestions: number;
  totalCorrect: number;
  overallAccuracy: number | null;
  attemptCount: number;
  topics: AnalyzedTopic[];
  weakTopics: AnalyzedTopic[];
  improvingTopics: AnalyzedTopic[];
  strongTopics: AnalyzedTopic[];
  revisionPlan: RevisionStep[];
  message: string;
}

const WEAK_THRESHOLD = 60;
const STRONG_THRESHOLD = 80;
const MIN_QUESTIONS = 5;
const MAX_WEAK_TOPICS = 5;

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "topic";
}

/** Pure aggregation/classification over topic entries (unit-testable). */
export function analyzeWeakTopicEntries(
  entries: WeakTopicEntry[],
  attemptCount: number
): WeakTopicsAnalysis {
  const topics: AnalyzedTopic[] = entries
    .filter((e) => e.total > 0)
    .map((e) => {
      const accuracy = Math.round((e.correct / e.total) * 100);
      const status: WeakTopicStatus =
        accuracy < WEAK_THRESHOLD
          ? "weak"
          : accuracy < STRONG_THRESHOLD
            ? "improving"
            : "strong";
      return {
        ...e,
        accuracy,
        status,
        subjectHref: e.subjectId
          ? `/student/subjects/${encodeURIComponent(e.subjectId)}`
          : "/student/subjects",
      };
    })
    .sort(
      (a, b) =>
        a.accuracy - b.accuracy || b.total - a.total || a.topic.localeCompare(b.topic)
    );

  const totalQuestions = topics.reduce((sum, t) => sum + t.total, 0);
  const totalCorrect = topics.reduce((sum, t) => sum + t.correct, 0);
  const overallAccuracy =
    totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : null;
  const weakTopics = topics.filter((t) => t.status === "weak").slice(0, MAX_WEAK_TOPICS);
  const improvingTopics = topics.filter((t) => t.status === "improving");
  const strongTopics = topics.filter((t) => t.status === "strong");
  const insufficient = totalQuestions < MIN_QUESTIONS;

  const revisionPlan: RevisionStep[] = [];
  if (insufficient) {
    revisionPlan.push({
      id: "take-first-quiz",
      topic: null,
      subjectName: null,
      action: "take_quiz",
      label: "Take a subject quiz",
      detail: `Answer at least ${MIN_QUESTIONS} quiz questions so weak topics can be identified reliably.`,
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
        detail: `Use the Quiz tab in the subject page and aim for ${WEAK_THRESHOLD}% or above.`,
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
        label: `Push ${t.topic} past ${STRONG_THRESHOLD}%`,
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

  return {
    status: insufficient
      ? "insufficient_data"
      : weakTopics.length > 0
        ? "weak_topics_found"
        : "on_track",
    totalQuestions,
    totalCorrect,
    overallAccuracy,
    attemptCount,
    topics,
    weakTopics,
    improvingTopics,
    strongTopics,
    revisionPlan,
    message: insufficient
      ? "Not enough quiz data yet — attempt a few quizzes and your weak topics will appear here."
      : weakTopics.length > 0
        ? `${weakTopics.length} topic${weakTopics.length === 1 ? "" : "s"} below ${WEAK_THRESHOLD}% need revision first.`
        : "No weak topics — every analysed topic is at or above the target.",
  };
}

interface WeakTopicRow {
  topic: string;
  correct: string;
  total: string;
  subject_id: string | null;
  subject_name: string | null;
  subject_code: string | null;
}

export async function getStudentWeakTopics(
  studentId: string
): Promise<WeakTopicsAnalysis> {
  const result = await pool.query<WeakTopicRow>(
    `SELECT COALESCE(NULLIF(TRIM(qq.topic_label), ''), 'General') AS topic,
            COUNT(*) FILTER (WHERE qan.is_correct)::text AS correct,
            COUNT(*)::text AS total,
            q.subject_id,
            sub.subject_name,
            sub.subject_code
     FROM quiz_answers qan
     JOIN quiz_attempts qa
       ON qa.id = qan.attempt_id
      AND qa.student_id = $1
      AND qa.submitted_at IS NOT NULL
     JOIN quiz_questions qq ON qq.id = qan.quiz_question_id
     JOIN quizzes q ON q.id = qa.quiz_id
     LEFT JOIN subjects sub ON sub.id = q.subject_id
     GROUP BY COALESCE(NULLIF(TRIM(qq.topic_label), ''), 'General'),
              q.subject_id, sub.subject_name, sub.subject_code`,
    [studentId]
  );

  const entries: WeakTopicEntry[] = result.rows.map((row: WeakTopicRow) => ({
    topic: row.topic,
    correct: Number(row.correct) || 0,
    total: Number(row.total) || 0,
    subjectId: row.subject_id,
    subjectName: row.subject_name,
    subjectCode: row.subject_code,
  }));
  const attemptsResult = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM quiz_attempts
     WHERE student_id = $1 AND submitted_at IS NOT NULL`,
    [studentId]
  );
  const attemptCount = Number(attemptsResult.rows[0]?.count ?? 0) || 0;

  return analyzeWeakTopicEntries(entries, attemptCount);
}
