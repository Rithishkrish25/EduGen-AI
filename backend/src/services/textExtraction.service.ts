import AdmZip from "adm-zip";
import fs from "fs";
import mammoth from "mammoth";
import path from "path";
import pdfParse from "pdf-parse";
import zlib from "zlib";

export interface ExtractedSegment {
  text: string;
  pageNumber: number | null;
  slideNumber: number | null;
}

export interface ExtractionResult {
  segments: ExtractedSegment[];
  pageCount: number | null;
}

interface PdfTextItem {
  str: string;
  /** [scaleX, skewX, skewY, scaleY, x, y] from pdf.js, when present. */
  transform?: number[];
  width?: number;
  height?: number;
}

interface PdfTextContent {
  items: PdfTextItem[];
}

interface PdfPageProxy {
  getTextContent: () => Promise<PdfTextContent>;
}

/**
 * Fallback for PDFs the bundled pdf.js (pdf-parse) rejects (bad XRef,
 * newer xref streams): inflate content streams and pull the literal
 * strings out of Tj/TJ text operators. Good enough for syllabus /
 * notes text; scanned-image PDFs still yield nothing and fail honestly.
 */
function extractPdfTextFallback(buffer: Buffer): string {
  const raw = buffer.toString("latin1");
  const lines: string[] = [];
  const streamPattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamPattern.exec(raw)) !== null) {
    let content = match[1];
    try {
      content = zlib
        .inflateSync(Buffer.from(match[1], "latin1"))
        .toString("latin1");
    } catch {
      // Uncompressed stream: use as-is.
    }
    if (!/(Tj|TJ|BT)/.test(content)) continue;
    const stringPattern =
      /\((?:\\.|[^\\()])*\)\s*(?:Tj|')|<([0-9A-Fa-f\s]+)>\s*(?:Tj|')|\[((?:\\.|[^\]])*)\]\s*TJ/g;
    let textMatch: RegExpExecArray | null;
    while ((textMatch = stringPattern.exec(content)) !== null) {
      const chunk = textMatch[0];
      const literalParts = [...chunk.matchAll(/\((?:\\.|[^\\()])*\)/g)].map(
        (part) =>
          part[0]
            .slice(1, -1)
            .replace(/\\([nrtbf()\\])/g, (_m, c: string) =>
              c === "n" ? "\n" : c === "r" ? "" : c === "t" ? " " : c
            )
            .replace(/\\(\d{1,3})/g, (_m, oct: string) =>
              String.fromCharCode(parseInt(oct, 8))
            )
      );
      const hexParts = [...chunk.matchAll(/<([0-9A-Fa-f\s]+)>/g)].map((part) => {
        const hex = part[1].replace(/\s+/g, "");
        const bytes = Buffer.from(
          hex.length % 2 ? `${hex}0` : hex,
          "hex"
        );
        // UTF-16BE (common for embedded-font PDFs) vs plain latin1.
        return bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff
          ? bytes.subarray(2).toString("utf16le").replace(/(.)(.)/g, "$2$1")
          : bytes.toString("latin1").replace(/\0/g, "");
      });
      const line = [...literalParts, ...hexParts].join("").trim();
      if (line) lines.push(line);
    }
  }
  return lines.join("\n");
}

/**
 * Primary PDF extraction with pdf.js (pdfjs-dist). The legacy pdf-parse
 * bundle rejects many current PDFs (LibreOffice / Word exports with
 * xref streams: "bad XRef entry"), and the content-stream fallback
 * then returns subset-font glyph codes instead of readable text, which
 * made syllabus unit detection fail. pdf.js reads those files and
 * applies the embedded ToUnicode maps correctly.
 */
async function loadPdfJs(): Promise<any> {
  // pdfjs-dist is ESM-only; load it through a real dynamic import so
  // the CommonJS build does not turn it into require().
  const dynamicImport = new Function(
    "specifier",
    "return import(specifier)"
  ) as (specifier: string) => Promise<any>;
  return dynamicImport("pdfjs-dist/legacy/build/pdf.mjs");
}

