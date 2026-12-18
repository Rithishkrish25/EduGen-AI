import { test } from "node:test";
import assert from "node:assert/strict";
import AdmZip from "adm-zip";

import { generatePaperPdfBuffer } from "../src/services/assignmentPdf.service";
import { generatePaperDocxBuffer } from "../src/services/assignmentDocx.service";
import { generateConsolidatedPdfBuffer } from "../src/services/assignmentConsolidatedPdf.service";
import { generateConsolidatedDocxBuffer } from "../src/services/assignmentConsolidatedDocx.service";
import { buildPdfZip } from "../src/services/assignmentZip.service";
import {
  formatAssignmentDate,
  questionMeta,
} from "../src/services/assignmentFormat";
import type {
  AssignmentRow,
  StudentPaperDetail,
  StudentPaperQuestion,
} from "../src/services/assignmentGeneration.service";

/* AD3501 Deep Learning sample data (seeded subject, semester 5). */

const subject = {
  id: "sub-1",
  subject_code: "AD3501",
  subject_name: "Deep Learning",
  department_name: "Artificial Intelligence and Data Science",
  semester: 5,
};

const unitMap = new Map([
  ["u1", { unit_number: 1, unit_title: "Introduction to Deep Learning" }],
  ["u2", { unit_number: 2, unit_title: "Convolutional Neural Networks" }],
]);

const assignment: AssignmentRow = {
  id: "a1",
  staffId: "s1",
  subjectId: "sub-1",
  assignmentName: "Assignment 1",
  purpose: "iat_1",
  dueDate: "2026-12-24",
  instructions: "Answer all questions with neat diagrams.",
  questionsPerStudent: 2,
  blueprint: [],
  studentMode: "manual",
  studentCount: null,
  manualStudents: null,
  totalSlots: null,
  succeededSlots: null,
  failedSlots: null,
  generationDurationMs: null,
  status: "generated",
  sourceDocumentIds: null,
  createdAt: "",
  updatedAt: "",
};

function question(
  paperId: string,
  index: number,
  unitId: string,
  text: string,
  marks = 16,
): StudentPaperQuestion {
  return {
    id: `${paperId}-q${index}`,
    paperId,
    questionIndex: index,
    unitId,
    questionType: "descriptive",
    marks,
    questionText: text,
    generationStatus: "success",
    failureReason: null,
    createdAt: "",
  };
}

const Q1 =
  "Explain the architecture of a deep feedforward network with a neat diagram and derive the backpropagation update equations for a hidden layer.";
const Q2 =
  "Design a convolutional neural network for handwritten digit recognition and justify the choice of kernel size, stride and pooling at each layer.";

function paper(
  index: number,
  name: string,
  registerNumber: string,
  questions?: StudentPaperQuestion[],
): StudentPaperDetail {
  const id = `p${index}`;
  return {
    id,
    assignmentId: "a1",
    studentUserId: null,
    studentName: name,
    registerNumber,
    paperIndex: index,
    createdAt: "",
    questions: questions ?? [
      question(id, 1, "u1", Q1),
      question(id, 2, "u2", Q2),
    ],
  };
}

const studentPaper = paper(1, "Rithish Krishna A", "953624243082");

/* Text extraction helpers (pdf.js, same loader trick as the app). */

async function extractPdf(
  buffer: Buffer,
): Promise<{ text: string; pageCount: number }> {
  const dynamicImport = new Function(
    "specifier",
    "return import(specifier)",
  ) as (specifier: string) => Promise<any>;
  const pdfjs = await dynamicImport("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    isEvalSupported: false,
  });
  const doc = await loadingTask.promise;
  try {
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pages.push(
        content.items
          .map((item: any) => (typeof item.str === "string" ? item.str : ""))
          .join(" "),
      );
    }
    // Collapse whitespace: line wraps split phrases like
    // "(16 Marks) [CO2]" across extracted items.
    return {
      text: pages.join("\n").replace(/\s+/g, " "),
      pageCount: doc.numPages,
    };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

function docxXml(buffer: Buffer): string {
  const zip = new AdmZip(buffer);
  const entry = zip.getEntry("word/document.xml");
  assert.ok(entry, "docx has word/document.xml");
  return entry.getData().toString("utf8");
}

function assertInstitutionalSheet(text: string): void {
  for (const expected of [
    "RAMCO INSTITUTE OF TECHNOLOGY",
    "AN AUTONOMOUS INSTITUTE",
    "DEPARTMENT OF ARTIFICIAL INTELLIGENCE AND DATA SCIENCE",
    "ASSIGNMENT SHEET",
    "AD3501",
    "DEEP LEARNING",
    "Assignment 1 (IAT 1)",
    "V Semester",
    "24.12.2026",
    "(16 Marks) [CO1]",
    "(16 Marks) [CO2]",
  ]) {
    assert.ok(text.includes(expected), `missing: ${expected}`);
  }
  assert.ok(!text.includes("2026-12-24"), "raw ISO due date leaked");
  assert.ok(!text.includes("EduGen AI"), "plain EduGen AI header leaked");
}

