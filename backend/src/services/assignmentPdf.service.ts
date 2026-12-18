import { Response } from 'express';
import {
  checkPageBreak,
  createPdfDocument,
  finalizePdf,
  sanitizeFilename,
  sendPdfBuffer,
} from './pdf.service';
import type { AssignmentRow, StudentPaperDetail } from './assignmentGeneration.service';
import {
  INSTITUTION_NAME,
  INSTITUTION_TYPE,
  assignmentDetailRows,
  departmentHeading,
  instructionsText,
  questionMeta,
  questionTextOrPlaceholder,
  sortedQuestions,
  unitTitleFor,
  type AssignmentSubjectInfo,
  type AssignmentUnitMap,
} from './assignmentFormat';

type SubjectInfo = AssignmentSubjectInfo;
type UnitMap = AssignmentUnitMap;
type PdfDoc = ReturnType<typeof createPdfDocument>;

/* Times, matching the institutional question paper. */
function useCollegeFont(doc: PdfDoc, bold = false, italic = false): void {
  if (bold && italic) doc.font('Times-BoldItalic');
  else if (bold) doc.font('Times-Bold');
  else if (italic) doc.font('Times-Italic');
  else doc.font('Times-Roman');
}

function contentWidth(doc: PdfDoc): number {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right;
}

function hRule(doc: PdfDoc): void {
  doc
    .save()
    .lineWidth(0.6)
    .moveTo(doc.page.margins.left, doc.y)
    .lineTo(doc.page.width - doc.page.margins.right, doc.y)
    .stroke()
    .restore();
}

/**
 * Individual student assignment sheet, in the same institutional format
 * as the question paper: institution header, ASSIGNMENT SHEET title,
 * bordered details table, instructions, then numbered justified
 * questions with the marks/CO meta on one right-aligned line.
 * The ZIP export reuses this generator, so it inherits the format.
 */
