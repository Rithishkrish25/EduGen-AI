import fs from "fs";
import path from "path";
import { env } from "../config/env";

/**
 * Storage abstraction for uploaded documents.
 *
 * - When BLOB_READ_WRITE_TOKEN is set, files are stored in Vercel Blob
 *   as PRIVATE blobs (academic materials must not be reachable by URL
 *   alone; downloads stay behind the app's auth checks).
 * - Otherwise files stay on local disk under UPLOAD_DIR (on Vercel
 *   that defaults to /tmp, which is ephemeral — see docs/DEVELOPMENT.md
 *   section 82).
 *
 * A storage "key" is the stored file name (e.g. "<uuid>.pdf"); in Blob
 * it lives under the `documents/` prefix. Keys never contain paths.
 *
 * NOTE (remaining wiring, owned by document controller/processing):
 * the current upload flow still records a local `storage_path` in the
 * documents table and processes/downloads from that path. Uploads are
 * mirrored to Blob here, but switching reads/deletes to this service
 * (and persisting the key instead of a local path) is a follow-up in
 * document.controller.ts / documentProcessing.service.ts.
 */

export type StorageMode = "vercel-blob" | "local-disk";

export function getStorageMode(): StorageMode {
  return env.blobReadWriteToken ? "vercel-blob" : "local-disk";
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
 * Persist an already-written local file (multer disk upload) to the
 * configured store. In Blob mode the local copy is kept as a temp
 * working copy for immediate processing; in local mode this is a no-op.
 */
export async function persistUploadedFile(
  localPath: string,
  key: string,
  contentType: string
): Promise<StoredFile> {
  const safeKey = assertSafeKey(key);
  const stat = await fs.promises.stat(localPath);

  if (!isBlobConfigured()) {
    return {
      key: safeKey,
      mode: "local-disk",
      localPath,
      blobPathname: null,
      size: stat.size,
    };
  }

  const { put } = await import("@vercel/blob");
  const body = await fs.promises.readFile(localPath);
  const result = await put(`${BLOB_PREFIX}${safeKey}`, body, {
    access: "private",
    token: env.blobReadWriteToken,
    contentType,
    addRandomSuffix: false,
    allowOverwrite: true,
  });

  return {
    key: safeKey,
    mode: "vercel-blob",
    localPath,
    blobPathname: result.pathname,
    size: stat.size,
  };
}

/** Store an in-memory buffer (future non-multer callers). */
export async function putBuffer(
  key: string,
  body: Buffer,
  contentType: string
): Promise<StoredFile> {
  const safeKey = assertSafeKey(key);

  if (!isBlobConfigured()) {
    const localPath = localPathForKey(safeKey);
    await fs.promises.mkdir(getLocalUploadDir(), { recursive: true });
    await fs.promises.writeFile(localPath, body);
    return {
      key: safeKey,
      mode: "local-disk",
      localPath,
      blobPathname: null,
      size: body.length,
    };
  }

  const { put } = await import("@vercel/blob");
  const result = await put(`${BLOB_PREFIX}${safeKey}`, body, {
    access: "private",
    token: env.blobReadWriteToken,
    contentType,
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  return {
    key: safeKey,
    mode: "vercel-blob",
    localPath: null,
    blobPathname: result.pathname,
    size: body.length,
  };
}

/** Read a stored file fully into memory. Throws if it does not exist. */
export async function readStoredFile(key: string): Promise<Buffer> {
  const safeKey = assertSafeKey(key);

  if (!isBlobConfigured()) {
    return fs.promises.readFile(localPathForKey(safeKey));
  }

  const { get } = await import("@vercel/blob");
  const result = await get(`${BLOB_PREFIX}${safeKey}`, {
    access: "private",
    token: env.blobReadWriteToken,
  });
  if (!result || result.statusCode !== 200 || !result.stream) {
    throw new Error("Stored file not found");
  }
  return Buffer.from(await new Response(result.stream).arrayBuffer());
}

/**
 * Materialise a stored file as a local path for libraries that need
 * one (pdf-parse/mammoth via textExtraction). In Blob mode this
 * downloads to the local upload dir; caller owns cleanup.
 */
export async function materializeStoredFile(key: string): Promise<string> {
  const safeKey = assertSafeKey(key);
  const localPath = localPathForKey(safeKey);
  if (!isBlobConfigured()) {
    return localPath;
  }
  const body = await readStoredFile(safeKey);
  await fs.promises.mkdir(getLocalUploadDir(), { recursive: true });
  await fs.promises.writeFile(localPath, body);
  return localPath;
}

export async function storedFileExists(key: string): Promise<boolean> {
  const safeKey = assertSafeKey(key);
  if (!isBlobConfigured()) {
    try {
      await fs.promises.access(localPathForKey(safeKey));
      return true;
    } catch {
      return false;
    }
  }
  try {
    const { head } = await import("@vercel/blob");
    await head(`${BLOB_PREFIX}${safeKey}`, {
      token: env.blobReadWriteToken,
    });
    return true;
  } catch {
    return false;
  }
}

/** Best-effort delete from the configured store and any local copy. */
export async function deleteStoredFileByKey(key: string): Promise<void> {
  const safeKey = assertSafeKey(key);
  if (isBlobConfigured()) {
    const { del } = await import("@vercel/blob");
    await del(`${BLOB_PREFIX}${safeKey}`, {
      token: env.blobReadWriteToken,
    });
  }
  try {
    await fs.promises.unlink(localPathForKey(safeKey));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}
