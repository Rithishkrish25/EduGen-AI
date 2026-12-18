import multer, { FileFilterCallback, MulterError } from "multer";
import { Request, Response } from "express";
import { env } from "../config/env";
import { persistUploadedFile, StoredFile } from "../services/storage.service";
import { PayloadTooLargeError, UnsupportedMediaTypeError } from "../utils/errors";
import { ensureUploadDir, generateStoredFileName, getUploadDir } from "../utils/storage";

const ALLOWED_EXTENSIONS = new Set([".pdf", ".docx", ".pptx", ".txt"]);
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
]);

function getExtension(fileName: string): string {
  const index = fileName.lastIndexOf(".");
  return index === -1 ? "" : fileName.slice(index).toLowerCase();
}

/**
 * Uploads always land on local disk first (UPLOAD_DIR; /tmp on
 * Vercel) so the existing document processing pipeline, which reads
 * a local path, keeps working unchanged. When BLOB_READ_WRITE_TOKEN
 * is configured the file is then mirrored to private Vercel Blob
 * storage for durability and the result is attached as
 * `req.file.storedFile` for the document controller to persist.
 */
const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    ensureUploadDir();
    callback(null, getUploadDir());
  },
  filename: (_req, file, callback) => {
    callback(null, generateStoredFileName(file.originalname));
  },
});

function fileFilter(
  _req: Request,
  file: Express.Multer.File,
  callback: FileFilterCallback
): void {
  const extension = getExtension(file.originalname);

  if (!ALLOWED_EXTENSIONS.has(extension)) {
    callback(new UnsupportedMediaTypeError("Unsupported file type"));
    return;
  }
  // Phones (WhatsApp/Downloads pickers) frequently send a valid
  // PDF/DOCX as application/octet-stream or with no MIME type at
  // all. The extension allow-list above plus server-side text
  // extraction validate the real content, so only reject a MIME
  // type that positively says this is some other kind of file.
  const mime = (file.mimetype ?? "").toLowerCase().split(";")[0].trim();
  if (
    mime &&
    mime !== "application/octet-stream" &&
    mime !== "binary/octet-stream" &&
    !ALLOWED_MIME_TYPES.has(mime)
  ) {
    callback(
      new UnsupportedMediaTypeError(
        "Unsupported file type. Upload a PDF, DOCX, PPTX or TXT file."
      )
    );
    return;
  }

  callback(null, true);
}

const documentUpload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: env.maxFileSizeMb * 1024 * 1024,
  },
});

export type UploadedDocumentFile = Express.Multer.File & {
  storedFile?: StoredFile;
};

export function runDocumentUpload(req: Request, res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    documentUpload.single("file")(req, res, async (error: unknown) => {
      if (error) {
        if (error instanceof MulterError && error.code === "LIMIT_FILE_SIZE") {
          reject(
            new PayloadTooLargeError(
              `File exceeds the maximum allowed size of ${env.maxFileSizeMb}MB`
            )
          );
          return;
        }
        reject(error);
        return;
      }

      const file = req.file as UploadedDocumentFile | undefined;
      if (file?.path && file.filename) {
        try {
          file.storedFile = await persistUploadedFile(
            file.path,
            file.filename,
            file.mimetype
          );
        } catch (persistError) {
          // Durable storage failed but the local copy exists and the
          // request can still be processed. Log honestly (no token /
          // URL) instead of failing an otherwise valid upload.
          console.error(
            "Failed to persist upload to durable storage; keeping local copy:",
            persistError instanceof Error
              ? persistError.message
              : "unknown error"
          );
        }
      }

      resolve();
    });
  });
}
