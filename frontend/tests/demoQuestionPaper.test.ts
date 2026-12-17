import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { demoResponse } from "../lib/demo.ts";

interface Paper {
  id: string;
  maximum_marks: number;
  department_name: string;
  department_id?: string;
  exam_date?: string;
  created_at?: string;
  difficulty_distribution?: Record<string, number>;
  course_outcome_ids?: string[];
  unit_distribution?: Record<string, number>;
  validation_report: {
    totalMarks: { requested: number; achieved: number };
    difficultyDistribution: {
      requested: Record<string, number>;
      achieved: Record<string, number>;
    };
    unitDistribution: {
      requested: Record<string, number>;
      achieved: Record<string, number>;
    };
    courseOutcomeCoverage: { covered: string[]; missing: string[] };
    warnings: string[];
  };
}
interface Detail {
  paper: Paper;
  sections: { section_name: string }[];
  questions: {
    marks: number;
    difficulty: string;
    course_outcome_id: string;
    unit_id: string;
  }[];
}

function generate(body: Record<string, unknown>): { paper: Paper; detail: Detail } {
  const generated = demoResponse("/staff/question-papers/generate", {
    method: "POST",
    body: JSON.stringify(body),
  }) as { papers: Paper[] };
  const paper = generated.papers[0];
  const detail = demoResponse(`/staff/question-papers/${paper.id}`) as Detail;
  return { paper, detail };
}

const sum = (detail: Detail) =>
  detail.questions.reduce((total, q) => total + q.marks, 0);

test("demo generation sums exactly to selected maximumMarks 100/75/50/custom", () => {
  for (const maximumMarks of [100, 75, 50, 63]) {
    const { paper, detail } = generate({ maximumMarks, subjectId: "demo-sub-ml" });
    assert.equal(paper.maximum_marks, maximumMarks);
    assert.equal(sum(detail), maximumMarks, `question total for ${maximumMarks}`);
    assert.equal(detail.paper.validation_report.totalMarks.achieved, maximumMarks);
  }
});

test("demo generation accepts maxMarks alias and defaults to existing 50", () => {
  assert.equal(generate({ maxMarks: 100 }).paper.maximum_marks, 100);
  assert.equal(sum(generate({ maxMarks: 100 }).detail), 100);
  const fallback = generate({});
  assert.equal(fallback.paper.maximum_marks, 50);
  assert.equal(sum(fallback.detail), 50);
});

test("demo generation auto-balances a 50-mark section pattern to 100", () => {
  const { paper, detail } = generate({
    maximumMarks: 100,
    sections: [
      { sectionName: "Part A", questionCount: 10, marksPerQuestion: 2, answerRule: "answer_all", internalChoice: false },
      { sectionName: "Part B", questionCount: 5, marksPerQuestion: 6, answerRule: "answer_all", internalChoice: false },
    ],
  });
  assert.equal(paper.maximum_marks, 100);
  assert.equal(sum(detail), 100);
  assert.match(paper.validation_report.warnings.join(" "), /auto-balanced/);
});

test("demo generation carries department and CO selection/distribution", () => {
  const { paper, detail } = generate({
    maximumMarks: 75,
    departmentId: "demo-dept-cse",
    coSelection: ["CO1", "CO2"],
    coDistribution: { CO1: 60, CO2: 40 },
  });
  assert.equal(paper.department_name, "Computer Science and Engineering");
  assert.equal(paper.department_id, "demo-dept-cse");
  assert.deepEqual(paper.course_outcome_ids, [
    "demo-sub-ml-co-1",
    "demo-sub-ml-co-2",
  ]);
  assert.ok(
    detail.questions.every((q) =>
      ["demo-sub-ml-co-1", "demo-sub-ml-co-2"].includes(q.course_outcome_id)
    )
  );
  assert.equal(sum(detail), 75);
});

