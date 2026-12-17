"use client";

import FormField from "@/components/FormField";
import { QuestionTypeSelector } from "@/components/QuestionTypeSelector";
import {
  AnswerRule,
  Regulation2025SixteenMarkSplit,
} from "@/lib/api";
import {
  SELECT_CLASS,
  regulation2025BloomForQuestion,
  regulation2026BloomForQuestion,
  REGULATION_2021_SECTIONS,
  REGULATION_2025_SECTIONS,
  REGULATION_2026_SECTIONS,
  PART_B_QUESTION_NUMBERS,
  QuestionPatternPreset,
  QUESTION_PATTERN_PRESETS,
  MarksPreview
} from "./helpers";
import type { CreateQuestionPaperState } from "./useCreateQuestionPaper";

export function Step2({ s }: { s: CreateQuestionPaperState }) {
  const {
    units,
    partBSplits,
    regulation2025PartBSplits,
    setRegulation2025PartBSplits,
    regulation2026PartBSplits,
    setRegulation2026PartBSplits,
    questionPatternPreset,
    sections,
    useUnitBlueprint,
    generating,
    questionTypeMap,
    subjectCategory,
    isRegulation2021Iat2,
    isRegulation2021,
    isRegulation2025,
    isRegulation2026Iat1,
    isRegulation2026,
    isLockedPreset,
    regulation2025TestNumber,
    regulation2025CoCodes,
    regulation2026TestNumber,
    regulation2026CoCodes,
    regulation2026CoMarks,
    effectiveMaximumMarks,
    unitBlueprintMarksTotal,
    marksAllocationTotal,
    sectionBreakdown,
    autoBalancedSections,
    setSlotQuestionType,
    setPartBSplit,
    applyAutoBalance,
    handleQuestionPatternChange,
    updateSection,
    addSection,
    removeSection,
    toggleAllowedUnit
  } = s;
  return (
            <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-5">
              <h2 className="text-base font-semibold text-foreground">
                Sections & Marks
              </h2>

              {!isLockedPreset && (
                <FormField
                  label="Question Pattern Preset"
                  htmlFor="questionPatternPreset"
                >
                  <select
                    id="questionPatternPreset"
                    value={questionPatternPreset}
                    onChange={(event) =>
                      handleQuestionPatternChange(
                        event.target.value as QuestionPatternPreset
                      )
                    }
                    className={SELECT_CLASS}
                  >
                    {(
                      Object.entries(QUESTION_PATTERN_PRESETS) as Array<
                        [
                          Exclude<QuestionPatternPreset, "custom">,
                          (typeof QUESTION_PATTERN_PRESETS)[Exclude<
                            QuestionPatternPreset,
                            "custom"
                          >],
                        ]
                      >
                    ).map(([value, preset]) => (
                      <option key={value} value={value}>
                        {preset.label}
                      </option>
                    ))}
                    <option value="custom">
                      Custom pattern — edit sections below
                    </option>
                  </select>
                  <span className="text-xs text-muted">
                    Choosing a preset fills the sections and maximum marks
                    together so the total balances. Editing any section
                    switches back to Custom.
                  </span>
                </FormField>
              )}

              <MarksPreview
                maximumMarks={effectiveMaximumMarks}
                allocationTotal={marksAllocationTotal}
                breakdown={sectionBreakdown}
                unitTotal={
                  !isLockedPreset && useUnitBlueprint
                    ? unitBlueprintMarksTotal
                    : null
                }
                onAutoBalance={
                  autoBalancedSections ? applyAutoBalance : null
                }
              />

              {isRegulation2021 ? (
                <>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {REGULATION_2021_SECTIONS.map(
                      (section) => (
                        <div
                          key={
                            section.sectionName
                          }
                          className="rounded-lg border border-border bg-surface-muted p-4"
                        >
                          <p className="text-sm font-semibold text-foreground">
                            {
                              section.sectionName
                            }
                          </p>

                          <p className="mt-1 text-xs text-muted">
                            {
                              section.questionCount
                            }{" "}
                            main question(s)
                            ×{" "}
                            {
                              section.marksPerQuestion
                            }{" "}
                            marks
                          </p>

                          <p className="mt-2 text-sm font-medium text-primary">
                            {Number(
                              section.questionCount
                            ) *
                              Number(
                                section.marksPerQuestion
                              )}{" "}
                            marks
                          </p>
                        </div>
                      )
                    )}
                  </div>

                  <div className="rounded-lg border border-border p-4">
                    <div className="mb-3">
                      <h3 className="text-sm font-semibold text-foreground">
                        Part B -
                        Independent A / B
                        Split
                      </h3>

                      <p className="mt-1 text-xs text-muted">
                        Each A and B option
                        is configured
                        independently.
                        Split = 7 + 6
                        marks. No Split =
                        one 13-mark
                        question.
                      </p>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[650px] border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                            <th className="px-3 py-2">
                              Question
                            </th>

                            <th className="px-3 py-2">
                              Locked Unit
                            </th>

                            <th className="px-3 py-2">
                              Option A
                            </th>

                            <th className="px-3 py-2">
                              Option B
                            </th>

                            <th className="px-3 py-2">
                              Question Type
                            </th>
                          </tr>
                        </thead>

                        <tbody>
                          {PART_B_QUESTION_NUMBERS.map(
                            (
                              questionNumber
                            ) => {
                              // IAT 1: Q11-12→U1, Q13-14→U2, Q15→U3
                              // IAT 2: Q11→U3,    Q12-13→U4, Q14-15→U5
                              const unitNumber = isRegulation2021Iat2
                                ? questionNumber <= 11
                                  ? 3
                                  : questionNumber <= 13
                                    ? 4
                                    : 5
                                : questionNumber <= 12
                                  ? 1
                                  : questionNumber <= 14
                                    ? 2
                                    : 3;

                              return (
                                <tr
                                  key={
                                    questionNumber
                                  }
                                  className="border-b border-border last:border-0"
                                >
                                  <td className="px-3 py-3 font-semibold text-foreground">
                                    Q
                                    {
                                      questionNumber
                                    }
                                  </td>

                                  <td className="px-3 py-3 text-foreground">
                                    Unit{" "}
                                    {
                                      unitNumber
                                    }
                                  </td>

                                  <td className="px-3 py-3">
                                    <div className="flex flex-wrap gap-2">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPartBSplit(
                                            questionNumber,
                                            "optionA",
                                            false
                                          )
                                        }
                                        className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                                          !partBSplits[
                                            questionNumber
                                          ]
                                            .optionA
                                            ? "border-primary bg-primary text-primary-foreground"
                                            : "border-border text-foreground hover:bg-primary/5"
                                        }`}
                                      >
                                        No
                                        Split
                                        · 13
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPartBSplit(
                                            questionNumber,
                                            "optionA",
                                            true
                                          )
                                        }
                                        className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                                          partBSplits[
                                            questionNumber
                                          ]
                                            .optionA
                                            ? "border-primary bg-primary text-primary-foreground"
                                            : "border-border text-foreground hover:bg-primary/5"
                                        }`}
                                      >
                                        Split
                                        · 7
                                        + 6
                                      </button>
                                    </div>
                                  </td>

                                  <td className="px-3 py-3">
                                    <div className="flex flex-wrap gap-2">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPartBSplit(
                                            questionNumber,
                                            "optionB",
                                            false
                                          )
                                        }
                                        className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                                          !partBSplits[
                                            questionNumber
                                          ]
                                            .optionB
                                            ? "border-primary bg-primary text-primary-foreground"
                                            : "border-border text-foreground hover:bg-primary/5"
                                        }`}
                                      >
                                        No
                                        Split
                                        · 13
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPartBSplit(
                                            questionNumber,
                                            "optionB",
                                            true
                                          )
                                        }
                                        className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                                          partBSplits[
                                            questionNumber
                                          ]
                                            .optionB
                                            ? "border-primary bg-primary text-primary-foreground"
                                            : "border-border text-foreground hover:bg-primary/5"
                                        }`}
                                      >
                                        Split
                                        · 7
                                        + 6
                                      </button>
                                    </div>
                                  </td>

                                  <td className="px-3 py-3">
                                    <QuestionTypeSelector
                                      slotLabel={`Q${questionNumber}`}
                                      value={questionTypeMap[`section:1:q:${questionNumber}`] ?? null}
                                      onChange={(v) =>
                                        setSlotQuestionType(`section:1:q:${questionNumber}`, v)
                                      }
                                      subjectCategory={subjectCategory}
                                      disabled={generating}
                                    />
                                  </td>
                                </tr>
                              );
                            }
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-surface-muted p-4">
                    <h3 className="text-sm font-semibold text-foreground">
                      Part C - Q16 Fixed
                      Pattern
                    </h3>

                    {/* IAT 1: Units 1+2  |  IAT 2: Units 4+5 */}
                    <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto_1fr] md:items-center">
                      <div className="rounded-md border border-border bg-background p-3">
                        <p className="text-xs font-semibold uppercase text-muted">
                          Option A
                        </p>

                        <div className="mt-2 flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm text-foreground">
                              Q16(a)(i) · Unit{" "}
                              {isRegulation2021Iat2 ? 4 : 1} ·{" "}
                              <strong>{isRegulation2021Iat2 ? 7 : 8} marks</strong>
                            </p>
                            <div className="mt-1.5">
                              <QuestionTypeSelector
                                slotLabel="Q16(a)(i)"
                                value={questionTypeMap["section:2:q:16:sub:0"] ?? null}
                                onChange={(v) => setSlotQuestionType("section:2:q:16:sub:0", v)}
                                subjectCategory={subjectCategory}
                                disabled={generating}
                              />
                            </div>
                          </div>
                        </div>

                        <div className="mt-3 flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm text-foreground">
                              Q16(a)(ii) · Unit{" "}
                              {isRegulation2021Iat2 ? 5 : 2} ·{" "}
                              <strong>{isRegulation2021Iat2 ? 8 : 7} marks</strong>
                            </p>
                            <div className="mt-1.5">
                              <QuestionTypeSelector
                                slotLabel="Q16(a)(ii)"
                                value={questionTypeMap["section:2:q:16:sub:1"] ?? null}
                                onChange={(v) => setSlotQuestionType("section:2:q:16:sub:1", v)}
                                subjectCategory={subjectCategory}
                                disabled={generating}
                              />
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="text-center text-xs font-bold uppercase text-primary">
                        OR
                      </div>

                      <div className="rounded-md border border-border bg-background p-3">
                        <p className="text-xs font-semibold uppercase text-muted">
                          Option B
                        </p>

                        <div className="mt-2 flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm text-foreground">
                              Q16(b)(i) · Unit{" "}
                              {isRegulation2021Iat2 ? 4 : 1} ·{" "}
                              <strong>{isRegulation2021Iat2 ? 8 : 7} marks</strong>
                            </p>
                            <div className="mt-1.5">
                              <QuestionTypeSelector
                                slotLabel="Q16(b)(i)"
                                value={questionTypeMap["section:2:q:16:sub:2"] ?? null}
                                onChange={(v) => setSlotQuestionType("section:2:q:16:sub:2", v)}
                                subjectCategory={subjectCategory}
                                disabled={generating}
                              />
                            </div>
                          </div>
                        </div>

                        <div className="mt-3 flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm text-foreground">
                              Q16(b)(ii) · Unit{" "}
                              {isRegulation2021Iat2 ? 5 : 2} ·{" "}
                              <strong>{isRegulation2021Iat2 ? 7 : 8} marks</strong>
                            </p>
                            <div className="mt-1.5">
                              <QuestionTypeSelector
                                slotLabel="Q16(b)(ii)"
                                value={questionTypeMap["section:2:q:16:sub:3"] ?? null}
                                onChange={(v) => setSlotQuestionType("section:2:q:16:sub:3", v)}
                                subjectCategory={subjectCategory}
                                disabled={generating}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              ) : isRegulation2025 ? (
                <>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {REGULATION_2025_SECTIONS.map(
                      (section) => (
                        <div
                          key={section.sectionName}
                          className="rounded-lg border border-border bg-surface-muted p-4"
                        >
                          <p className="text-sm font-semibold text-foreground">
                            {section.sectionName}
                          </p>

                          <p className="mt-1 text-xs text-muted">
                            {section.questionCount} main question(s) × {section.marksPerQuestion} marks
                          </p>

                          <p className="mt-2 text-sm font-medium text-primary">
                            {Number(section.questionCount) *
                              Number(section.marksPerQuestion)}{" "}
                            marks
                          </p>
                        </div>
                      )
                    )}
                  </div>

                  <div className="rounded-lg border border-border p-4">
                    <div className="mb-3">
                      <h3 className="text-sm font-semibold text-foreground">
                        Part B - A / B 16-Mark Structure
                      </h3>

                      <p className="mt-1 text-xs text-muted">
                        Q11 to Q15 each contain option A and option B. Configure each option independently.
                      </p>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[760px] border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                            <th className="px-3 py-2">Question</th>
                            <th className="px-3 py-2">Locked CO</th>
                            <th className="px-3 py-2">Option A</th>
                            <th className="px-3 py-2">Option B</th>
                            <th className="px-3 py-2">Bloom</th>
                            <th className="px-3 py-2">Question Type</th>
                          </tr>
                        </thead>

                        <tbody>
                          {PART_B_QUESTION_NUMBERS.map(
                            (questionNumber) => {
                              const coCode =
                                questionNumber <= 12
                                  ? regulation2025CoCodes[0]
                                  : questionNumber <= 14
                                    ? regulation2025CoCodes[1]
                                    : regulation2025CoCodes[2];

                              const bloom =
                                regulation2025BloomForQuestion(
                                  questionNumber
                                );

                              return (
                                <tr
                                  key={questionNumber}
                                  className="border-b border-border last:border-0"
                                >
                                  <td className="px-3 py-3 font-semibold text-foreground">
                                    Q{questionNumber}
                                  </td>

                                  <td className="px-3 py-3 text-foreground">
                                    {coCode}
                                  </td>

                                  <td className="px-3 py-3">
                                    <select
                                      value={
                                        regulation2025PartBSplits[
                                          questionNumber
                                        ].optionA
                                      }
                                      onChange={(event) =>
                                        setRegulation2025PartBSplits(
                                          (prev) => ({
                                            ...prev,
                                            [questionNumber]: {
                                              ...prev[questionNumber],
                                              optionA:
                                                event.target
                                                  .value as Regulation2025SixteenMarkSplit,
                                            },
                                          })
                                        )
                                      }
                                      className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                                    >
                                      <option value="16">
                                        16 marks
                                      </option>
                                      <option value="8+8">
                                        8 + 8
                                      </option>
                                      <option value="10+6">
                                        10 + 6
                                      </option>
                                    </select>
                                  </td>

                                  <td className="px-3 py-3">
                                    <select
                                      value={
                                        regulation2025PartBSplits[
                                          questionNumber
                                        ].optionB
                                      }
                                      onChange={(event) =>
                                        setRegulation2025PartBSplits(
                                          (prev) => ({
                                            ...prev,
                                            [questionNumber]: {
                                              ...prev[questionNumber],
                                              optionB:
                                                event.target
                                                  .value as Regulation2025SixteenMarkSplit,
                                            },
                                          })
                                        )
                                      }
                                      className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                                    >
                                      <option value="16">
                                        16 marks
                                      </option>
                                      <option value="8+8">
                                        8 + 8
                                      </option>
                                      <option value="10+6">
                                        10 + 6
                                      </option>
                                    </select>
                                  </td>

                                  <td className="px-3 py-3 font-medium text-foreground">
                                    {bloom}
                                  </td>

                                  <td className="px-3 py-3">
                                    <QuestionTypeSelector
                                      slotLabel={`Q${questionNumber}`}
                                      value={questionTypeMap[`section:1:q:${questionNumber}`] ?? null}
                                      onChange={(v) =>
                                        setSlotQuestionType(`section:1:q:${questionNumber}`, v)
                                      }
                                      subjectCategory={subjectCategory}
                                      disabled={generating}
                                    />
                                  </td>
                                </tr>
                              );
                            }
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-4 text-xs text-muted">
                    <p className="font-semibold text-foreground">
                      Locked CO Distribution - IAT {regulation2025TestNumber}
                    </p>
                    <p className="mt-1">
                      {regulation2025CoCodes[0]} → Q1-Q3, Q11-Q12 ·{" "}
                      {regulation2025CoCodes[1]} → Q4-Q6, Q13-Q14 ·{" "}
                      {regulation2025CoCodes[2]} → Q7-Q10, Q15
                    </p>
                  </div>
                </>
              ) : isRegulation2026 ? (
                <>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {REGULATION_2026_SECTIONS.map(
                      (section) => (
                        <div
                          key={section.sectionName}
                          className="rounded-lg border border-border bg-surface-muted p-4"
                        >
                          <p className="text-sm font-semibold text-foreground">
                            {section.sectionName}
                          </p>

                          <p className="mt-1 text-xs text-muted">
                            {section.questionCount} main question(s) × {section.marksPerQuestion} marks
                          </p>

                          <p className="mt-2 text-sm font-medium text-primary">
                            {Number(section.questionCount) *
                              Number(section.marksPerQuestion)}{" "}
                            marks
                          </p>
                        </div>
                      )
                    )}
                  </div>

                  <div className="rounded-lg border border-border p-4">
                    <div className="mb-3">
                      <h3 className="text-sm font-semibold text-foreground">
                        Part B - A / B 16-Mark Structure
                      </h3>

                      <p className="mt-1 text-xs text-muted">
                        Q11 to Q15 each contain option A and option B. Configure each option independently.
                      </p>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[760px] border-collapse text-sm">
                        <thead>
                          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                            <th className="px-3 py-2">Question</th>
                            <th className="px-3 py-2">Locked CO</th>
                            <th className="px-3 py-2">Option A</th>
                            <th className="px-3 py-2">Option B</th>
                            <th className="px-3 py-2">Bloom</th>
                            <th className="px-3 py-2">Question Type</th>
                          </tr>
                        </thead>

                        <tbody>
                          {PART_B_QUESTION_NUMBERS.map(
                            (questionNumber) => {
                              const coCode =
                                isRegulation2026Iat1
                                  ? questionNumber <= 12
                                    ? regulation2026CoCodes[0]
                                    : questionNumber <= 14
                                      ? regulation2026CoCodes[1]
                                      : regulation2026CoCodes[2]
                                  : questionNumber === 11
                                    ? regulation2026CoCodes[0]
                                    : questionNumber <= 13
                                      ? regulation2026CoCodes[1]
                                      : regulation2026CoCodes[2];

                              const bloom =
                                regulation2026BloomForQuestion(
                                  questionNumber
                                );

                              return (
                                <tr
                                  key={questionNumber}
                                  className="border-b border-border last:border-0"
                                >
                                  <td className="px-3 py-3 font-semibold text-foreground">
                                    Q{questionNumber}
                                  </td>

                                  <td className="px-3 py-3 text-foreground">
                                    {coCode}
                                  </td>

                                  <td className="px-3 py-3">
                                    <select
                                      value={
                                        regulation2026PartBSplits[
                                          questionNumber
                                        ].optionA
                                      }
                                      onChange={(event) =>
                                        setRegulation2026PartBSplits(
                                          (prev) => ({
                                            ...prev,
                                            [questionNumber]: {
                                              ...prev[questionNumber],
                                              optionA:
                                                event.target
                                                  .value as Regulation2025SixteenMarkSplit,
                                            },
                                          })
                                        )
                                      }
                                      className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                                    >
                                      <option value="16">16 marks</option>
                                      <option value="8+8">8 + 8</option>
                                      <option value="10+6">10 + 6</option>
                                    </select>
                                  </td>

                                  <td className="px-3 py-3">
                                    <select
                                      value={
                                        regulation2026PartBSplits[
                                          questionNumber
                                        ].optionB
                                      }
                                      onChange={(event) =>
                                        setRegulation2026PartBSplits(
                                          (prev) => ({
                                            ...prev,
                                            [questionNumber]: {
                                              ...prev[questionNumber],
                                              optionB:
                                                event.target
                                                  .value as Regulation2025SixteenMarkSplit,
                                            },
                                          })
                                        )
                                      }
                                      className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                                    >
                                      <option value="16">16 marks</option>
                                      <option value="8+8">8 + 8</option>
                                      <option value="10+6">10 + 6</option>
                                    </select>
                                  </td>

                                  <td className="px-3 py-3 text-foreground">
                                    {bloom}
                                  </td>

                                  <td className="px-3 py-3">
                                    <QuestionTypeSelector
                                      slotLabel={`Q${questionNumber}`}
                                      value={questionTypeMap[`section:1:q:${questionNumber}`] ?? null}
                                      onChange={(v) =>
                                        setSlotQuestionType(`section:1:q:${questionNumber}`, v)
                                      }
                                      subjectCategory={subjectCategory}
                                      disabled={generating}
                                    />
                                  </td>
                                </tr>
                              );
                            }
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-4 text-xs text-muted">
                    <p className="font-semibold text-foreground">
                      Locked 2026 IAT {regulation2026TestNumber} Pattern
                    </p>

                    <p className="mt-1">
                      Part A uses L1. Part B covers L2, L3 and L4.
                      CO attainment marks: {regulation2026CoCodes[0]} = {regulation2026CoMarks[0]},
                      {" "}{regulation2026CoCodes[1]} = {regulation2026CoMarks[1]},
                      {" "}{regulation2026CoCodes[2]} = {regulation2026CoMarks[2]}.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  {sections.map(
                    (
                      section,
                      index
                    ) => {
                      const sectionMarks =
                        (Number(
                          section.questionCount
                        ) || 0) *
                        (Number(
                          section.marksPerQuestion
                        ) || 0);

                      return (
                        <div
                          key={
                            index
                          }
                          className="flex flex-col gap-3 rounded-lg border border-border bg-surface-muted p-4"
                        >
                          <div className="flex items-center justify-between">
                            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                                {index +
                                  1}
                              </span>

                              Section{" "}
                              {index +
                                1}

                              {sectionMarks >
                                0 && (
                                <span className="rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium text-muted">
                                  {
                                    sectionMarks
                                  }{" "}
                                  marks
                                </span>
                              )}
                            </h3>

                            {sections.length >
                              1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  removeSection(
                                    index
                                  )
                                }
                                className="text-xs font-medium text-danger hover:underline"
                              >
                                Remove
                              </button>
                            )}
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <FormField
                              label="Section Name"
                              htmlFor={`sectionName-${index}`}
                            >
                              <input
                                id={`sectionName-${index}`}
                                value={
                                  section.sectionName
                                }
                                onChange={(
                                  event
                                ) =>
                                  updateSection(
                                    index,
                                    {
                                      sectionName:
                                        event
                                          .target
                                          .value,
                                    }
                                  )
                                }
                                placeholder="Part A"
                                className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                              />
                            </FormField>

                            <FormField
                              label="Answer Rule"
                              htmlFor={`answerRule-${index}`}
                            >
                              <select
                                id={`answerRule-${index}`}
                                value={
                                  section.answerRule
                                }
                                onChange={(
                                  event
                                ) =>
                                  updateSection(
                                    index,
                                    {
                                      answerRule:
                                        event
                                          .target
                                          .value as AnswerRule,
                                    }
                                  )
                                }
                                className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                              >
                                <option value="answer_all">
                                  Answer
                                  All
                                </option>

                                <option value="answer_any">
                                  Answer
                                  Any
                                </option>
                              </select>
                            </FormField>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                            <FormField
                              label="Question Count"
                              htmlFor={`questionCount-${index}`}
                            >
                              <input
                                id={`questionCount-${index}`}
                                type="number"
                                min={1}
                                value={
                                  section.questionCount
                                }
                                onChange={(
                                  event
                                ) =>
                                  updateSection(
                                    index,
                                    {
                                      questionCount:
                                        event
                                          .target
                                          .value,
                                    }
                                  )
                                }
                                className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                              />
                            </FormField>

                            <FormField
                              label="Marks Each"
                              htmlFor={`marksPerQuestion-${index}`}
                            >
                              <input
                                id={`marksPerQuestion-${index}`}
                                type="number"
                                min={1}
                                value={
                                  section.marksPerQuestion
                                }
                                onChange={(
                                  event
                                ) =>
                                  updateSection(
                                    index,
                                    {
                                      marksPerQuestion:
                                        event
                                          .target
                                          .value,
                                    }
                                  )
                                }
                                className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                              />
                            </FormField>

                            {section.answerRule ===
                              "answer_any" && (
                              <FormField
                                label="Answer Any Count"
                                htmlFor={`answerAnyCount-${index}`}
                              >
                                <input
                                  id={`answerAnyCount-${index}`}
                                  type="number"
                                  min={1}
                                  value={
                                    section.answerAnyCount
                                  }
                                  onChange={(
                                    event
                                  ) =>
                                    updateSection(
                                      index,
                                      {
                                        answerAnyCount:
                                          event
                                            .target
                                            .value,
                                      }
                                    )
                                  }
                                  className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                                />
                              </FormField>
                            )}

                            <label className="flex items-center gap-2 self-end pb-2 text-sm text-foreground">
                              <input
                                type="checkbox"
                                checked={
                                  section.internalChoice
                                }
                                onChange={(
                                  event
                                ) =>
                                  updateSection(
                                    index,
                                    {
                                      internalChoice:
                                        event
                                          .target
                                          .checked,
                                    }
                                  )
                                }
                              />

                              Internal
                              choice
                            </label>
                          </div>

                          {units.length >
                            0 && (
                            <div>
                              <span className="text-xs font-medium uppercase text-muted">
                                Restrict
                                to units
                                (optional)
                              </span>

                              <div className="mt-2 flex flex-wrap gap-2">
                                {units.map(
                                  (
                                    unit
                                  ) => (
                                    <label
                                      key={
                                        unit.id
                                      }
                                      className="flex items-center gap-1 rounded-full border border-border px-2 py-1 text-xs text-foreground"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={section.allowedUnitIds.includes(
                                          unit.id
                                        )}
                                        onChange={() =>
                                          toggleAllowedUnit(
                                            index,
                                            unit.id
                                          )
                                        }
                                      />

                                      Unit{" "}
                                      {
                                        unit.unit_number
                                      }
                                    </label>
                                  )
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    }
                  )}

                  <button
                    type="button"
                    onClick={
                      addSection
                    }
                    className="self-start rounded-md border border-primary px-3 py-1.5 text-sm text-primary hover:bg-primary/5"
                  >
                    Add Section
                  </button>
                </>
              )}
            </div>
  );
}
