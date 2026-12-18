import { NextFunction, Request, Response } from "express";
import {
  createAssignment,
  updateAssignment,
  deleteAssignment,
  getAssignment,
  listAssignments,
  triggerGeneration,
  getGenerationStatus,
  regenerateFailed,
  publishAssignment,
  completeAssignment,
  listPapers,
  getPaperDetail,
  listEnrollableStudents,
} from "../services/assignmentGeneration.service";
import {
  listApprovedCompletedDocumentsForSubject,
  toSafeDocument,
} from "../services/document.service";
import { ensureStaffOrAdminSubjectAccess } from "../services/academicContent.service";
import { handleKnownError, ConflictError, NotFoundError } from "../utils/errors";
import { isUuid } from "../utils/validation";
import { parsePagination } from "../utils/pagination";
import { pool } from "../config/database";
import { streamPaperPdf } from "../services/assignmentPdf.service";
import { streamPaperDocx } from "../services/assignmentDocx.service";
import { buildPdfZip, buildDocxZip } from "../services/assignmentZip.service";
import { sanitizeFilename } from "../services/pdf.service";
import { streamConsolidatedPdf } from "../services/assignmentConsolidatedPdf.service";
import { streamConsolidatedDocx } from "../services/assignmentConsolidatedDocx.service";
import multer from "multer";
import { extractPdfPositionedItems } from "../services/textExtraction.service";
import { ocrStudentListItems } from "../services/studentListOcr.service";
import {
  parseStudentRows,
  PositionedTextItem,
} from "../utils/studentListPdf";

/* -------------------------------------------------------------------------- */
/* Task 9.1 — CRUD handlers                                                   */
/* -------------------------------------------------------------------------- */

export async function createAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { subjectId } = req.body;
    if (!isUuid(subjectId)) {
      res.status(400).json({ success: false, message: "Invalid subjectId" });
      return;
    }

    const assignment = await createAssignment(req.user!.id, req.body);
    res.status(201).json({ success: true, assignment });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function updateAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: "Invalid assignment id" });
      return;
    }

    const assignment = await updateAssignment(assignmentId, req.user!.id, req.body);
    res.json({ success: true, assignment });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function deleteAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: "Invalid assignment id" });
      return;
    }

    await deleteAssignment(assignmentId, req.user!.id, req.user!.role);
    res.status(204).send();
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function getAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: "Invalid assignment id" });
      return;
    }

    const assignment = await getAssignment(assignmentId, req.user!.id, req.user!.role);
    res.json({ success: true, assignment });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function listAssignmentsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const query = req.query as Record<string, string | undefined>;

    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;

    const filters = {
      subjectId: query.subjectId || undefined,
      status: query.status as any || undefined,
      page,
      limit,
    };

    const result = await listAssignments(req.user!.id, filters);
    res.json({
      success: true,
      items: result.items,
      total: result.total,
      page,
      limit,
    });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* -------------------------------------------------------------------------- */
/* Task 9.2 — Generation and lifecycle handlers                               */
/* -------------------------------------------------------------------------- */

export async function triggerGenerationHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: "Invalid assignment id" });
      return;
    }

    const result = await triggerGeneration(assignmentId, req.user!.id, req.user!.role);
    res.status(202).json({
      success: true,
      message: "Generation started",
      unitsWithNoChunks: result.unitsWithNoChunks,
    });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function getGenerationStatusHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: "Invalid assignment id" });
      return;
    }

    const status = await getGenerationStatus(assignmentId, req.user!.id, req.user!.role);
    res.json({ success: true, ...status });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function regenerateFailedHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: "Invalid assignment id" });
      return;
    }

    await regenerateFailed(assignmentId, req.user!.id, req.user!.role);
    res.json({ success: true, message: "Regeneration started" });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function publishAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: "Invalid assignment id" });
      return;
    }

    const assignment = await publishAssignment(assignmentId, req.user!.id, req.user!.role);
    res.json({ success: true, assignment });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function completeAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: "Invalid assignment id" });
      return;
    }

    const assignment = await completeAssignment(assignmentId, req.user!.id, req.user!.role);
    res.json({ success: true, assignment });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* -------------------------------------------------------------------------- */
/* Task 9.3 — Paper query handlers                                            */
/* -------------------------------------------------------------------------- */

export async function listPapersHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: "Invalid assignment id" });
      return;
    }

    const { page, limit } = parsePagination(req.query);

    const result = await listPapers(assignmentId, page, limit);
    res.json({
      success: true,
      papers: result.items,
      total: result.total,
      page,
      limit,
    });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function getPaperDetailHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { assignmentId, paperId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: "Invalid assignment id" });
      return;
    }
    if (!isUuid(paperId)) {
      res.status(400).json({ success: false, message: "Invalid paper id" });
      return;
    }

    const paper = await getPaperDetail(paperId);
    res.json({ success: true, paper });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* -------------------------------------------------------------------------- */
