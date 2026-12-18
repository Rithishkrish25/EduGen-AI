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
  VerticalAlign,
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
  unitTitleFor,
  type AssignmentSubjectInfo,
  type AssignmentUnitMap,
} from './assignmentFormat';

type SubjectInfo = AssignmentSubjectInfo;
type UnitMap = AssignmentUnitMap;

/* Times New Roman throughout, matching the question paper / PDF sheet. */
const FONT = 'Times New Roman';

function run(
  text: string,
  opts: { bold?: boolean; italic?: boolean; size?: number; color?: string } = {},
): TextRun {
  return new TextRun({
    text,
    font: FONT,
    bold: opts.bold ?? false,
    italics: opts.italic ?? false,
    size: opts.size ?? 22, // half-points: 22 = 11 pt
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
const NO_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  bottom: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  right: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'auto' },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: 'auto' },
};

function headerLine(text: string, size: number, after = 20): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 0, after },
    children: [run(text, { bold: true, size })],
  });
}

function ruleParagraph(after = 100): Paragraph {
  return new Paragraph({
    spacing: { before: 0, after },
    border: {
      bottom: { style: BorderStyle.SINGLE, size: 6, color: '000000', space: 1 },
    },
    children: [],
  });
}

/* A4 width minus 0.7in margins, in twips (DXA). Fixed DXA column
   widths — percentage widths alone render as equal columns in some
   Word/LibreOffice versions. */
const CONTENT_W = 9890;
const DETAIL_LABEL_W = Math.round(CONTENT_W * 0.38);
const DETAIL_VALUE_W = CONTENT_W - DETAIL_LABEL_W;
const QUESTION_BODY_W = Math.round(CONTENT_W * 0.78);
const QUESTION_META_W = CONTENT_W - QUESTION_BODY_W;

function detailCell(text: string, bold: boolean, widthDxa: number): TableCell {
  return new TableCell({
    borders: ALL_BORDERS,
    width: { size: widthDxa, type: WidthType.DXA },
    margins: { top: 50, bottom: 50, left: 110, right: 110 },
    children: [
      new Paragraph({
        spacing: { before: 0, after: 0, line: 276 },
        children: [run(text, { bold, size: 21 })],
      }),
    ],
  });
}

/**
 * Individual student assignment sheet (DOCX mirror of the PDF):
 * institutional header, ASSIGNMENT SHEET title, bordered details
 * table, instructions, then numbered justified questions with the
 * marks/CO meta on one right-aligned line. ZIP reuses this generator.
 */
export async function generatePaperDocxBuffer(
  paper: StudentPaperDetail,
  assignment: AssignmentRow,
  subject: SubjectInfo,
  unitMap: UnitMap,
): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [];

  /* ── Institutional header ─────────────────────────────────────── */
  children.push(headerLine(INSTITUTION_NAME, 32));
  children.push(headerLine(INSTITUTION_TYPE, 21));
  const dept = departmentHeading(subject.department_name);
  if (dept) children.push(headerLine(dept, 23, 60));
  children.push(ruleParagraph(80));
  children.push(headerLine('ASSIGNMENT SHEET', 24, 60));
  children.push(ruleParagraph(160));

  /* ── Details table ────────────────────────────────────────────── */
  children.push(
    new Table({
      width: { size: CONTENT_W, type: WidthType.DXA },
      columnWidths: [DETAIL_LABEL_W, DETAIL_VALUE_W],
      layout: TableLayoutType.FIXED,
      rows: assignmentDetailRows(assignment, subject, { paper }).map(
        ([label, value]) =>
          new TableRow({
            cantSplit: false,
            children: [
              detailCell(label, true, DETAIL_LABEL_W),
              detailCell(value, false, DETAIL_VALUE_W),
            ],
          }),
      ),
    }),
  );
  children.push(new Paragraph({ spacing: { before: 140, after: 0 }, children: [] }));

  /* ── Instructions ─────────────────────────────────────────────── */
  children.push(
    new Paragraph({
      spacing: { before: 0, after: 40 },
      children: [run('Instructions:', { bold: true, size: 21 })],
    }),
  );
  children.push(
    new Paragraph({
      alignment: AlignmentType.JUSTIFIED,
      spacing: { before: 0, after: 200, line: 288 },
      children: [run(instructionsText(assignment), { size: 21 })],
    }),
  );

  /* ── Questions: borderless 2-column rows so the meta stays on one
        right-aligned line beside the justified question text ────── */
  for (const question of sortedQuestions(paper)) {
    const meta = questionMeta(question, unitMap);
    const unitTitle = unitTitleFor(question, unitMap);

    const bodyParas: Paragraph[] = [
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        spacing: { before: 0, after: 0, line: 288 },
        indent: { left: 420, hanging: 420 },
        children: [
          run(`${question.questionIndex}.  ${questionTextOrPlaceholder(question)}`),
        ],
      }),
    ];
    if (unitTitle) {
      bodyParas.push(
        new Paragraph({
          spacing: { before: 30, after: 0 },
          indent: { left: 420 },
          children: [run(unitTitle, { italic: true, size: 18, color: '444444' })],
        }),
      );
    }

    children.push(
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        columnWidths: [QUESTION_BODY_W, QUESTION_META_W],
        layout: TableLayoutType.FIXED,
        borders: NO_BORDERS,
        rows: [
          new TableRow({
            cantSplit: false,
            children: [
              new TableCell({
                borders: NO_BORDERS,
                width: { size: QUESTION_BODY_W, type: WidthType.DXA },
                margins: { top: 0, bottom: 0, left: 0, right: 140 },
                verticalAlign: VerticalAlign.TOP,
                children: bodyParas,
              }),
              new TableCell({
                borders: NO_BORDERS,
                width: { size: QUESTION_META_W, type: WidthType.DXA },
                margins: { top: 0, bottom: 0, left: 0, right: 0 },
                verticalAlign: VerticalAlign.TOP,
                children: [
                  new Paragraph({
                    alignment: AlignmentType.RIGHT,
                    spacing: { before: 0, after: 0 },
                    children: meta ? [run(meta, { size: 20 })] : [],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    );
    children.push(new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }));
  }

  /* ── End mark, as on the question paper ───────────────────────── */
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 60, after: 0 },
      children: [run('*****', { bold: true, size: 21 })],
    }),
  );

  const doc = new Document({
    styles: {
      default: {
        document: { run: { font: FONT, size: 22 } },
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
              top: convertInchesToTwip(0.7),
              bottom: convertInchesToTwip(0.7),
              left: convertInchesToTwip(0.7),
              right: convertInchesToTwip(0.7),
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

export async function streamPaperDocx(
  res: Response,
  paper: StudentPaperDetail,
  assignment: AssignmentRow,
  subject: SubjectInfo,
  unitMap: UnitMap,
): Promise<void> {
  const buffer = await generatePaperDocxBuffer(paper, assignment, subject, unitMap);
  const safeName = sanitizeFilename(`${assignment.assignmentName}_${paper.studentName}`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}.docx"`);
  res.setHeader('Content-Length', String(buffer.length));
  res.send(buffer);
}
