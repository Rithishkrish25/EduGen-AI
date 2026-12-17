import {
  AnswerRule,
  BloomLevel,
  Regulation2025SixteenMarkSplit,
  UnitQuestionSource,
} from "@/lib/api";

export const BLOOM_LEVELS: BloomLevel[] = ["L1", "L2", "L3", "L4", "L5", "L6"];

/* ------------------------------------------------------------------ */
/* Dropdown option catalogues (UI/UX presets, backward compatible)    */
/* ------------------------------------------------------------------ */

export const SELECT_CLASS =
  "w-full min-w-0 rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-primary disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted";
export const INPUT_CLASS =
  "w-full min-w-0 rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none focus:border-primary disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted";
export const CUSTOM_OPTION = "__custom__";

export interface DepartmentOption {
  id: string;
  name: string;
  code: string;
}

/** Used only when the departments API/demo returns nothing. */
export const FALLBACK_DEPARTMENTS: DepartmentOption[] = [
  { id: "AIDS", code: "AIDS", name: "Artificial Intelligence and Data Science" },
  { id: "CSE", code: "CSE", name: "Computer Science and Engineering" },
  { id: "ECE", code: "ECE", name: "Electronics and Communication Engineering" },
  { id: "IT", code: "IT", name: "Information Technology" },
  { id: "EEE", code: "EEE", name: "Electrical and Electronics Engineering" },
  { id: "MECH", code: "MECH", name: "Mechanical Engineering" },
  { id: "CIVIL", code: "CIVIL", name: "Civil Engineering" },
];

export const EXAM_TYPE_OPTIONS = [
  "Internal Assessment",
  "Internal Assessment Test",
  "Model Examination",
  "End Semester Examination",
  "Unit Test",
  "Quiz",
  "Practical Examination",
  "Assignment",
];

export const YEAR_OPTIONS = ["I Year", "II Year", "III Year", "IV Year"];

export const SEMESTER_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8].map(
  (n) => `Semester ${n}`
);

export const DURATION_OPTIONS = [60, 90, 120, 150, 180, 210, 240];

export const MAX_MARKS_OPTIONS = [50, 75, 100];

export const ALL_CO_CODES = ["CO1", "CO2", "CO3", "CO4", "CO5"];
/** Default fixed CO mapping when no regulation preset locks it. */
export const DEFAULT_FIXED_CO_CODES = [...ALL_CO_CODES];

export type CoPreset =
  | "fixed_regulation"
  | "balanced_co1_co5"
  | "co1_co3_focus"
  | "co3_co5_focus"
  | "custom";

export const CO_PRESET_OPTIONS: Array<{ value: CoPreset; label: string }> = [
  { value: "fixed_regulation", label: "Fixed regulation mapping (default)" },
  { value: "balanced_co1_co5", label: "Balanced CO1–CO5" },
  { value: "co1_co3_focus", label: "CO1–CO3 focus" },
  { value: "co3_co5_focus", label: "CO3–CO5 focus" },
  { value: "custom", label: "Custom — choose COs" },
];

export function coCodesForPreset(
  preset: CoPreset,
  fixedCoCodes: string[],
  customCoCodes: string[]
): string[] {
  switch (preset) {
    case "balanced_co1_co5":
      return [...ALL_CO_CODES];
    case "co1_co3_focus":
      return ["CO1", "CO2", "CO3"];
    case "co3_co5_focus":
      return ["CO3", "CO4", "CO5"];
    case "custom":
      return [...customCoCodes];
    case "fixed_regulation":
    default:
      return [...fixedCoCodes];
  }
}

export type DifficultyPreset =
  | "balanced"
  | "easy_focus"
  | "medium_focus"
  | "hard_focus"
  | "custom";

export const DIFFICULTY_PRESETS: Record<
  Exclude<DifficultyPreset, "custom">,
  { label: string; easy: string; medium: string; hard: string }
> = {
  balanced: { label: "Balanced — 30 / 50 / 20", easy: "30", medium: "50", hard: "20" },
  easy_focus: { label: "Easy focus — 50 / 35 / 15", easy: "50", medium: "35", hard: "15" },
  medium_focus: { label: "Medium focus — 20 / 60 / 20", easy: "20", medium: "60", hard: "20" },
  hard_focus: { label: "Hard focus — 15 / 45 / 40", easy: "15", medium: "45", hard: "40" },
};