/* Task 9.4 — Supporting lookup handlers                                      */
/* -------------------------------------------------------------------------- */

export async function listAssignmentDocumentsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { subjectId } = req.params;
    if (!isUuid(subjectId)) {
      res.status(400).json({ success: false, message: "Invalid subject id" });
      return;
    }

    await ensureStaffOrAdminSubjectAccess(req.user!.role, req.user!.id, subjectId);

    const rows = await listApprovedCompletedDocumentsForSubject(subjectId);
    const documents = rows.map(toSafeDocument);
    res.json({ success: true, documents });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function listEnrollableStudentsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { subjectId } = req.params;
    if (!isUuid(subjectId)) {
      res.status(400).json({ success: false, message: "Invalid subject id" });
      return;
    }

    await ensureStaffOrAdminSubjectAccess(req.user!.role, req.user!.id, subjectId);

    const students = await listEnrollableStudents(subjectId);
    res.json({ success: true, students });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* -------------------------------------------------------------------------- */
/* Tasks 14.3 — Export handlers                                               */
/* -------------------------------------------------------------------------- */

const EXPORTABLE_STATUSES = ['generated', 'generated_with_errors', 'published', 'completed'];

/**
 * Shared helper: load the assignment, verify exportable status, then resolve
 * the subject row and unit map from the DB.
 */
async function resolveExportContext(assignmentId: string, req: Request) {
  const assignment = await getAssignment(assignmentId, req.user!.id, req.user!.role);

  if (!EXPORTABLE_STATUSES.includes(assignment.status)) {
    throw new ConflictError('Assignment is not ready for export');
  }

  const subjectResult = await pool.query(
    `SELECT sub.id, sub.subject_name, sub.subject_code,
            d.name AS department_name,
            sem.semester_number AS semester
     FROM subjects sub
     JOIN departments d   ON d.id   = sub.department_id
     JOIN semesters   sem ON sem.id = sub.semester_id
     WHERE sub.id = $1`,
    [assignment.subjectId]
  );
  if ((subjectResult.rowCount ?? 0) === 0) {
    throw new NotFoundError('Subject not found');
  }
  const subject = subjectResult.rows[0];

  const unitsResult = await pool.query(
    'SELECT id, unit_number, unit_title FROM units WHERE subject_id = $1',
    [assignment.subjectId]
  );
  const unitMap = new Map<string, { unit_number: number; unit_title: string }>();
  for (const row of unitsResult.rows) {
    unitMap.set(row.id, { unit_number: row.unit_number, unit_title: row.unit_title });
  }

  return { assignment, subject, unitMap };
}

export async function exportPaperPdfHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { assignmentId, paperId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: 'Invalid assignment id' });
      return;
    }
    if (!isUuid(paperId)) {
      res.status(400).json({ success: false, message: 'Invalid paper id' });
      return;
    }

    const { assignment, subject, unitMap } = await resolveExportContext(assignmentId, req);
    const paper = await getPaperDetail(paperId);
    await streamPaperPdf(res, paper, assignment, subject, unitMap);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function exportPaperDocxHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { assignmentId, paperId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: 'Invalid assignment id' });
      return;
    }
    if (!isUuid(paperId)) {
      res.status(400).json({ success: false, message: 'Invalid paper id' });
      return;
    }

    const { assignment, subject, unitMap } = await resolveExportContext(assignmentId, req);
    const paper = await getPaperDetail(paperId);
    await streamPaperDocx(res, paper, assignment, subject, unitMap);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function exportZipPdfHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: 'Invalid assignment id' });
      return;
    }

    const { assignment, subject, unitMap } = await resolveExportContext(assignmentId, req);

    // Load all paper IDs ordered by paper_index
    const papersResult = await pool.query(
      'SELECT id FROM assignment_student_papers WHERE assignment_id = $1 ORDER BY paper_index ASC',
      [assignmentId]
    );
    const papers = await Promise.all(
      papersResult.rows.map((row: { id: string }) => getPaperDetail(row.id))
    );

    const zipBuffer = await buildPdfZip(papers, assignment, subject, unitMap);
    const safeName = sanitizeFilename(assignment.assignmentName);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="assignment_${safeName}.zip"`);
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function exportZipDocxHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: 'Invalid assignment id' });
      return;
    }

    const { assignment, subject, unitMap } = await resolveExportContext(assignmentId, req);

    const papersResult = await pool.query(
      'SELECT id FROM assignment_student_papers WHERE assignment_id = $1 ORDER BY paper_index ASC',
      [assignmentId]
    );
    const papers = await Promise.all(
      papersResult.rows.map((row: { id: string }) => getPaperDetail(row.id))
    );

    const zipBuffer = await buildDocxZip(papers, assignment, subject, unitMap);
    const safeName = sanitizeFilename(assignment.assignmentName);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="assignment_${safeName}_docx.zip"`);
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function exportConsolidatedPdfHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: 'Invalid assignment id' });
      return;
    }

    const { assignment, subject, unitMap } = await resolveExportContext(assignmentId, req);

    const papersResult = await pool.query(
      'SELECT id FROM assignment_student_papers WHERE assignment_id = $1 ORDER BY paper_index ASC',
      [assignmentId]
    );
    const papers = await Promise.all(
      papersResult.rows.map((row: { id: string }) => getPaperDetail(row.id))
    );

    await streamConsolidatedPdf(res, papers, assignment, subject, unitMap);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function exportConsolidatedDocxHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { assignmentId } = req.params;
    if (!isUuid(assignmentId)) {
      res.status(400).json({ success: false, message: 'Invalid assignment id' });
      return;
    }

    const { assignment, subject, unitMap } = await resolveExportContext(assignmentId, req);

    const papersResult = await pool.query(
      'SELECT id FROM assignment_student_papers WHERE assignment_id = $1 ORDER BY paper_index ASC',
      [assignmentId]
    );
    const papers = await Promise.all(
      papersResult.rows.map((row: { id: string }) => getPaperDetail(row.id))
    );

    await streamConsolidatedDocx(res, papers, assignment, subject, unitMap);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* -------------------------------------------------------------------------- */
