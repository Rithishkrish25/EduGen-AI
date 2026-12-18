/**
 * Save a Blob to the user's device, in a browser or in the EduGen AI
 * Android WebView shell.
 *
 * Why this exists: the old pattern was
 *   const url = URL.createObjectURL(blob); a.click(); URL.revokeObjectURL(url);
 * In a desktop browser that works, but in Android WebView the click only
 * hands the `blob:` URL to the native DownloadListener, which then fetches
 * it asynchronously from JS — by then the object URL was already revoked,
 * so question-paper / assignment downloads silently failed in the app.
 *
 * Order of preference:
 *  1. AndroidBridge chunked download (begin/append/finish): the blob is
 *     streamed to native code in ~256 KB base64 chunks, so large ZIPs
 *     never become one giant base64 string / data URL.
 *  2. Legacy AndroidBridge.saveBase64File (older app builds): one data URL.
 *  3. Normal anchor download, with the object URL revoked after 60 s
 *     (not immediately) so slow browsers/WebViews can still read it.
 *
 * This module imports nothing, so any lib/component can use it without
 * import cycles. lib/api.ts re-exports saveBlob for convenience.
 */

export interface AndroidDownloadBridge {
  /** Start a streamed download; returns an id, or ""/null on failure. */
  beginDownload?: (filename: string, mimeType: string) => string | null;
  /** Append one base64 chunk; returns false on failure. */
  appendChunk?: (id: string, base64Chunk: string) => boolean;
  /** Flush/close and publish the file; returns false on failure. */
  finishDownload?: (id: string) => boolean;
  /** Discard a partial download. */
  abortDownload?: (id: string) => void;
  /** Legacy single-shot bridge (app v1.0). */
  saveBase64File?: (dataUrl: string, filename: string, mimeType: string) => void;
}

declare global {
  interface Window {
    AndroidBridge?: AndroidDownloadBridge;
  }
}

/** Raw bytes per bridge chunk (~341 KB once base64-encoded). */
const CHUNK_BYTES = 256 * 1024;

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
  csv: "text/csv",
  txt: "text/plain",
  json: "application/json",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

export function mimeTypeForFilename(filename: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(filename.trim())?.[1]?.toLowerCase();
  return (ext && MIME_BY_EXTENSION[ext]) || "application/octet-stream";
}

function resolveMimeType(blob: Blob, filename: string): string {
  // Blob.type may carry parameters ("text/csv;charset=utf-8") or be a
  // generic type from the server; prefer a specific blob type, else
  // infer from the filename extension.
  const blobType = (blob.type || "").split(";")[0].trim().toLowerCase();
  if (blobType && blobType !== "application/octet-stream") return blobType;
  return mimeTypeForFilename(filename);
}

function safeFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop()?.trim();
  return base || "edugen-download";
}

function getBridge(): AndroidDownloadBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return window.AndroidBridge;
}

function bytesToBase64(bytes: Uint8Array): string {
  // btoa needs a binary string; build it in slices so String.fromCharCode
  // never gets a huge argument list.
  let binary = "";
  const SLICE = 0x8000;
  for (let i = 0; i < bytes.length; i += SLICE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + SLICE));
  }
  return btoa(binary);
}

async function saveViaChunkedBridge(
  bridge: Required<
    Pick<AndroidDownloadBridge, "beginDownload" | "appendChunk" | "finishDownload">
  > &
    AndroidDownloadBridge,
  blob: Blob,
  filename: string,
  mimeType: string
): Promise<void> {
  const id = bridge.beginDownload(filename, mimeType);
  if (!id) throw new Error("Download could not be started in the app.");
  try {
    for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
      const slice = blob.slice(offset, offset + CHUNK_BYTES);
      const bytes = new Uint8Array(await slice.arrayBuffer());
      if (bridge.appendChunk(id, bytesToBase64(bytes)) === false) {
        throw new Error("Download failed while saving the file.");
      }
      // Let the UI breathe between synchronous bridge calls.
      if (offset + CHUNK_BYTES < blob.size) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    if (blob.size === 0) {
      // Still finish so an (empty) file is created rather than hanging.
      if (bridge.appendChunk(id, "") === false) {
        throw new Error("Download failed while saving the file.");
      }
    }
    if (bridge.finishDownload(id) === false) {
      throw new Error("Download failed while finishing the file.");
    }
  } catch (err) {
    try {
      bridge.abortDownload?.(id);
    } catch {
      // Best effort only — the original error is what matters.
    }
    throw err;
  }
}

function saveViaLegacyBridge(
  bridge: AndroidDownloadBridge,
  blob: Blob,
  filename: string,
  mimeType: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        bridge.saveBase64File?.(String(reader.result), filename, mimeType);
        resolve();
      } catch (err) {
        reject(err instanceof Error ? err : new Error("Download failed."));
      }
    };
    reader.onerror = () => reject(new Error("Download failed."));
    reader.readAsDataURL(blob);
  });
}

function saveViaAnchor(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Do NOT revoke immediately: WebViews / slow browsers read the blob
  // asynchronously after the click. 60 s is plenty and still frees memory.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Save `blob` as `filename` on the user's device. Works in desktop/mobile
 * browsers and inside the EduGen AI Android app (chunked native bridge).
 */
export async function saveBlob(blob: Blob, filename: string): Promise<void> {
  const name = safeFilename(filename);
  const mimeType = resolveMimeType(blob, name);
  const bridge = getBridge();

  if (
    bridge &&
    typeof bridge.beginDownload === "function" &&
    typeof bridge.appendChunk === "function" &&
    typeof bridge.finishDownload === "function"
  ) {
    await saveViaChunkedBridge(
      bridge as Parameters<typeof saveViaChunkedBridge>[0],
      blob,
      name,
      mimeType
    );
    return;
  }

  if (bridge && typeof bridge.saveBase64File === "function") {
    await saveViaLegacyBridge(bridge, blob, name, mimeType);
    return;
  }

  saveViaAnchor(blob, name);
}
