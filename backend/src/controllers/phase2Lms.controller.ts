import { NextFunction, Request, Response } from "express";
import multer, { FileFilterCallback, MulterError } from "multer";
import {
  ResourceFileInfo,
  createDiscussion,
  createResource,
  deleteDiscussion,
  deleteDiscussionReply,
  deleteResource,
  getDiscussion,
  getResourceFileForStaff,
  getResourceFileForStudent,
  getStaffAttendance,
  getStaffGradebook,
  getStudentAttendance,
  getStudentGrades,
  listDiscussions,
  listStaffResources,
  listStudentResources,
  markStaffAttendance,
  replyToDiscussion,
  updateDiscussion,
} from "../services/phase2Lms.service";
import {
  deleteStoredFileByKey,
  persistUploadedFile,
  readStoredFile,
} from "../services/storage.service";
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
 * Phase-2 LMS handlers: attendance, gradebook, subject resources,
 * discussions. Envelope matches the rest of the API:
 * { success: true, ... } / { success: false, message }.
 */

/* ------------------------------------------------------------------ */
/* Resource upload (same storage path as class assignment files)      */
/* ------------------------------------------------------------------ */

const resourceUpload = multer({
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

function runResourceUpload(req: Request, res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    resourceUpload.single("file")(req, res, async (error: unknown) => {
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
            "Failed to persist resource to durable storage; keeping local copy:",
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

function invalidId(res: Response, label: string): void {
  res.status(400).json({ success: false, message: `Invalid ${label}` });
}

async function streamResourceFile(
  res: Response,
  info: ResourceFileInfo
): Promise<void> {
  let body: Buffer;
  try {
    body = await readStoredFile(info.storedFileName);
  } catch {
    throw new NotFoundError("File no longer available, please upload again");
  }
  const safeName = info.fileName.replace(/["\r\n]/g, "_") || "resource";
  res.setHeader("Content-Type", info.mimeType);
  res.setHeader("Content-Length", body.length);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(info.fileName)}`
  );
  res.send(body);
}

/* ------------------------------------------------------------------ */
/* Attendance                                                          */
/* ------------------------------------------------------------------ */

export async function getStaffAttendanceHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await getStaffAttendance(
      req.user!.id,
      req.user!.role,
      req.query.subjectId,
      req.query.date
    );
    res.json({ success: true, ...result });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function markStaffAttendanceHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await markStaffAttendance(
      req.user!.id,
      req.user!.role,
      req.body ?? {}
    );
    res.json({ success: true, ...result });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function getStudentAttendanceHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await getStudentAttendance(req.user!.id);
    res.json({ success: true, ...result });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* ------------------------------------------------------------------ */
/* Gradebook                                                           */
/* ------------------------------------------------------------------ */

export async function getStaffGradebookHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await getStaffGradebook(
      req.user!.id,
      req.user!.role,
      req.query.subjectId
    );
    res.json({ success: true, ...result });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function getStudentGradesHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await getStudentGrades(req.user!.id);
    res.json({ success: true, ...result });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* ------------------------------------------------------------------ */
/* Resources                                                           */
/* ------------------------------------------------------------------ */

export async function createResourceHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    // Multipart (file + fields) or JSON (link). Multer only runs for
    // multipart requests; JSON bodies are already parsed.
    const isMultipart = (req.headers["content-type"] ?? "").includes(
      "multipart/form-data"
    );
    if (isMultipart) {
      await runResourceUpload(req, res);
    }
    const file = req.file
      ? {
          originalName: req.file.originalname,
          storedFileName: req.file.filename,
          mimeType: req.file.mimetype,
          fileSize: req.file.size,
        }
      : null;
    try {
      const resource = await createResource(
        req.user!.id,
        req.user!.role,
        req.body ?? {},
        file
      );
      res.status(201).json({ success: true, resource });
    } catch (error) {
      await cleanupUploadedFile(req);
      throw error;
    }
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function listStaffResourcesHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const resources = await listStaffResources(
      req.user!.id,
      req.user!.role,
      req.query.subjectId
    );
    res.json({ success: true, resources });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function listStudentResourcesHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const resources = await listStudentResources(
      req.user!.id,
      req.query.subjectId
    );
    res.json({ success: true, resources });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function deleteResourceHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "resource id");
    await deleteResource(id, req.user!.id, req.user!.role);
    res.json({ success: true, message: "Resource deleted" });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function downloadStaffResourceHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "resource id");
    const info = await getResourceFileForStaff(
      id,
      req.user!.id,
      req.user!.role
    );
    await streamResourceFile(res, info);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function downloadStudentResourceHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "resource id");
    const info = await getResourceFileForStudent(id, req.user!.id);
    await streamResourceFile(res, info);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/* ------------------------------------------------------------------ */
/* Discussions                                                         */
/* ------------------------------------------------------------------ */

function discussionHandlers(kind: "staff" | "student") {
  return {
    list: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const threads = await listDiscussions(
          req.user!.id,
          req.user!.role,
          kind,
          req.query.subjectId
        );
        res.json({ success: true, threads });
      } catch (error) {
        handleKnownError(error, res, next);
      }
    },
    create: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const thread = await createDiscussion(
          req.user!.id,
          req.user!.role,
          kind,
          req.body ?? {}
        );
        res.status(201).json({ success: true, thread });
      } catch (error) {
        handleKnownError(error, res, next);
      }
    },
    get: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { id } = req.params;
        if (!isUuid(id)) return invalidId(res, "discussion id");
        const detail = await getDiscussion(
          id,
          req.user!.id,
          req.user!.role,
          kind
        );
        res.json({ success: true, ...detail });
      } catch (error) {
        handleKnownError(error, res, next);
      }
    },
    reply: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { id } = req.params;
        if (!isUuid(id)) return invalidId(res, "discussion id");
        const reply = await replyToDiscussion(
          id,
          req.user!.id,
          req.user!.role,
          kind,
          req.body ?? {}
        );
        res.status(201).json({ success: true, reply });
      } catch (error) {
        handleKnownError(error, res, next);
      }
    },
    remove: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { id } = req.params;
        if (!isUuid(id)) return invalidId(res, "discussion id");
        await deleteDiscussion(id, req.user!.id, req.user!.role, kind);
        res.json({ success: true, message: "Discussion deleted" });
      } catch (error) {
        handleKnownError(error, res, next);
      }
    },
    removeReply: async (
      req: Request,
      res: Response,
      next: NextFunction
    ) => {
      try {
        const { id, replyId } = req.params;
        if (!isUuid(id)) return invalidId(res, "discussion id");
        if (!isUuid(replyId)) return invalidId(res, "reply id");
        await deleteDiscussionReply(
          id,
          replyId,
          req.user!.id,
          req.user!.role,
          kind
        );
        res.json({ success: true, message: "Reply deleted" });
      } catch (error) {
        handleKnownError(error, res, next);
      }
    },
  };
}

export const staffDiscussionHandlers = discussionHandlers("staff");
export const studentDiscussionHandlers = discussionHandlers("student");

export async function updateDiscussionHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    if (!isUuid(id)) return invalidId(res, "discussion id");
    const thread = await updateDiscussion(
      id,
      req.user!.id,
      req.user!.role,
      req.body ?? {}
    );
    res.json({ success: true, thread });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}