export type BloomPreset =
  | "default"
  | "balanced"
  | "foundation"
  | "application"
  | "higher_order"
  | "custom";

export const BLOOM_PRESETS: Record<
  Exclude<BloomPreset, "default" | "custom">,
  { label: string; values: Record<BloomLevel, string> }
> = {
  balanced: {
    label: "Balanced — L1 10 · L2 30 · L3 30 · L4 20 · L5 5 · L6 5",
    values: { L1: "10", L2: "30", L3: "30", L4: "20", L5: "5", L6: "5" },
  },
  foundation: {
    label: "Foundation (Remember/Understand) — L1 30 · L2 40 · L3 20 · L4 10",
    values: { L1: "30", L2: "40", L3: "20", L4: "10", L5: "0", L6: "0" },
  },
  application: {
    label: "Application focus — L1 10 · L2 25 · L3 45 · L4 15 · L5 5",
    values: { L1: "10", L2: "25", L3: "45", L4: "15", L5: "5", L6: "0" },
  },
  higher_order: {
    label: "Higher order — L1 5 · L2 15 · L3 30 · L4 30 · L5 10 · L6 10",
    values: { L1: "5", L2: "15", L3: "30", L4: "30", L5: "10", L6: "10" },
  },
};

export const UNIT_SOURCE_OPTIONS: Array<{
  value: UnitQuestionSource;
  label: string;
}> = [
  {
    value: "syllabus",
    label: "Syllabus",
  },
  {
    value: "staff_notes",
    label: "Staff Notes",
  },
  {
    value: "textbook_material",
    label: "Textbook / Study Material",
  },
  {
    value: "question_bank",
    label: "Question Bank",
  },
  {
    value: "previous_question_paper",
    label: "Previous Question Paper",
  },
  {
    value: "reference_material",
    label: "Reference Material",
  },
];

export function unitSourceLabel(
  source: UnitQuestionSource
): string {
  return (
    UNIT_SOURCE_OPTIONS.find(
      (option) =>
        option.value === source
    )?.label ??
    "Notes / Textbook Material"
  );
}

export function unitSourceDescription(
  source: UnitQuestionSource
): string {
  switch (source) {
    case "question_bank":
      return "Use approved Question Bank questions from this Unit only.";
    case "syllabus":
      return "Generate only from approved Syllabus material mapped to this Unit.";
    case "staff_notes":
      return "Generate only from approved Staff Notes mapped to this Unit.";
    case "textbook_material":
      return "Generate only from approved Textbook / Study Material mapped to this Unit.";
    case "previous_question_paper":
      return "Generate only from approved Previous Question Papers mapped to this Unit.";
    case "reference_material":
      return "Generate only from approved Reference Material mapped to this Unit.";
    case "notes":
      return "Generate only from approved Notes / Textbook Material mapped to this Unit.";
  }
}

/*
 * Locked Bloom mappings for official regulation presets.
 *
 * R2021:
 * - Part A: L1/L2 only
 * - Part B/C: L2/L3 only, with L3 as the majority
 * - A/B alternatives of the same main question use the same Bloom level
 *
 * R2025:
 * - Part A: L1/L2 only
 * - Part B: L2/L3 only, with L3 as the majority
 *
 * R2026:
 * - Part A: L1 only
 * - Part B: L2/L3/L4, with L3 as the majority
 * - A/B alternatives of the same main question use the same Bloom level
 */
export function regulation2025BloomForQuestion(
  questionNumber: number
): BloomLevel {
  if (questionNumber <= 10) {
    return questionNumber % 2 === 1 ? "L1" : "L2";
  }

  if (questionNumber === 11) {
    return "L2";
  }

  return "L3";
}

export function regulation2026BloomForQuestion(
  questionNumber: number
): BloomLevel {
  if (questionNumber <= 10) {
    return "L1";
  }

  if (questionNumber === 11) {
    return "L2";
  }

  if (questionNumber === 13) {
    return "L4";
  }

  return "L3";
}

export interface SectionFormRow {
  sectionName: string;
  questionCount: string;
  marksPerQuestion: string;
  answerRule: AnswerRule;
  answerAnyCount: string;
  internalChoice: boolean;
  allowedUnitIds: string[];
}

