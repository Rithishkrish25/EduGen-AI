/**
 * Student-list PDF parsing from positioned text items.
 *
 * Two sources feed this module:
 *  - text-based PDFs: items come from pdf.js (see textExtraction.service)
 *  - scanned/image-only PDFs: items come from OCR word boxes
 *    (see studentListOcr.service)
 *
 * Coordinates are normalised so `y` increases downwards (reading order)
 * for both sources. Units differ (PDF points vs OCR pixels), so every
 * tolerance below is expressed as a multiple of the median item height
 * instead of an absolute distance.
 */

export interface PositionedTextItem {
  str: string;
  x: number;
  /** Top/baseline position; larger means lower on the page. */
  y: number;
  page: number;
  width?: number;
  height?: number;
}

export interface ParsedStudentEntry {
  registerNumber: string;
  name: string;
}

export interface StudentListParseResult {
  students: ParsedStudentEntry[];
  /** Serial numbers (or 1-based row positions) that could not be completed. */
  problemRows: number[];
  strategy: "serial" | "register" | "none";
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Median glyph height — the unit all tolerances are scaled by. */
function unitHeight(items: PositionedTextItem[]): number {
  const heights = items
    .map((it) => it.height ?? 0)
    .filter((h) => h > 0 && Number.isFinite(h));
  const h = median(heights);
  return h > 0 ? h : 12;
}

const SERIAL_RE = /^\d{1,3}\.?$/;

function looksLikeSerial(s: string): boolean {
  return SERIAL_RE.test(s.trim());
}

/**
 * Normalise a token that might be a register number, or return null.
 * Accepts pure-digit registers (e.g. 12-digit university numbers) and
 * alphanumeric ones (e.g. 21CS001, DEMO-2026-001). OCR confusions in
 * mostly-digit tokens are corrected (O→0, I/l→1).
 */
export function normalizeRegisterToken(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^[|[\](){}<>,;:]+/, "")
    .replace(/[|[\](){}<>,;:]+$/, "");
  if (cleaned.length < 6 || cleaned.length > 24) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9\-/]*$/.test(cleaned)) return null;
  // Academic-year ranges and dates are headers, not register numbers.
  if (/^\d{4}-\d{4}$/.test(cleaned)) return null;
  if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(cleaned)) return null;

  const digits = (cleaned.match(/\d/g) ?? []).length;
  if (digits < 4) return null;

  // Mostly-digit token with OCR letter confusions → digits only.
  if (/^[0-9OIl]+$/.test(cleaned) && digits >= cleaned.length - 2) {
    return cleaned.replace(/[O]/g, "0").replace(/[Il]/g, "1");
  }
  const alnum = cleaned.replace(/[-/]/g, "").length;
  if (digits / alnum < 0.35) return null;
  return cleaned.toUpperCase();
}

function cleanNameToken(raw: string): string {
  return raw
    .trim()
    .replace(/^[^A-Za-z0-9]+/, "")
    .replace(/[^A-Za-z0-9.]+$/, "");
}

function isNameToken(raw: string): boolean {
  const cleaned = cleanNameToken(raw);
  if (!/[A-Za-z]/.test(cleaned)) return false;
  if (looksLikeSerial(cleaned)) return false;
  if (normalizeRegisterToken(cleaned)) return false;
  // Date-like tokens that sometimes sit in an extra column.
  if (/^\(?\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\)?$/.test(raw.trim())) return false;
  return true;
}

