import fs from "fs";
import path from "path";
import { pool } from "../config/database";
import { env } from "../config/env";

/**
 * Storage abstraction for uploaded files.
 *
 * Primary store is PostgreSQL (`stored_files.file_data`, migration
 * 031): uploaded bytes survive redeploys on ephemeral-disk hosts
 * (Render free wipes /tmp on every deploy, which previously broke
 * document reprocess/download with ENOENT). Local disk is only a
 * working copy for libraries that need a path, and Vercel Blob (when
 * BLOB_READ_WRITE_TOKEN is set) is an extra mirror. Reads try the
 * database first, then Blob, then the local path (legacy uploads).
 *
 * A storage "key" is the stored file name (e.g. "<uuid>.pdf") already
 * recorded on documents / submissions / resources rows.
 */

export const FILE_MISSING_MESSAGE =
  "File no longer available, please upload again";

export class StoredFileMissingError extends Error {
  constructor() {
    super(FILE_MISSING_MESSAGE);
    this.name = "StoredFileMissingError";
  }
}

/* ------------------------------------------------------------------ */
/* PostgreSQL byte store                                               */
/* ------------------------------------------------------------------ */

export async function saveFileToDatabase(
  key: string,
  body: Buffer,
  contentType?: string
): Promise<void> {
  await pool.query(
    `INSERT INTO stored_files (storage_key, file_data, mime_type, file_size)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (storage_key) DO UPDATE
       SET file_data = EXCLUDED.file_data,
           mime_type = EXCLUDED.mime_type,
           file_size = EXCLUDED.file_size,
           updated_at = CURRENT_TIMESTAMP`,
    [assertSafeKey(key), body, contentType ?? null, body.length]
  );
}

export async function readFileFromDatabase(
  key: string
): Promise<Buffer | null> {
  const result = await pool.query<{ file_data: Buffer }>(
    `SELECT file_data FROM stored_files WHERE storage_key = $1`,
    [assertSafeKey(key)]
  );
  return result.rows[0]?.file_data ?? null;
}

export async function deleteFileFromDatabase(key: string): Promise<void> {
  await pool.query(`DELETE FROM stored_files WHERE storage_key = $1`, [
    assertSafeKey(key),
  ]);
}

export type StorageMode = "database" | "vercel-blob" | "local-disk";

export function getStorageMode(): StorageMode {
  return "database";
}

export function isBlobConfigured(): boolean {
  return Boolean(env.blobReadWriteToken);
}

const BLOB_PREFIX = "documents/";

function assertSafeKey(key: string): string {
  const base = path.basename(key);
  if (!base || base !== key || key.includes("..")) {
    throw new Error("Invalid storage key");
  }
  return base;
}

export function getLocalUploadDir(): string {
  return path.resolve(process.cwd(), env.uploadDir);
}

export function localPathForKey(key: string): string {
  const dir = getLocalUploadDir();
  const resolved = path.resolve(dir, assertSafeKey(key));
  if (!resolved.startsWith(dir)) {
    throw new Error("Invalid storage path");
  }
  return resolved;
}

export interface StoredFile {
  key: string;
  mode: StorageMode;
  /** Local path when mode is local-disk (or the mirrored temp copy). */
  localPath: string | null;
  /** Blob pathname when mode is vercel-blob. Not a public URL. */
  blobPathname: string | null;
  size: number;
}

/**
 * Persist an already-written local file (multer disk upload).
 * Bytes are saved to PostgreSQL first (durable across redeploys);
 * Blob mirroring is best-effort extra. Throws if the database save
 * fails so callers do not silently keep an ephemeral-only upload.
 */