test("demo generation honours selectedCOs/coPreset CO1-CO5, not only CO1-CO3", () => {
  for (const body of [
    {
      maximumMarks: 100,
      subjectId: "demo-sub-ml",
      coPreset: "balanced_co1_co5",
      selectedCOs: ["CO1", "CO2", "CO3", "CO4", "CO5"],
      courseOutcomeIds: [
        "demo-sub-ml-co-1",
        "demo-sub-ml-co-2",
        "demo-sub-ml-co-3",
        "demo-sub-ml-co-4",
        "demo-sub-ml-co-5",
      ],
    },
    { maximumMarks: 100, subjectId: "demo-sub-ml", coPreset: "balanced_co1_co5" },
  ]) {
    const { paper, detail } = generate(body);
    const used = [...new Set(detail.questions.map((q) => q.course_outcome_id))].sort();
    assert.deepEqual(used, [
      "demo-sub-ml-co-1",
      "demo-sub-ml-co-2",
      "demo-sub-ml-co-3",
      "demo-sub-ml-co-4",
      "demo-sub-ml-co-5",
    ]);
    assert.deepEqual(
      [...paper.validation_report.courseOutcomeCoverage.covered].sort(),
      used
    );
    assert.deepEqual(paper.validation_report.courseOutcomeCoverage.missing, []);
  }
});

test("demo unit distribution is keyed by unit id covering all 5 units", () => {
  const { paper, detail } = generate({ maximumMarks: 100, subjectId: "demo-sub-ml" });
  const requested = paper.validation_report.unitDistribution.requested;
  assert.deepEqual(Object.keys(requested).sort(), [
    "demo-sub-ml-unit-1",
    "demo-sub-ml-unit-2",
    "demo-sub-ml-unit-3",
    "demo-sub-ml-unit-4",
    "demo-sub-ml-unit-5",
  ]);
  assert.equal(
    Object.values(requested).reduce((a, b) => a + b, 0),
    100
  );
  assert.deepEqual(paper.validation_report.unitDistribution.achieved, requested);
  assert.ok(detail.questions.every((q) => q.unit_id in requested));
});

test("demo validate-blueprint warns on auto-balanceable mismatch, errors on preset", () => {
  const generic = demoResponse("/staff/question-papers/validate-blueprint", {
    method: "POST",
    body: JSON.stringify({
      maximumMarks: 100,
      sections: [
        { sectionName: "Part A", questionCount: 10, marksPerQuestion: 5, answerRule: "answer_any", answerAnyCount: 5 },
      ],
    }),
  }) as { valid: boolean; errors: string[]; warnings: string[] };
  assert.equal(generic.valid, true);
  assert.match(generic.warnings.join(" "), /25 effective marks/);

  const preset = demoResponse("/staff/question-papers/validate-blueprint", {
    method: "POST",
    body: JSON.stringify({ maximumMarks: 50, preset: "regulation_2025_iat_1", sections: [] }),
  }) as { valid: boolean; errors: string[] };
  assert.equal(preset.valid, false);
  assert.match(preset.errors.join(" "), /100 maximum marks/);
});

test("demo difficulty split honours 30/50/20 target by marks, not position", () => {
  const { paper, detail } = generate({
    maximumMarks: 100,
    subjectId: "demo-sub-ml",
    sections: [
      { sectionName: "Part A", questionCount: 10, marksPerQuestion: 2, answerRule: "answer_all", internalChoice: false },
      { sectionName: "Part B", questionCount: 5, marksPerQuestion: 16, answerRule: "answer_all", internalChoice: false },
    ],
    difficultyDistribution: { easy: 30, medium: 50, hard: 20 },
  });
  // Regression: position-cycling produced easy 24 / medium 38 / hard 38.
  assert.deepEqual(paper.validation_report.difficultyDistribution.requested, {
    easy: 30,
    medium: 50,
    hard: 20,
  });
  assert.deepEqual(paper.validation_report.difficultyDistribution.achieved, {
    easy: 30,
    medium: 50,
    hard: 20,
  });
  assert.deepEqual(paper.difficulty_distribution, {
    easy: 30,
    medium: 50,
    hard: 20,
  });
  const marksByDifficulty: Record<string, number> = {};
  detail.questions.forEach((q) => {
    marksByDifficulty[q.difficulty] =
      (marksByDifficulty[q.difficulty] ?? 0) + q.marks;
  });
  assert.deepEqual(marksByDifficulty, { easy: 30, medium: 50, hard: 20 });
  assert.doesNotMatch(
    paper.validation_report.warnings.join(" "),
    /Difficulty target/
  );
});

