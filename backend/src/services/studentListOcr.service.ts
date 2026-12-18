import os from "os";
import {
  extractEmbeddedImages,
  PositionedTextItem,
} from "../utils/studentListPdf";

/**
 * OCR fallback for scanned / image-only student-list PDFs.
 *
 * Scanner PDFs embed each page as a JPEG image, so the page images are
 * extracted straight from the PDF streams and read with tesseract.js
 * (free, runs locally in WASM — no API key, no per-page cost). The
 * English language data (~5 MB) is downloaded once from the tesseract.js
 * CDN on first use and cached in the OS temp dir; on an ephemeral host
 * (Render free tier) that download simply repeats after a restart.
 *
 * Word bounding boxes are returned as positioned items so the same row
 * parser used for text PDFs can reconstruct serial / register / name
 * columns. OCR is never perfect — callers must flag the result so staff
 * check every row in the editable preview before generating papers.
 */

const MAX_OCR_PAGES = 10;
const OCR_TIMEOUT_MS = 180_000;

export interface OcrStudentListResult {
  items: PositionedTextItem[];
  /** Embedded page images found in the PDF. */
  imageCount: number;
  /** Images actually OCR'd (capped at MAX_OCR_PAGES). */
  pagesRead: number;
}

export async function ocrStudentListItems(
  buffer: Buffer
): Promise<OcrStudentListResult> {
  const images = extractEmbeddedImages(buffer);
  if (images.length === 0) {
    return { items: [], imageCount: 0, pagesRead: 0 };
  }
  const pages = images.slice(0, MAX_OCR_PAGES);

  // tesseract.js is CommonJS; load it lazily so normal text-PDF uploads
  // (and server startup) never pay for the OCR engine.
  const tesseractModule = await import("tesseract.js");
  const Tesseract = (tesseractModule as any).default ?? tesseractModule;

  const worker = await Tesseract.createWorker("eng", undefined, {
    cachePath: os.tmpdir(),
  });

  try {
    await worker.setParameters({ tessedit_pageseg_mode: "3" }); // PSM.AUTO

    const items: PositionedTextItem[] = [];
    const readAll = (async () => {
      for (let page = 0; page < pages.length; page++) {
        const { data } = await worker.recognize(pages[page], {}, { blocks: true });
        for (const block of data.blocks ?? []) {
          for (const paragraph of block.paragraphs ?? []) {
            for (const line of paragraph.lines ?? []) {
              for (const word of line.words ?? []) {
                const str = (word.text ?? "").trim();
                if (!str || !word.bbox) continue;
                items.push({
                  str,
                  x: word.bbox.x0,
                  y: word.bbox.y0,
                  page,
                  width: Math.max(0, word.bbox.x1 - word.bbox.x0),
                  height: Math.max(0, word.bbox.y1 - word.bbox.y0),
                });
              }
            }
          }
        }
      }
    })();

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error("OCR timed out")),
        OCR_TIMEOUT_MS
      );
    });
    try {
      await Promise.race([readAll, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }

    return { items, imageCount: images.length, pagesRead: pages.length };
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}
