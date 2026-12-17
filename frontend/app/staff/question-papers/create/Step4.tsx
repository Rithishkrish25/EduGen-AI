"use client";

import FormField from "@/components/FormField";
import {
  BLOOM_LEVEL_LABELS,
} from "@/lib/api";
import {
  BLOOM_LEVELS,
  SELECT_CLASS,
  ALL_CO_CODES,
  CoPreset,
  CO_PRESET_OPTIONS,
  DifficultyPreset,
  DIFFICULTY_PRESETS,
  BloomPreset,
  BLOOM_PRESETS,
  TotalBadge
} from "./helpers";
import type { CreateQuestionPaperState } from "./useCreateQuestionPaper";

export function Step4({ s }: { s: CreateQuestionPaperState }) {
  const {
    courseOutcomes,
    internalTestNumber,
    difficultyPreset,
    setDifficultyPreset,
    difficultyEasy,
    setDifficultyEasy,
    difficultyMedium,
    setDifficultyMedium,
    difficultyHard,
    setDifficultyHard,
    bloomPreset,
    setBloomPreset,
    useBloomDistribution,
    bloomDistribution,
    setBloomDistribution,
    useCourseOutcomeDistribution,
    setUseCourseOutcomeDistribution,
    courseOutcomeDistribution,
    setCourseOutcomeDistribution,
    coPreset,
    setCoPreset,
    customSelectedCOs,
    isRegulation2021Iat2,
    isRegulation2021,
    isRegulation2025,
    isRegulation2026,
    isLockedPreset,
    regulation2025TestNumber,
    regulation2025CoCodes,
    regulation2026TestNumber,
    regulation2026CoCodes,
    regulation2026CoMarks,
    difficultyTotal,
    bloomTotal,
    courseOutcomeDistributionTotal,
    fixedCoCodes,
    selectedCOs,
    selectedCourseOutcomeIds,
    regulationValue,
    handleDifficultyPresetChange,
    handleBloomPresetChange,
    toggleCustomCO,
    toggleCourseOutcome,
    toggleBloomDistribution
  } = s;
  return (
            <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-5">
              <h2 className="text-base font-semibold text-foreground">
                Difficulty, Bloom & Course Outcomes
              </h2>

              <FormField
                label="Difficulty Preset (Easy / Medium / Hard %)"
                htmlFor="difficultyPreset"
              >
                <select
                  id="difficultyPreset"
                  value={difficultyPreset}
                  onChange={(event) =>
                    handleDifficultyPresetChange(
                      event.target.value as DifficultyPreset
                    )
                  }
                  className={SELECT_CLASS}
                >
                  {(
                    Object.entries(DIFFICULTY_PRESETS) as Array<
                      [
                        Exclude<DifficultyPreset, "custom">,
                        (typeof DIFFICULTY_PRESETS)[Exclude<
                          DifficultyPreset,
                          "custom"
                        >],
                      ]
                    >
                  ).map(([value, preset]) => (
                    <option key={value} value={value}>
                      {preset.label}
                    </option>
                  ))}
                  <option value="custom">Custom percentages…</option>
                </select>
              </FormField>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <FormField
                  label="Easy (%)"
                  htmlFor="difficultyEasy"
                >
                  <input
                    id="difficultyEasy"
                    type="number"
                    min={0}
                    max={100}
                    value={difficultyEasy}
                    onChange={(event) => {
                      setDifficultyPreset("custom");
                      setDifficultyEasy(event.target.value);
                    }}
                    className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                </FormField>

                <FormField
                  label="Medium (%)"
                  htmlFor="difficultyMedium"
                >
                  <input
                    id="difficultyMedium"
                    type="number"
                    min={0}
                    max={100}
                    value={difficultyMedium}
                    onChange={(event) => {
                      setDifficultyPreset("custom");
                      setDifficultyMedium(event.target.value);
                    }}
                    className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                </FormField>

                <FormField
                  label="Hard (%)"
                  htmlFor="difficultyHard"
                >
                  <input
                    id="difficultyHard"
                    type="number"
                    min={0}
                    max={100}
                    value={difficultyHard}
                    onChange={(event) => {
                      setDifficultyPreset("custom");
                      setDifficultyHard(event.target.value);
                    }}
                    className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                </FormField>
              </div>

              <div className="flex items-center gap-2 text-xs text-muted">
                Total:
                <TotalBadge
                  value={difficultyTotal}
                  target={100}
                />
              </div>

              <div className="rounded-lg border border-accent/50 border-l-4 border-l-accent bg-surface-muted p-4">
                <p className="text-sm font-semibold text-primary">
                  Course Outcomes (CO) — fixed mapping + extra preset
                </p>

                <div
                  aria-label="Fixed CO mapping (read-only)"
                  className="mt-3 flex flex-wrap items-center gap-2"
                >
                  <span className="text-xs font-medium uppercase tracking-wide text-muted">
                    Fixed{isLockedPreset ? ` (Regulation ${regulationValue} IAT ${internalTestNumber})` : " (default)"}:
                  </span>
                  {fixedCoCodes.map((code) => (
                    <span
                      key={code}
                      className="rounded-full border border-primary/30 bg-surface px-2.5 py-1 text-xs font-semibold text-primary"
                    >
                      {code}
                    </span>
                  ))}
                  <span className="text-xs text-muted">
                    {isLockedPreset
                      ? "Locked by the regulation — the extra preset below is sent as a distribution preference and does not override this mapping."
                      : "Default fixed mapping is CO1–CO5. Use the extra preset to focus the distribution."}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-start">
                  <FormField
                    label="Extra CO Distribution Preset"
                    htmlFor="coPreset"
                  >
                    <select
                      id="coPreset"
                      value={coPreset}
                      onChange={(event) =>
                        setCoPreset(event.target.value as CoPreset)
                      }
                      className={SELECT_CLASS}
                    >
                      {CO_PRESET_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </FormField>

                  <div>
                    <span className="text-sm font-medium text-foreground">
                      Selected COs
                    </span>
                    <p className="mt-2 flex flex-wrap gap-1.5">
                      {selectedCOs.length > 0 ? (
                        selectedCOs.map((code) => (
                          <span
                            key={code}
                            className="rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground"
                          >
                            {code}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs font-medium text-danger">
                          None selected — choose at least one CO.
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                {coPreset === "custom" && (
                  <fieldset className="mt-3">
                    <legend className="text-xs font-medium uppercase tracking-wide text-muted">
                      Include these COs
                    </legend>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {ALL_CO_CODES.map((code) => (
                        <label
                          key={code}
                          className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${
                            customSelectedCOs.includes(code)
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-surface text-foreground"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={customSelectedCOs.includes(code)}
                            onChange={() => toggleCustomCO(code)}
                          />
                          {code}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
              </div>

              {isLockedPreset ? (
                <>
                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-foreground">
                          Locked Bloom&apos;s Taxonomy Pattern
                        </p>
                        <p className="mt-1 text-xs text-muted">
                          Bloom levels are fixed by the selected regulation preset.
                          Staff cannot enter L4/L5/L6 for Regulation 2021 or 2025.
                        </p>
                      </div>

                      <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                        {isRegulation2021
                          ? "Regulation 2021"
                          : isRegulation2025
                            ? "Regulation 2025"
                            : "Regulation 2026"}
                      </span>
                    </div>
                  </div>

                  {isRegulation2021 && (
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                      <div className="rounded-lg border border-border bg-surface-muted p-4">
                        <p className="text-sm font-semibold text-foreground">
                          Part A · L1 / L2 only
                        </p>
                        <p className="mt-2 text-xs leading-5 text-muted">
                          Q1 L1 · Q2 L2 · Q3 L1 · Q4 L2 · Q5 L1 ·
                          Q6 L2 · Q7 L1 · Q8 L2 · Q9 L1 · Q10 L2
                        </p>
                        <p className="mt-2 text-xs font-medium text-danger">
                          L3 / L4 / L5 / L6 are not used in Part A.
                        </p>
                      </div>

                      <div className="rounded-lg border border-border bg-surface-muted p-4">
                        <p className="text-sm font-semibold text-foreground">
                          Part B · L2 / L3 only
                        </p>
                        <p className="mt-2 text-xs leading-5 text-muted">
                          Q11 L2 · Q12 L3 · Q13 L3 · Q14 L3 · Q15 L3
                        </p>
                        <p className="mt-2 text-xs font-medium text-primary">
                          L3 is the majority. A and B of the same question always use the same Bloom level.
                        </p>
                      </div>

                      <div className="rounded-lg border border-border bg-surface-muted p-4">
                        <p className="text-sm font-semibold text-foreground">
                          Part C · L3
                        </p>
                        <p className="mt-2 text-xs leading-5 text-muted">
                          Q16(a) and Q16(b) use L3. All split sub-questions under the same option remain L3.
                        </p>
                        <p className="mt-2 text-xs font-medium text-danger">
                          L1 / L4 / L5 / L6 are not used in Part C.
                        </p>
                      </div>
                    </div>
                  )}

                  {isRegulation2025 && (
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      <div className="rounded-lg border border-border bg-surface-muted p-4">
                        <p className="text-sm font-semibold text-foreground">
                          Part A · L1 / L2 only
                        </p>
                        <p className="mt-2 text-xs leading-5 text-muted">
                          Q1 L1 · Q2 L2 · Q3 L1 · Q4 L2 · Q5 L1 ·
                          Q6 L2 · Q7 L1 · Q8 L2 · Q9 L1 · Q10 L2
                        </p>
                        <p className="mt-2 text-xs font-medium text-danger">
                          L3 / L4 / L5 / L6 are not used in Part A.
                        </p>
                      </div>

                      <div className="rounded-lg border border-border bg-surface-muted p-4">
                        <p className="text-sm font-semibold text-foreground">
                          Part B · L2 / L3 only
                        </p>
                        <p className="mt-2 text-xs leading-5 text-muted">
                          Q11 L2 · Q12 L3 · Q13 L3 · Q14 L3 · Q15 L3
                        </p>
                        <p className="mt-2 text-xs font-medium text-primary">
                          L3 is the majority. If 16 marks is split as 8+8 or 10+6,
                          both sub-questions retain the main question&apos;s Bloom level.
                        </p>
                      </div>
                    </div>
                  )}

                  {isRegulation2026 && (
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      <div className="rounded-lg border border-border bg-surface-muted p-4">
                        <p className="text-sm font-semibold text-foreground">
                          Part A · L1 only
                        </p>
                        <p className="mt-2 text-xs leading-5 text-muted">
                          Q1-Q10 are locked to L1.
                        </p>
                      </div>

                      <div className="rounded-lg border border-border bg-surface-muted p-4">
                        <p className="text-sm font-semibold text-foreground">
                          Part B · L2 / L3 / L4
                        </p>
                        <p className="mt-2 text-xs leading-5 text-muted">
                          Q11 L2 · Q12 L3 · Q13 L4 · Q14 L3 · Q15 L3
                        </p>
                        <p className="mt-2 text-xs font-medium text-primary">
                          L3 is the majority. Option A and Option B of the same main question use the same Bloom level.
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="rounded-lg border border-border p-4">
                    <p className="text-sm font-semibold text-foreground">
                      Bloom Action Verb Guide
                    </p>

                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-md bg-surface-muted p-3">
                        <p className="text-xs font-semibold text-foreground">
                          L1 · Remember
                        </p>
                        <p className="mt-1 text-xs leading-5 text-muted">
                          Define, List, Name, Recall, State, Select, Show, What, When, Where, Which, Who, Why
                        </p>
                      </div>

                      <div className="rounded-md bg-surface-muted p-3">
                        <p className="text-xs font-semibold text-foreground">
                          L2 · Understand
                        </p>
                        <p className="mt-1 text-xs leading-5 text-muted">
                          Classify, Compare, Contrast, Demonstrate, Explain, Illustrate, Interpret, Outline, Summarize
                        </p>
                      </div>

                      <div className="rounded-md bg-surface-muted p-3">
                        <p className="text-xs font-semibold text-foreground">
                          L3 · Apply
                        </p>
                        <p className="mt-1 text-xs leading-5 text-muted">
                          Apply, Build, Construct, Develop, Identify, Make use of, Model, Organize, Select, Solve, Utilize
                        </p>
                      </div>

                      {isRegulation2026 && (
                        <div className="rounded-md bg-surface-muted p-3">
                          <p className="text-xs font-semibold text-foreground">
                            L4 · Analyze
                          </p>
                          <p className="mt-1 text-xs leading-5 text-muted">
                            Analyze, Categorize, Classify, Compare, Contrast, Dissect, Distinguish, Examine, Simplify, Survey
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="rounded-lg border border-border p-4">
                    <p className="text-sm font-semibold text-foreground">
                      Locked Course Outcome Mapping
                    </p>

                    <p className="mt-2 text-xs leading-5 text-muted">
                      {isRegulation2021
                        ? isRegulation2021Iat2
                          ? "Unit 3 → CO3 · Unit 4 → CO4 · Unit 5 → CO5."
                          : "Unit 1 → CO1 · Unit 2 → CO2 · Unit 3 → CO3."
                        : isRegulation2025
                          ? `${regulation2025CoCodes.join(
                              " · "
                            )} are controlled by Regulation 2025 IAT ${regulation2025TestNumber}.`
                          : `${regulation2026CoCodes.join(
                              " · "
                            )} are controlled by Regulation 2026 IAT ${regulation2026TestNumber}. Target attainment marks: ${regulation2026CoMarks.join(
                              " / "
                            )}.`}
                    </p>

                    <p className="mt-2 text-xs font-medium text-primary">
                      Manual Bloom and CO percentage controls are disabled for regulation presets.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <FormField
                    label="Bloom's Taxonomy Preset"
                    htmlFor="bloomPreset"
                  >
                    <select
                      id="bloomPreset"
                      value={bloomPreset}
                      onChange={(event) =>
                        handleBloomPresetChange(
                          event.target.value as BloomPreset
                        )
                      }
                      className={SELECT_CLASS}
                    >
                      <option value="default">
                        Default (no Bloom distribution)
                      </option>
                      {(
                        Object.entries(BLOOM_PRESETS) as Array<
                          [
                            Exclude<BloomPreset, "default" | "custom">,
                            (typeof BLOOM_PRESETS)[Exclude<
                              BloomPreset,
                              "default" | "custom"
                            >],
                          ]
                        >
                      ).map(([value, preset]) => (
                        <option key={value} value={value}>
                          {preset.label}
                        </option>
                      ))}
                      <option value="custom">
                        Custom percentages…
                      </option>
                    </select>
                  </FormField>

                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input
                      type="checkbox"
                      checked={useBloomDistribution}
                      onChange={(event) => {
                        toggleBloomDistribution(event.target.checked);
                        setBloomPreset(
                          event.target.checked ? "custom" : "default"
                        );
                      }}
                    />

                    Specify Bloom&apos;s Taxonomy distribution (optional)
                  </label>

                  {useBloomDistribution && (
                    <>
                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                        {BLOOM_LEVELS.map(
                          (level) => (
                            <FormField
                              key={level}
                              label={`${level} - ${BLOOM_LEVEL_LABELS[level]} (%)`}
                              htmlFor={`bloom-${level}`}
                            >
                              <input
                                id={`bloom-${level}`}
                                type="number"
                                min={0}
                                max={100}
                                value={
                                  bloomDistribution[
                                    level
                                  ] ?? ""
                                }
                                onChange={(event) => {
                                  setBloomPreset("custom");
                                  setBloomDistribution({
                                    ...bloomDistribution,
                                    [level]: event.target.value,
                                  });
                                }}
                                className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                              />
                            </FormField>
                          )
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-xs text-muted">
                        Total:
                        <TotalBadge
                          value={bloomTotal}
                          target={100}
                        />
                      </div>
                    </>
                  )}

                  {courseOutcomes.length > 0 && (
                    <div className="flex flex-col gap-3">
                      <label className="flex items-center gap-2 text-sm text-foreground">
                        <input
                          type="checkbox"
                          checked={
                            useCourseOutcomeDistribution
                          }
                          onChange={(event) =>
                            setUseCourseOutcomeDistribution(
                              event.target.checked
                            )
                          }
                        />

                        Use percentage-based Course Outcome distribution
                      </label>

                      {useCourseOutcomeDistribution ? (
                        <>
                          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                            {courseOutcomes.map(
                              (co) => (
                                <FormField
                                  key={co.id}
                                  label={`${co.co_code} (%)`}
                                  htmlFor={`co-${co.id}`}
                                >
                                  <input
                                    id={`co-${co.id}`}
                                    type="number"
                                    min={0}
                                    max={100}
                                    value={
                                      courseOutcomeDistribution[
                                        co.id
                                      ] ?? ""
                                    }
                                    onChange={(event) =>
                                      setCourseOutcomeDistribution({
                                        ...courseOutcomeDistribution,
                                        [co.id]:
                                          event.target.value,
                                      })
                                    }
                                    className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                                  />
                                </FormField>
                              )
                            )}
                          </div>

                          <div className="flex items-center gap-2 text-xs text-muted">
                            Total:
                            <TotalBadge
                              value={
                                courseOutcomeDistributionTotal
                              }
                              target={100}
                            />
                          </div>
                        </>
                      ) : (
                        <div>
                          <span className="text-xs font-medium uppercase text-muted">
                            Course Outcomes to map
                          </span>

                          <div className="mt-2 flex flex-wrap gap-2">
                            {courseOutcomes.map(
                              (co) => (
                                <label
                                  key={co.id}
                                  className="flex items-center gap-1 rounded-full border border-border px-2 py-1 text-xs text-foreground"
                                >
                                  <input
                                    type="checkbox"
                                    checked={selectedCourseOutcomeIds.includes(
                                      co.id
                                    )}
                                    onChange={() =>
                                      toggleCourseOutcome(co.co_code)
                                    }
                                  />

                                  {co.co_code}
                                </label>
                              )
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
  );
}
