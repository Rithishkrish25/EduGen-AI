import { NextFunction, Request, Response } from "express";
import {
  assertStaffOwnsSubject,
  ensureStaffOrAdminSubjectAccess,
  getUnitById,
} from "../services/academicContent.service";
import { recordAiUsage } from "../services/aiUsage.service";
import { recordAudit } from "../services/audit.service";
import {
  createDocument,
  deleteDocument,
  getDocumentById,
  listDocumentsForSubject,
  setDocumentApproval,
  toSafeDocument,
} from "../services/document.service";
import { processDocument } from "../services/documentProcessing.service";
import { getSubjectForStudent, getSubjectRawById } from "../services/subject.service";
import { getStudentContext } from "../services/studentAccess.service";
import { runDocumentUpload } from "../middleware/upload.middleware";
import { handleKnownError, ConflictError } from "../utils/errors";
import { resolveStoragePath } from "../utils/storage";
import {
  deleteStoredFileByKey,
  FILE_MISSING_MESSAGE,
  readStoredFile,
} from "../services/storage.service";
import {
  isBoolean,
  isUuid,
  isValidDocumentType,
} from "../utils/validation";

export async function listSubjectDocumentsHandler(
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

    const subject = await getSubjectRawById(subjectId);
    if (!subject) {
      res.status(404).json({ success: false, message: "Subject not found" });
      return;
    }

    await ensureStaffOrAdminSubjectAccess(req.user!.role, req.user!.id, subjectId);

    const documents = await listDocumentsForSubject(subjectId);
    res.json({ success: true, documents: documents.map(toSafeDocument) });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function uploadDocumentHandler(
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

    const subject = await getSubjectRawById(subjectId);
    if (!subject) {
      res.status(404).json({ success: false, message: "Subject not found" });
      return;
    }

    await ensureStaffOrAdminSubjectAccess(req.user!.role, req.user!.id, subjectId);

    await runDocumentUpload(req, res);

    const file = req.file;
    if (!file) {
      res.status(400).json({ success: false, message: "A file is required" });
      return;
    }

    if (file.size === 0) {
      await deleteStoredFileByKey(file.filename).catch(() => undefined);
      res.status(400).json({ success: false, message: "The uploaded file is empty" });
      return;
    }

    const { documentType, unitId } = req.body ?? {};

    if (!isValidDocumentType(documentType)) {
      await deleteStoredFileByKey(file.filename).catch(() => undefined);
      res.status(400).json({ success: false, message: "A valid document type is required" });
      return;
    }

    let resolvedUnitId: string | null = null;
    if (isUuid(unitId)) {
      const unit = await getUnitById(unitId);
      if (!unit || unit.subject_id !== subjectId) {
        await deleteStoredFileByKey(file.filename).catch(() => undefined);
        res.status(400).json({ success: false, message: "Unit does not belong to this subject" });
        return;
      }
      resolvedUnitId = unit.id;
    }

    const document = await createDocument({
      subjectId,
      unitId: resolvedUnitId,
      documentType,
      originalFileName: file.originalname,
      storedFileName: file.filename,
      storagePath: resolveStoragePath(file.filename),
      mimeType: file.mimetype,
      fileSize: file.size,
      uploadedBy: req.user!.id,
    });

    const startedAt = Date.now();
    const processing = await processDocument(document.id);

    const processed = await getDocumentById(document.id);
    await recordAiUsage({
      userId: req.user!.id,
      role: req.user!.role,
      feature: "document_embedding",
      subjectId,
      success: processed?.processing_status === "completed",
      durationMs: Date.now() - startedAt,
      errorType: processed?.processing_status === "failed" ? "processing_failed" : null,
    });

    // The document row exists even when processing failed, so the
    // upload itself is 201 — but the message must say plainly when
    // processing failed (and why), never a false "uploaded fine".
    const failed = processed?.processing_status === "failed";
    res.status(201).json({
      success: true,
      message: failed
        ? `Document saved, but processing failed: ${processing.error ?? processed?.processing_error ?? "unknown error"} Fix the file and use Reprocess, or delete it and re-upload.`
        : (processing.syllabusDetection?.message ??
          "Document uploaded and processed successfully"),
      document: {
        ...toSafeDocument(processed ?? document),
        syllabusDetection: processing.syllabusDetection,
      },
    });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function getDocumentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { documentId } = req.params;
    if (!isUuid(documentId)) {
      res.status(400).json({ success: false, message: "Invalid document id" });
      return;
    }

    const document = await getDocumentById(documentId);
    if (!document) {
      res.status(404).json({ success: false, message: "Document not found" });
      return;
    }

    await ensureStaffOrAdminSubjectAccess(req.user!.role, req.user!.id, document.subject_id);

    res.json({ success: true, document: toSafeDocument(document) });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function setDocumentApprovalHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { documentId } = req.params;
    if (!isUuid(documentId)) {
      res.status(400).json({ success: false, message: "Invalid document id" });
      return;
    }

    const document = await getDocumentById(documentId);
    if (!document) {
      res.status(404).json({ success: false, message: "Document not found" });
      return;
    }

    await ensureStaffOrAdminSubjectAccess(req.user!.role, req.user!.id, document.subject_id);

    const { isApproved } = req.body ?? {};
    if (!isBoolean(isApproved)) {
      res.status(400).json({ success: false, message: "isApproved must be true or false" });
      return;
    }

    const updated = await setDocumentApproval(documentId, isApproved);
    res.json({ success: true, document: toSafeDocument(updated!) });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function reprocessDocumentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { documentId } = req.params;
    if (!isUuid(documentId)) {
      res.status(400).json({ success: false, message: "Invalid document id" });
      return;
    }

    const document = await getDocumentById(documentId);
    if (!document) {
      res.status(404).json({ success: false, message: "Document not found" });
      return;
    }

    await ensureStaffOrAdminSubjectAccess(req.user!.role, req.user!.id, document.subject_id);

    if (document.processing_status === "processing") {
      throw new ConflictError("This document is already being processed");
    }

    const startedAt = Date.now();
    const processing = await processDocument(documentId);

    const updated = await getDocumentById(documentId);
    await recordAiUsage({
      userId: req.user!.id,
      role: req.user!.role,
      feature: "document_reprocess",
      subjectId: document.subject_id,
      success: updated?.processing_status === "completed",
      durationMs: Date.now() - startedAt,
      errorType: updated?.processing_status === "failed" ? "processing_failed" : null,
    });

    const failed = updated?.processing_status === "failed";
    res.json({
      success: true,
      message: failed
        ? `Reprocessing failed: ${processing.error ?? updated?.processing_error ?? "unknown error"}`
        : (processing.syllabusDetection?.message ??
          "Document reprocessing complete"),
      document: {
        ...toSafeDocument(updated!),
        syllabusDetection: processing.syllabusDetection,
      },
    });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function deleteDocumentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { documentId } = req.params;
    if (!isUuid(documentId)) {
      res.status(400).json({ success: false, message: "Invalid document id" });
      return;
    }

    const document = await getDocumentById(documentId);
    if (!document) {
      res.status(404).json({ success: false, message: "Document not found" });
      return;
    }

    await ensureStaffOrAdminSubjectAccess(req.user!.role, req.user!.id, document.subject_id);

    await deleteDocument(documentId);

    // Removes bytes from PostgreSQL + Blob + local copy (best-effort).
    await deleteStoredFileByKey(document.stored_file_name).catch(
      () => undefined
    );

    await recordAudit({
      actorUserId: req.user!.id,
      actorRole: req.user!.role,
      action: "document_deleted",
      entityType: "document",
      entityId: documentId,
      summary: `Deleted document "${document.original_file_name}"`,
    });

    res.json({ success: true, message: "Document deleted successfully" });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

export async function downloadDocumentHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { documentId } = req.params;
    if (!isUuid(documentId)) {
      res.status(400).json({ success: false, message: "Invalid document id" });
      return;
    }

    const document = await getDocumentById(documentId);
    if (!document) {
      res.status(404).json({ success: false, message: "Document not found" });
      return;
    }

    if (req.user!.role === "admin") {
      // Admin may download any document.
    } else if (req.user!.role === "staff") {
      await assertStaffOwnsSubject(req.user!.id, document.subject_id);
    } else {
      if (!document.is_approved || document.processing_status !== "completed") {
        res.status(403).json({ success: false, message: "This document is not available" });
        return;
      }

      const context = await getStudentContext(req);
      const subject = context
        ? await getSubjectForStudent(
            document.subject_id,
            { departmentId: context.departmentId, departmentName: context.department },
            context.semester
          )
        : null;

      if (!subject) {
        res.status(403).json({ success: false, message: "You do not have access to this document" });
        return;
      }
    }

    let body: Buffer;
    try {
      body = await readStoredFile(document.stored_file_name);
    } catch {
      res.status(404).json({ success: false, message: FILE_MISSING_MESSAGE });
      return;
    }
    const safeName =
      document.original_file_name.replace(/["\r\n]/g, "_") || "document";
    res.setHeader("Content-Type", document.mime_type);
    res.setHeader("Content-Length", body.length);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(document.original_file_name)}`
    );
    res.send(body);
  } catch (error) {
    handleKnownError(error, res, next);
  }
}
