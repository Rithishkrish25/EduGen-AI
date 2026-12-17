import { pool } from "../config/database";

import {
  BloomLevel,
  QuestionBankQuestionType,
  QuestionBankRow,
  QuestionBankSource,
  QuestionDifficulty,
  RagCitation,
} from "../types";

import {
  generateBatchQuestionTexts,
  questionBankHashColumnExists,
  questionBankSubtopicColumnsExist,
  questionTextHash,
} from "./questionBankReuse.service";

import {
  CROSS_SET_SIMILARITY_THRESHOLD,
  isQuestionAngle,
  QuestionAngle,
  tokenJaccardSimilarity,
  variationPromptGuidance,
} from "../utils/questionPaperSets";

import {
  getUnitById,
  listTopicsByUnit,
  TopicSource,
} from "./academicContent.service";

import {
  generateTemplateQuestions,
  stripDemoMarkers,
  TemplateAnswerKey,
  TemplateQuestion,
} from "../utils/templateQuestionGenerator";

import type {
  QuestionPaperSourceMode,
} from "./document.service";

import {
  QuestionType,
  QUESTION_TYPE_LABELS,
  QUESTION_TYPE_PROMPT_GUIDANCE,
} from "../types/questionType.constants";

import {
  buildContextBlock,
  chunksToCitations,
  INSUFFICIENT_MATERIAL_MESSAGE,
  retrieveRelevantChunks,
} from "./rag.service";

import {
  buildPaginatedResult,
  PaginatedResult,
  PaginationParams,
} from "../utils/pagination";

/* -------------------------------------------------------------------------- */
/* Column list                                                                */
/* -------------------------------------------------------------------------- */

const QB_COLUMNS = `
  id,
  subject_id,
  unit_id,
  topic_id,
  question_text,
  marks,
  difficulty,
  bloom_level,
  course_outcome_id,
  question_type,
  source,
  source_document_id,
  created_by,
  is_approved,
  is_active,
  usage_count,
  last_used_at,
  created_at,
  updated_at
`;

/* -------------------------------------------------------------------------- */
/* Normalisation                                                              */
/* -------------------------------------------------------------------------- */

export function normalizeQuestionText(
  text: string
): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/* -------------------------------------------------------------------------- */
/* Source leak protection                                                     */
/* -------------------------------------------------------------------------- */

function containsQuestionSourceLeak(
  text: string
): boolean {
  const value = text.trim();

  const forbiddenPatterns: RegExp[] = [
    /\b[A-Za-z0-9_.-]+\.pdf\b/i,
    /\bedugen\s+ai\b/i,
    /\bpage\s+\d+\b/i,
    /\bp\.\s*\d+\b/i,

    /\baccording\s+to\s+(?:the\s+)?(?:(?:provided|uploaded|approved|given)\s+)?(?:context|material|materials|document|documents|pdf|file|source|sources)\b/i,

    /\bbased\s+on\s+(?:the\s+)?(?:(?:provided|uploaded|approved|given)\s+)?(?:context|material|materials|document|documents|pdf|file|source|sources)\b/i,

    /\bfrom\s+(?:the\s+)?(?:(?:provided|uploaded|approved|given)\s+)?(?:context|material|materials|document|documents|pdf|file|source|sources)\b/i,

    /\bprovided\s+(?:academic\s+)?(?:context|material|materials|document|documents|source|sources)\b/i,

    /\buploaded\s+(?:academic\s+)?(?:context|material|materials|document|documents|source|sources)\b/i,

    /\bapproved\s+(?:academic\s+)?(?:context|material|materials|document|documents|source|sources)\b/i,

    /\bretrieved\s+(?:context|chunk|chunks|material|document)\b/i,

    /\bcontext\s+above\b/i,
    /\bcontext\s+below\b/i,

    /\bsource\s+(?:document|file|material)\b/i,

    /\bdocument\s+(?:name|title)\b/i,
    /\bfile\s+(?:name|title)\b/i,

    /\b(?:given|supplied)\s+(?:text|content|document|material)\b/i,
  ];

  return forbiddenPatterns.some(
    (pattern) => pattern.test(value)
  );
}

/* -------------------------------------------------------------------------- */
/* Safe topic label                                                           */
/* -------------------------------------------------------------------------- */

function safeTopicLabel(
  topicLabel: string
): string {
  const cleaned = topicLabel
    .replace(
      /[A-Za-z0-9_(). -]+\.pdf/gi,
      ""
    )
    .replace(
      /\bpage\s+\d+\b/gi,
      ""
    )
    .replace(
      /\bp\.\s*\d+\b/gi,
      ""
    )
    .replace(
      /\bedugen\s+ai\b/gi,
      ""
    )
    .replace(
      /[\\_|]+/g,
      " "
    )
    .replace(
      /\s+/g,
      " "
    )
    .trim();

  return cleaned.length >= 3
    ? cleaned
    : "the assigned syllabus topic";
}

/* -------------------------------------------------------------------------- */
/* CRUD                                                                       */
/* -------------------------------------------------------------------------- */

export interface CreateQuestionBankItemInput {
  subjectId: string;
  unitId: string | null;
  topicId: string | null;
  questionText: string;
  marks: number;
  difficulty: QuestionDifficulty;
  bloomLevel: BloomLevel;
  courseOutcomeId: string | null;
  questionType: QuestionBankQuestionType;
  source: QuestionBankSource;
  sourceDocumentId: string | null;
  createdBy: string;
  isApproved: boolean;
  /** Expanded subtopic + angle (migration 027; omitted pre-migration). */
  subtopic?: string | null;
  questionAngle?: QuestionAngle | string | null;
}

