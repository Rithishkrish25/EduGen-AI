import { Response } from 'express';
import {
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
  uniformTotalMarks,
  type AssignmentSubjectInfo,
  type AssignmentUnitMap,
} from './assignmentFormat';

export { INSTITUTION_NAME, INSTITUTION_TYPE };

type SubjectInfo = Required<
  Pick<AssignmentSubjectInfo, 'id' | 'subject_name' | 'subject_code'>
> &
  AssignmentSubjectInfo;
type UnitMap = AssignmentUnitMap;
type PdfDoc = ReturnType<typeof createPdfDocument>;

/* Layout constants — reference assignment-sheet template proportions. */
const MARGIN_H = 40;
const MARGIN_V = 40;
const COL_NO_W = 32;
const COL_REG_W = 90;
const COL_NAME_W = 110;
const CELL_PAD_H = 4;
const CELL_PAD_V = 5;

const FS_INST_NAME = 14;
const FS_INST_TYPE = 10;
const FS_DEPT = 10.5;
const FS_SHEET_TITLE = 11;
const FS_DETAIL = 9.5;
const FS_TH = 9;
const FS_TD = 9;
const TD_LINE_GAP = 0.8;

/* Times, matching the institutional question paper. */
function useCollegeFont(doc: PdfDoc, bold = false, italic = false): void {
  if (bold && italic) doc.font('Times-BoldItalic');
  else if (bold) doc.font('Times-Bold');
  else if (italic) doc.font('Times-Italic');
  else doc.font('Times-Roman');
}

function hRule(doc: PdfDoc): void {
  doc
    .save()
    .lineWidth(0.5)
    .moveTo(doc.page.margins.left, doc.y)
    .lineTo(doc.page.width - doc.page.margins.right, doc.y)
    .stroke()
    .restore();
}

/**
 * Real measured height of cell text at the body font — replaces the old
 * character-count estimate, which under-measured wide text and let it
 * overflow the row borders.
 */
function cellTextHeight(doc: PdfDoc, text: string, colW: number): number {
  useCollegeFont(doc, false);
  doc.fontSize(FS_TD);
  return doc.heightOfString(text, {
    width: colW - CELL_PAD_H * 2,
    lineGap: TD_LINE_GAP,
  });
}

function drawTableHeader(
  doc: PdfDoc,
  x: number,
  y: number,
  colWidths: [number, number, number, number],
): number {
  const [w0, w1, w2, w3] = colWidths;
  const totalW = w0 + w1 + w2 + w3;

  const headings = [
    'Sl. No',
    'Register Number',
    'Name of the Student',
    'Individual Problems',
  ];
  const h = tableHeaderHeight(doc, colWidths);

  doc.save().lineWidth(0.5);
  doc.rect(x, y, totalW, h).fillAndStroke('#D9D9D9', '#000000');
  // Vertical dividers inside the header band.
  doc.moveTo(x + w0, y).lineTo(x + w0, y + h).stroke();
  doc.moveTo(x + w0 + w1, y).lineTo(x + w0 + w1, y + h).stroke();
  doc.moveTo(x + w0 + w1 + w2, y).lineTo(x + w0 + w1 + w2, y + h).stroke();
  doc.restore();

  useCollegeFont(doc, true);
  doc.fontSize(FS_TH).fillColor('#000000');
  const ty = y + CELL_PAD_V;
  doc.text(headings[0], x + CELL_PAD_H, ty, {
    width: w0 - CELL_PAD_H * 2,
    lineGap: TD_LINE_GAP,
  });
  doc.text(headings[1], x + w0 + CELL_PAD_H, ty, {
    width: w1 - CELL_PAD_H * 2,
    lineGap: TD_LINE_GAP,
  });
  doc.text(headings[2], x + w0 + w1 + CELL_PAD_H, ty, {
    width: w2 - CELL_PAD_H * 2,
    lineGap: TD_LINE_GAP,
  });
  doc.text(headings[3], x + w0 + w1 + w2 + CELL_PAD_H, ty, {
    width: w3 - CELL_PAD_H * 2,
    lineGap: TD_LINE_GAP,
  });
  return h;
}