test("individual assignment PDF is an institutional assignment sheet", async () => {
  const buffer = await generatePaperPdfBuffer(
    studentPaper,
    assignment,
    subject,
    unitMap,
  );
  assert.equal(buffer.subarray(0, 4).toString(), "%PDF");
  const { text, pageCount } = await extractPdf(buffer);
  assertInstitutionalSheet(text);
  assert.ok(text.includes("Rithish Krishna A"));
  assert.ok(text.includes("953624243082"));
  assert.ok(text.includes("Max. Marks"));
  assert.ok(text.includes("32"));
  assert.ok(text.includes("Answer all questions with neat diagrams."));
  assert.ok(text.includes("Unit 1"));
  assert.equal(pageCount, 1);
});

test("individual assignment PDF defaults instructions and omits empty due date", async () => {
  const buffer = await generatePaperPdfBuffer(
    studentPaper,
    { ...assignment, instructions: null, dueDate: null },
    subject,
    unitMap,
  );
  const { text, pageCount } = await extractPdf(buffer);
  assert.ok(text.includes("Answer all questions."));
  assert.ok(!text.includes("Due Date"));
  assert.equal(pageCount, 1);
});

test("individual assignment DOCX mirrors the PDF sheet", async () => {
  const buffer = await generatePaperDocxBuffer(
    studentPaper,
    assignment,
    subject,
    unitMap,
  );
  const xml = docxXml(buffer);
  assertInstitutionalSheet(xml);
  assert.ok(xml.includes("Rithish Krishna A"));
  assert.ok(xml.includes("953624243082"));
  assert.ok(xml.includes("Times New Roman"));
  // Fixed DXA grid so Word/LibreOffice keep the column proportions.
  assert.ok(xml.includes("tblGrid"));
});

test("consolidated PDF carries date, marks/CO and repeats across pages", async () => {
  const papers = Array.from({ length: 14 }, (_, i) =>
    paper(i + 1, `Student ${i + 1}`, `953624243${String(i + 1).padStart(3, "0")}`),
  );
  const buffer = await generateConsolidatedPdfBuffer(
    papers,
    assignment,
    subject,
    unitMap,
  );
  const { text, pageCount } = await extractPdf(buffer);
  assertInstitutionalSheet(text);
  assert.ok(text.includes("Individual Problems"));
  assert.ok(text.includes("Max. Marks"), "uniform max marks shown");
  assert.ok(pageCount >= 2 && pageCount <= 4, `pageCount=${pageCount}`);
});

test("consolidated PDF splits a row taller than one page without losing text", async () => {
  const longText = `${Q2} `.repeat(40) + "ENDMARKER";
  const papers = [
    paper(1, "Long Problem Student", "953624243099", [
      question("p1", 1, "u2", longText),
    ]),
    paper(2, "Next Student", "953624243100"),
  ];
  const buffer = await generateConsolidatedPdfBuffer(
    papers,
    assignment,
    subject,
    unitMap,
  );
  const { text, pageCount } = await extractPdf(buffer);
  assert.ok(text.includes("ENDMARKER"), "tail of split row present");
  assert.ok(text.includes("Next Student"), "following row present");
  assert.ok(pageCount >= 2 && pageCount <= 6, `pageCount=${pageCount}`);
});

test("consolidated DOCX carries formatted date and marks/CO", async () => {
  const buffer = await generateConsolidatedDocxBuffer(
    [studentPaper, paper(2, "Anitha R", "953624243001")],
    assignment,
    subject,
    unitMap,
  );
  const xml = docxXml(buffer);
  assertInstitutionalSheet(xml);
  assert.ok(xml.includes("Anitha R"));
  assert.ok(xml.includes("tblHeader"), "header row repeats");
});

test("PDF ZIP inherits the institutional individual sheet", async () => {
  const zipBuffer = await buildPdfZip(
    [studentPaper],
    assignment,
    subject,
    unitMap,
  );
  const zip = new AdmZip(zipBuffer);
  const entries = zip.getEntries();
  assert.equal(entries.length, 1);
  const { text } = await extractPdf(entries[0].getData());
  assertInstitutionalSheet(text);
});

test("format helpers: dd.mm.yyyy dates and single-line marks/CO meta", () => {
  assert.equal(formatAssignmentDate("2026-12-24"), "24.12.2026");
  assert.equal(formatAssignmentDate("2026-12-24T00:00:00.000Z"), "24.12.2026");
  assert.equal(formatAssignmentDate(new Date(2026, 11, 24)), "24.12.2026");
  assert.equal(formatAssignmentDate(null), null);
  assert.equal(
    questionMeta(question("p", 1, "u1", Q1), unitMap),
    "(16 Marks) [CO1]",
  );
  assert.equal(
    questionMeta(question("p", 1, "missing-unit", Q1, 1), unitMap),
    "(1 Mark)",
  );
});