function joinNameTokens(tokens: PositionedTextItem[]): string {
  return tokens
    .slice()
    .sort((a, b) => a.x - b.x)
    .map((it) => cleanNameToken(it.str))
    .filter((t) => /[A-Za-z]/.test(t))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/* -------------------------------------------------------------------------- */
/* Strategy A: serial-number anchored (original text-PDF behaviour)           */
/* -------------------------------------------------------------------------- */

function parseBySerial(items: PositionedTextItem[]): StudentListParseResult {
  const h = unitHeight(items);
  const serialItems = items.filter((it) => looksLikeSerial(it.str));
  if (serialItems.length === 0) {
    return { students: [], problemRows: [], strategy: "none" };
  }

  const serialXMid = median(serialItems.map((it) => it.x));
  const validSerialItems = serialItems.filter(
    (it) => Math.abs(it.x - serialXMid) <= 2.7 * h
  );
  if (validSerialItems.length === 0) {
    return { students: [], problemRows: [], strategy: "none" };
  }

  // Column boundaries: find the large x-gap between the register column
  // and the name column among non-serial items right of the serials.
  const nonSerialItems = items.filter(
    (it) => !looksLikeSerial(it.str) && it.x > serialXMid + 0.7 * h
  );
  const nonSerialXs = [...new Set(nonSerialItems.map((it) => it.x))].sort(
    (a, b) => a - b
  );
  let maxGap = 0;
  let gapAfterX = nonSerialXs[0] ?? serialXMid + 7 * h;
  for (let i = 1; i < nonSerialXs.length; i++) {
    const gap = nonSerialXs[i] - nonSerialXs[i - 1];
    if (gap > maxGap) {
      maxGap = gap;
      gapAfterX = nonSerialXs[i - 1];
    }
  }
  const nameColX =
    maxGap >= 1.3 * h ? gapAfterX + maxGap * 0.4 : serialXMid + 10 * h;
  const regColMinX = serialXMid + 0.7 * h;
  const regColMaxX = nameColX - 1;

  interface Row {
    serial: number;
    page: number;
    registerY: number;
    regTokens: PositionedTextItem[];
    nameTokens: PositionedTextItem[];
  }

  const sortedSerials = [...validSerialItems].sort((a, b) =>
    a.page !== b.page ? a.page - b.page : a.y - b.y
  );
  const rows: Row[] = [];
  const seenSerials = new Set<number>();

  for (const si of sortedSerials) {
    const serialNum = parseInt(si.str.replace(/\.$/, ""), 10);
    if (Number.isNaN(serialNum) || serialNum < 1 || serialNum > 9999) continue;
    if (seenSerials.has(serialNum)) continue;
    seenSerials.add(serialNum);

    const regCandidates = items.filter(
      (it) =>
        it.page === si.page &&
        it !== si &&
        Math.abs(it.y - si.y) <= 0.7 * h &&
        it.x >= regColMinX &&
        it.x <= regColMaxX
    );
    const registerY =
      regCandidates.length > 0
        ? regCandidates.reduce((sum, it) => sum + it.y, 0) / regCandidates.length
        : si.y;

    rows.push({
      serial: serialNum,
      page: si.page,
      registerY,
      regTokens: regCandidates,
      nameTokens: [],
    });
  }

  if (rows.length === 0) {
    return { students: [], problemRows: [], strategy: "none" };
  }
  rows.sort((a, b) => a.serial - b.serial);

  // Assign every name-column item to its nearest row (same page),
  // capped so header/footer text far from all rows is dropped.
  const pagesWithRows = new Set(rows.map((r) => r.page));
  const nameItems = items.filter(
    (it) => pagesWithRows.has(it.page) && it.x > nameColX && isNameToken(it.str)
  );
  for (const nameItem of nameItems) {
    let bestRow: Row | null = null;
    let bestDist = Infinity;
    for (const row of rows) {
      if (row.page !== nameItem.page) continue;
      const dist = Math.abs(nameItem.y - row.registerY);
      if (dist < bestDist) {
        bestDist = dist;
        bestRow = row;
      }
    }
    if (bestRow && bestDist <= 0.9 * h) bestRow.nameTokens.push(nameItem);
  }

  const students: ParsedStudentEntry[] = [];
  const problemRows: number[] = [];
  for (const row of rows) {
    const registerNumber = row.regTokens
      .slice()
      .sort((a, b) => a.x - b.x)
      .map((it) => it.str)
      .join("")
      .replace(/\s/g, "")
      .replace(/^[|[\](){}<>,;:]+|[|[\](){}<>,;:]+$/g, "")
      .toUpperCase();
    const name = joinNameTokens(row.nameTokens);
    if (!registerNumber || !name) {
      problemRows.push(row.serial);
      continue;
    }
    students.push({ registerNumber, name });
  }

  return { students, problemRows, strategy: "serial" };
}

/* -------------------------------------------------------------------------- */
/* Strategy B: register-number anchored (robust for OCR word boxes, where    */
/* serial numbers are often garbled but register numbers read cleanly)       */
/* -------------------------------------------------------------------------- */

function parseByRegister(items: PositionedTextItem[]): StudentListParseResult {
  const h = unitHeight(items);

  interface RegToken {
    item: PositionedTextItem;
    registerNumber: string;
  }
  const candidates: RegToken[] = [];
  for (const item of items) {
    const registerNumber = normalizeRegisterToken(item.str);
    if (registerNumber) candidates.push({ item, registerNumber });
  }
  if (candidates.length === 0) {
    return { students: [], problemRows: [], strategy: "none" };
  }

  // Keep only tokens in the dominant register column (scan offsets make
  // the column x drift a little between pages, hence the wide window).
  const regXMid = median(candidates.map((c) => c.item.x));
  const column = candidates.filter(
    (c) => Math.abs(c.item.x - regXMid) <= 7 * h
  );
  const rows = (column.length >= Math.max(2, candidates.length / 2)
    ? column
    : candidates
  )
    .slice()
    .sort((a, b) =>
      a.item.page !== b.item.page
        ? a.item.page - b.item.page
        : a.item.y - b.item.y
    );

  // Row band for name assignment: just under half the typical row pitch.
  const pitches: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].item.page !== rows[i - 1].item.page) continue;
    const pitch = rows[i].item.y - rows[i - 1].item.y;
    if (pitch > 0.5 * h) pitches.push(pitch);
  }
  const pitch = median(pitches);
  const nameBand = pitch > 0 ? Math.min(0.95 * h, pitch * 0.48) : 0.9 * h;
  const band = Math.max(nameBand, 0.55 * h);

  const students: ParsedStudentEntry[] = [];
  const problemRows: number[] = [];
  const seenRegisters = new Set<string>();

  rows.forEach((row, index) => {
    if (seenRegisters.has(row.registerNumber)) return;
    seenRegisters.add(row.registerNumber);

    const regRight = row.item.x + (row.item.width ?? 6 * h);
    const nameTokens = items.filter(
      (it) =>
        it.page === row.item.page &&
        it !== row.item &&
        it.x >= regRight - 0.3 * h &&
        Math.abs(it.y - row.item.y) <= band &&
        isNameToken(it.str)
    );
    const name = joinNameTokens(nameTokens);
    if (!name) {
      problemRows.push(index + 1);
      return;
    }
    students.push({ registerNumber: row.registerNumber, name });
  });

  return { students, problemRows, strategy: "register" };
}