test("demo difficulty reports closest achievable split honestly", () => {
  const { paper } = generate({
    maximumMarks: 30,
    sections: [
      { sectionName: "Part A", questionCount: 3, marksPerQuestion: 10, answerRule: "answer_all", internalChoice: false },
    ],
    difficultyDistribution: { easy: 30, medium: 50, hard: 20 },
  });
  assert.deepEqual(paper.validation_report.difficultyDistribution.achieved, {
    easy: 33.3,
    medium: 33.3,
    hard: 33.3,
  });
  assert.match(
    paper.validation_report.warnings.join(" "),
    /closest achievable split/
  );
});

test("demo generated paper uses current date, not fixed sample date", () => {
  const before = Date.now();
  const { paper } = generate({ maximumMarks: 100, subjectId: "demo-sub-ml" });
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  assert.equal(
    paper.exam_date,
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  );
  const createdAt = Date.parse(paper.created_at ?? "");
  assert.ok(createdAt >= before - 1000 && createdAt <= Date.now() + 1000);
});

interface SetDetail {
  paper: Paper & {
    set_name: string;
    validation_report: Paper["validation_report"] & {
      crossSetOverlap?: {
        overlapCount: number;
        disjoint: boolean;
        comparedSets: string[];
        message: string;
      };
      subtopicCoverage?: {
        totalQuestions: number;
        distinctSubtopics: number;
        distinctAngles: number;
        anglesUsed: string[];
        matrix: Array<{
          unitId: string | null;
          subtopic: string;
          courseOutcomeId: string | null;
          bloomLevel: string | null;
          angle: string;
          count: number;
        }>;
      };
    };
  };
  questions: Array<{
    question_text: string;
    question_bank_id: string;
    subtopic: string;
    question_angle: string;
    unit_id: string;
    course_outcome_id: string;
    bloom_level: string;
    marks: number;
  }>;
}

function generateSets(numberOfSets: number): SetDetail[] {
  const generated = demoResponse("/staff/question-papers/generate", {
    method: "POST",
    body: JSON.stringify({
      maximumMarks: 100,
      subjectId: "demo-sub-ml",
      numberOfSets,
    }),
  }) as { papers: Paper[] };
  assert.equal(generated.papers.length, numberOfSets);
  return generated.papers.map(
    (paper) => demoResponse(`/staff/question-papers/${paper.id}`) as SetDetail
  );
}

test("demo Set A/B/C are strictly disjoint with cross-set overlap = 0", () => {
  const sets = generateSets(3);
  assert.deepEqual(
    sets.map((set) => set.paper.set_name),
    ["Set A", "Set B", "Set C"]
  );

  const allBankIds = sets.flatMap((set) =>
    set.questions.map((q) => q.question_bank_id)
  );
  assert.equal(new Set(allBankIds).size, allBankIds.length, "no shared bank id");

  const normalized = sets.flatMap((set) =>
    set.questions.map((q) =>
      q.question_text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim()
    )
  );
  assert.equal(new Set(normalized).size, normalized.length, "no exact text repeat");

  for (const set of sets) {
    const overlap = set.paper.validation_report.crossSetOverlap;
    assert.ok(overlap, "validation report carries cross-set overlap");
    assert.equal(overlap.overlapCount, 0);
    assert.equal(overlap.disjoint, true);
    assert.deepEqual(overlap.comparedSets, ["Set A", "Set B", "Set C"]);
    assert.match(overlap.message, /strictly disjoint/);
  }
});

test("demo generation expands few topics into subtopic coverage with varied angles", () => {
  const [setA, setB] = generateSets(2);
  for (const set of [setA, setB]) {
    const coverage = set.paper.validation_report.subtopicCoverage;
    assert.ok(coverage, "validation report carries subtopic coverage");
    assert.equal(coverage.totalQuestions, set.questions.length);
    assert.ok(
      coverage.distinctSubtopics >= 10,
      `expected many subtopics, got ${coverage.distinctSubtopics}`
    );
    assert.ok(coverage.distinctAngles >= 5, "varied question angles");
    assert.ok(
      coverage.matrix.every(
        (cell) => cell.unitId && cell.subtopic && cell.courseOutcomeId && cell.bloomLevel && cell.angle
      ),
      "matrix cells carry unit x subtopic x CO x Bloom x angle"
    );
    assert.ok(set.questions.every((q) => q.subtopic && q.question_angle));
  }
  // Same slot position in Set A vs Set B targets a different question.
  assert.notEqual(setA.questions[0].question_text, setB.questions[0].question_text);
});
