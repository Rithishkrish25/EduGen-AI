import { NextFunction, Request, Response } from "express";
import fs from "fs";
import multer, { FileFilterCallback, MulterError } from "multer";
import {
  PeerGroupUnavailableError,
  addGroupMemberAsStaff,
  allocatePeerReviewsForAssignment,
  assertStudentCanGroupSubmit,
  createGroupAsStaff,
  createGroupAsStudent,
  deleteGroupAsStaff,
  getGroupSubmissionFileForStudent,
  getPeerReviewFileForStudent,
  getStaffPeerGroupOverview,
  getStudentPeerGroupOverview,
  joinGroupAsStudent,
  leaveGroupAsStudent,
  listPeerReviewsForStaff,
  listPeerReviewsForStudent,
  removeGroupMemberAsStaff,
  submitGroupAssignment,
  submitPeerReview,
  updatePeerGroupSettings,
} from "../services/peerGroup.service";
import { SubmissionFileInfo } from "../services/classAssignment.service";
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
 * Canvas-style peer review + group assignments for Class Assignments
 * (migration 028). Mounted under /api/staff and /api/student next to
 * classAssignment.routes; see peerGroup.routes.ts for the path list.
 * When migration 028 is not applied yet, reads return defaults with
 * available:false and mutations answer 503 (deploy-before-migration).
 */

function handlePeerGroupError(
  error: unknown,
  res: Response,
  next: NextFunction
): void {
  if (error instanceof PeerGroupUnavailableError) {
    res.status(503).json({ success: false, message: error.message });
    return;
  }
  handleKnownError(error, res, next);
}

function invalidId(res: Response, label: string): void {
  res.status(400).json({ success: false, message: `Invalid ${label}` });
}

async function streamFile(res: Response, info: SubmissionFileInfo): Promise<void> {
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
/* Group submission upload (same storage path as class assignments)   */
/* ------------------------------------------------------------------ */

const groupUpload = multer({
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

function runGroupUpload(req: Request, res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    groupUpload.single("file")(req, res, async (error: unknown) => {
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
          console.error(
            "Failed to persist group submission to durable storage; keeping local copy:",
            persistError instanceof Error ? persistError.message : "unknown error"
          );
        }
      }
      resolve();
    });
  });
}

/* ------------------------------------------------------------------ */
/* Staff handlers                                                      */
/* ------------------------------------------------------------------ */

export async function getStaffPeerGroupHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    const overview = await getStaffPeerGroupOverview(
      req.params.id,
      req.user!.id,
      req.user!.role
    );
    res.json({ success: true, ...overview });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function updatePeerGroupSettingsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    const settings = await updatePeerGroupSettings(
      req.params.id,
      req.user!.id,
      req.user!.role,
      req.body ?? {}
    );
    res.json({ success: true, settings });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function createGroupStaffHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    const group = await createGroupAsStaff(
      req.params.id,
      req.user!.id,
      req.user!.role,
      req.body ?? {}
    );
    res.status(201).json({ success: true, group });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function deleteGroupStaffHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    if (!isUuid(req.params.groupId)) return invalidId(res, "group id");
    await deleteGroupAsStaff(
      req.params.id,
      req.params.groupId,
      req.user!.id,
      req.user!.role
    );
    res.json({ success: true, message: "Group deleted" });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function addGroupMemberStaffHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    if (!isUuid(req.params.groupId)) return invalidId(res, "group id");
    const group = await addGroupMemberAsStaff(
      req.params.id,
      req.params.groupId,
      req.user!.id,
      req.user!.role,
      req.body ?? {}
    );
    res.json({ success: true, group });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function removeGroupMemberStaffHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    if (!isUuid(req.params.groupId)) return invalidId(res, "group id");
    if (!isUuid(req.params.studentId)) return invalidId(res, "student id");
    await removeGroupMemberAsStaff(
      req.params.id,
      req.params.groupId,
      req.params.studentId,
      req.user!.id,
      req.user!.role
    );
    res.json({ success: true, message: "Member removed" });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function allocatePeerReviewsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    const result = await allocatePeerReviewsForAssignment(
      req.params.id,
      req.user!.id,
      req.user!.role
    );
    res.json({ success: true, ...result });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function listStaffPeerReviewsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    const result = await listPeerReviewsForStaff(
      req.params.id,
      req.user!.id,
      req.user!.role
    );
    res.json({ success: true, ...result });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

/* ------------------------------------------------------------------ */
/* Student handlers                                                    */
/* ------------------------------------------------------------------ */

export async function getStudentPeerGroupHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    const overview = await getStudentPeerGroupOverview(
      req.params.id,
      req.user!.id
    );
    res.json({ success: true, ...overview });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function createGroupStudentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    const group = await createGroupAsStudent(
      req.params.id,
      req.user!.id,
      req.body ?? {}
    );
    res.status(201).json({ success: true, group });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function joinGroupStudentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    if (!isUuid(req.params.groupId)) return invalidId(res, "group id");
    const group = await joinGroupAsStudent(
      req.params.id,
      req.params.groupId,
      req.user!.id
    );
    res.json({ success: true, group });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function leaveGroupStudentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    if (!isUuid(req.params.groupId)) return invalidId(res, "group id");
    await leaveGroupAsStudent(req.params.id, req.params.groupId, req.user!.id);
    res.json({ success: true, message: "You left the group" });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function groupSubmitHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    // Reject non-group / past-deadline before writing any file.
    await assertStudentCanGroupSubmit(req.params.id, req.user!.id);
    await runGroupUpload(req, res);
    const file = req.file;
    if (!file) {
      res.status(400).json({ success: false, message: "A file is required" });
      return;
    }
    let fileHash: string | null = null;
    try {
      fileHash = sha256Hex(await fs.promises.readFile(file.path));
    } catch (hashError) {
      console.error("Failed to hash group submission file:", hashError);
    }
    try {
      const submission = await submitGroupAssignment(
        req.params.id,
        req.user!.id,
        {
          originalName: file.originalname,
          storedFileName: file.filename,
          mimeType: file.mimetype,
          fileSize: file.size,
          fileHash,
        }
      );
      res.status(201).json({ success: true, submission });
    } catch (error) {
      if (file.filename) {
        await deleteStoredFileByKey(file.filename).catch(() => undefined);
      }
      throw error;
    }
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function downloadGroupSubmissionHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    const info = await getGroupSubmissionFileForStudent(
      req.params.id,
      req.user!.id
    );
    await streamFile(res, info);
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function listStudentPeerReviewsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    const result = await listPeerReviewsForStudent(req.params.id, req.user!.id);
    res.json({ success: true, ...result });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function submitPeerReviewHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    if (!isUuid(req.params.reviewId)) return invalidId(res, "peer review id");
    const review = await submitPeerReview(
      req.params.id,
      req.params.reviewId,
      req.user!.id,
      req.body ?? {}
    );
    res.json({ success: true, review });
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}

export async function downloadPeerReviewFileHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!isUuid(req.params.id)) return invalidId(res, "assignment id");
    if (!isUuid(req.params.reviewId)) return invalidId(res, "peer review id");
    const info = await getPeerReviewFileForStudent(
      req.params.id,
      req.params.reviewId,
      req.user!.id
    );
    await streamFile(res, info);
  } catch (error) {
    handlePeerGroupError(error, res, next);
  }
}