export async function createQuestionBankItem(
  input: CreateQuestionBankItemInput
): Promise<QuestionBankRow> {
  // Migrations 026/027 add normalized_hash and subtopic/question_angle;
  // probe once so pre-migration databases keep inserting unchanged
  // (deploy-before-migration safe). Values are validated here because
  // 027 deliberately has no CHECK constraint for historical rows.
  const hasHashColumn =
    await questionBankHashColumnExists();
  const hasSubtopicColumns =
    await questionBankSubtopicColumnsExist();
  const subtopic = input.subtopic?.trim() || null;
  const questionAngle = isQuestionAngle(input.questionAngle)
    ? input.questionAngle
    : null;
  const extraColumns: string[] = [];
  const extraValues: unknown[] = [];
  if (hasHashColumn) {
    extraColumns.push("normalized_hash");
    extraValues.push(questionTextHash(input.questionText));
  }
  if (hasSubtopicColumns) {
    extraColumns.push("subtopic", "question_angle");
    extraValues.push(subtopic, questionAngle);
  }
  const placeholders = extraValues.map(
    (_, index) => `$${14 + index}`
  );
  const result =
    await pool.query<QuestionBankRow>(
      `
      INSERT INTO question_bank
      (
        subject_id,
        unit_id,
        topic_id,
        question_text,
        marks,
        difficulty,
        bloom_level,
        course_outcome_id,
        question_type,
        source,
        source_document_id,
        created_by,
        is_approved${extraColumns.length ? `, ${extraColumns.join(", ")}` : ""}
      )
      VALUES
      (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13${placeholders.length ? `, ${placeholders.join(", ")}` : ""}
      )
      RETURNING ${QB_COLUMNS}${hasSubtopicColumns ? ", subtopic, question_angle" : ""}
      `,
      [
        input.subjectId,
        input.unitId,
        input.topicId,
        input.questionText.trim(),
        input.marks,
        input.difficulty,
        input.bloomLevel,
        input.courseOutcomeId,
        input.questionType,
        input.source,
        input.sourceDocumentId,
        input.createdBy,
        input.isApproved,
        ...extraValues,
      ]
    );

  // Pre-027 databases cannot store these yet; still return them so the
  // paper validation report can show subtopic coverage for this run.
  return {
    ...result.rows[0],
    subtopic: result.rows[0]?.subtopic ?? subtopic,
    question_angle: result.rows[0]?.question_angle ?? questionAngle,
  };
}

export async function getQuestionBankItemById(
  id: string
): Promise<QuestionBankRow | null> {
  const result =
    await pool.query<QuestionBankRow>(
      `
      SELECT ${QB_COLUMNS}
      FROM question_bank
      WHERE id = $1
      `,
      [id]
    );

  return result.rows[0] ?? null;
}

export interface UpdateQuestionBankItemInput {
  questionText: string;
  marks: number;
  difficulty: QuestionDifficulty;
  bloomLevel: BloomLevel;
  courseOutcomeId: string | null;
  questionType: QuestionBankQuestionType;
  unitId: string | null;
  topicId: string | null;
}

export async function updateQuestionBankItem(
  id: string,
  input: UpdateQuestionBankItemInput
): Promise<QuestionBankRow | null> {
  const result =
    await pool.query<QuestionBankRow>(
      `
      UPDATE question_bank
      SET
        question_text = $1,
        marks = $2,
        difficulty = $3,
        bloom_level = $4,
        course_outcome_id = $5,
        question_type = $6,
        unit_id = $7,
        topic_id = $8,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $9
      RETURNING ${QB_COLUMNS}
      `,
      [
        input.questionText.trim(),
        input.marks,
        input.difficulty,
        input.bloomLevel,
        input.courseOutcomeId,
        input.questionType,
        input.unitId,
        input.topicId,
        id,
      ]
    );

  return result.rows[0] ?? null;
}

export async function setQuestionBankApproval(
  id: string,
  isApproved: boolean
): Promise<QuestionBankRow | null> {
  const result =
    await pool.query<QuestionBankRow>(
      `
      UPDATE question_bank
      SET
        is_approved = $1,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $2
      RETURNING ${QB_COLUMNS}
      `,
      [
        isApproved,
        id,
      ]
    );

  return result.rows[0] ?? null;
}

export async function setQuestionBankActiveStatus(
  id: string,
  isActive: boolean
): Promise<QuestionBankRow | null> {
  const result =
    await pool.query<QuestionBankRow>(
      `
      UPDATE question_bank
      SET
        is_active = $1,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $2
      RETURNING ${QB_COLUMNS}
      `,
      [
        isActive,
        id,
      ]
    );

  return result.rows[0] ?? null;
}

export async function deleteQuestionBankItem(
  id: string
): Promise<void> {
  await pool.query(
    `
    DELETE FROM question_bank
    WHERE id = $1
    `,
    [id]
  );
}

/* -------------------------------------------------------------------------- */
/* List / Filter                                                              */
/* -------------------------------------------------------------------------- */

export interface QuestionBankFilters {
  unitId?: string;
  topicId?: string;
  marks?: number;
  difficulty?: QuestionDifficulty;
  bloomLevel?: BloomLevel;
  courseOutcomeId?: string;
  source?: QuestionBankSource;
  isApproved?: boolean;
  isActive?: boolean;
  search?: string;
}