/* Parse student list from an uploaded PDF                                    */
/* -------------------------------------------------------------------------- */

/**
 * Memory-storage multer instance — PDF is held in req.file.buffer,
 * never written to disk. Only used by parseStudentPdfHandler.
 */
const memUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB max
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are accepted'));
    }
  },
});

/**
 * Parse a student-list PDF and return extracted ManualStudentEntry records.
 *
 * Text-based PDFs are read with pdf.js positioned items (the same
 * extractor syllabus upload uses — the old pdf-parse path rejected
 * current Word/LibreOffice exports). Scanned/image-only PDFs have no
 * text layer at all, so they fall back to OCR (tesseract.js) over the
 * embedded page images; the response then carries `source: "ocr"` so
 * the UI can ask staff to check every row in the preview.
 *
 * Row reconstruction (serial-anchored and register-anchored strategies)
 * lives in utils/studentListPdf.
 */
export function parseStudentPdfHandler(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  memUpload.single('file')(req, res, async (uploadErr: unknown) => {
    try {
      if (uploadErr) {
        res.status(400).json({ success: false, message: (uploadErr as Error).message ?? 'Upload failed' });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ success: false, message: 'No file uploaded' });
        return;
      }

      // ── Step 1: text layer via pdf.js ─────────────────────────────────────
      let textItems: PositionedTextItem[] = [];
      try {
        textItems = await extractPdfPositionedItems(file.buffer);
      } catch {
        res.status(422).json({
          success: false,
          message: 'Could not read the PDF. It may be password-protected or corrupted. Please use the CSV template or Paste option.',
        });
        return;
      }

      let result = parseStudentRows(textItems);
      let source: 'text' | 'ocr' = 'text';

      // ── Step 2: scanned/image-only fallback — OCR the page images ────────
      if (result.students.length === 0) {
        let ocr: Awaited<ReturnType<typeof ocrStudentListItems>> | null = null;
        try {
          ocr = await ocrStudentListItems(file.buffer);
        } catch (ocrError) {
          console.warn(
            '[Assignment] Student-list OCR failed:',
            ocrError instanceof Error ? ocrError.message : ocrError
          );
        }

        if (ocr && ocr.items.length > 0) {
          const ocrResult = parseStudentRows(ocr.items, { preferRegister: true });
          if (ocrResult.students.length > 0) {
            result = ocrResult;
            source = 'ocr';
          }
        }

        if (result.students.length === 0) {
          const scanned = textItems.length === 0;
          res.status(422).json({
            success: false,
            message: scanned
              ? 'This PDF is a scanned image with no text layer, and OCR could not read a student table from it. Please upload a clearer scan, or use the CSV template / Paste option.'
              : 'No student rows (register number + name) could be detected in this PDF. Please check the table format, or use the CSV template / Paste option.',
          });
          return;
        }
      }

      const truncated = result.students.length > 500;
      res.json({
        success: true,
        students: result.students.slice(0, 500),
        truncated,
        total: result.students.length,
        source,
        problemRows: result.problemRows.length > 0 ? result.problemRows : undefined,
      });
    } catch (error) {
      handleKnownError(error, res, next);
    }
  });
}