/** One bordered row (or one page-slice of a split row). */
function drawRowSlice(
  doc: PdfDoc,
  x: number,
  y: number,
  colWidths: [number, number, number, number],
  cells: { slNo: string; register: string; name: string; problems: string },
  rowH: number,
): void {
  const [w0, w1, w2, w3] = colWidths;
  const totalW = w0 + w1 + w2 + w3;

  doc.save().lineWidth(0.5);
  doc.rect(x, y, totalW, rowH).stroke();
  doc.moveTo(x + w0, y).lineTo(x + w0, y + rowH).stroke();
  doc.moveTo(x + w0 + w1, y).lineTo(x + w0 + w1, y + rowH).stroke();
  doc.moveTo(x + w0 + w1 + w2, y).lineTo(x + w0 + w1 + w2, y + rowH).stroke();
  doc.restore();

  const ty = y + CELL_PAD_V;
  useCollegeFont(doc, false);
  doc.fontSize(FS_TD).fillColor('#000000');
  if (cells.slNo) {
    doc.text(cells.slNo, x + CELL_PAD_H, ty, {
      width: w0 - CELL_PAD_H * 2,
      lineGap: TD_LINE_GAP,
    });
  }
  if (cells.register) {
    doc.text(cells.register, x + w0 + CELL_PAD_H, ty, {
      width: w1 - CELL_PAD_H * 2,
      lineGap: TD_LINE_GAP,
    });
  }
  if (cells.name) {
    doc.text(cells.name, x + w0 + w1 + CELL_PAD_H, ty, {
      width: w2 - CELL_PAD_H * 2,
      lineGap: TD_LINE_GAP,
    });
  }
  if (cells.problems) {
    doc.text(cells.problems, x + w0 + w1 + w2 + CELL_PAD_H, ty, {
      width: w3 - CELL_PAD_H * 2,
      lineGap: TD_LINE_GAP,
    });
  }
}

/**
 * Numbered problems for one student, each with its marks/CO meta:
 * "1. <question> (16 Marks) [CO1]".
 */
function buildProblemsText(
  paper: StudentPaperDetail,
  unitMap: UnitMap,
): string {
  return sortedQuestions(paper)
    .map((q) => {
      const meta = questionMeta(q, unitMap);
      return `${q.questionIndex}. ${questionTextOrPlaceholder(q)}${meta ? ` ${meta}` : ''}`;
    })
    .join('\n');
}

/**
 * Largest word-boundary prefix of `text` whose measured height fits
 * `budgetH` in the problems column. Returns the prefix and the rest.
 * Binary search over word tokens; height is monotonic in prefix length.
 */
function splitProblemsToFit(
  doc: PdfDoc,
  text: string,
  colW: number,
  budgetH: number,
): { head: string; rest: string } {
  const tokens = text.match(/\S+\s*/g) ?? [];
  if (tokens.length === 0) return { head: '', rest: '' };

  let lo = 0;
  let hi = tokens.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = tokens.slice(0, mid).join('').trimEnd();
    if (cellTextHeight(doc, candidate, colW) <= budgetH) lo = mid;
    else hi = mid - 1;
  }
  // Always make progress, even if a single word is taller than the page.
  const take = Math.max(lo, 1);
  return {
    head: tokens.slice(0, take).join('').trimEnd(),
    rest: tokens.slice(take).join('').trim(),
  };
}

/**
 * Consolidated student-wise assignment sheet (Ramco reference format).
 * Row heights are measured with heightOfString; a row that fits on a
 * fresh page moves there whole, and a row taller than a page is split
 * across pages at a word boundary with the header repeated — text can
 * no longer overflow the row borders or run off the page.
 */
