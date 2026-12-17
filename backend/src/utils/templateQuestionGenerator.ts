/**
 * templateQuestionGenerator.ts — deterministic, syllabus-driven question
 * generation used when no AI provider key is configured (or every
 * configured provider fails). Questions are built from the stored
 * syllabus topics/subtopics with proper university-style stems per
 * marks band and Bloom level, subtopic + angle variation, strict
 * no-repeat against excluded texts (earlier sets / question bank), and
 * marking-scheme answer-key points per question.
 *
 * Nothing generated here ever contains demo/sample labelling: topics
 * are cleaned of demo markers and the stems contain none.
 */

import {
  CROSS_SET_SIMILARITY_THRESHOLD,
  isQuestionAngle,
  QUESTION_ANGLES,
  QuestionAngle,
  tokenJaccardSimilarity,
} from "./questionPaperSets";

export type TemplateBloomLevel = "L1" | "L2" | "L3" | "L4" | "L5" | "L6";

/* ------------------------------------------------------------------ */
/* Demo-marker stripping                                               */
/* ------------------------------------------------------------------ */

/**
 * Remove standalone demo labelling ("(Demo)", "[demo mode]",
 * "Demo -", "- demo") without touching real words such as
 * "demonstrate" or "democracy".
 */
export function stripDemoMarkers(text: string): string {
  if (!text) return text;
  return text
    .replace(/[\[(]\s*demo(?:\s+mode)?\s*[\])]/gi, " ")
    .replace(/\bdemo\s+mode\b/gi, " ")
    .replace(/(^|[\s\-–—:|,])demo(?=$|[\s\-–—:|,])/gi, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/^[\s\-–—:|,]+|[\s\-–—:|,]+$/g, "")
    .trim();
}

export function containsDemoMarker(text: string): boolean {
  return /\bdemo\b/i.test(text);
}

/* ------------------------------------------------------------------ */
/* Topic cleaning                                                      */
/* ------------------------------------------------------------------ */

export function cleanTopicLabel(raw: string): string {
  return stripDemoMarkers(raw ?? "")
    .replace(/^[*\s\-•·\d.)\]]+/, "")
    .replace(/\s+/g, " ")
    .replace(/[.:;]+$/, "")
    .trim();
}

interface TopicParts {
  base: string;
  facet: string | null;
}

/** Split facet-expanded subtopics ("Topic — components and structure"). */
function splitFacet(subtopic: string): TopicParts {
  const cleaned = cleanTopicLabel(subtopic);
  const match = /^(.+?)\s+[—–-]\s+(.+)$/.exec(cleaned);
  if (match && match[1].length >= 3 && match[2].length >= 3) {
    return { base: match[1].trim(), facet: match[2].trim() };
  }
  return { base: cleaned, facet: null };
}

/* ------------------------------------------------------------------ */
/* Stem banks                                                          */
/* ------------------------------------------------------------------ */

type MarksBand = "short" | "medium" | "long";

function marksBand(marks: number): MarksBand {
  if (marks <= 2) return "short";
  if (marks <= 7) return "medium";
  return "long";
}

const SCENARIO_CONTEXTS = [
  "a hospital managing patient records and appointments",
  "a bank processing a large volume of daily transactions",
  "a college maintaining student, course and examination data",
  "an e-commerce platform handling orders during a peak sale",
  "a manufacturing unit monitoring production and inventory",
  "a public library issuing and tracking thousands of books",
  "a city transport service scheduling buses and routes",
  "an agricultural cooperative advising farmers on crop cycles",
  "a software company releasing updates to many customers",
  "a municipal office digitising citizen service requests",
] as const;

/**
 * Stems per band + angle. Placeholders: {topic}, {topic2} (paired
 * topic for comparisons), {context} (scenario setting), {focus}
 * (", covering <facet>" or empty).
 */
