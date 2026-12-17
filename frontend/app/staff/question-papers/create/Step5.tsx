"use client";

import {
} from "@/lib/api";
import type { CreateQuestionPaperState } from "./useCreateQuestionPaper";

export function Step5({ s }: { s: CreateQuestionPaperState }) {
  const {
    numberOfSets,
    setNumberOfSets
  } = s;
  return (
            <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-5">
              <h2 className="text-base font-semibold text-foreground">
                Number of Sets
              </h2>

              <div className="flex gap-2">
                {[1, 2, 3, 4, 5].map(
                  (count) => (
                    <button
                      key={
                        count
                      }
                      type="button"
                      onClick={() =>
                        setNumberOfSets(
                          count
                        )
                      }
                      className={`h-10 w-10 rounded-md border text-sm font-medium ${
                        numberOfSets ===
                        count
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border text-foreground hover:bg-primary/5"
                      }`}
                    >
                      {
                        count
                      }
                    </button>
                  )
                )}
              </div>

              <p className="text-xs text-muted">
                Multiple sets share the
                same structure and marks,
                with different questions
                where enough material and
                Question Bank items are
                available.
              </p>
            </div>
  );
}
