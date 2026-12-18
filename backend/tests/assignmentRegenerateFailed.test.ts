import { test, before } from "node:test";
import assert from "node:assert/strict";

// No AI key configured — the exact deployment state behind the
// AD3501 report (10 slots, succeeded 0, failed 10). Env is
// snapshotted at import time, so clear keys BEFORE importing.
process.env.DATABASE_URL ??=
  "postgresql://test:test@localhost:5432/edugen_test";
process.env.JWT_SECRET ??= "test-secret";
process.env.FRONTEND_URL ??= "http://localhost:3000";
for (const key of [
  "GROQ_API_KEY",
  "GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "OLLAMA_BASE_URL",
]) {
  process.env[key] = "";
}

import { SEED_SUBJECT } from "../src/scripts/seedData";
import { tokenJaccardSimilarity } from "../src/utils/questionPaperSets";

type AssignmentService =
  typeof import("../src/services/assignmentGeneration.service");
let service: AssignmentService;

// In-memory stand-in for the assignment tables: an existing
// assignment whose 10 slots ALL failed (16 marks, Unit 1).
const assignment: Record<string, unknown> = {
  id: "assignment-1",
  staff_id: "staff-1",
  subject_id: "subject-1",
  assignment_name: "AD3501 Assignment 1",
  purpose: "general",
  blueprint: [{ unitId: "unit-1", marks: 16 }],
  status: "generated_with_errors",
  total_slots: 10,
  succeeded_slots: 0,
  failed_slots: 10,
};
const questions = Array.from({ length: 10 }, (_, i) => ({
  id: `question-${i + 1}`,
  paper_id: `paper-${i + 1}`,
  paper_index: i + 1,
  question_index: 1,
  unit_id: "unit-1",
  question_type: null as string | null,
  marks: 16,
  question_text: null as string | null,
  answer_key: null as string | null,
  generation_status: "failed",
  failure_reason: "AI is not configured on this deployment." as string | null,
}));

before(async () => {
  const { pool } = await import("../src/config/database");
  (pool as unknown as { query: unknown }).query = async (
    sql: string,
    params: unknown[] = []
  ) => {
    const normalized = sql.replace(/\s+/g, " ");
    if (normalized.includes("SELECT * FROM assignments")) {
      return { rows: [assignment], rowCount: 1 };
    }
    if (normalized.includes("FROM subjects sub")) {
      return {
        rows: [
          {
            id: "subject-1",
            subject_name: "Deep Learning",
            subject_code: "AD3501",
            department_name: "AIDS",
            semester: 5,
          },
        ],
        rowCount: 1,
      };
    }
    if (
      normalized.includes("COUNT(*) AS cnt") &&
      normalized.includes("generation_status = 'failed'")
    ) {
      const cnt = questions.filter(
        (q) => q.generation_status === "failed"
      ).length;
      return { rows: [{ cnt: String(cnt) }], rowCount: 1 };
    }
    if (
      normalized.includes("UPDATE assignment_student_paper_questions") &&
      normalized.includes("generation_status = 'pending'")
    ) {
      for (const q of questions) {
        if (q.generation_status === "failed") {
          q.generation_status = "pending";
          q.failure_reason = null;
        }
      }
      return { rows: [], rowCount: 10 };
    }
    if (normalized.includes("UPDATE assignments SET status = 'generating'")) {
      assignment.status = "generating";
      return { rows: [], rowCount: 1 };
    }
    if (normalized.includes("COUNT(*) AS total")) {
      const countBy = (status: string) =>
        String(questions.filter((q) => q.generation_status === status).length);
      return {
        rows: [
          {
            total: String(questions.length),
            succeeded: countBy("success"),
            failed: countBy("failed"),
          },
        ],
        rowCount: 1,
      };
    }
    if (normalized.includes("FROM assignment_student_paper_questions aspq")) {
      return { rows: questions.map((q) => ({ ...q })), rowCount: questions.length };
    }
    if (normalized.includes("FROM units WHERE id")) {
      return {
        rows: [
          {
            id: "unit-1",
            unit_number: 1,
            unit_title: SEED_SUBJECT.units[0].title,
            description: null,
          },
        ],
        rowCount: 1,
      };
    }
    if (normalized.includes("FROM topics")) {
      return {
        rows: SEED_SUBJECT.units[0].topics.map((name, i) => ({
          id: `topic-${i + 1}`,
          unit_id: "unit-1",
          topic_name: name,
          description: null,
          display_order: i,
        })),
        rowCount: SEED_SUBJECT.units[0].topics.length,
      };
    }
    if (
      normalized.includes("UPDATE assignment_student_paper_questions") &&
      normalized.includes("generation_status = 'success'")
    ) {
      const [text, answerKey, id] = params as [string, string | null, string];
      const row = questions.find((q) => q.id === id)!;
      row.question_text = text;
      row.answer_key = answerKey;
      row.generation_status = "success";
      row.failure_reason = null;
      return { rows: [], rowCount: 1 };
    }
    if (normalized.includes("UPDATE assignments") && normalized.includes("total_slots")) {
      assignment.status = params[0];
      assignment.total_slots = params[1];
      assignment.succeeded_slots = params[2];
      assignment.failed_slots = params[3];
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected SQL in test: ${normalized}`);
  };
  service = await import("../src/services/assignmentGeneration.service");
});

test("Regenerate Failed fills all 10 failed slots without an AI key", async () => {
  await service.regenerateFailed("assignment-1", "admin-1", "admin");
  assert.equal(assignment.status, "generating");

  // Pipeline runs detached (setImmediate); wait for it to finish.
  const deadline = Date.now() + 5000;
  while (assignment.status === "generating" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.equal(assignment.status, "generated");
  assert.equal(assignment.total_slots, 10);
  assert.equal(assignment.succeeded_slots, 10);
  assert.equal(assignment.failed_slots, 0);

  const texts = questions.map((q) => q.question_text!);
  assert.ok(texts.every((text) => text && text.length > 40));
  assert.equal(new Set(texts).size, 10, "unique per student");
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      assert.ok(
        tokenJaccardSimilarity(texts[i], texts[j]) < 0.72,
        `near-duplicate:\n${texts[i]}\n${texts[j]}`
      );
    }
  }
  for (const q of questions) {
    assert.equal(q.generation_status, "success");
    assert.equal(q.failure_reason, null);
    const answerKey = JSON.parse(q.answer_key!);
    assert.ok(answerKey.keyPoints.length >= 4);
    assert.equal(
      answerKey.marksBreakdown.reduce(
        (sum: number, e: { marks: number }) => sum + e.marks,
        0
      ),
      16,
      "answer-key breakdown sums to blueprint marks"
    );
  }

  const status = await service.getGenerationStatus(
    "assignment-1",
    "admin-1",
    "admin"
  );
  assert.deepEqual(status, {
    assignmentId: "assignment-1",
    status: "generated",
    totalSlots: 10,
    succeededSlots: 10,
    failedSlots: 0,
  });
});
