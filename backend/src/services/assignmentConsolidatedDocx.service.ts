import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
  convertInchesToTwip,
} from 'docx';
import { Response } from 'express';
import { sanitizeFilename } from './pdf.service';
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

type SubjectInfo = AssignmentSubjectInfo;
type UnitMap = AssignmentUnitMap;

/* Times New Roman throughout, matching the question paper / PDF sheet. */
const FONT = 'Times New Roman';

function run(
  text: string,
  opts: { bold?: boolean; size?: number; color?: string } = {},
): TextRun {
  return new TextRun({
    text,
    font: FONT,
    bold: opts.bold ?? false,
    size: opts.size ?? 18, // half-points: 18 = 9 pt
    color: opts.color,
  });
}

const THIN_BORDER = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
const ALL_BORDERS = {
  top: THIN_BORDER,
  bottom: THIN_BORDER,
  left: THIN_BORDER,
  right: THIN_BORDER,
};

/* A4 width minus 0.55in margins, in twips (DXA). Fixed DXA column
   widths — percentage widths alone render as equal columns in some
   Word/LibreOffice versions. */
const CONTENT_W = 10322;
const DETAIL_LABEL_W = Math.round(CONTENT_W * 0.38);
const DETAIL_VALUE_W = CONTENT_W - DETAIL_LABEL_W;
const COL_SLNO_W = Math.round(CONTENT_W * 0.05);
const COL_REG_W = Math.round(CONTENT_W * 0.18);
const COL_NAME_W = Math.round(CONTENT_W * 0.22);
const COL_PROB_W = CONTENT_W - COL_SLNO_W - COL_REG_W - COL_NAME_W;

function cell(
  text: string,
  opts: {
    bold?: boolean;
    size?: number;
    widthDxa?: number;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
  } = {},
): TableCell {
  return new TableCell({
    borders: ALL_BORDERS,
    width:
      opts.widthDxa != null
        ? { size: opts.widthDxa, type: WidthType.DXA }
        : undefined,
    margins: { top: 50, bottom: 50, left: 80, right: 80 },
    children: [
      new Paragraph({
        alignment: opts.align ?? AlignmentType.LEFT,
        spacing: { before: 0, after: 0, line: 264 },
        children: [run(text, { bold: opts.bold, size: opts.size })],
      }),
    ],
  });
}

function headerLine(text: string, size: number, bold: boolean, after = 40): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 0, after },
    children: [run(text, { bold, size })],
  });
}

/**
 * Consolidated student-wise assignment sheet (DOCX mirror of the PDF,
 * Ramco reference format). Due date is dd.mm.yyyy and each problem
 * carries its marks/CO meta, matching the individual sheets.
 */