export async function listQuestionBank(
  subjectId: string,
  filters: QuestionBankFilters,
  pagination: PaginationParams
): Promise<PaginatedResult<QuestionBankRow>> {
  const conditions: string[] = [
    "subject_id = $1",
  ];

  const values: unknown[] = [
    subjectId,
  ];

  const add = (
    expr: string,
    value: unknown
  ) => {
    values.push(value);

    conditions.push(
      `${expr} = $${values.length}`
    );
  };

  if (filters.unitId !== undefined) {
    add(
      "unit_id",
      filters.unitId
    );
  }

  if (filters.topicId !== undefined) {
    add(
      "topic_id",
      filters.topicId
    );
  }

  if (filters.marks !== undefined) {
    add(
      "marks",
      filters.marks
    );
  }

  if (filters.difficulty !== undefined) {
    add(
      "difficulty",
      filters.difficulty
    );
  }

  if (filters.bloomLevel !== undefined) {
    add(
      "bloom_level",
      filters.bloomLevel
    );
  }

  if (
    filters.courseOutcomeId !==
    undefined
  ) {
    add(
      "course_outcome_id",
      filters.courseOutcomeId
    );
  }

  if (filters.source !== undefined) {
    add(
      "source",
      filters.source
    );
  }

  if (
    filters.isApproved !==
    undefined
  ) {
    add(
      "is_approved",
      filters.isApproved
    );
  }

  if (
    filters.isActive !==
    undefined
  ) {
    add(
      "is_active",
      filters.isActive
    );
  }

  if (filters.search) {
    values.push(
      `%${filters.search}%`
    );

    conditions.push(
      `question_text ILIKE $${values.length}`
    );
  }

  const where =
    `WHERE ${conditions.join(
      " AND "
    )}`;

  const countResult =
    await pool.query<{
      count: string;
    }>(
      `
      SELECT COUNT(*)
      FROM question_bank
      ${where}
      `,
      values
    );

  const total =
    Number(
      countResult.rows[0]?.count ?? 0
    );

  const dataValues = [
    ...values,
    pagination.limit,
    pagination.offset,
  ];

  const result =
    await pool.query<QuestionBankRow>(
      `
      SELECT ${QB_COLUMNS}
      FROM question_bank
      ${where}
      ORDER BY created_at DESC
      LIMIT $${dataValues.length - 1}
      OFFSET $${dataValues.length}
      `,
      dataValues
    );

  return buildPaginatedResult(
    result.rows,
    total,
    pagination
  );
}

/* -------------------------------------------------------------------------- */
/* Approved bank query                                                        */
/* -------------------------------------------------------------------------- */

export interface ApprovedBankQuestionFilters {
  unitId?: string | null;
  difficulty?: QuestionDifficulty;
  marks?: number;
  bloomLevel?: BloomLevel;
  courseOutcomeId?: string | null;
  excludeIds?: string[];
}

export async function findApprovedBankQuestions(
  subjectId: string,
  filters: ApprovedBankQuestionFilters,
  limit = 10
): Promise<QuestionBankRow[]> {
  const conditions: string[] = [
    "subject_id = $1",
    "is_approved = TRUE",
    "is_active = TRUE",
  ];

  const values: unknown[] = [
    subjectId,
  ];

  const add = (
    expr: string,
    value: unknown
  ) => {
    values.push(value);

    conditions.push(
      `${expr} = $${values.length}`
    );
  };

  if (filters.unitId != null) {
    add(
      "unit_id",
      filters.unitId
    );
  }

  if (
    filters.difficulty !==
    undefined
  ) {
    add(
      "difficulty",
      filters.difficulty
    );
  }

  if (filters.marks !== undefined) {
    add(
      "marks",
      filters.marks
    );
  }

  if (
    filters.bloomLevel !==
    undefined
  ) {
    add(
      "bloom_level",
      filters.bloomLevel
    );
  }

  if (
    filters.courseOutcomeId !=
    null
  ) {
    add(
      "course_outcome_id",
      filters.courseOutcomeId
    );
  }

  if (
    filters.excludeIds &&
    filters.excludeIds.length > 0
  ) {
    values.push(
      filters.excludeIds
    );

    conditions.push(
      `id != ALL($${values.length}::uuid[])`
    );
  }

  const fetchLimit =
    Math.max(
      limit * 4,
      40
    );

  values.push(fetchLimit);

  const hasSubtopicColumns =
    await questionBankSubtopicColumnsExist();
  const result =
    await pool.query<QuestionBankRow>(
      `
      SELECT ${QB_COLUMNS}${hasSubtopicColumns ? ", subtopic, question_angle" : ""}
      FROM question_bank
      WHERE ${conditions.join(
        " AND "
      )}
      ORDER BY
        usage_count ASC,
        RANDOM()
      LIMIT $${values.length}
      `,
      values
    );

  return result.rows
    .filter(
      (row) =>
        !containsQuestionSourceLeak(
          row.question_text
        )
    )
    .slice(
      0,
      limit
    );
}

/* -------------------------------------------------------------------------- */
/* Usage tracking                                                             */
/* -------------------------------------------------------------------------- */