async function extractPdfWithPdfJs(buffer: Buffer): Promise<ExtractionResult> {
  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    isEvalSupported: false,
  });
  const doc = await loadingTask.promise;
  try {
    const pageTexts: string[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const textContent = await page.getTextContent();
      let text = "";
      let lastY: number | null = null;
      for (const item of textContent.items as Array<
        PdfTextItem & { hasEOL?: boolean }
      >) {
        if (typeof item.str !== "string") continue;
        const y = item.transform?.[5];
        if (
          typeof y === "number" &&
          lastY !== null &&
          Math.abs(y - lastY) > 2 &&
          text.length > 0 &&
          !text.endsWith("\n")
        ) {
          text += "\n";
        } else if (
          text.length > 0 &&
          !text.endsWith("\n") &&
          !text.endsWith(" ") &&
          item.str.length > 0 &&
          !item.str.startsWith(" ")
        ) {
          text += " ";
        }
        text += item.str;
        if (item.hasEOL && !text.endsWith("\n")) text += "\n";
        if (typeof y === "number") lastY = y;
      }
      pageTexts.push(text);
    }
    return {
      segments: pageTexts.map((text, index) => ({
        text,
        pageNumber: index + 1,
        slideNumber: null,
      })),
      pageCount: pageTexts.length,
    };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

/** Fraction of characters that look like real text, not glyph codes. */
function readableRatio(text: string): number {
  if (!text) return 0;
  const readable = text.replace(/[^\x09\x0A\x0D\x20-\x7E -￿]/g, "").length;
  return readable / text.length;
}

async function extractPdf(buffer: Buffer): Promise<ExtractionResult> {
  try {
    const result = await extractPdfWithPdfJs(buffer);
    if (result.segments.some((segment) => segment.text.trim().length > 0)) {
      return result;
    }
    throw new Error("pdf.js extracted no text");
  } catch (pdfJsError) {
    console.warn(
      "[TextExtraction] pdf.js extraction failed; trying pdf-parse:",
      pdfJsError instanceof Error ? pdfJsError.message : pdfJsError
    );
  }

  const pageTexts: string[] = [];

  try {
    await pdfParse(buffer, {
    pagerender: async (pageData: PdfPageProxy) => {
      const textContent = await pageData.getTextContent();
      // Preserve line breaks (new y position = new line) so syllabus
      // unit headings and topic lists keep their structure instead of
      // collapsing into one long line.
      let text = "";
      let lastY: number | null = null;
      for (const item of textContent.items) {
        const y = item.transform?.[5];
        if (typeof y === "number" && lastY !== null && Math.abs(y - lastY) > 2) {
          text += "\n";
        } else if (text.length > 0 && !text.endsWith("\n") && !text.endsWith(" ")) {
          text += " ";
        }
        text += item.str;
        if (typeof y === "number") lastY = y;
      }
        pageTexts.push(text);
        return text;
      },
    });
  } catch (error) {
    const fallbackText = extractPdfTextFallback(buffer);
    // Subset-font PDFs yield glyph codes here, not text; returning
    // that garbage made downstream parsers fail confusingly. Only
    // accept the fallback when it actually looks like readable text.
    if (!fallbackText.trim() || readableRatio(fallbackText) < 0.85) {
      throw error;
    }
    console.warn(
      "[TextExtraction] pdf-parse failed; used content-stream fallback:",
      error instanceof Error ? error.message : error
    );
    return {
      segments: [{ text: fallbackText, pageNumber: 1, slideNumber: null }],
      pageCount: null,
    };
  }

  return {
    segments: pageTexts.map((text, index) => ({
      text,
      pageNumber: index + 1,
      slideNumber: null,
    })),
    pageCount: pageTexts.length,
  };
}

async function extractDocx(buffer: Buffer): Promise<ExtractionResult> {
  const result = await mammoth.extractRawText({ buffer });
  return {
    segments: [{ text: result.value, pageNumber: null, slideNumber: null }],
    pageCount: null,
  };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractPptx(buffer: Buffer): ExtractionResult {
  const zip = new AdmZip(buffer);
  const slideEntries = zip
    .getEntries()
    .filter((entry) => /^ppt\/slides\/slide\d+\.xml$/.test(entry.entryName))
    .sort((a, b) => {
      const numA = Number(/slide(\d+)\.xml/.exec(a.entryName)?.[1] ?? 0);
      const numB = Number(/slide(\d+)\.xml/.exec(b.entryName)?.[1] ?? 0);
      return numA - numB;
    });

  const segments: ExtractedSegment[] = slideEntries.map((entry) => {
    const xml = entry.getData().toString("utf8");
    const textRuns = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((match) =>
      decodeXmlEntities(match[1])
    );
    const slideNumber = Number(/slide(\d+)\.xml/.exec(entry.entryName)?.[1] ?? 0);

    return {
      text: textRuns.join(" "),
      pageNumber: null,
      slideNumber,
    };
  });

  return { segments, pageCount: segments.length };
}

function extractTxt(buffer: Buffer): ExtractionResult {
  return {
    segments: [{ text: buffer.toString("utf8"), pageNumber: null, slideNumber: null }],
    pageCount: null,
  };
}

export async function extractText(filePath: string): Promise<ExtractionResult> {
  const buffer = await fs.promises.readFile(filePath);
  return extractTextFromBuffer(buffer, filePath);
}

/** Extract text from an in-memory file (PDF / DOCX / PPTX / TXT). */
export async function extractTextFromBuffer(
  buffer: Buffer,
  fileName: string
): Promise<ExtractionResult> {
  const extension = path.extname(fileName).toLowerCase();

  switch (extension) {
    case ".pdf":
      return extractPdf(buffer);
    case ".docx":
      return extractDocx(buffer);
    case ".pptx":
      return extractPptx(buffer);
    case ".txt":
      return extractTxt(buffer);
    default:
      throw new Error(`Unsupported file extension: ${extension}`);
  }
}

export interface PositionedPdfItem {
  str: string;
  x: number;
  /** Normalised so larger means lower on the page (reading order). */
  y: number;
  page: number;
  width: number;
  height: number;
}

/**
 * Positioned text items from a PDF via pdf.js, for table-style parsing
 * (student name lists). Returns an empty array for scanned/image-only
 * PDFs — the caller decides whether to OCR. Throws only when pdf.js
 * cannot open the file at all (corrupt / password-protected).
 */
export async function extractPdfPositionedItems(
  buffer: Buffer
): Promise<PositionedPdfItem[]> {
  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    isEvalSupported: false,
  });
  const doc = await loadingTask.promise;
  try {
    const items: PositionedPdfItem[] = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const textContent = await page.getTextContent();
      for (const item of textContent.items as PdfTextItem[]) {
        if (typeof item.str !== "string" || !item.str.trim()) continue;
        const transform = item.transform ?? [];
        items.push({
          str: item.str.trim(),
          x: Math.round(transform[4] ?? 0),
          // pdf.js y grows upwards; flip so reading order is ascending.
          y: -Math.round(transform[5] ?? 0),
          page: pageNumber - 1,
          width: Math.round(item.width ?? 0),
          height: Math.round(
            item.height ?? Math.abs(transform[3] ?? 0) ?? 0
          ),
        });
      }
    }
    return items;
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}