const STEMS: Record<MarksBand, Record<QuestionAngle, string[]>> = {
  short: {
    define: [
      "Define {topic}{focus}.",
      "What is meant by {topic}{focus}?",
      "State the meaning of {topic}{focus}.",
      "Define the term {topic} and give one example{focus}.",
    ],
    compare: [
      "Differentiate between {topic} and {topic2}.",
      "State any two differences between {topic} and {topic2}.",
      "Distinguish {topic} from {topic2} with one example each.",
    ],
    apply: [
      "List any two applications of {topic}{focus}.",
      "Give one practical use of {topic} and state its benefit{focus}.",
      "State two situations where {topic} is used{focus}.",
    ],
    numerical: [
      "State the formula or rule used in {topic} and define each term{focus}.",
      "A process based on {topic} handles 240 units in 6 hours. Calculate its average rate per hour{focus}.",
      "Write the expression associated with {topic} and state what each symbol represents{focus}.",
    ],
    scenario: [
      "In {context}, state one role played by {topic}{focus}.",
      "Give a short example showing how {topic} helps in {context}{focus}.",
    ],
    design: [
      "List the main components required to implement {topic}{focus}.",
      "State two design considerations for a system based on {topic}{focus}.",
    ],
    justify: [
      "State any two advantages of {topic}{focus}.",
      "Give two reasons why {topic} is important{focus}.",
      "State one advantage and one limitation of {topic}{focus}.",
    ],
  },
  medium: {
    define: [
      "Explain {topic} with a suitable example{focus}.",
      "Describe the key features of {topic}{focus}.",
      "Illustrate the working of {topic} with a neat diagram{focus}.",
      "Explain the purpose and main characteristics of {topic}{focus}.",
    ],
    compare: [
      "Compare {topic} and {topic2} with suitable examples.",
      "Distinguish between {topic} and {topic2} on the basis of working, advantages and limitations.",
      "Contrast {topic} with {topic2} and state where each is preferred.",
    ],
    apply: [
      "Explain how {topic} is applied in practice, with one worked example{focus}.",
      "Describe the steps involved in using {topic} to solve a typical problem{focus}.",
      "Illustrate an application of {topic} and explain the outcome{focus}.",
    ],
    numerical: [
      "Solve a suitable numerical problem based on {topic}, showing all steps and stating the assumptions made{focus}.",
      "With the help of an example with specific values, demonstrate how {topic} is computed and interpreted{focus}.",
    ],
    scenario: [
      "Consider {context}. Explain how {topic} can be used there and what benefits it brings{focus}.",
      "A team working in {context} adopts {topic}. Describe the changes it introduces and the precautions to be taken{focus}.",
    ],
    design: [
      "Design a simple solution based on {topic} and explain its components{focus}.",
      "Propose a structure or model for {topic} and justify the main choices made{focus}.",
    ],
    justify: [
      "Discuss the advantages and limitations of {topic}{focus}.",
      "Evaluate the importance of {topic}, giving reasons in support of your answer{focus}.",
      "Justify the use of {topic} over alternative approaches, mentioning its limitations{focus}.",
    ],
  },
  long: {
    define: [
      "Explain {topic} in detail with a neat diagram{focus}. Discuss its components, working, advantages and limitations.",
      "(i) Explain the concept and working of {topic} with a suitable diagram{focus}. (ii) Discuss its applications and limitations.",
      "Describe {topic} in detail{focus}. Explain its structure, working principle and significance with suitable examples.",
      "Explain {topic} with a neat block diagram{focus}. Discuss the role of each component and the overall working.",
    ],
    compare: [
      "Compare and contrast {topic} and {topic2} in detail. Discuss their working, advantages, limitations and suitable areas of application.",
      "(i) Explain {topic} and {topic2} with suitable diagrams. (ii) Compare them and justify which is preferable under different conditions.",
      "Analyse the differences between {topic} and {topic2} with respect to design, performance and application, giving suitable examples.",
    ],
    apply: [
      "Explain how {topic} is applied to solve real-world problems{focus}. Illustrate with a detailed example and discuss the results obtained.",
      "(i) Describe the procedure for applying {topic} step by step{focus}. (ii) Illustrate the procedure with a suitable worked example.",
      "Discuss the applications of {topic} in detail{focus}, explaining the working in each case with suitable examples.",
    ],
    numerical: [
      "Explain the method used in {topic} and solve a detailed numerical problem based on it, showing every step, the assumptions made and the interpretation of the result{focus}.",
      "(i) Derive or state the governing relations involved in {topic}{focus}. (ii) Apply them to a numerical example with specific values and discuss the outcome.",
    ],
    scenario: [
      "Consider {context}. Analyse the problems faced there and explain in detail how {topic} can address them, discussing the design, working, benefits and limitations{focus}.",
      "A detailed case study is given of {context}. Design and explain a solution based on {topic} for this setting, justifying your choices and discussing possible limitations{focus}.",
      "Analyse a realistic scenario in {context} where {topic} is essential. Explain the approach, the steps involved and the expected outcomes in detail{focus}.",
    ],
    design: [
      "Design a system based on {topic} for {context}. Explain the architecture and components with a neat diagram, describe the working, and justify your design choices{focus}.",
      "(i) Design a solution using {topic} and present its structure with a suitable diagram{focus}. (ii) Explain the working of each part and evaluate the design.",
      "Propose a complete design based on {topic}{focus}. Discuss the components, their interactions, design trade-offs and how the design can be improved.",
    ],
    justify: [
      "Evaluate {topic} in detail{focus}. Discuss its strengths, limitations, trade-offs and the conditions under which it is the preferred choice, with suitable examples.",
      "(i) Explain {topic} with a suitable diagram{focus}. (ii) Critically evaluate its advantages and limitations and suggest improvements.",
      "Analyse the significance of {topic}{focus}. Justify its adoption over alternative approaches, discussing performance, cost and limitations.",
    ],
  },
};