export type PaperPresetMode =
  | "custom"
  | "regulation_2021_internal_test_1"
  | "regulation_2021_iat_2"
  | "regulation_2025_iat_1"
  | "regulation_2025_iat_2"
  | "regulation_2026_iat_1"
  | "regulation_2026_iat_2";

export type InternalTestNumber = "I" | "II";
export type PartBQuestionNumber = 11 | 12 | 13 | 14 | 15;

export interface PartBSplitState {
  optionA: boolean;
  optionB: boolean;
}

export const REGULATION_2021_SECTIONS: SectionFormRow[] = [
  {
    sectionName: "Part A",
    questionCount: "10",
    marksPerQuestion: "2",
    answerRule: "answer_all",
    answerAnyCount: "",
    internalChoice: false,
    allowedUnitIds: [],
  },
  {
    sectionName: "Part B",
    questionCount: "5",
    marksPerQuestion: "13",
    answerRule: "answer_all",
    answerAnyCount: "",
    internalChoice: true,
    allowedUnitIds: [],
  },
  {
    sectionName: "Part C",
    questionCount: "1",
    marksPerQuestion: "15",
    answerRule: "answer_all",
    answerAnyCount: "",
    internalChoice: true,
    allowedUnitIds: [],
  },
];


export const REGULATION_2025_SECTIONS: SectionFormRow[] = [
  {
    sectionName: "Part A",
    questionCount: "10",
    marksPerQuestion: "2",
    answerRule: "answer_all",
    answerAnyCount: "",
    internalChoice: false,
    allowedUnitIds: [],
  },
  {
    sectionName: "Part B",
    questionCount: "5",
    marksPerQuestion: "16",
    answerRule: "answer_all",
    answerAnyCount: "",
    internalChoice: true,
    allowedUnitIds: [],
  },
];


export const REGULATION_2026_SECTIONS: SectionFormRow[] = [
  {
    sectionName: "Part A",
    questionCount: "10",
    marksPerQuestion: "2",
    answerRule: "answer_all",
    answerAnyCount: "",
    internalChoice: false,
    allowedUnitIds: [],
  },
  {
    sectionName: "Part B",
    questionCount: "5",
    marksPerQuestion: "16",
    answerRule: "answer_all",
    answerAnyCount: "",
    internalChoice: true,
    allowedUnitIds: [],
  },
];

export const PART_B_QUESTION_NUMBERS: PartBQuestionNumber[] = [11, 12, 13, 14, 15];

export const DEFAULT_PART_B_SPLITS: Record<PartBQuestionNumber, PartBSplitState> = {
  11: { optionA: false, optionB: false },
  12: { optionA: false, optionB: false },
  13: { optionA: false, optionB: false },
  14: { optionA: false, optionB: false },
  15: { optionA: false, optionB: false },
};


export interface Regulation2025SplitState {
  optionA: Regulation2025SixteenMarkSplit;
  optionB: Regulation2025SixteenMarkSplit;
}

export const DEFAULT_REGULATION_2025_SPLITS: Record<
  PartBQuestionNumber,
  Regulation2025SplitState
> = {
  11: { optionA: "16", optionB: "16" },
  12: { optionA: "16", optionB: "16" },
  13: { optionA: "16", optionB: "16" },
  14: { optionA: "16", optionB: "16" },
  15: { optionA: "16", optionB: "16" },
};


export interface Regulation2026SplitState {
  optionA: Regulation2025SixteenMarkSplit;
  optionB: Regulation2025SixteenMarkSplit;
}

export const DEFAULT_REGULATION_2026_SPLITS: Record<
  PartBQuestionNumber,
  Regulation2026SplitState
> = {
  11: { optionA: "16", optionB: "16" },
  12: { optionA: "16", optionB: "16" },
  13: { optionA: "16", optionB: "16" },
  14: { optionA: "16", optionB: "16" },
  15: { optionA: "16", optionB: "16" },
};

export function emptySectionRow(): SectionFormRow {
  return {
    sectionName: "",
    questionCount: "5",
    marksPerQuestion: "2",
    answerRule: "answer_all",
    answerAnyCount: "",
    internalChoice: false,
    allowedUnitIds: [],
  };
}

export type QuestionPatternPreset =
  | "standard_100"
  | "iat_100"
  | "mixed_100"
  | "standard_75"
  | "standard_50"
  | "short_50"
  | "custom";