export async function generateConsolidatedPdfBuffer(
  papers: StudentPaperDetail[],
  assignment: AssignmentRow,
  subject: SubjectInfo,
  unitMap: UnitMap,
): Promise<Buffer> {
  const doc = createPdfDocument();
  doc.page.margins.left = MARGIN_H;
  doc.page.margins.right = MARGIN_H;
  doc.page.margins.top = MARGIN_V;
  doc.page.margins.bottom = MARGIN_V;

  const contentW = doc.page.width - MARGIN_H * 2;
  const pageBottom = doc.page.height - MARGIN_V;

  /* ── Institutional header ─────────────────────────────────────── */
  useCollegeFont(doc, true);
  doc.fontSize(FS_INST_NAME).text(INSTITUTION_NAME, MARGIN_H, MARGIN_V, {
    width: contentW,
    align: 'center',
  });
  doc.moveDown(0.2);
  doc.fontSize(FS_INST_TYPE).text(INSTITUTION_TYPE, MARGIN_H, doc.y, {
    width: contentW,
    align: 'center',
  });
  const dept = departmentHeading(subject.department_name);
  if (dept) {
    doc.moveDown(0.15);
    doc.fontSize(FS_DEPT).text(dept, MARGIN_H, doc.y, {
      width: contentW,
      align: 'center',
    });
  }
  doc.moveDown(0.4);
  hRule(doc);
  doc.moveDown(0.4);
  doc.fontSize(FS_SHEET_TITLE).text('ASSIGNMENT SHEET', MARGIN_H, doc.y, {
    width: contentW,
    align: 'center',
  });
  doc.moveDown(0.4);
  hRule(doc);
  doc.moveDown(0.5);

  /* ── Academic details — two-column bordered block ─────────────── */
  const detailRows = assignmentDetailRows(assignment, subject, {
    maxMarks: uniformTotalMarks(papers),
  });
  if (assignment.instructions?.trim()) {
    detailRows.push(['Instructions', instructionsText(assignment)]);
  }

  const labelColW = Math.floor(contentW * 0.38);
  const valueColW = contentW - labelColW;
  let detailY = doc.y;

  for (const [label, value] of detailRows) {
    useCollegeFont(doc, true);
    doc.fontSize(FS_DETAIL);
    const labelH = doc.heightOfString(label, {
      width: labelColW - CELL_PAD_H * 2,
      lineGap: TD_LINE_GAP,
    });
    useCollegeFont(doc, false);
    const valueH = doc.heightOfString(value, {
      width: valueColW - CELL_PAD_H * 2,
      lineGap: TD_LINE_GAP,
    });
    const rh = Math.max(labelH, valueH) + CELL_PAD_V * 2;

    if (detailY + rh > pageBottom) {
      doc.addPage();
      doc.page.margins.left = MARGIN_H;
      doc.page.margins.right = MARGIN_H;
      doc.page.margins.top = MARGIN_V;
      doc.page.margins.bottom = MARGIN_V;
      detailY = MARGIN_V;
    }

    doc.save().lineWidth(0.5);
    doc.rect(MARGIN_H, detailY, labelColW, rh).stroke();
    doc.rect(MARGIN_H + labelColW, detailY, valueColW, rh).stroke();
    doc.restore();

    useCollegeFont(doc, true);
    doc.fontSize(FS_DETAIL).fillColor('#000000');
    doc.text(label, MARGIN_H + CELL_PAD_H, detailY + CELL_PAD_V, {
      width: labelColW - CELL_PAD_H * 2,
      lineGap: TD_LINE_GAP,
    });
    useCollegeFont(doc, false);
    doc.text(value, MARGIN_H + labelColW + CELL_PAD_H, detailY + CELL_PAD_V, {
      width: valueColW - CELL_PAD_H * 2,
      lineGap: TD_LINE_GAP,
    });
    detailY += rh;
  }
  doc.y = detailY + 8;

  /* ── Student-wise table ───────────────────────────────────────── */
  const sortedPapers = [...papers].sort((a, b) => a.paperIndex - b.paperIndex);
  const colWidths: [number, number, number, number] = [
    COL_NO_W,
    COL_REG_W,
    COL_NAME_W,
    contentW - COL_NO_W - COL_REG_W - COL_NAME_W,
  ];
  const [, wReg, wName, wProb] = colWidths;

  const startTablePage = (): void => {
    doc.addPage();
    doc.page.margins.left = MARGIN_H;
    doc.page.margins.right = MARGIN_H;
    doc.page.margins.top = MARGIN_V;
    doc.page.margins.bottom = MARGIN_V;
    doc.y = MARGIN_V + drawTableHeader(doc, MARGIN_H, MARGIN_V, colWidths);
  };

  // Initial header; if the details block already filled the page,
  // the table starts on a fresh page instead of straddling the break.
  const headerProbeH =
    tableHeaderHeight(doc, colWidths);
  if (doc.y + headerProbeH + 30 > pageBottom) {
    startTablePage();
  } else {
    // Pin doc.y explicitly: doc.text() inside the draw calls also
    // advances doc.y, so += would double-count the height.
    const headerY = doc.y;
    doc.y = headerY + drawTableHeader(doc, MARGIN_H, headerY, colWidths);
  }

  // Height available to a row on a fresh page (below the repeated header).
  const freshPageRowBudget = pageBottom - MARGIN_V - headerProbeH;

  for (const paper of sortedPapers) {
    const register = paper.registerNumber?.trim() || '—';
    const nameH = cellTextHeight(doc, paper.studentName, wName);
    const regH = cellTextHeight(doc, register, wReg);
    const identityH = Math.max(nameH, regH);

    let remaining = buildProblemsText(paper, unitMap);
    let firstSlice = true;

    while (remaining || firstSlice) {
      const problemsH = remaining
        ? cellTextHeight(doc, remaining, wProb)
        : 0;
      const rowH =
        Math.max(problemsH, firstSlice ? identityH : 0) + CELL_PAD_V * 2;
      const availH = pageBottom - doc.y;

      if (rowH <= availH) {
        const sliceY = doc.y;
        drawRowSlice(
          doc,
          MARGIN_H,
          sliceY,
          colWidths,
          {
            slNo: firstSlice ? `${paper.paperIndex}.` : '',
            register: firstSlice ? register : '',
            name: firstSlice ? paper.studentName : '',
            problems: remaining,
          },
          rowH,
        );
        doc.y = sliceY + rowH;
        remaining = '';
        break;
      }

      // Whole row fits on a fresh page: move it there intact rather
      // than splitting it across the break.
      if (firstSlice && rowH <= freshPageRowBudget) {
        startTablePage();
        continue;
      }

      // Row is taller than a page (or this is a continuation): split
      // the problems text at a word boundary to fill this page.
      const minSliceH = CELL_PAD_V * 2 + FS_TD * 2;
      if (availH < minSliceH) {
        startTablePage();
        continue;
      }
      // The identity cells must fit whole in the first slice.
      if (
        firstSlice &&
        identityH + CELL_PAD_V * 2 > availH &&
        identityH + CELL_PAD_V * 2 <= freshPageRowBudget
      ) {
        startTablePage();
        continue;
      }
      const budgetH = availH - CELL_PAD_V * 2;
      const { head, rest } = splitProblemsToFit(doc, remaining, wProb, budgetH);
      if (!head) {
        startTablePage();
        continue;
      }
      const sliceH =
        Math.max(
          cellTextHeight(doc, head, wProb),
          firstSlice ? identityH : 0,
        ) +
        CELL_PAD_V * 2;
      const sliceY = doc.y;
      const drawnH = Math.min(sliceH, availH);
      drawRowSlice(
        doc,
        MARGIN_H,
        sliceY,
        colWidths,
        {
          slNo: firstSlice ? `${paper.paperIndex}.` : '',
          register: firstSlice ? register : '',
          name: firstSlice ? paper.studentName : '',
          problems: head,
        },
        drawnH,
      );
      remaining = rest;
      firstSlice = false;
      if (remaining) startTablePage();
      else doc.y = sliceY + drawnH;
    }
  }

  return finalizePdf(doc);
}

/** Measured header height without drawing (for page-break decisions). */
function tableHeaderHeight(
  doc: PdfDoc,
  colWidths: [number, number, number, number],
): number {
  useCollegeFont(doc, true);
  doc.fontSize(FS_TH);
  const headings = [
    'Sl. No',
    'Register Number',
    'Name of the Student',
    'Individual Problems',
  ];
  return (
    Math.max(
      ...headings.map((text, i) =>
        doc.heightOfString(text, {
          width: colWidths[i] - CELL_PAD_H * 2,
          lineGap: TD_LINE_GAP,
        }),
      ),
    ) +
    CELL_PAD_V * 2
  );
}

export async function streamConsolidatedPdf(
  res: Response,
  papers: StudentPaperDetail[],
  assignment: AssignmentRow,
  subject: SubjectInfo,
  unitMap: UnitMap,
): Promise<void> {
  const buffer = await generateConsolidatedPdfBuffer(
    papers,
    assignment,
    subject,
    unitMap,
  );
  const safeName = sanitizeFilename(assignment.assignmentName);
  sendPdfBuffer(res, buffer, `assignment_${safeName}_consolidated`);
}