/* -------------------------------------------------------------------------- */
/* Public entry point                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Parse student rows from positioned items. Both strategies run and the
 * one that reconstructs more complete rows wins; ties prefer the
 * register strategy for OCR input (serials are the first thing OCR
 * garbles) and the serial strategy for text-PDF input (register numbers
 * there can be split across fragments, which only serial anchoring
 * reassembles).
 */
export function parseStudentRows(
  items: PositionedTextItem[],
  options: { preferRegister?: boolean } = {}
): StudentListParseResult {
  const clean = items.filter((it) => it.str && it.str.trim().length > 0);
  if (clean.length === 0) {
    return { students: [], problemRows: [], strategy: "none" };
  }
  const bySerial = parseBySerial(clean);
  const byRegister = parseByRegister(clean);

  if (byRegister.students.length > bySerial.students.length) return byRegister;
  if (bySerial.students.length > byRegister.students.length) return bySerial;
  if (bySerial.students.length === 0) {
    return { students: [], problemRows: [], strategy: "none" };
  }
  return options.preferRegister ? byRegister : bySerial;
}

/* -------------------------------------------------------------------------- */
/* Embedded scan images                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Extract embedded JPEG/PNG image streams from a PDF, in file order.
 * Scanner PDFs (HP Scan, CamScanner, phone scans) embed each page as a
 * DCTDecode (JPEG) image XObject, so the page image can be OCR'd
 * directly without rendering the PDF. Other encodings (CCITT, JBIG2,
 * JPEG2000) are not returned — the caller reports that honestly.
 */
export function extractEmbeddedImages(buffer: Buffer): Buffer[] {
  const raw = buffer.toString("latin1");
  const images: Buffer[] = [];
  const seen = new Set<string>();
  // HP Scan writes "stream\r" (CR only) where the spec expects CRLF/LF,
  // so accept all three; the lookbehind avoids matching inside
  // "endstream".
  const streamPattern = /(?<!end)stream(?:\r\n|\r|\n)/g;
  let match: RegExpExecArray | null;

  while ((match = streamPattern.exec(raw)) !== null) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end === -1) break;
    let bytes = buffer.subarray(start, end);
    // Trim the newline that precedes `endstream`.
    while (
      bytes.length > 0 &&
      (bytes[bytes.length - 1] === 0x0a || bytes[bytes.length - 1] === 0x0d)
    ) {
      bytes = bytes.subarray(0, bytes.length - 1);
    }
    if (bytes.length < 5 * 1024) continue; // logos / thumbnails, not pages

    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    const isPng =
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47;
    if (!isJpeg && !isPng) continue;

    if (isJpeg) {
      const eoi = bytes.lastIndexOf(Buffer.from([0xff, 0xd9]));
      if (eoi !== -1) bytes = bytes.subarray(0, eoi + 2);
    }

    const fingerprint = `${bytes.length}:${bytes.subarray(0, 64).toString("hex")}`;
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    images.push(Buffer.from(bytes));
    if (images.length >= 20) break;
  }

  return images;
}