/** Bloom levels pull the angle towards the right command verbs. */
function bloomPreferredAngles(bloom: TemplateBloomLevel): QuestionAngle[] {
  switch (bloom) {
    case "L1":
      return ["define", "apply", "justify"];
    case "L2":
      return ["define", "compare", "apply"];
    case "L3":
      return ["apply", "numerical", "scenario", "design"];
    case "L4":
      return ["compare", "scenario", "justify", "define"];
    case "L5":
      return ["justify", "compare", "scenario"];
    case "L6":
      return ["design", "scenario", "apply"];
  }
}

/* ------------------------------------------------------------------ */
/* Answer-key points                                                   */
/* ------------------------------------------------------------------ */

export interface TemplateAnswerKey {
  modelAnswer: string;
  keyPoints: string[];
  marksBreakdown: Array<{ label: string; marks: number }>;
  expectedDiagramOrFormula: string | null;
}

function splitMarks(
  total: number,
  parts: string[]
): Array<{ label: string; marks: number }> {
  const marks = Math.max(1, Math.round(total));
  // Short questions: one combined marking point carries the marks.
  const labels = marks <= 2 ? [parts.join("; ")] : parts;
  const base = Math.floor(marks / labels.length);
  let remainder = marks - base * labels.length;
  const entries = labels.map((label) => {
    const extra = remainder > 0 ? 1 : 0;
    remainder -= extra;
    return { label, marks: base + extra };
  });
  // Drop zero-mark entries (more points than marks) and rebalance.
  const kept = entries.filter((entry) => entry.marks > 0);
  const sum = kept.reduce((acc, entry) => acc + entry.marks, 0);
  if (kept.length > 0 && sum !== marks) {
    kept[kept.length - 1].marks += marks - sum;
  }
  return kept;
}