export async function generateConsolidatedDocxBuffer(
  papers: StudentPaperDetail[],
  assignment: AssignmentRow,
  subject: SubjectInfo,
  unitMap: UnitMap,
): Promise<Buffer> {
  const sortedPapers = [...papers].sort((a, b) => a.paperIndex - b.paperIndex);
  const children: (Paragraph | Table)[] = [];

  /* ── Institutional header ─────────────────────────────────────── */
  children.push(headerLine(INSTITUTION_NAME, 28, true));
  children.push(headerLine(INSTITUTION_TYPE, 20, true));
  const dept = departmentHeading(subject.department_name);
  if (dept) children.push(headerLine(dept, 21, true, 80));
  children.push(headerLine('ASSIGNMENT SHEET', 22, true, 120));

  /* ── Academic details — two-column bordered table ─────────────── */
  const detailRows = assignmentDetailRows(assignment, subject, {
    maxMarks: uniformTotalMarks(papers),
  });
  if (assignment.instructions?.trim()) {
    detailRows.push(['Instructions', instructionsText(assignment)]);
  }

  children.push(
    new Table({
      width: { size: CONTENT_W, type: WidthType.DXA },
      columnWidths: [DETAIL_LABEL_W, DETAIL_VALUE_W],
      layout: TableLayoutType.FIXED,
      rows: detailRows.map(
        ([label, value]) =>
          new TableRow({
            cantSplit: false,
            children: [
              cell(label, { bold: true, size: 19, widthDxa: DETAIL_LABEL_W }),
              cell(value, { size: 19, widthDxa: DETAIL_VALUE_W }),
            ],
          }),
      ),
    }),
  );
  children.push(new Paragraph({ spacing: { before: 120, after: 0 }, children: [] }));

  /* ── Student-wise table (header repeats on every page) ────────── */
  const headerRow = new TableRow({
    tableHeader: true,
    children: [
      cell('Sl. No', { bold: true, widthDxa: COL_SLNO_W, align: AlignmentType.CENTER }),
      cell('Register Number', { bold: true, widthDxa: COL_REG_W }),
      cell('Name of the Student', { bold: true, widthDxa: COL_NAME_W }),
      cell('Individual Problems', { bold: true, widthDxa: COL_PROB_W }),
    ],
  });

  const dataRows = sortedPapers.map((paper) => {
    const problemParas = sortedQuestions(paper).map((q) => {
      const meta = questionMeta(q, unitMap);
      return new Paragraph({
        spacing: { before: 0, after: 60, line: 264 },
        children: [
          run(
            `${q.questionIndex}. ${questionTextOrPlaceholder(q)}${meta ? ` ${meta}` : ''}`,
          ),
        ],
      });
    });
    if (problemParas.length === 0) {
      problemParas.push(new Paragraph({ children: [run('')] }));
    }

    return new TableRow({
      // Long problem lists may split across pages instead of forcing
      // the whole row onto one page.
      cantSplit: false,
      children: [
        cell(`${paper.paperIndex}.`, { widthDxa: COL_SLNO_W }),
        cell(paper.registerNumber?.trim() || '—', { widthDxa: COL_REG_W }),
        cell(paper.studentName, { widthDxa: COL_NAME_W }),
        new TableCell({
          borders: ALL_BORDERS,
          width: { size: COL_PROB_W, type: WidthType.DXA },
          margins: { top: 50, bottom: 50, left: 80, right: 80 },
          children: problemParas,
        }),
      ],
    });
  });

  children.push(
    new Table({
      width: { size: CONTENT_W, type: WidthType.DXA },
      columnWidths: [COL_SLNO_W, COL_REG_W, COL_NAME_W, COL_PROB_W],
      layout: TableLayoutType.FIXED,
      rows: [headerRow, ...dataRows],
    }),
  );

  const doc = new Document({
    styles: {
      default: {
        document: { run: { font: FONT, size: 18 } },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: convertInchesToTwip(8.27), // A4
              height: convertInchesToTwip(11.69),
            },
            margin: {
              top: convertInchesToTwip(0.55),
              bottom: convertInchesToTwip(0.55),
              left: convertInchesToTwip(0.55),
              right: convertInchesToTwip(0.55),
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  run('Page ', { size: 16, color: '666666' }),
                  new TextRun({
                    font: FONT,
                    size: 16,
                    color: '666666',
                    children: [PageNumber.CURRENT],
                  }),
                  run(' of ', { size: 16, color: '666666' }),
                  new TextRun({
                    font: FONT,
                    size: 16,
                    color: '666666',
                    children: [PageNumber.TOTAL_PAGES],
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

export async function streamConsolidatedDocx(
  res: Response,
  papers: StudentPaperDetail[],
  assignment: AssignmentRow,
  subject: SubjectInfo,
  unitMap: UnitMap,
): Promise<void> {
  const buffer = await generateConsolidatedDocxBuffer(
    papers,
    assignment,
    subject,
    unitMap,
  );
  const safeName = sanitizeFilename(assignment.assignmentName);
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="assignment_${safeName}_consolidated.docx"`,
  );
  res.setHeader('Content-Length', String(buffer.length));
  res.send(buffer);
}
