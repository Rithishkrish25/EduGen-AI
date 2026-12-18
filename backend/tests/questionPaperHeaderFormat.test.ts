import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deriveExamLine } from "../src/services/questionPaperPdf.service";

test("generic paper exam line comes from title, subject suffix dropped", () => {
  assert.equal(
    deriveExamLine({ regulationInfo: null, examTitle: "Internal Assessment Test I - AD3501 Deep Learning", subjectCode: "AD3501" }),
    "INTERNAL ASSESSMENT TEST - I"
  );
  assert.equal(
    deriveExamLine({ regulationInfo: null, examTitle: "Model Examination - AD3501 Deep Learning", subjectCode: "AD3501" }),
    "MODEL EXAMINATION"
  );
  assert.equal(
    deriveExamLine({ regulationInfo: { regulation: "2021", internalTestNumber: "II" } as never }),
    "INTERNAL ASSESSMENT TEST - II"
  );
});

test("QP exports always use Ramco header, never EduGen branding", () => {
  const files = [
    "backend/src/services/questionPaperPdf.service.ts",
    "backend/src/services/questionPaperDocx.service.ts",
    "backend/src/services/pdf.service.ts",
    "frontend/app/staff/question-papers/[paperId]/print/page.tsx",
  ];
  for (const f of files) {
    const src = readFileSync(join(process.cwd(), "..", f), "utf8");
    assert.ok(src.includes("RAMCO INSTITUTE OF TECHNOLOGY"), f);
    assert.ok(!src.includes("EduGen"), f);
  }
});