export function buildTemplateAnswerKey(input: {
  topic: string;
  marks: number;
  angle: QuestionAngle;
  questionText?: string;
}): TemplateAnswerKey {
  const { base, facet } = splitFacet(input.topic);
  const focus = facet ? ` (${facet})` : "";
  const band = marksBand(input.marks);

  const pointsByAngle: Record<QuestionAngle, string[]> = {
    define: [
      `Correct definition / meaning of ${base}${focus}`,
      `Key features, components or properties of ${base}`,
      `Working / structure explained in correct order`,
      `Suitable example or application`,
      `Advantages, limitations or significance`,
    ],
    compare: [
      `Clear meaning of ${base} and the compared concept`,
      `Point-wise differences on valid criteria (working, structure, performance)`,
      `Similarities, where applicable`,
      `Example for each side of the comparison`,
      `Conclusion: where each is preferred, with justification`,
    ],
    apply: [
      `Correct identification of how ${base}${focus} applies to the problem`,
      `Steps / procedure in correct sequence`,
      `Worked example with correct intermediate results`,
      `Final result stated and interpreted`,
      `Assumptions, precautions or limitations mentioned`,
    ],
    numerical: [
      `Correct formula / governing relation for ${base}${focus}, terms defined`,
      `Given values substituted correctly with units`,
      `Step-by-step computation without arithmetic errors`,
      `Final answer with correct unit / interpretation`,
      `Assumptions stated`,
    ],
    scenario: [
      `Problems in the scenario identified correctly`,
      `How ${base}${focus} addresses each problem`,
      `Design / approach explained with components and working`,
      `Benefits expected in the scenario`,
      `Limitations, risks and precautions discussed`,
    ],
    design: [
      `Requirements and assumptions for the ${base} design stated`,
      `Architecture / structure presented (diagram where asked)`,
      `Role and working of each component explained`,
      `Design choices justified against alternatives`,
      `Evaluation: strengths, limitations and possible improvements`,
    ],
    justify: [
      `Clear statement of the position taken on ${base}${focus}`,
      `Supporting reasons with evidence or examples`,
      `Advantages discussed in depth`,
      `Limitations and trade-offs acknowledged`,
      `Balanced conclusion with conditions for preference`,
    ],
  };

  const allPoints = pointsByAngle[input.angle];
  const pointCount = band === "short" ? Math.min(2, allPoints.length) : band === "medium" ? 4 : 5;
  const keyPoints = allPoints.slice(0, pointCount);
  const marksBreakdown = splitMarks(input.marks, keyPoints.map((point) =>
    point.length > 64 ? `${point.slice(0, 61)}...` : point
  ));
  const expectsDiagram =
    band !== "short" && ["define", "design", "scenario", "compare"].includes(input.angle);

  return {
    modelAnswer:
      `Award marks for the following points on ${base}${focus}, in proportion to the ` +
      `marks breakdown: ${keyPoints.join("; ")}. ` +
      (expectsDiagram
        ? "A neat, correctly labelled diagram is expected where the question asks for one. "
        : "") +
      "Accept equivalent correct explanations, examples and terminology.",
    keyPoints,
    marksBreakdown,
    expectedDiagramOrFormula: expectsDiagram
      ? `Neat labelled diagram of ${base}`
      : input.angle === "numerical"
        ? `Governing formula / relation for ${base}, with each term defined`
        : null,
  };
}

/* ------------------------------------------------------------------ */
/* Generator                                                           */
/* ------------------------------------------------------------------ */

export interface TemplateQuestion {
  questionText: string;
  subtopic: string;
  angle: QuestionAngle;
  answerKey: TemplateAnswerKey;
}

export interface TemplateGenerationInput {
  /** Syllabus topics/subtopics to draw from (stored unit topics). */
  topics: string[];
  marks: number;
  bloomLevel: TemplateBloomLevel;
  count: number;
  /** Per-slot subtopic + angle assignments, when the caller has them. */
  variations?: Array<{ subtopic: string; angle: QuestionAngle }>;
  /** Texts that must not repeat (earlier sets, bank, this paper). */
  excludeTexts?: string[];
  /** Rotates stem/context choice so different calls differ. */
  seedOffset?: number;
}

function normalizeForCompare(text: string): string {
  return text.toLowerCase().replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
}

function isRepeat(candidate: string, taken: string[]): boolean {
  const normalized = normalizeForCompare(candidate);
  return taken.some(
    (existing) =>
      normalizeForCompare(existing) === normalized ||
      tokenJaccardSimilarity(candidate, existing) >= CROSS_SET_SIMILARITY_THRESHOLD
  );
}

