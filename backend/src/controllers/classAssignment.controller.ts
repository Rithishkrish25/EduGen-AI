import { NextFunction, Request, Response } from "express";
import fs from "fs";
import multer, { FileFilterCallback, MulterError } from "multer";
import {
  SubmissionFileInfo,
  assertStudentCanSubmit,
  createClassAssignment,
  deleteClassAssignment,
  getStaffClassAssignmentDetail,
  getStudentClassAssignment,
  getSubmissionFileForStaff,
  getSubmissionFileForStudent,
  gradeClassAssignmentSubmission,
  listStaffClassAssignments,
  listStudentClassAssignments,
  submitClassAssignment,
  updateClassAssignment,
} from "../services/classAssignment.service";
import {
  deleteStoredFileByKey,
  persistUploadedFile,
  readStoredFile,
} from "../services/storage.service";
import { sha256Hex } from "../utils/canvasBundle";
import {
  MAX_SUBMISSION_FILE_SIZE_BYTES,
  detectSubmissionFileType,
} from "../utils/classAssignment";
import {
  NotFoundError,
  PayloadTooLargeError,
  UnsupportedMediaTypeError,
  handleKnownError,
} from "../utils/errors";
import {
  ensureUploadDir,
  generateStoredFileName,
  getUploadDir,
} from "../utils/storage";
import { isUuid } from "../utils/validation";

/**
 * Canvas-style class assignments. The existing question-paper
 * assignment generator (/api/staff/assignments) is separate and
 * untouched; these handlers serve /class-assignments only.
 */

/* ------------------------------------------------------------------ */
/* Upload (multer -> local disk, mirrored to private Blob when set,   */
/* same storage path as document uploads; see storage.service)        */
/* ------------------------------------------------------------------ */

const submissionUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => {
      ensureUploadDir();
      callback(null, getUploadDir());
    },
    filename: (_req, file, callback) => {
      callback(null, generateStoredFileName(file.originalname));
    },
  }),
  fileFilter: (
    _req: Request,
    file: Express.Multer.File,
    callback: FileFilterCallback
  ) => {
    // Broad category check here; the assignment's allowedTypes are
    // enforced in the service once the assignment is loaded.
    if (!detectSubmissionFileType(file.originalname, file.mimetype)) {
      callback(
        new UnsupportedMediaTypeError(
          "Unsupported file type. Allowed: PDF, PPT/PPTX, or image (JPG, JPEG, PNG, WEBP)"
        )
      );
      return;
    }
    callback(null, true);
  },
  limits: { fileSize: MAX_SUBMISSION_FILE_SIZE_BYTES, files: 1 },
});

function runSubmissionUpload(req: Request, res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    submissionUpload.single("file")(req, res, async (error: unknown) => {
      if (error) {
        if (error instanceof MulterError && error.code === "LIMIT_FILE_SIZE") {
          reject(
            new PayloadTooLargeError(
              "File exceeds the maximum allowed size of 20MB"
            )
          );
          return;
        }
        if (error instanceof MulterError) {
          reject(new UnsupportedMediaTypeError(error.message));
          return;
        }
        reject(error);
        return;
      }

      const file = req.file;
      if (file?.path && file.filename) {
        try {
          await persistUploadedFile(file.path, file.filename, file.mimetype);
        } catch (persistError) {
          // Local copy exists; log honestly instead of failing upload.
          console.error(
            "Failed to persist submission to durable storage; keeping local copy:",
            persistError instanceof Error ? persistError.message : "unknown error"
          );
        }
      }
      resolve();
    });
  });
}

async function cleanupUploadedFile(req: Request): Promise<void> {
  if (req.file?.filename) {
    await deleteStoredFileByKey(req.file.filename).catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function invalidId(res: Response, label: string): void {
  res.status(400).json({ success: false, message: `Invalid ${label}` });
}

async function streamSubmissionFile(
  res: Response,
  info: SubmissionFileInfo
): Promise<void> {
  let body: Buffer;
  try {
    body = await readStoredFile(info.storedFileName);
  } catch {
    throw new NotFoundError("File no longer available, please upload again");
  }
  const safeName = info.fileName.replace(/["\r\n]/g, "_") || "submission";
  res.setHeader("Content-Type", info.mimeType);
  res.setHeader("Content-Length", body.length);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(info.fileName)}`
  );
  res.send(body);
}

/* ------------------------------------------------------------------ */
/* Staff handlers                                                      */
/* ------------------------------------------------------------------ */

export async function createClassAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const assignment = await createClassAssignment(
      req.user!.id,
      req.user!.role,
      req.body ?? {}
    );
    res.status(201).json({ success: true, assignment });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function listStaffClassAssignmentsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const assignments = await listStaffClassAssignments(
      req.user!.id,
      req.user!.role
    );
    res.json({ success: true, assignments });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function getStaffClassAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    const detail = await getStaffClassAssignmentDetail(
      id,
      req.user!.id,
      req.user!.role
    );
    res.json({ success: true, ...detail });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function updateClassAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    const assignment = await updateClassAssignment(
      id,
      req.user!.id,
      req.user!.role,
      req.body ?? {}
    );
    res.json({ success: true, assignment });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function deleteClassAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    await deleteClassAssignment(id, req.user!.id, req.user!.role);
    res.json({ success: true, message: "Assignment deleted" });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function downloadSubmissionForStaffHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id, submissionId } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    if (!isUuid(submissionId)) return invalidId(res, "submission id");
    const info = await getSubmissionFileForStaff(
      id,
      submissionId,
      req.user!.id,
      req.user!.role
    );
    await streamSubmissionFile(res, info);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function gradeSubmissionHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id, submissionId } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    if (!isUuid(submissionId)) return invalidId(res, "submission id");
    const submission = await gradeClassAssignmentSubmission(
      id,
      submissionId,
      req.user!.id,
      req.user!.role,
      req.body ?? {}
    );
    res.json({ success: true, submission });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* ------------------------------------------------------------------ */
/* Student handlers                                                    */
/* ------------------------------------------------------------------ */

export async function listStudentClassAssignmentsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const assignments = await listStudentClassAssignments(req.user!.id);
    res.json({ success: true, assignments });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function getStudentClassAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    const detail = await getStudentClassAssignment(id, req.user!.id);
    res.json({ success: true, ...detail });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function submitClassAssignmentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");

    // Reject ineligible / past-deadline before writing any file.
    await assertStudentCanSubmit(id, req.user!.id);

    await runSubmissionUpload(req, res);
    const file = req.file;
    if (!file) {
      res.status(400).json({ success: false, message: "A file is required" });
      return;
    }

    // SHA-256 for possible-duplicate detection; a hashing failure
    // must not block the submission (hash stays NULL, name+size
    // fallback applies).
    let fileHash: string | null = null;
    try {
      fileHash = sha256Hex(await fs.promises.readFile(file.path));
    } catch (hashError) {
      console.error("Failed to hash submission file:", hashError);
    }

    try {
      const submission = await submitClassAssignment(id, req.user!.id, {
        originalName: file.originalname,
        storedFileName: file.filename,
        mimeType: file.mimetype,
        fileSize: file.size,
        fileHash,
      });
      res.status(201).json({ success: true, submission });
    } catch (error) {
      await cleanupUploadedFile(req);
      throw error;
    }
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function downloadOwnSubmissionHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "assignment id");
    const info = await getSubmissionFileForStudent(id, req.user!.id);
    await streamSubmissionFile(res, info);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}