export async function markQuestionBankItemsUsed(
  ids: string[]
): Promise<void> {
  if (ids.length === 0) {
    return;
  }

  await pool.query(
    `
    UPDATE question_bank
    SET
      usage_count =
        usage_count + 1,
      last_used_at =
        CURRENT_TIMESTAMP,
      updated_at =
        CURRENT_TIMESTAMP
    WHERE id = ANY($1::uuid[])
    `,
    [ids]
  );
}

/* -------------------------------------------------------------------------- */
/* AI Generation Types                                                        */
/* -------------------------------------------------------------------------- */

export interface GenerateQuestionsInput {
  topicSource: TopicSource;

  marks: number;

  difficulty: QuestionDifficulty;

  bloomLevel: BloomLevel;

  courseOutcomeId: string | null;

  questionCount: number;

  sourceMode?:
    | QuestionPaperSourceMode
    | null;

  questionType?:
    | QuestionType
    | null;

  /**
   * Per-slot subtopic + angle assignments (few topics, many questions).
   * Candidate i must target assignments[i] (cycling); accepted rows are
   * stored in the bank with that subtopic/angle (migration 027).
   */
  variations?: Array<{
    subtopic: string;
    angle: QuestionAngle;
  }>;
}

export interface GenerateQuestionsResult {
  created: QuestionBankRow[];

  skippedDuplicates: number;

  citations: RagCitation[];

  /** "ai" when a provider answered; "template" for the syllabus-driven
   *  fallback used when no AI key is configured / providers fail. */
  generatedBy: "ai" | "template";

  /** Marking-scheme answer-key points per created question (template
   *  generation; empty for AI generation, whose keys are generated
   *  on demand by the answer-key service). */
  answerKeys: Array<{ questionText: string } & TemplateAnswerKey>;
}

/* -------------------------------------------------------------------------- */
/* AI Candidate Diversity                                                     */
/* -------------------------------------------------------------------------- */

const AI_GENERATION_NEAR_DUPLICATE_THRESHOLD =
  0.78;

const AI_GENERATION_STOP_WORDS =
  new Set([
    "a",
    "an",
    "and",
    "are",
    "as",
    "be",
    "by",
    "define",
    "describe",
    "discuss",
    "explain",
    "for",
    "from",
    "how",
    "identify",
    "in",
    "is",
    "list",
    "of",
    "on",
    "or",
    "outline",
    "state",
    "the",
    "to",
    "using",
    "what",
    "which",
    "why",
    "with",
    "write",
  ]);

function generationSimilarityTokens(
  text: string
): string[] {
  return normalizeQuestionText(text)
    .split(/[^a-z0-9]+/i)
    .map(
      (token: string) =>
        token.trim().toLowerCase()
    )
    .filter(
      (token: string) =>
        token.length > 1 &&
        !AI_GENERATION_STOP_WORDS.has(
          token
        )
    );
}

function generatedQuestionSimilarity(
  firstText: string,
  secondText: string
): number {
  const first =
    generationSimilarityTokens(
      firstText
    );

  const second =
    generationSimilarityTokens(
      secondText
    );

  if (
    first.length === 0 ||
    second.length === 0
  ) {
    return 0;
  }

  const firstSet =
    new Set(first);

  const secondSet =
    new Set(second);

  let intersection = 0;

  for (
    const token of firstSet
  ) {
    if (
      secondSet.has(token)
    ) {
      intersection += 1;
    }
  }

  const union =
    new Set([
      ...firstSet,
      ...secondSet,
    ]).size;

  const smaller =
    Math.min(
      firstSet.size,
      secondSet.size
    );

  const jaccard =
    union > 0
      ? intersection / union
      : 0;

  const containment =
    smaller > 0
      ? intersection / smaller
      : 0;

  return Math.max(
    jaccard,
    containment * 0.88
  );
}

function isNearDuplicateGeneratedQuestion(
  candidate: string,
  existingTexts: Iterable<string>
): boolean {
  const normalizedCandidate =
    normalizeQuestionText(
      candidate
    );

  for (
    const existing of existingTexts
  ) {
    if (
      normalizedCandidate ===
      normalizeQuestionText(
        existing
      )
    ) {
      return true;
    }

    if (
      generatedQuestionSimilarity(
        candidate,
        existing
      ) >=
        AI_GENERATION_NEAR_DUPLICATE_THRESHOLD ||
      tokenJaccardSimilarity(candidate, existing) >=
        CROSS_SET_SIMILARITY_THRESHOLD
    ) {
      return true;
    }
  }

  return false;
}

/* -------------------------------------------------------------------------- */
/* Marks depth guidance                                                       */
/* -------------------------------------------------------------------------- */

function marksDepthGuidance(
  marks: number
): string {
  if (marks <= 2) {
    return "Use one precise supported concept, definition, purpose, property, component, step or distinction suitable for a short answer.";
  }

  if (marks <= 6) {
    return "Use a focused supported sub-topic that can be explained, illustrated, applied or compared with enough depth for a medium-length answer.";
  }

  if (marks <= 10) {
    return "Use a substantial supported concept or combine closely related supported sub-topics for explanation, application, comparison or analysis.";
  }

  return "Use a comprehensive supported theme. When needed, combine multiple related sub-topics/components from the same permitted academic scope so the question has enough depth for a long answer.";
}

/* -------------------------------------------------------------------------- */
/* Bloom guidance                                                             */
/* -------------------------------------------------------------------------- */

const BLOOM_ACTION_VERBS: Record<
  BloomLevel,
  string[]
