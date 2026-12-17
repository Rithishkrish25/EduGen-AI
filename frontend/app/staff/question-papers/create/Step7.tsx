"use client";

import {
} from "@/lib/api";
import {
  MarksPreview
} from "./helpers";
import type { CreateQuestionPaperState } from "./useCreateQuestionPaper";

export function Step7({ s }: { s: CreateQuestionPaperState }) {
  const {
    useUnitBlueprint,
    numberOfSets,
    generating,
    generateError,
    isRegulation2021,
    regulation2021TestNumber,
    isRegulation2025,
    isRegulation2026,
    isLockedPreset,
    unitSourceSummary,
    regulation2025TestNumber,
    regulation2026TestNumber,
    effectiveMaximumMarks,
    unitBlueprintMarksTotal,
    marksAllocationTotal,
    marksBalanced,
    sectionBreakdown,
    autoBalancedSections,
    applyAutoBalance,
    handleGenerate
  } = s;
  return (
            <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-5">
              <h2 className="text-base font-semibold text-foreground">
                Generate
              </h2>

              <p className="text-sm text-muted">
                {isRegulation2021
                  ? `The system will generate ${numberOfSets} Regulation 2021 - Internal Assessment Test ${regulation2021TestNumber} draft set(s) using the strict source selected for each required Unit${
                      unitSourceSummary
                        ? ` (${unitSourceSummary})`
                        : ""
                    }. Question number, Unit, CO, marks and Bloom level are locked; AI generates only the question text.`
                  : isRegulation2025
                    ? `The system will generate ${numberOfSets} Regulation 2025 - IAT ${regulation2025TestNumber} draft set(s) using the strict source selected for each Unit${
                        unitSourceSummary
                          ? ` (${unitSourceSummary})`
                          : ""
                      }. Part A/Part B numbering, CO mapping and Bloom levels are locked. Every Q11-Q15 A/B option follows its independently selected 16-mark structure.`
                    : isRegulation2026
                      ? `The system will generate ${numberOfSets} Regulation 2026 - IAT ${regulation2026TestNumber} draft set(s) using the strict source selected for each Unit${
                          unitSourceSummary
                            ? ` (${unitSourceSummary})`
                            : ""
                        }. Part A uses L1. Part B uses Q11=L2, Q12=L3, Q13=L4, Q14=L3 and Q15=L3, with A/B alternatives sharing the same Bloom level. Every Q11-Q15 A/B option follows its selected 16-mark structure.`
                      : `The system will generate ${numberOfSets} draft question paper set(s) using the strict source selected for each Unit${
                          unitSourceSummary
                            ? ` (${unitSourceSummary})`
                            : ""
                        }. AI-generated questions must be reviewed by faculty before use.`}
              </p>

              <div className="rounded-md border border-border bg-surface-muted p-3 text-sm text-muted">
                <p className="font-medium text-foreground">
                  {numberOfSets > 1
                    ? `${numberOfSets} strictly disjoint sets`
                    : "Subtopic coverage"}
                </p>
                <p className="mt-1">
                  {numberOfSets > 1
                    ? "Sets will not repeat any question across sets — shared bank questions, exact text and near-duplicate paraphrases are excluded. If the bank runs short, new questions are generated with different subtopics/angles instead of repeating; if that is still not possible, generation stops or warns clearly rather than substituting a repeat. Each set's validation report shows cross-set overlap (must be 0)."
                    : "Few syllabus topics are expanded into subtopics, and questions vary by angle (define, compare, apply, numerical, scenario, design, justify). The validation report shows the unit × subtopic × CO × Bloom coverage matrix."}
                </p>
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

              {generateError && (
                <p className="text-sm text-danger">
                  {
                    generateError
                  }
                </p>
              )}

              <button
                type="button"
                disabled={generating || !marksBalanced}
                onClick={handleGenerate}
                title={
                  marksBalanced
                    ? undefined
                    : `Allocation (${marksAllocationTotal}) must equal maximum marks (${effectiveMaximumMarks})`
                }
                className="self-start rounded-md bg-primary px-5 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {generating
                  ? "Generating..."
                  : marksBalanced
                    ? `Generate Question Paper(s) — ${effectiveMaximumMarks} marks`
                    : `Balance marks first (${marksAllocationTotal} / ${effectiveMaximumMarks})`}
              </button>
            </div>
  );
}
