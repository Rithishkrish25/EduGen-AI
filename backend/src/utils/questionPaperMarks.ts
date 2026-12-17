/**
 * Pure question-paper marks allocation helpers.
 *
 * Root-cause note (100 selected -> 50 generated): two different totals were
 * being conflated.
 *  - "Printed" marks: every question printed on the paper
 *    (questionCount * marksPerQuestion).
 *  - "Effective" marks: what a student can actually score. For an
 *    "answer any N" section that is answerAnyCount * marksPerQuestion, and
 *    for an internal-choice (either/or) main question the alternatives count
 *    ONCE, not once per alternative.
 * Maximum Marks must always be compared against the EFFECTIVE total.
 * Validating the printed total lets e.g. "answer any 5 of 10 x 10 marks"
 * pass as a 100-mark paper whose effective total is only 50.
 */

export interface SectionMarksInput {
  sectionName?: string;
  questionCount: number;
  marksPerQuestion: number;
  answerRule?: string | null;
  answerAnyCount?: number | null;
  internalChoice?: boolean | null;
}

export interface AllocatedSection extends SectionMarksInput {
  sectionName: string;
  answerRule: "answer_all" | "answer_any";
  answerAnyCount: number | null;
  internalChoice: boolean;
}

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive whole number (got ${value}).`);
  }
}

/** Questions a student must actually answer in this section. */
export function effectiveAnswerCount(section: SectionMarksInput): number {
  if (section.answerRule === "answer_any") {
    const any = section.answerAnyCount ?? section.questionCount;
    return Math.max(0, Math.min(any, section.questionCount));
  }
  return section.questionCount;
}

/** Marks a student can score from this section (either/or counts once). */
export function effectiveSectionMarks(section: SectionMarksInput): number {
  return effectiveAnswerCount(section) * section.marksPerQuestion;
}

/** Marks printed on the paper for this section, before any choice. */
export function printedSectionMarks(section: SectionMarksInput): number {
  return section.questionCount * section.marksPerQuestion;
}

export function totalEffectiveMarks(sections: SectionMarksInput[]): number {
  return sections.reduce((sum, section) => sum + effectiveSectionMarks(section), 0);
}

export function totalPrintedMarks(sections: SectionMarksInput[]): number {
  return sections.reduce((sum, section) => sum + printedSectionMarks(section), 0);
}

/**
 * Validation error when the effective section total does not equal the
 * selected maximum marks, or null when it matches exactly.
 */
export function marksMismatchError(
  maximumMarks: number,
  sections: SectionMarksInput[]
): string | null {
  const effective = totalEffectiveMarks(sections);
  if (effective === maximumMarks) return null;
  const printed = totalPrintedMarks(sections);
  const printedNote =
    printed !== effective
      ? ` Printed questions total ${printed} marks, but "answer any" / either-or choice means only ${effective} can be scored.`
      : "";
  return `Section marks total (${effective} effective marks) does not match Maximum Marks (${maximumMarks}).${printedNote}`;
}

/**
 * Split `maximumMarks` into per-question marks summing EXACTLY to it:
 * a block of 2-mark short questions plus long questions sharing the
 * remainder as evenly as possible (remainder marks go to the first
 * long questions, +1 each). Works for 50 / 75 / 100 and any custom total.
 */
export function allocateQuestionMarks(maximumMarks: number): number[] {
  assertPositiveInteger(maximumMarks, "Maximum marks");
  if (maximumMarks < 10) {
    // Tiny custom total: 2-mark questions plus a 1-mark remainder if odd.
    const marks: number[] = [];
    let remaining = maximumMarks;
    while (remaining > 2) {
      marks.push(2);
      remaining -= 2;
    }
    marks.push(remaining);
    return marks;
  }
  const shortCount = maximumMarks >= 40 ? 10 : 5;
  const shortTotal = shortCount * 2;
  const remainder = maximumMarks - shortTotal;
  const longCount = remainder >= 30 ? 5 : remainder >= 15 ? 3 : 2;
  const base = Math.floor(remainder / longCount);
  const extra = remainder - base * longCount;
  const marks: number[] = Array.from({ length: shortCount }, () => 2);
  for (let i = 0; i < longCount; i += 1) {
    marks.push(base + (i < extra ? 1 : 0));
  }
  return marks;
}

/**
 * Default section pattern for a maximum-marks total, derived from
 * allocateQuestionMarks and grouped by equal marks per question
 * (Part A, Part B, ...). Effective total equals maximumMarks exactly.
 */
export function allocateSectionsForMaximumMarks(
  maximumMarks: number
): AllocatedSection[] {
  const questionMarks = allocateQuestionMarks(maximumMarks);
  const sections: AllocatedSection[] = [];
  for (const marks of questionMarks) {
    const last = sections[sections.length - 1];
    if (last && last.marksPerQuestion === marks) {
      last.questionCount += 1;
    } else {
      sections.push({
        sectionName: `Part ${String.fromCharCode(65 + sections.length)}`,
        questionCount: 1,
        marksPerQuestion: marks,
        answerRule: "answer_all",
        answerAnyCount: null,
        internalChoice: false,
      });
    }
  }
  return sections;
}

function cloneSection(section: SectionMarksInput, index: number): AllocatedSection {
  return {
    sectionName: section.sectionName?.trim() || `Part ${String.fromCharCode(65 + index)}`,
    questionCount: section.questionCount,
    marksPerQuestion: section.marksPerQuestion,
    answerRule: section.answerRule === "answer_any" ? "answer_any" : "answer_all",
    answerAnyCount:
      section.answerRule === "answer_any" ? (section.answerAnyCount ?? null) : null,
    internalChoice: Boolean(section.internalChoice),
  };
}

/**
 * Auto-balance explicit sections so their EFFECTIVE total equals
 * maximumMarks exactly, changing the configured pattern as little as
 * possible:
 *  - already exact: returned unchanged;
 *  - shortfall divisible by a section's marks-per-question: that section
 *    gains questions (answer-any sections gain answerable questions);
 *  - other shortfall: one balancing section carries the remaining marks;
 *  - excess: questions are removed from the last sections first, keeping
 *    at least one answerable question per section; if the excess cannot
 *    be removed that way (tiny custom total), a fresh exact pattern for
 *    maximumMarks is allocated, reusing the configured section names.
 * Callers that must not alter a locked pattern (regulation presets,
 * explicit unit blueprints) should validate with marksMismatchError
 * instead of balancing.
 */
export function balanceSectionsToMaximumMarks<T extends SectionMarksInput>(
  maximumMarks: number,
  sections: T[]
): (T & AllocatedSection)[] {
  assertPositiveInteger(maximumMarks, "Maximum marks");
  if (sections.length === 0) {
    return allocateSectionsForMaximumMarks(maximumMarks) as (T & AllocatedSection)[];
  }
  for (const section of sections) {
    assertPositiveInteger(section.questionCount, "Section question count");
    assertPositiveInteger(section.marksPerQuestion, "Section marks per question");
  }

  const balanced = sections.map((section, index) => ({
    ...section,
    ...cloneSection(section, index),
  })) as (T & AllocatedSection)[];

  let delta = maximumMarks - totalEffectiveMarks(balanced);
  if (delta === 0) return balanced;

  if (delta > 0) {
    // Prefer growing the last section whose marks divide the shortfall.
    for (let i = balanced.length - 1; i >= 0; i -= 1) {
      const section = balanced[i];
      if (delta % section.marksPerQuestion === 0) {
        const added = delta / section.marksPerQuestion;
        section.questionCount += added;
        if (section.answerRule === "answer_any") {
          section.answerAnyCount = effectiveAnswerCount(section) + added;
        }
        delta = 0;
        break;
      }
    }
    if (delta > 0) {
      balanced.push({
        sectionName: `Part ${String.fromCharCode(65 + balanced.length)}`,
        questionCount: 1,
        marksPerQuestion: delta,
        answerRule: "answer_all",
        answerAnyCount: null,
        internalChoice: false,
      } as T & AllocatedSection);
    }
    return balanced;
  }

  // Excess: trim answerable questions from the last sections first.
  let excess = -delta;
  for (let i = balanced.length - 1; i >= 0 && excess > 0; i -= 1) {
    const section = balanced[i];
    const removableQuestions = Math.max(0, effectiveAnswerCount(section) - 1);
    const removable = Math.min(
      removableQuestions,
      Math.floor(excess / section.marksPerQuestion)
    );
    if (removable > 0) {
      section.questionCount -= removable;
      if (section.answerRule === "answer_any" && section.answerAnyCount !== null) {
        section.answerAnyCount -= removable;
      }
      excess -= removable * section.marksPerQuestion;
    }
  }
  if (excess === 0) return balanced;

  // Cannot trim to the target without breaking a section: allocate an
  // exact pattern for the requested total, keeping configured names.
  const fresh = allocateSectionsForMaximumMarks(maximumMarks);
  return fresh.map((section, index) => ({
    ...(balanced[index] ?? ({} as T)),
    ...section,
    sectionName: balanced[index]?.sectionName ?? section.sectionName,
  })) as (T & AllocatedSection)[];
}

/**
 * Scale non-negative weights to integer marks summing EXACTLY to
 * maximumMarks (largest-remainder method). Used for unit / CO target
 * distributions expressed as weights or percentages.
 */
export function scaleWeightsToMaximumMarks(
  maximumMarks: number,
  weights: Record<string, number>
): Record<string, number> {
  assertPositiveInteger(maximumMarks, "Maximum marks");
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  if (entries.length === 0) return {};
  const totalWeight = entries.reduce((sum, [, w]) => sum + w, 0);
  const exact = entries.map(([key, w]) => ({
    key,
    value: (w / totalWeight) * maximumMarks,
  }));
  const result: Record<string, number> = {};
  let assigned = 0;
  for (const { key, value } of exact) {
    result[key] = Math.floor(value);
    assigned += result[key];
  }
  const byRemainder = [...exact].sort(
    (a, b) => b.value - Math.floor(b.value) - (a.value - Math.floor(a.value))
  );
  for (let i = 0; assigned < maximumMarks; i = (i + 1) % byRemainder.length) {
    result[byRemainder[i].key] += 1;
    assigned += 1;
  }
  return result;
}
