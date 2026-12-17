"use client";

import StatCard from "@/components/StatCard";
import {
} from "@/lib/api";
import {
  BLOOM_LEVELS,
  CO_PRESET_OPTIONS,
  unitSourceLabel,
  unitEffectiveMarks,
  MarksPreview
} from "./helpers";
import type { CreateQuestionPaperState } from "./useCreateQuestionPaper";

export function Step6({ s }: { s: CreateQuestionPaperState }) {
  const {
    units,
    courseOutcomes,
    examTitle,
    examType,
    departmentName,
    departmentCode,
    facultyDisplayName,
    durationMinutes,
    sourceMode,
    unitSourceSelection,
    useUnitBlueprint,
    unitBlueprintRows,
    difficultyEasy,
    difficultyMedium,
    difficultyHard,
    useBloomDistribution,
    bloomDistribution,
    useCourseOutcomeDistribution,
    courseOutcomeDistribution,
    coPreset,
    numberOfSets,
    blueprintErrors,
    isRegulation2021Iat2,
    isRegulation2021,
    regulation2021TestNumber,
    isRegulation2025,
    isRegulation2026,
    visibleUnits,
    isLockedPreset,
    supportsUnitWiseSource,
    regulation2025TestNumber,
    regulation2025CoCodes,
    regulation2026TestNumber,
    regulation2026CoCodes,
    regulation2026CoMarks,
    activeSections,
    effectiveMaximumMarks,
    unitBlueprintMarksTotal,
    unitsCoveredCount,
    fixedCoCodes,
    selectedCOs,
    selectedCourseOutcomeIds,
    coCoveredCount,
    coCoverageTarget,
    marksAllocationTotal,
    sectionBreakdown,
    autoBalancedSections,
    applyAutoBalance
  } = s;
  return (
            <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-5">
              <h2 className="text-base font-semibold text-foreground">
                Blueprint Review
              </h2>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <StatCard
                  label="Total Marks"
                  value={
                    effectiveMaximumMarks
                  }
                />

                <StatCard
                  label="Configured Marks"
                  value={marksAllocationTotal}
                  accent="accent"
                />

                <StatCard
                  label="Remaining Marks"
                  value={
                    effectiveMaximumMarks - marksAllocationTotal
                  }
                />

                <StatCard
                  label="Units Covered"
                  value={`${unitsCoveredCount} / ${units.length}`}
                />

                <StatCard
                  label="COs Covered"
                  value={`${coCoveredCount} / ${coCoverageTarget}`}
                />

                <StatCard
                  label="Difficulty"
                  value={`${difficultyEasy}/${difficultyMedium}/${difficultyHard}`}
                />
              </div>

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

              {blueprintErrors.length >
                0 && (
                <div className="flex flex-col gap-1 rounded-md border border-danger/20 bg-danger/5 p-3">
                  <span className="text-xs font-semibold uppercase text-danger">
                    Blueprint issues
                  </span>

                  <ul className="list-disc pl-5 text-sm text-danger">
                    {blueprintErrors.map(
                      (
                        error,
                        index
                      ) => (
                        <li
                          key={
                            index
                          }
                        >
                          {
                            error
                          }
                        </li>
                      )
                    )}
                  </ul>
                </div>
              )}

              <dl className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Question Paper Preset
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {isRegulation2021
                      ? `Regulation 2021 - Internal Assessment Test ${regulation2021TestNumber}`
                      : isRegulation2025
                        ? `Regulation 2025 - Internal Assessment Test ${regulation2025TestNumber}`
                        : isRegulation2026
                          ? `Regulation 2026 - Internal Assessment Test ${regulation2026TestNumber}`
                          : "Custom / Generic"}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Question Source
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {supportsUnitWiseSource
                      ? visibleUnits
                          .slice()
                          .sort(
                            (a, b) =>
                              Number(
                                a.unit_number
                              ) -
                              Number(
                                b.unit_number
                              )
                          )
                          .map(
                            (unit) => {
                              const source =
                                unitSourceSelection[
                                  unit.id
                                ] ?? "staff_notes";

                              const label =
                                unitSourceLabel(
                                  source
                                );

                              return `Unit ${unit.unit_number}: ${label}`;
                            }
                          )
                          .join(", ") ||
                        "No Unit source selected"
                      : sourceMode ===
                          "syllabus"
                        ? "Approved Syllabus"
                        : "Approved Notes"}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Department
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {departmentCode
                      ? `${departmentCode} — ${departmentName}`
                      : departmentName || "Not specified"}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    CO Preset / Selected COs
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {CO_PRESET_OPTIONS.find(
                      (option) => option.value === coPreset
                    )?.label ?? coPreset}
                    {" · Fixed: "}
                    {fixedCoCodes.join(", ")}
                    {" · Selected: "}
                    {selectedCOs.join(", ") || "None"}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Exam Title
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {
                      examTitle
                    }
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Exam Type
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {
                      examType
                    }
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Faculty Name / Designation
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {facultyDisplayName || "Not specified"}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Duration
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {
                      durationMinutes
                    }{" "}
                    minutes
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Maximum Marks
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {
                      effectiveMaximumMarks
                    }
                  </dd>
                </div>

                <div className="sm:col-span-2">
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Sections
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {activeSections
                      .map(
                        (
                          section
                        ) =>
                          `${section.sectionName} (${section.questionCount}x${section.marksPerQuestion})`
                      )
                      .join(
                        ", "
                      )}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Difficulty
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    Easy{" "}
                    {
                      difficultyEasy
                    }
                    % / Medium{" "}
                    {
                      difficultyMedium
                    }
                    % / Hard{" "}
                    {
                      difficultyHard
                    }
                    %
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Unit Mark Distribution
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {isRegulation2021
                      ? isRegulation2021Iat2
                        ? "Locked by Regulation 2021 IAT II preset: Q1-Q4 U3, Q5-Q7 U4, Q8-Q10 U5, Q11 U3, Q12-Q13 U4, Q14-Q15 U5, Q16 U4/U5"
                        : "Locked by Regulation 2021 preset: Q1-Q3 U1, Q4-Q6 U2, Q7-Q10 U3, Q11-Q12 U1, Q13-Q14 U2, Q15 U3, Q16 U1/U2"
                      : isRegulation2025
                        ? "Not prescribed by the Regulation 2025 normal-course guideline; CO-driven generation is used."
                        : isRegulation2026
                          ? "Not prescribed by the Regulation 2026 guideline; CO-driven generation is used."
                          : useUnitBlueprint
                        ? Object.entries(
                            unitBlueprintRows
                          )
                            .filter(
                              ([
                                ,
                                row,
                              ]) =>
                                unitEffectiveMarks(
                                  row
                                ) >
                                0
                            )
                            .map(
                              ([
                                unitId,
                                row,
                              ]) => {
                                const unit =
                                  units.find(
                                    (
                                      item
                                    ) =>
                                      item.id ===
                                      unitId
                                  );

                                return `Unit ${
                                  unit?.unit_number ??
                                  "?"
                                }: ${unitEffectiveMarks(
                                  row
                                )} marks`;
                              }
                            )
                            .join(
                              ", "
                            ) ||
                          "Not specified"
                        : "Even across all units"}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Bloom Distribution
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {isRegulation2021
                      ? isRegulation2021Iat2
                        ? "Locked: Part A = L1/L2; Part B = L2/L3; Part C = L3. L4/L5/L6 are not used."
                        : "Locked: Part A = L1/L2; Part B = L2/L3 with Q15 (Unit 3 / CO3) fixed to L3; Part C = L3. L4/L5/L6 are not used."
                      : isRegulation2025
                        ? "Locked: Part A = L1/L2; Part B = L2/L3 with Q15 (CO3) fixed to L3. L4/L5/L6 are not used."
                        : isRegulation2026
                          ? "Locked: Part A = L1; Part B = L2/L3/L4 with L3 as the majority. A/B alternatives share the same Bloom level."
                          : useBloomDistribution
                      ? BLOOM_LEVELS.map(
                          (
                            level
                          ) =>
                            `${level}: ${
                              bloomDistribution[
                                level
                              ] ??
                              0
                            }%`
                        ).join(
                          ", "
                        )
                      : "Default (Understand-level)"}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Course Outcomes
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {isRegulation2021
                      ? isRegulation2021Iat2
                        ? "CO3, CO4, CO5 (Locked: Unit 3 → CO3, Unit 4 → CO4, Unit 5 → CO5)"
                        : "CO1, CO2, CO3 (Locked: Unit 1 → CO1, Unit 2 → CO2, Unit 3 → CO3)"
                      : isRegulation2025
                        ? `${regulation2025CoCodes.join(", ")} (Locked by Regulation 2025 IAT ${regulation2025TestNumber})`
                        : isRegulation2026
                          ? `${regulation2026CoCodes.join(", ")} (Locked marks: ${regulation2026CoMarks.join("/")})`
                          : useCourseOutcomeDistribution
                        ? Object.entries(
                            courseOutcomeDistribution
                          )
                            .filter(
                              ([
                                ,
                                value,
                              ]) =>
                                Number(
                                  value
                                ) >
                                0
                            )
                            .map(
                              ([
                                coId,
                                value,
                              ]) => {
                                const co =
                                  courseOutcomes.find(
                                    (
                                      item
                                    ) =>
                                      item.id ===
                                      coId
                                  );

                                return `${
                                  co?.co_code ??
                                  "?"
                                }: ${value}%`;
                              }
                            )
                            .join(
                              ", "
                            ) ||
                          "Not specified"
                        : selectedCourseOutcomeIds.length >
                            0
                          ? selectedCourseOutcomeIds
                              .map(
                                (
                                  id
                                ) =>
                                  courseOutcomes.find(
                                    (
                                      item
                                    ) =>
                                      item.id ===
                                      id
                                  )
                                    ?.co_code ??
                                  "?"
                              )
                              .join(
                                ", "
                              ) +
                            " (round robin)"
                          : "Not specified"}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                    Number of Sets
                  </dt>

                  <dd className="mt-1 font-medium text-foreground">
                    {
                      numberOfSets
                    }
                  </dd>
                </div>
              </dl>
            </div>
  );
}