function renderStem(
  stem: string,
  topic: TopicParts,
  topic2: string,
  context: string
): string {
  return stem
    .replace(/\{topic2\}/g, topic2)
    .replace(/\{topic\}/g, topic.base)
    .replace(/\{context\}/g, context)
    .replace(/\{focus\}/g, topic.facet ? `, covering ${topic.facet}` : "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Generate up to `count` unique template questions. Returns fewer only
 * when every stem/topic/angle combination repeats an excluded text —
 * callers treat that as an honest shortage rather than padding with
 * duplicates.
 */
export function generateTemplateQuestions(
  input: TemplateGenerationInput
): TemplateQuestion[] {
  const topics = [...new Set(input.topics.map(cleanTopicLabel).filter((t) => t.length >= 3))];
  const variationTopics = (input.variations ?? [])
    .map((variation) => cleanTopicLabel(variation.subtopic))
    .filter((t) => t.length >= 3);
  const pool = [...new Set([...variationTopics, ...topics])];
  if (pool.length === 0 || input.count <= 0) return [];

  const band = marksBand(input.marks);
  const taken = [...(input.excludeTexts ?? [])];
  const seed = Math.abs(input.seedOffset ?? 0);
  const preferred = bloomPreferredAngles(input.bloomLevel);
  const results: TemplateQuestion[] = [];

  for (let slot = 0; slot < input.count; slot += 1) {
    const variation = input.variations?.[slot % Math.max(1, input.variations.length)];
    const startTopicIndex = variation
      ? Math.max(0, pool.indexOf(cleanTopicLabel(variation.subtopic)))
      : (slot + seed) % pool.length;

    // Angle order: the slot's assigned angle first (when it fits the
    // Bloom level or marks are short), then Bloom-preferred angles,
    // then every remaining angle — variety before giving up.
    const angleOrder: QuestionAngle[] = [];
    const pushAngle = (angle: QuestionAngle) => {
      if (!angleOrder.includes(angle)) angleOrder.push(angle);
    };
    if (variation && isQuestionAngle(variation.angle)) {
      if (band === "short" || preferred.includes(variation.angle) || input.bloomLevel === "L2" || input.bloomLevel === "L3") {
        pushAngle(variation.angle);
      }
    }
    preferred.forEach(pushAngle);
    if (variation && isQuestionAngle(variation.angle)) pushAngle(variation.angle);
    QUESTION_ANGLES.forEach(pushAngle);

    let chosen: TemplateQuestion | null = null;

    outer: for (let topicStep = 0; topicStep < pool.length; topicStep += 1) {
      const subtopic = pool[(startTopicIndex + topicStep) % pool.length];
      const parts = splitFacet(subtopic);
      const topic2Parts = splitFacet(pool[(startTopicIndex + topicStep + 1) % pool.length]);
      const topic2 =
        pool.length > 1 && topic2Parts.base !== parts.base
          ? topic2Parts.base
          : `related approaches to ${parts.base}`;

      for (const angle of angleOrder) {
        const stems = STEMS[band][angle];
        for (let stemStep = 0; stemStep < stems.length; stemStep += 1) {
          const stem = stems[(seed + slot + stemStep) % stems.length];
          const context =
            SCENARIO_CONTEXTS[(seed + slot + stemStep + topicStep) % SCENARIO_CONTEXTS.length];
          const text = stripDemoMarkers(renderStem(stem, parts, topic2, context));
          if (text.length < 12 || isRepeat(text, taken)) continue;
          chosen = {
            questionText: text,
            subtopic,
            angle,
            answerKey: buildTemplateAnswerKey({
              topic: subtopic,
              marks: input.marks,
              angle,
              questionText: text,
            }),
          };
          break outer;
        }
      }
    }

    if (!chosen) break;
    results.push(chosen);
    taken.push(chosen.questionText);
  }

  return results;
}

/* ------------------------------------------------------------------ */
/* Export preparation (PDF / DOCX)                                     */
/* ------------------------------------------------------------------ */

export interface ExportSectionLike {
  id: string;
  section_name: string;
  display_order: number;
  answer_rule: string;
  answer_any_count: number | null;
}

export interface ExportQuestionLike {
  section_id: string;
  question_text: string;
  display_order: number;
}

/**
 * Guarantee every stored question reaches the download: questions
 * whose section_id matches no section (or papers with no sections at
 * all) are grouped under a trailing "Questions" section instead of
 * being silently dropped, and demo labelling is stripped from the
 * question text.
 */
export function prepareQuestionsForExport<
  S extends ExportSectionLike,
  Q extends ExportQuestionLike,
>(sections: S[], questions: Q[]): { sections: S[]; questions: Q[] } {
  const cleanedQuestions = questions.map((question) => ({
    ...question,
    question_text: stripDemoMarkers(question.question_text),
  }));
  const sectionIds = new Set(sections.map((section) => section.id));
  const orphans = cleanedQuestions.filter((question) => !sectionIds.has(question.section_id));
  if (orphans.length === 0) {
    return { sections, questions: cleanedQuestions };
  }
  const orphanSection = {
    id: "__orphan_questions__",
    section_name: sections.length === 0 ? "Questions" : "Additional Questions",
    display_order: Math.max(0, ...sections.map((s) => s.display_order)) + 1,
    answer_rule: "answer_all",
    answer_any_count: null,
  } as S;
  return {
    sections: [...sections, orphanSection],
    questions: cleanedQuestions.map((question) =>
      sectionIds.has(question.section_id)
        ? question
        : { ...question, section_id: orphanSection.id }
    ),
  };
}