export function patternSection(
  sectionName: string,
  questionCount: number,
  marksPerQuestion: number
): SectionFormRow {
  return {
    sectionName,
    questionCount: String(questionCount),
    marksPerQuestion: String(marksPerQuestion),
    answerRule: "answer_all",
    answerAnyCount: "",
    internalChoice: marksPerQuestion >= 10,
    allowedUnitIds: [],
  };
}

export const QUESTION_PATTERN_PRESETS: Record<
  Exclude<QuestionPatternPreset, "custom">,
  { label: string; maximumMarks: number; sections: SectionFormRow[] }
> = {
  standard_100: {
    label: "Standard 100 — Part A 10×2 + Part B 5×16 = 100",
    maximumMarks: 100,
    sections: [patternSection("Part A", 10, 2), patternSection("Part B", 5, 16)],
  },
  iat_100: {
    label: "IAT style 100 — 10×2 + 5×13 + 1×15 = 100",
    maximumMarks: 100,
    sections: [
      patternSection("Part A", 10, 2),
      patternSection("Part B", 5, 13),
      patternSection("Part C", 1, 15),
    ],
  },
  mixed_100: {
    label: "Mixed 100 — 10×1 + 6×10 + 2×15 = 100",
    maximumMarks: 100,
    sections: [
      patternSection("Part A", 10, 1),
      patternSection("Part B", 6, 10),
      patternSection("Part C", 2, 15),
    ],
  },
  standard_75: {
    label: "Standard 75 — 10×2 + 5×10 + 1×5 = 75",
    maximumMarks: 75,
    sections: [
      patternSection("Part A", 10, 2),
      patternSection("Part B", 5, 10),
      patternSection("Part C", 1, 5),
    ],
  },
  standard_50: {
    label: "Standard 50 — 10×2 + 3×10 = 50",
    maximumMarks: 50,
    sections: [patternSection("Part A", 10, 2), patternSection("Part B", 3, 10)],
  },
  short_50: {
    label: "Short answers 50 — 25×2 = 50",
    maximumMarks: 50,
    sections: [patternSection("Part A", 25, 2)],
  },
};

/**
 * Try to make custom sections total exactly `maximumMarks` without
 * inventing a new structure: adjust marks-per-question of a section
 * (from the last one backwards), else adjust a question count, else
 * append one small balancing section for a modest shortfall.
 * Returns null when no clean adjustment exists.
 */
export function planAutoBalance(
  sections: SectionFormRow[],
  maximumMarks: number
): SectionFormRow[] | null {
  const total = sections.reduce(
    (sum, section) =>
      sum +
      (Number(section.questionCount) || 0) *
        (Number(section.marksPerQuestion) || 0),
    0
  );
  const diff = maximumMarks - total;
  if (diff === 0 || maximumMarks <= 0) return null;

  for (let i = sections.length - 1; i >= 0; i -= 1) {
    const count = Number(sections[i].questionCount) || 0;
    const marks = Number(sections[i].marksPerQuestion) || 0;
    if (count > 0 && diff % count === 0 && marks + diff / count > 0) {
      return sections.map((section, index) =>
        index === i
          ? { ...section, marksPerQuestion: String(marks + diff / count) }
          : section
      );
    }
  }
  for (let i = sections.length - 1; i >= 0; i -= 1) {
    const count = Number(sections[i].questionCount) || 0;
    const marks = Number(sections[i].marksPerQuestion) || 0;
    if (marks > 0 && diff % marks === 0 && count + diff / marks > 0) {
      return sections.map((section, index) =>
        index === i
          ? { ...section, questionCount: String(count + diff / marks) }
          : section
      );
    }
  }
  if (diff > 0 && diff <= 30) {
    const letter = String.fromCharCode(65 + sections.length);
    return [...sections, patternSection(`Part ${letter}`, 1, diff)];
  }
  return null;
}

export const STEP_LABELS = [
  "Basic Details",
  "Sections & Question Pattern",
  "Unit Mark Distribution",
  "Difficulty / CO / Bloom",
  "Sets",
  "Blueprint Review",
  "Generate",
];

export interface UnitPatternRow {
  marks: string;
  questionCount: string;
}

export interface UnitBlueprintRow {
  targetMarks: string;
  pattern: UnitPatternRow[];
}

