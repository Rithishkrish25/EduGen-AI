"use client";

import FormField from "@/components/FormField";
import {
} from "@/lib/api";
import {
  unitEffectiveMarks,
  TotalBadge
} from "./helpers";
import type { CreateQuestionPaperState } from "./useCreateQuestionPaper";

export function Step3({ s }: { s: CreateQuestionPaperState }) {
  const {
    units,
    useUnitBlueprint,
    setUseUnitBlueprint,
    isRegulation2021Iat2,
    isRegulation2021,
    regulation2021TestNumber,
    isRegulation2025,
    isRegulation2026Iat1,
    isRegulation2026,
    regulation2025CoCodes,
    regulation2026CoCodes,
    regulation2026CoMarks,
    effectiveMaximumMarks,
    unitBlueprintMarksTotal,
    getUnitRow,
    setUnitTargetMarks,
    addUnitPattern,
    updateUnitPattern,
    removeUnitPattern
  } = s;
  return (
            <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-5">
              <h2 className="text-base font-semibold text-foreground">
                Unit Mark Distribution
              </h2>

              {isRegulation2021 ? (
                <>
                  <p className="text-sm text-muted">
                    Regulation 2021 - IAT {regulation2021TestNumber} uses a
                    fixed unit mapping. It cannot be changed from the generic
                    Unit Mark Distribution controls.
                  </p>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                    <div className="rounded-lg border border-border bg-surface-muted p-4">
                      <h3 className="text-sm font-semibold text-foreground">
                        Part A · 20 marks
                      </h3>

                      <div className="mt-3 space-y-2 text-sm text-foreground">
                        <p>
                          {isRegulation2021Iat2
                            ? "Q1-Q4 → Unit 3 · 2 marks each"
                            : "Q1-Q3 → Unit 1 · 2 marks each"}
                        </p>

                        <p>
                          {isRegulation2021Iat2
                            ? "Q5-Q7 → Unit 4 · 2 marks each"
                            : "Q4-Q6 → Unit 2 · 2 marks each"}
                        </p>

                        <p>
                          {isRegulation2021Iat2
                            ? "Q8-Q10 → Unit 5 · 2 marks each"
                            : "Q7-Q10 → Unit 3 · 2 marks each"}
                        </p>
                      </div>
                    </div>

                    <div className="rounded-lg border border-border bg-surface-muted p-4">
                      <h3 className="text-sm font-semibold text-foreground">
                        Part B · 65 marks
                      </h3>

                      <div className="mt-3 space-y-2 text-sm text-foreground">
                        <p>
                          {isRegulation2021Iat2
                            ? "Q11 → Unit 3 · 13 marks"
                            : "Q11-Q12 → Unit 1 · 13 marks each"}
                        </p>

                        <p>
                          {isRegulation2021Iat2
                            ? "Q12-Q13 → Unit 4 · 13 marks each"
                            : "Q13-Q14 → Unit 2 · 13 marks each"}
                        </p>

                        <p>
                          {isRegulation2021Iat2
                            ? "Q14-Q15 → Unit 5 · 13 marks each"
                            : "Q15 → Unit 3 · 13 marks"}
                        </p>

                        <p className="text-xs text-muted">
                          Each A/B option
                          remains in the
                          same locked unit.
                        </p>
                      </div>
                    </div>

                    <div className="rounded-lg border border-border bg-surface-muted p-4">
                      <h3 className="text-sm font-semibold text-foreground">
                        Part C · 15 marks
                      </h3>

                      <div className="mt-3 space-y-2 text-sm text-foreground">
                        <p>
                          {isRegulation2021Iat2
                            ? "16(a): Unit 4 = 7, Unit 5 = 8"
                            : "16(a): Unit 1 = 8, Unit 2 = 7"}
                        </p>

                        <p>
                          {isRegulation2021Iat2
                            ? "16(b): Unit 4 = 8, Unit 5 = 7"
                            : "16(b): Unit 1 = 7, Unit 2 = 8"}
                        </p>

                        <p className="text-xs font-medium text-primary">
                          A OR B
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                    <p className="text-sm font-medium text-foreground">
                      Locked preset total:
                      100 marks
                    </p>

                    <p className="mt-1 text-xs text-muted">
                      Unit selection and
                      question numbering
                      are controlled by the
                      backend preset.
                    </p>
                  </div>
                </>
              ) : isRegulation2025 ? (
                <>
                  <p className="text-sm text-muted">
                    Regulation 2025 normal-course IAT is CO-driven. The college guideline does not
                    define a Unit mark distribution for this pattern, so EduGen AI does not invent
                    one. Question generation is guided by the configured Course Outcomes.
                  </p>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                    <div className="rounded-lg border border-border bg-surface-muted p-4">
                      <h3 className="text-sm font-semibold text-foreground">
                        {regulation2025CoCodes[0]}
                      </h3>
                      <p className="mt-2 text-xs text-muted">
                        Part A: Q1-Q3 · Part B: Q11-Q12
                      </p>
                    </div>

                    <div className="rounded-lg border border-border bg-surface-muted p-4">
                      <h3 className="text-sm font-semibold text-foreground">
                        {regulation2025CoCodes[1]}
                      </h3>
                      <p className="mt-2 text-xs text-muted">
                        Part A: Q4-Q6 · Part B: Q13-Q14
                      </p>
                    </div>

                    <div className="rounded-lg border border-border bg-surface-muted p-4">
                      <h3 className="text-sm font-semibold text-foreground">
                        {regulation2025CoCodes[2]}
                      </h3>
                      <p className="mt-2 text-xs text-muted">
                        Part A: Q7-Q10 · Part B: Q15
                      </p>
                    </div>
                  </div>
                </>
              ) : isRegulation2026 ? (
                <>
                  <p className="text-sm text-muted">
                    Regulation 2026 is CO-driven in the supplied college guideline.
                    EduGen AI keeps the CO and Bloom pattern locked instead of inventing a Unit distribution.
                  </p>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                    {regulation2026CoCodes.map(
                      (coCode, index) => (
                        <div
                          key={coCode}
                          className="rounded-lg border border-border bg-surface-muted p-4"
                        >
                          <h3 className="text-sm font-semibold text-foreground">
                            {coCode}
                          </h3>

                          <p className="mt-2 text-xs text-muted">
                            Target attainment marks: {regulation2026CoMarks[index]}
                          </p>
                        </div>
                      )
                    )}
                  </div>

                  <div className="rounded-lg border border-border p-4 text-xs text-muted">
                    <p className="font-semibold text-foreground">
                      Question Distribution
                    </p>

                    <p className="mt-1">
                      {isRegulation2026Iat1
                        ? "IAT I: CO1 → Q1-Q4, Q11-Q12; CO2 → Q5-Q8, Q13-Q14; CO3 → Q9-Q10, Q15."
                        : "IAT II: CO3 → Q1-Q2, Q11; CO4 → Q3-Q6, Q12-Q13; CO5 → Q7-Q10, Q14-Q15."}
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm text-muted">
                    Give each unit an exact
                    target or an exact
                    question pattern. Units
                    left blank are covered
                    evenly from the
                    remaining marks.
                  </p>

                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input
                      type="checkbox"
                      checked={
                        useUnitBlueprint
                      }
                      onChange={(event) =>
                        setUseUnitBlueprint(
                          event.target
                            .checked
                        )
                      }
                    />

                    Define unit-wise mark
                    distribution
                  </label>

                  {useUnitBlueprint && (
                    <>
                      {units.length ===
                      0 ? (
                        <p className="text-sm text-muted">
                          This subject has
                          no units defined
                          yet.
                        </p>
                      ) : (
                        <div className="flex flex-col gap-3">
                          {units.map(
                            (
                              unit
                            ) => {
                              const row =
                                getUnitRow(
                                  unit.id
                                );

                              const effectiveMarks =
                                unitEffectiveMarks(
                                  row
                                );

                              return (
                                <div
                                  key={
                                    unit.id
                                  }
                                  className="flex flex-col gap-3 rounded-lg border border-border bg-surface-muted p-4"
                                >
                                  <div className="flex items-center justify-between">
                                    <h3 className="text-sm font-semibold text-foreground">
                                      Unit{" "}
                                      {
                                        unit.unit_number
                                      }
                                      :{" "}
                                      {
                                        unit.unit_title
                                      }
                                    </h3>

                                    {effectiveMarks >
                                      0 && (
                                      <span className="rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium text-muted">
                                        {
                                          effectiveMarks
                                        }{" "}
                                        marks
                                      </span>
                                    )}
                                  </div>

                                  {row.pattern
                                    .length ===
                                    0 && (
                                    <FormField
                                      label="Target Marks"
                                      htmlFor={`target-${unit.id}`}
                                    >
                                      <input
                                        id={`target-${unit.id}`}
                                        type="number"
                                        min={
                                          0
                                        }
                                        value={
                                          row.targetMarks
                                        }
                                        onChange={(
                                          event
                                        ) =>
                                          setUnitTargetMarks(
                                            unit.id,
                                            event
                                              .target
                                              .value
                                          )
                                        }
                                        className="w-40 rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                                      />
                                    </FormField>
                                  )}

                                  <div className="flex flex-col gap-2">
                                    <span className="text-xs font-medium uppercase text-muted">
                                      Exact
                                      question
                                      pattern
                                    </span>

                                    {row.pattern.map(
                                      (
                                        pattern,
                                        patternIndex
                                      ) => (
                                        <div
                                          key={
                                            patternIndex
                                          }
                                          className="flex items-center gap-2"
                                        >
                                          <input
                                            type="number"
                                            min={
                                              1
                                            }
                                            placeholder="Marks"
                                            value={
                                              pattern.marks
                                            }
                                            onChange={(
                                              event
                                            ) =>
                                              updateUnitPattern(
                                                unit.id,
                                                patternIndex,
                                                {
                                                  marks:
                                                    event
                                                      .target
                                                      .value,
                                                }
                                              )
                                            }
                                            className="w-24 rounded-md border border-border px-2 py-1.5 text-sm outline-none focus:border-primary"
                                          />

                                          <span className="text-xs text-muted">
                                            mark
                                            question(s)
                                            x
                                          </span>

                                          <input
                                            type="number"
                                            min={
                                              1
                                            }
                                            placeholder="Count"
                                            value={
                                              pattern.questionCount
                                            }
                                            onChange={(
                                              event
                                            ) =>
                                              updateUnitPattern(
                                                unit.id,
                                                patternIndex,
                                                {
                                                  questionCount:
                                                    event
                                                      .target
                                                      .value,
                                                }
                                              )
                                            }
                                            className="w-20 rounded-md border border-border px-2 py-1.5 text-sm outline-none focus:border-primary"
                                          />

                                          <button
                                            type="button"
                                            onClick={() =>
                                              removeUnitPattern(
                                                unit.id,
                                                patternIndex
                                              )
                                            }
                                            className="text-xs font-medium text-danger hover:underline"
                                          >
                                            Remove
                                          </button>
                                        </div>
                                      )
                                    )}

                                    <button
                                      type="button"
                                      onClick={() =>
                                        addUnitPattern(
                                          unit.id
                                        )
                                      }
                                      className="self-start text-xs font-medium text-primary hover:underline"
                                    >
                                      + Add mark
                                      type
                                    </button>
                                  </div>
                                </div>
                              );
                            }
                          )}
                        </div>
                      )}

                      <div className="flex items-center gap-2 text-xs text-muted">
                        Unit distribution
                        total:

                        <TotalBadge
                          value={
                            unitBlueprintMarksTotal
                          }
                          target={
                            effectiveMaximumMarks
                          }
                          suffix=" marks"
                        />
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
  );
}