export async function generatePaperPdfBuffer(
  paper: StudentPaperDetail,
  assignment: AssignmentRow,
  subject: SubjectInfo,
  unitMap: UnitMap,
): Promise<Buffer> {
  const doc = createPdfDocument();
  const left = doc.page.margins.left;
  const width = contentWidth(doc);

  /* ── Institutional header ─────────────────────────────────────── */
  useCollegeFont(doc, true);
  doc.fontSize(16).text(INSTITUTION_NAME, left, doc.y, {
    width,
    align: 'center',
  });
  doc.fontSize(10.5).text(INSTITUTION_TYPE, left, doc.y + 1, {
    width,
    align: 'center',
  });
  const dept = departmentHeading(subject.department_name);
  if (dept) {
    doc.fontSize(11.5).text(dept, left, doc.y + 1, {
      width,
      align: 'center',
    });
  }
  doc.moveDown(0.45);
  hRule(doc);
  doc.moveDown(0.35);
  doc.fontSize(12).text('ASSIGNMENT SHEET', left, doc.y, {
    width,
    align: 'center',
  });
  doc.moveDown(0.35);
  hRule(doc);
  doc.moveDown(0.55);

  /* ── Details table ────────────────────────────────────────────── */
  const labelColW = Math.floor(width * 0.38);
  const valueColW = width - labelColW;
  const padH = 6;
  const padV = 4.5;
  const detailFontSize = 10.5;

  for (const [label, value] of assignmentDetailRows(assignment, subject, {
    paper,
  })) {
    useCollegeFont(doc, true);
    doc.fontSize(detailFontSize);
    const labelH = doc.heightOfString(label, {
      width: labelColW - padH * 2,
      lineGap: 0.7,
    });
    useCollegeFont(doc, false);
    const valueH = doc.heightOfString(value, {
      width: valueColW - padH * 2,
      lineGap: 0.7,
    });
    const rowH = Math.max(labelH, valueH) + padV * 2;

    checkPageBreak(doc, rowH);
    const y = doc.y;
    doc.save().lineWidth(0.5);
    doc.rect(left, y, labelColW, rowH).stroke();
    doc.rect(left + labelColW, y, valueColW, rowH).stroke();
    doc.restore();

    useCollegeFont(doc, true);
    doc.fontSize(detailFontSize).text(label, left + padH, y + padV, {
      width: labelColW - padH * 2,
      lineGap: 0.7,
    });
    useCollegeFont(doc, false);
    doc
      .fontSize(detailFontSize)
      .text(value, left + labelColW + padH, y + padV, {
        width: valueColW - padH * 2,
        lineGap: 0.7,
      });
    doc.y = y + rowH;
  }
  doc.moveDown(0.7);

  /* ── Instructions ─────────────────────────────────────────────── */
  useCollegeFont(doc, true);
  doc.fontSize(10.5).text('Instructions:', left, doc.y, { width });
  useCollegeFont(doc, false);
  doc.fontSize(10.5).text(instructionsText(assignment), left, doc.y, {
    width,
    align: 'justify',
    lineGap: 0.7,
  });
  doc.moveDown(0.8);

  /* ── Questions ────────────────────────────────────────────────── */
  // Wide enough for "(16 Marks) [CO1]" on ONE line, as on the QP.
  const metaWidth = 110;
  const gap = 8;
  const numberWidth = 24;
  const bodyWidth = width - metaWidth - gap;
  const textWidth = bodyWidth - numberWidth;
  const questionFontSize = 11;
  const lineGap = 1;

  for (const question of sortedQuestions(paper)) {
    const body = questionTextOrPlaceholder(question);
    const meta = questionMeta(question, unitMap);
    const unitTitle = unitTitleFor(question, unitMap);

    useCollegeFont(doc, false);
    doc.fontSize(questionFontSize);
    const bodyH = doc.heightOfString(body, {
      width: textWidth,
      align: 'justify',
      lineGap,
    });
    useCollegeFont(doc, false, true);
    doc.fontSize(9);
    const unitH = unitTitle
      ? doc.heightOfString(unitTitle, { width: textWidth }) + 1.5
      : 0;
    const blockH = bodyH + unitH;

    // Keep a question together when it fits on one page; a question
    // taller than a full page is allowed to flow across pages.
    const usableH =
      doc.page.height - doc.page.margins.top - doc.page.margins.bottom;
    if (blockH <= usableH) checkPageBreak(doc, blockH + 6);

    const y = doc.y;

    // Meta first: if a very long question flows to the next page, the
    // meta stays beside its first line on this page.
    if (meta) {
      useCollegeFont(doc, false);
      doc.fontSize(10).text(meta, left + bodyWidth + gap, y, {
        width: metaWidth,
        align: 'right',
        lineBreak: false,
      });
    }

    useCollegeFont(doc, false);
    doc
      .fontSize(questionFontSize)
      .text(`${question.questionIndex}.`, left, y, {
        width: numberWidth,
        lineBreak: false,
      });
    doc.text(body, left + numberWidth, y, {
      width: textWidth,
      align: 'justify',
      lineGap,
    });

    if (unitTitle) {
      useCollegeFont(doc, false, true);
      doc
        .fontSize(9)
        .fillColor('#444444')
        .text(unitTitle, left + numberWidth, doc.y + 1.5, {
          width: textWidth,
        })
        .fillColor('#000000');
    }

    doc.moveDown(0.55);
  }

  /* ── End mark, as on the question paper ───────────────────────── */
  checkPageBreak(doc, 24);
  useCollegeFont(doc, true);
  doc.fontSize(10.5).text('*****', left, doc.y, {
    width,
    align: 'center',
  });

  return finalizePdf(doc);
}

export async function streamPaperPdf(
  res: Response,
  paper: StudentPaperDetail,
  assignment: AssignmentRow,
  subject: SubjectInfo,
  unitMap: UnitMap,
): Promise<void> {
  const buffer = await generatePaperPdfBuffer(paper, assignment, subject, unitMap);
  const filename = sanitizeFilename(`${assignment.assignmentName}_${paper.studentName}`);
  sendPdfBuffer(res, buffer, filename);
}