> = {
  L1: [
    "Define",
    "List",
    "Name",
    "Recall",
    "State",
    "What",
    "When",
    "Where",
    "Which",
    "Who",
    "Why",
  ],

  L2: [
    "Classify",
    "Compare",
    "Contrast",
    "Demonstrate",
    "Explain",
    "Illustrate",
    "Infer",
    "Interpret",
    "Outline",
    "Relate",
    "Rephrase",
    "Summarize",
  ],

  L3: [
    "Apply",
    "Build",
    "Construct",
    "Develop",
    "Identify",
    "Make use of",
    "Model",
    "Organize",
    "Solve",
    "Utilize",
  ],

  L4: [
    "Analyze",
    "Categorize",
    "Classify",
    "Compare",
    "Contrast",
    "Dissect",
    "Distinguish",
    "Examine",
    "Simplify",
    "Survey",
  ],

  L5: [
    "Appraise",
    "Assess",
    "Conclude",
    "Criticize",
    "Decide",
    "Determine",
    "Estimate",
    "Evaluate",
    "Interpret",
    "Judge",
    "Justify",
    "Recommend",
  ],

  L6: [
    "Adapt",
    "Build",
    "Combine",
    "Compile",
    "Compose",
    "Construct",
    "Create",
    "Design",
    "Develop",
    "Formulate",
    "Imagine",
    "Improve",
    "Invent",
    "Modify",
    "Plan",
    "Predict",
    "Propose",
  ],
};

function bloomVerbGuidance(
  bloomLevel: BloomLevel
): string {
  return BLOOM_ACTION_VERBS[
    bloomLevel
  ].join(", ");
}

/* -------------------------------------------------------------------------- */
/* Question generation prompt                                                 */
/* -------------------------------------------------------------------------- */

function buildQuestionGenerationPrompt(
  topicLabel: string,
  contextBlock: string,
  marks: number,
  difficulty: QuestionDifficulty,
  bloomLevel: BloomLevel,
  questionCount: number,
  excludeTexts: string[],
  questionType?:
    | QuestionType
    | null,
  variations?: Array<{
    subtopic: string;
    angle: QuestionAngle;
  }>
): string {
  const difficultyLabel: Record<
    QuestionDifficulty,
    string
  > = {
    easy: "Easy",
    medium: "Medium",
    hard: "Hard",
  };

  const bloomLabel: Record<
    BloomLevel,
    string
  > = {
    L1: "L1 - Remember",
    L2: "L2 - Understand",
    L3: "L3 - Apply",
    L4: "L4 - Analyze",
    L5: "L5 - Evaluate",
    L6: "L6 - Create",
  };

  const cleanTopicLabel =
    safeTopicLabel(
      topicLabel
    );

  const exclusionNote =
    excludeTexts.length > 0
      ? `
ALREADY USED QUESTIONS:

Do NOT repeat, paraphrase too closely, or generate a question with the same core idea as these:

${excludeTexts
  .slice(0, 30)
  .map(
    (
      text: string,
      index: number
    ) =>
      `${index + 1}. ${text}`
  )
  .join("\n")}
`
      : "";

  const questionTypeInstruction =
    questionType != null
      ? `
QUESTION TYPE CONSTRAINT:

- Question type: ${
          QUESTION_TYPE_LABELS[
            questionType
          ]
        }

- ${
          QUESTION_TYPE_PROMPT_GUIDANCE[
            questionType
          ]
        }
`
      : "";

  return `
You are an experienced college faculty member preparing an official university-style examination question paper.

Generate exactly ${questionCount} candidate exam question(s).

ACADEMIC TOPIC / UNIT SCOPE:

${cleanTopicLabel}

QUESTION REQUIREMENTS:

- Each question must be worth exactly ${marks} mark(s).
- Difficulty level: ${difficultyLabel[difficulty]}.
- Bloom's Taxonomy level: ${bloomLabel[bloomLevel]}.
- REQUIRED ACTION VERBS for this Bloom level: ${bloomVerbGuidance(
    bloomLevel
  )}.
- Begin every generated question with ONE suitable action verb / question word from that required list.
- Do NOT use a lower-level command verb as the leading command when the requested Bloom level is higher.
- For L1, ask remembering/recall questions only.
- For L2, ask understanding/explanation/interpretation/comparison questions only.
- For L3, ask application/problem-use/model/construct/solve questions only.
- For L4, ask analysis/comparison/distinguishing/examination questions only.
- For L5, ask evaluation/judgement/assessment/justification questions only.
- For L6, ask creation/design/formulation/development questions only.
- Use ONLY academically supported concepts from the context.
- Stay strictly within the supplied academic scope.
- ${marksDepthGuidance(
    marks
  )}
- Every question must be complete and standalone.
- Write the question exactly as it should appear in an official college question paper.
- Use clear, professional academic language.
- The question must test the requested Bloom level and difficulty.
- Questions must be meaningfully different from each other.
- Do not add numbering because numbering is added separately by the question-paper system.

TOPIC -> SUB-TOPIC EXPANSION RULES:

- A syllabus or note may contain only one or a few MAIN TOPICS. Do NOT treat a small number of topic headings as insufficient by itself.
- First inspect the academic context and identify the supported sub-topics, components, stages, operations, properties, mechanisms, comparisons, applications, advantages, limitations, relationships or examples that are actually present.
- A sub-topic may be used ONLY when the underlying concept is explicitly present or clearly supported by the supplied academic context.
- If one main topic contains several supported sub-topics/components, generate different questions from those different aspects.
- If multiple supported sub-topics are required to create a valid high-mark question, combine closely related sub-topics from the SAME permitted academic scope.
- For short-mark questions, prefer one specific supported concept.
- For long-mark questions, use deeper explanation, process, application, comparison or analysis only where the context supports it.
- Vary the academic angle when valid: definition, purpose, working/process, component role, comparison, application, analysis, advantages/limitations, relationship or design reasoning.
- Do NOT invent an unrelated topic merely to create variety.
- Do NOT move to another Unit or another source type.

${questionTypeInstruction}

${variations && variations.length > 0 ? variationPromptGuidance(variations) : ""}

STRICT SOURCE PRIVACY RULES:

- NEVER mention a PDF name.
- NEVER mention a file name.
- NEVER mention a document name.
- NEVER mention a page number.
- NEVER mention a chunk number.
- NEVER mention a source name.
- NEVER mention "EduGen AI".
- NEVER mention "provided material".
- NEVER mention "uploaded material".
- NEVER mention "approved material".
- NEVER mention "provided context".
- NEVER mention "context above" or "context below".
- NEVER write phrases such as "according to the PDF".
- NEVER write phrases such as "according to the document".
- NEVER write phrases such as "according to the material".
- NEVER write phrases such as "based on the provided context".
- NEVER reveal where the academic information came from.

IMPORTANT:

The academic context is only evidence for understanding the permitted course content.

The student seeing the final question must NOT know that a PDF, RAG system, file, page, source, or AI system was used.

${exclusionNote}

APPROVED ACADEMIC CONTEXT:

${contextBlock}

OUTPUT FORMAT:

Return ONLY a valid JSON array containing exactly ${questionCount} question string(s).

Do not include:
- explanations
- citations
- sources
- page references
- numbering
- markdown
- code fences
- JSON object keys

Example:

["Explain the significance of exploratory data analysis.","Illustrate the major stages involved in exploratory data analysis."]
`.trim();
}