export function unitEffectiveMarks(row: UnitBlueprintRow | undefined): number {
  if (!row) return 0;

  const patternSum = row.pattern.reduce(
    (sum, p) =>
      sum +
      (Number(p.marks) || 0) *
        (Number(p.questionCount) || 0),
    0
  );

  return patternSum > 0
    ? patternSum
    : Number(row.targetMarks) || 0;
}

export function TotalBadge({
  value,
  target,
  suffix = "",
}: {
  value: number;
  target: number;
  suffix?: string;
}) {
  const ok = value === target;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
        ok
          ? "bg-success/10 text-success"
          : "bg-warning/10 text-warning"
      }`}
    >
      {value}
      {suffix} / {target}
      {suffix} {ok ? "✓" : ""}
    </span>
  );
}

/**
 * Live marks-total preview: selected maximum vs computed section
 * allocation. Generation is blocked while the two differ.
 */
export function MarksPreview({
  maximumMarks,
  allocationTotal,
  breakdown,
  unitTotal,
  onAutoBalance,
}: {
  maximumMarks: number;
  allocationTotal: number;
  breakdown?: string;
  unitTotal?: number | null;
  onAutoBalance?: (() => void) | null;
}) {
  const diff = maximumMarks - allocationTotal;
  const matched = maximumMarks > 0 && diff === 0;
  const unitMismatch =
    unitTotal !== null && unitTotal !== undefined && unitTotal !== maximumMarks;

  return (
    <div
      role={matched && !unitMismatch ? undefined : "alert"}
      className={`rounded-lg border-l-4 p-4 ${
        matched && !unitMismatch
          ? "border border-accent/50 border-l-accent bg-surface-muted"
          : "border border-warning/50 border-l-warning bg-warning/5"
      }`}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Marks total preview
          </p>
          <p className="mt-1 text-sm text-foreground">
            Maximum marks{" "}
            <span className="text-lg font-bold text-primary">
              {maximumMarks || "—"}
            </span>{" "}
            · Section allocation{" "}
            <span
              className={`text-lg font-bold ${matched ? "text-success" : "text-warning"}`}
            >
              {allocationTotal}
            </span>
            {unitTotal !== null && unitTotal !== undefined && (
              <>
                {" "}· Unit allocation{" "}
                <span
                  className={`text-lg font-bold ${unitMismatch ? "text-warning" : "text-success"}`}
                >
                  {unitTotal}
                </span>
              </>
            )}
          </p>
          {breakdown && (
            <p className="mt-1 break-words text-xs text-muted">{breakdown}</p>
          )}
        </div>
        <span
          className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
            matched && !unitMismatch
              ? "bg-success/10 text-success"
              : "bg-warning/15 text-warning"
          }`}
        >
          {matched && !unitMismatch
            ? `${allocationTotal} / ${maximumMarks} ✓ Balanced`
            : `${allocationTotal} / ${maximumMarks || "—"} — not balanced`}
        </span>
      </div>
      <p className="mt-2 text-xs leading-5 text-muted">
        {matched && !unitMismatch
          ? "Auto-balance check passed: the question allocation equals the selected maximum marks, so generation can proceed."
          : diff > 0
            ? `Auto-balance note: allocation is ${diff} mark${diff === 1 ? "" : "s"} short of ${maximumMarks}. Add marks/questions${onAutoBalance ? ", or use Auto-balance below" : ""}. Generation is blocked until allocation = ${maximumMarks}.`
            : diff < 0
              ? `Auto-balance note: allocation is ${Math.abs(diff)} mark${diff === -1 ? "" : "s"} over ${maximumMarks}. Reduce marks/questions${onAutoBalance ? ", or use Auto-balance below" : ""}. Generation is blocked until allocation = ${maximumMarks}.`
              : "Select a maximum-marks preset (50 / 75 / 100) or a custom value to balance the allocation."}
        {unitMismatch &&
          ` Unit distribution totals ${unitTotal}, which must also equal ${maximumMarks}.`}
      </p>
      {onAutoBalance && !matched && (
        <button
          type="button"
          onClick={onAutoBalance}
          className="mt-3 rounded-md border border-accent bg-surface px-3 py-1.5 text-xs font-semibold text-primary hover:bg-accent/10"
        >
          Auto-balance sections to {maximumMarks} marks
        </button>
      )}
    </div>
  );
}