export async function persistUploadedFile(
  localPath: string,
  key: string,
  contentType: string
): Promise<StoredFile> {
  const safeKey = assertSafeKey(key);
  const body = await fs.promises.readFile(localPath);
  await saveFileToDatabase(safeKey, body, contentType);

  let blobPathname: string | null = null;
  if (isBlobConfigured()) {
    try {
      const { put } = await import("@vercel/blob");
      const result = await put(`${BLOB_PREFIX}${safeKey}`, body, {
        access: "private",
        token: env.blobReadWriteToken,
        contentType,
        addRandomSuffix: false,
        allowOverwrite: true,
      });
      blobPathname = result.pathname;
    } catch (error) {
      console.error(
        "Blob mirror failed; database copy is authoritative:",
        error instanceof Error ? error.message : "unknown error"
      );
    }
  }

  return {
    key: safeKey,
    mode: "database",
    localPath,
    blobPathname,
    size: body.length,
  };
}

/** Store an in-memory buffer (non-multer callers). */
export async function putBuffer(
  key: string,
  body: Buffer,
  contentType: string
): Promise<StoredFile> {
  const safeKey = assertSafeKey(key);
  await saveFileToDatabase(safeKey, body, contentType);
  const localPath = localPathForKey(safeKey);
  await fs.promises.mkdir(getLocalUploadDir(), { recursive: true });
  await fs.promises.writeFile(localPath, body);
  return {
    key: safeKey,
    mode: "database",
    localPath,
    blobPathname: null,
    size: body.length,
  };
}

/**
 * Read a stored file fully into memory: database first, then Blob,
 * then the legacy local path. Throws StoredFileMissingError with a
 * friendly message (never a raw ENOENT path) when nowhere has it.
 */
export async function readStoredFile(key: string): Promise<Buffer> {
  const safeKey = assertSafeKey(key);

  const fromDb = await readFileFromDatabase(safeKey).catch(() => null);
  if (fromDb) return fromDb;

  if (isBlobConfigured()) {
    try {
      const { get } = await import("@vercel/blob");
      const result = await get(`${BLOB_PREFIX}${safeKey}`, {
        access: "private",
        token: env.blobReadWriteToken,
      });
      if (result && result.statusCode === 200 && result.stream) {
        return Buffer.from(await new Response(result.stream).arrayBuffer());
      }
    } catch {
      // fall through to local / missing
    }
  }

  try {
    return await fs.promises.readFile(localPathForKey(safeKey));
  } catch {
    throw new StoredFileMissingError();
  }
}

/**
 * Materialise a stored file as a local path for libraries that need
 * one (textExtraction). Restores from the database when the local
 * copy was wiped by a redeploy. Throws StoredFileMissingError when
 * the file is gone everywhere.
 */
export async function materializeStoredFile(key: string): Promise<string> {
  const safeKey = assertSafeKey(key);
  const localPath = localPathForKey(safeKey);
  try {
    await fs.promises.access(localPath);
    return localPath;
  } catch {
    // restore below
  }
  const body = await readStoredFile(safeKey);
  await fs.promises.mkdir(getLocalUploadDir(), { recursive: true });
  await fs.promises.writeFile(localPath, body);
  return localPath;
}

export async function storedFileExists(key: string): Promise<boolean> {
  const safeKey = assertSafeKey(key);
  const fromDb = await readFileFromDatabase(safeKey).catch(() => null);
  if (fromDb) return true;
  try {
    await fs.promises.access(localPathForKey(safeKey));
    return true;
  } catch {
    return false;
  }
}

/** Best-effort delete from database, Blob and any local copy. */
export async function deleteStoredFileByKey(key: string): Promise<void> {
  const safeKey = assertSafeKey(key);
  await deleteFileFromDatabase(safeKey).catch(() => undefined);
  if (isBlobConfigured()) {
    try {
      const { del } = await import("@vercel/blob");
      await del(`${BLOB_PREFIX}${safeKey}`, {
        token: env.blobReadWriteToken,
      });
    } catch {
      // best-effort
    }
  }
  try {
    await fs.promises.unlink(localPathForKey(safeKey));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}