/* -------------------------------------------------------------------------- */
/* AI response parser                                                         */
/* -------------------------------------------------------------------------- */

function parseGeneratedQuestions(
  raw: string
): string[] {
  const cleaned =
    raw
      .trim()
      .replace(
        /^```(?:json)?/i,
        ""
      )
      .replace(
        /```$/,
        ""
      )
      .trim();

  try {
    const parsed =
      JSON.parse(cleaned);

    if (
      Array.isArray(parsed)
    ) {
      return parsed.filter(
        (
          item
        ): item is string =>
          typeof item ===
            "string" &&
          item.trim().length > 0
      );
    }
  } catch {
    /* Fall through */
  }

  const matches = [
    ...cleaned.matchAll(
      /"([^"]+)"/g
    ),
  ].map(
    (match) => match[1]
  );

  return matches.filter(
    (text: string) =>
      text.trim().length > 0
  );
}

/* -------------------------------------------------------------------------- */
/* AI generated question-bank questions                                       */
/* -------------------------------------------------------------------------- */

export async function generateQuestionBankQuestions(
  staffId: string,
  subjectId: string,
  input: GenerateQuestionsInput,
  excludeTexts: string[] = []
): Promise<GenerateQuestionsResult | null> {
  console.log(
    "[QuestionBank] Generation started",
    {
      subjectId,
      staffId,
      unitId:
        input.topicSource.unitId,
      topicId:
        input.topicSource.topicId,
      queryText:
        input.topicSource.queryText,
      sourceMode:
        input.sourceMode,
      marks:
        input.marks,
      difficulty:
        input.difficulty,
      bloomLevel:
        input.bloomLevel,
      questionCount:
        input.questionCount,
      questionType:
        input.questionType,
    }
  );

  const candidateQuestionCount = Math.min(
    12,
    Math.max(input.questionCount + 3, input.questionCount * 2)
  );

  /*
   * Syllabus-driven template fallback: when no AI provider key is
   * configured (or every provider fails, or no approved material is
   * retrieved), real questions are still produced from the stored
   * syllabus topics/subtopics with proper stems per marks/Bloom,
   * subtopic+angle variation and no repeats against the bank or the
   * excluded (earlier-set) texts. Returns [] only when there are no
   * topics at all to ask about.
   */
  const templateMeta = new Map<string, TemplateQuestion>();
  const buildTemplateCandidates = async (
    reason: string
  ): Promise<string[]> => {
    const topics: string[] = [];
    if (input.topicSource.unitId) {
      const [unit, unitTopics] = await Promise.all([
        getUnitById(input.topicSource.unitId).catch(() => null),
        listTopicsByUnit(input.topicSource.unitId).catch(() => []),
      ]);
      for (const topic of unitTopics) topics.push(topic.topic_name);
      if (unit?.unit_title) topics.push(unit.unit_title);
      if (unit?.description) topics.push(unit.description);
    }
    if (input.topicSource.topicText) topics.push(input.topicSource.topicText);
    topics.push(input.topicSource.label);

    const existingTexts = await getExistingQuestionTexts(
      subjectId,
      input.marks
    ).catch(() => [] as string[]);

    const generated = generateTemplateQuestions({
      topics,
      marks: input.marks,
      bloomLevel: input.bloomLevel,
      count: candidateQuestionCount,
      variations: input.variations,
      excludeTexts: [...excludeTexts, ...existingTexts],
      seedOffset: excludeTexts.length + existingTexts.length,
    });
    for (const question of generated) {
      templateMeta.set(question.questionText, question);
    }
    console.log("[QuestionBank] Template fallback generation", {
      reason,
      candidates: generated.length,
      topicsUsed: topics.length,
    });
    return generated.map((question) => question.questionText);
  };

  /* ---------------------------------------------------------------------- */
  /* RAG retrieval                                                          */
  /* ---------------------------------------------------------------------- */

  let chunks: Awaited<ReturnType<typeof retrieveRelevantChunks>>;
  let templateTexts: string[] | null = null;

  try {
    chunks =
      await retrieveRelevantChunks(
        subjectId,
        input.topicSource.queryText,
        input.topicSource.unitId,
        input.sourceMode ?? null,
        {
          broadenWithinUnit:
            input.topicSource.unitId !== null &&
            input.sourceMode !== null &&
            input.sourceMode !== undefined,

          minimumGenerationChunks: 1,
        }
      );
  } catch (error) {
    console.error(
      "[QuestionBank] RAG retrieval failed; using syllabus topics:",
      error
    );
    chunks = [];
    templateTexts = await buildTemplateCandidates("rag_retrieval_failed");
  }

  console.log(
    "[QuestionBank] RAG result:",
    {
      chunkCount:
        chunks.length,
      unitId:
        input.topicSource.unitId,
      sourceMode:
        input.sourceMode,
    }
  );

  if (chunks.length === 0 && templateTexts === null) {
    console.log(
      "[QuestionBank] No approved material retrieved; generating from syllabus topics."
    );
    templateTexts = await buildTemplateCandidates("no_material_chunks");
  }

  /* ---------------------------------------------------------------------- */
  /* Context                                                                */
  /* ---------------------------------------------------------------------- */

  const contextBlock =
    buildContextBlock(
      chunks
    );

  if (
    (!contextBlock || contextBlock.trim().length === 0) &&
    templateTexts === null
  ) {
    templateTexts = await buildTemplateCandidates("empty_context");
  }

  const citations =
    chunksToCitations(
      chunks
    );

  console.log(
    "[QuestionBank] Candidate count:",
    candidateQuestionCount
  );

  /* ---------------------------------------------------------------------- */
  /* Prompt                                                                 */
  /* ---------------------------------------------------------------------- */

  const prompt = templateTexts !== null
    ? ""
    : buildQuestionGenerationPrompt(
      input.topicSource.label,
      contextBlock,
      input.marks,
      input.difficulty,
      input.bloomLevel,
      candidateQuestionCount,
      excludeTexts,
      input.questionType ?? null,
      input.variations
    );

  /* ---------------------------------------------------------------------- */
  /* AI generation                                                          */
  /* ---------------------------------------------------------------------- */

  /*
   * Free-quota batch layer: one AI call for many candidates, TTL cache
   * keyed by subject/unit/CO/Bloom/difficulty/marks/type/source-mode
   * (warm cache = zero provider calls), validate+repair JSON parsing,
   * token-Jaccard dedupe vs already-used texts, timeout + retry on
   * 429/5xx only. See questionBankReuse.service.
   */
  let parsedQuestions: string[] = templateTexts ?? [];

  if (templateTexts === null) try {
    const batch =
      await generateBatchQuestionTexts({
        cacheCriteria: {
          subjectId,
          unitId: input.topicSource.unitId,
          courseOutcomeId: input.courseOutcomeId,
          bloomLevel: input.bloomLevel,
          difficulty: input.difficulty,
          marks: input.marks,
          questionType: input.questionType ?? null,
          pattern:
            input.variations && input.variations.length > 0
              ? `${input.sourceMode ?? "legacy"}|${input.variations
                  .map((v) => `${v.subtopic}:${v.angle}`)
                  .join(";")}`
              : input.sourceMode ?? "legacy",
        },
        count: candidateQuestionCount,
        excludeTexts,
        buildPrompt: () => prompt,
      });
    parsedQuestions = batch.texts.filter(
      (text) => text.trim() !== INSUFFICIENT_MATERIAL_MESSAGE
    );
    console.log(
      "[QuestionBank] Batch generation",
      {
        fromCache: batch.fromCache,
        aiCalls: batch.aiCalls,
        candidates: parsedQuestions.length,
        droppedDuplicates: batch.droppedDuplicates,
      }
    );
  } catch (error) {
    // No AI key configured / every provider failed: fall back to
    // syllabus-driven template questions instead of failing the paper.
    console.error(
      "[QuestionBank] AI generation unavailable; using syllabus topics:",
      error
    );
    parsedQuestions = await buildTemplateCandidates("ai_unavailable");
  }

  if (parsedQuestions.length === 0 && templateMeta.size === 0) {
    parsedQuestions = await buildTemplateCandidates("ai_returned_empty");
  }

  if (parsedQuestions.length === 0) {
    console.error(
      "[QuestionBank] No topics available to generate questions from."
    );
    return null;
  }

  /* ---------------------------------------------------------------------- */
  /* Defensive filtering                                                    */
  /* ---------------------------------------------------------------------- */

  const questionTexts =
    parsedQuestions
      .map(
        (text: string) =>
          stripDemoMarkers(
            text.replace(/\s+/g, " ").trim()
          )
      )
      .filter(
        (text: string) =>
          text.length > 0 &&
          !containsQuestionSourceLeak(
            text
          )
      );

  console.log(
    "[QuestionBank] Questions after source-leak filter:",
    questionTexts.length
  );

  if (
    questionTexts.length === 0
  ) {
    console.error(
      "[QuestionBank] All generated questions were rejected."
    );

    return null;
  }

  /* ---------------------------------------------------------------------- */
  /* Existing question deduplication                                        */
  /* ---------------------------------------------------------------------- */

  const existingNormalised =
    await getExistingNormalisedTexts(
      subjectId,
      input.marks
    );

  const sessionNormalised =
    new Set<string>(
      excludeTexts.map(
        (text: string) =>
          normalizeQuestionText(text)
      )
    );

  const sessionReferenceTexts =
    new Set<string>(
      excludeTexts
    );

  const created:
    QuestionBankRow[] = [];

  let skippedDuplicates =
    0;

  /* ---------------------------------------------------------------------- */
  /* Persistence                                                             */
  /* ---------------------------------------------------------------------- */

  for (
    const text of questionTexts
  ) {
    if (
      containsQuestionSourceLeak(
        text
      )
    ) {
      console.warn(
        "[QuestionBank] Skipping source-leaking question:",
        text
      );

      continue;
    }

    const normalised =
      normalizeQuestionText(
        text
      );

    if (!normalised) {
      continue;
    }

    if (
      existingNormalised.has(
        normalised
      ) ||
      sessionNormalised.has(
        normalised
      )
    ) {
      skippedDuplicates += 1;

      console.warn(
        "[QuestionBank] Duplicate question skipped:",
        text
      );

      continue;
    }

    if (
      isNearDuplicateGeneratedQuestion(
        text,
        sessionReferenceTexts
      )
    ) {
      skippedDuplicates += 1;

      console.warn(
        "[QuestionBank] Near duplicate question skipped:",
        text
      );

      continue;
    }

    existingNormalised.add(
      normalised
    );

    sessionNormalised.add(
      normalised
    );

    sessionReferenceTexts.add(
      text
    );

    /*
     * IMPORTANT:
     *
     * QuestionType and QuestionBankQuestionType
     * are currently different TypeScript types.
     *
     * The database question_bank column expects
     * QuestionBankQuestionType.
     *
     * Cast here so the existing question-bank
     * CRUD contract remains unchanged.
     */
    const questionType =
      (
        input.questionType ??
        "descriptive"
      ) as QuestionBankQuestionType;

    try {
      const row =
        await createQuestionBankItem({
          subjectId,

          unitId:
            input.topicSource.unitId,

          topicId:
            input.topicSource.topicId,

          questionText:
            text,

          marks:
            input.marks,

          difficulty:
            input.difficulty,

          bloomLevel:
            input.bloomLevel,

          courseOutcomeId:
            input.courseOutcomeId,

          questionType,

          source:
            "ai_generated",

          sourceDocumentId:
            null,

          createdBy:
            staffId,

          isApproved:
            false,

          subtopic:
            templateMeta.get(text)?.subtopic ??
            input.variations?.[
              created.length %
                Math.max(1, input.variations.length)
            ]?.subtopic ?? null,

          questionAngle:
            templateMeta.get(text)?.angle ??
            input.variations?.[
              created.length %
                Math.max(1, input.variations.length)
            ]?.angle ?? null,
        });

      created.push(row);
    } catch (error) {
      console.error(
        "[QuestionBank] Failed to save generated question:",
        error
      );

      continue;
    }

    if (
      created.length >=
      input.questionCount
    ) {
      break;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Final result                                                            */
  /* ---------------------------------------------------------------------- */

  console.log(
    "[QuestionBank] Generation completed:",
    {
      requested:
        input.questionCount,

      created:
        created.length,

      skippedDuplicates,

      citations:
        citations.length,
    }
  );

  if (
    created.length === 0
  ) {
    console.error(
      "[QuestionBank] No usable questions remained after validation."
    );

    return null;
  }

  return {
    created,
    skippedDuplicates,
    citations,
    generatedBy: templateMeta.size > 0 ? "template" : "ai",
    answerKeys: created
      .map((row) => {
        const meta = templateMeta.get(row.question_text);
        return meta
          ? { questionText: row.question_text, ...meta.answerKey }
          : null;
      })
      .filter(
        (entry): entry is { questionText: string } & TemplateAnswerKey =>
          entry !== null
      ),
  };
}

/* -------------------------------------------------------------------------- */
/* Existing question lookup                                                   */
/* -------------------------------------------------------------------------- */

async function getExistingQuestionTexts(
  subjectId: string,
  marks: number
): Promise<string[]> {
  const result = await pool.query<{ question_text: string }>(
    `SELECT question_text FROM question_bank
      WHERE subject_id = $1 AND marks = $2`,
    [subjectId, marks]
  );
  return result.rows.map((row) => row.question_text);
}

async function getExistingNormalisedTexts(
  subjectId: string,
  marks: number
): Promise<Set<string>> {
  const result =
    await pool.query<{
      question_text: string;
    }>(
      `
      SELECT question_text
      FROM question_bank
      WHERE subject_id = $1
        AND marks = $2
      `,
      [
        subjectId,
        marks,
      ]
    );

  return new Set(
    result.rows.map(
      (row: {
        question_text: string;
      }) =>
        normalizeQuestionText(
          row.question_text
        )
    )
  );
}