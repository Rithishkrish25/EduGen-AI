"use client";

import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import { STAFF_LINKS } from "@/lib/staffNav";
import { STEP_LABELS } from "./helpers";
import { useCreateQuestionPaper } from "./useCreateQuestionPaper";
import { Step1 } from "./Step1";
import { Step2 } from "./Step2";
import { Step3 } from "./Step3";
import { Step4 } from "./Step4";
import { Step5 } from "./Step5";
import { Step6 } from "./Step6";
import { Step7 } from "./Step7";

export default function CreateQuestionPaperPage() {
  const s = useCreateQuestionPaper();
  const { step, stepError, goNext, goBack, validating } = s;

  return (
    <RequireRole role="staff">
      <DashboardLayout
        role="Staff"
        title="Create Question Paper"
        links={STAFF_LINKS}
      >
        <div className="mb-8 overflow-x-auto pb-1">
          <ol className="flex min-w-max items-start">
            {STEP_LABELS.map(
              (label, index) => {
                const stepNumber =
                  index + 1;

                const isCompleted =
                  step >
                  stepNumber;

                const isCurrent =
                  step ===
                  stepNumber;

                return (
                  <li
                    key={label}
                    className="flex items-start"
                  >
                    <div className="flex w-24 flex-col items-center gap-1.5 text-center">
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-xs font-semibold transition-colors ${
                          isCompleted
                            ? "border-success bg-success text-white"
                            : isCurrent
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background text-muted"
                        }`}
                      >
                        {isCompleted
                          ? "✓"
                          : String(
                              stepNumber
                            ).padStart(
                              2,
                              "0"
                            )}
                      </span>

                      <span
                        className={`text-[11px] font-medium leading-tight ${
                          isCurrent
                            ? "text-primary"
                            : isCompleted
                              ? "text-foreground"
                              : "text-muted"
                        }`}
                      >
                        {label}
                      </span>
                    </div>

                    {stepNumber <
                      STEP_LABELS.length && (
                      <span
                        aria-hidden="true"
                        className={`mt-4 h-0.5 w-6 shrink-0 sm:w-10 ${
                          step >
                          stepNumber
                            ? "bg-success"
                            : "bg-border"
                        }`}
                      />
                    )}
                  </li>
                );
              }
            )}
          </ol>
        </div>

        <form
          onSubmit={goNext}
          noValidate
          className="flex flex-col gap-4"
        >
          {step === 1 && <Step1 s={s} />}
          {step === 2 && <Step2 s={s} />}
          {step === 3 && <Step3 s={s} />}
          {step === 4 && <Step4 s={s} />}
          {step === 5 && <Step5 s={s} />}
          {step === 6 && <Step6 s={s} />}
          {step === 7 && <Step7 s={s} />}

          {stepError && (
            <p className="rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-sm text-danger">
              {stepError}
            </p>
          )}

          <div className="flex justify-between gap-2 border-t border-border pt-4">
            {step > 1 ? (
              <button
                type="button"
                onClick={
                  goBack
                }
                className="rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-primary/5"
              >
                Back
              </button>
            ) : (
              <span />
            )}

            {step < 7 && (
              <button
                type="submit"
                disabled={validating}
                className="rounded-md bg-primary px-5 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
              >
                {step === 6
                  ? validating
                    ? "Validating..."
                    : "Validate & Continue"
                  : "Next"}
              </button>
            )}
          </div>
        </form>
      </DashboardLayout>
    </RequireRole>
  );
}
