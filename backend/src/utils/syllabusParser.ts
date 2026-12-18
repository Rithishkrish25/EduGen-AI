/**
 * syllabusParser.ts — parse an uploaded syllabus (extracted PDF / DOCX /
 * TXT text) into units + topics, course outcomes (CO1..CO5) and the
 * course code/title from the header, so generation and the subject
 * page can use the uploaded syllabus structure. Handles the common
 * Indian university formats:
 *
 *   CS25C13 DATABASE MANAGEMENT SYSTEMS
 *   L T P C
 *   3 0 0 3
 *   COURSE OUTCOMES
 *   CO1: Explain the fundamentals of database systems.
 *   | CO2 | Design entity-relationship models ... |
 *   UNIT I  INTRODUCTION TO DBMS
 *   Relational Model, SQL, Normalisation ...
 *   Unit-2: Trees and Graphs
 *   MODULE III - SORTING AND SEARCHING (9)
 *   1. INTRODUCTION TO DBMS          (numbered headings, no "UNIT")
 *
 * Parsing is conservative: trailing sections (Text Books, References)
 * are ignored as topics, CO definition lines are captured as course
 * outcomes instead of being dropped or mistaken for topics, and a
 * document with no unit headings yields zero units so the caller can
 * report an honest error instead of inventing a structure.
 */

export interface ParsedSyllabusTopic {
  name: string;
  description: string | null;
}

export interface ParsedSyllabusUnit {
  unitNumber: number;
  title: string;
  description: string | null;
  topics: ParsedSyllabusTopic[];
  /** CO tag written on the unit heading, e.g. "UNIT I ... (CO1)". */
  courseOutcome: string | null;
}

export interface ParsedCourseOutcome {
  /** Normalised code, e.g. "CO1". */
  coCode: string;
  description: string;
}

export interface ParsedSyllabus {
  units: ParsedSyllabusUnit[];
  /** CO1..COn definitions found in the syllabus, in code order. */
  courseOutcomes: ParsedCourseOutcome[];
  /** Course code from the header, e.g. "CS25C13", when detected. */
  courseCode: string | null;
  /** Course title from the header, e.g. "DATABASE MANAGEMENT SYSTEMS". */
  courseTitle: string | null;
  warnings: string[];
}

const ROMAN_VALUES: Record<string, number> = {
  I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10,
};

const UNIT_HEADING =
  /^\s*(?:\d{1,2}[.)]\s*)?(?:UNIT|MODULE|CHAPTER)\s*[-–—:.]?\s*(\d{1,2}|I{1,3}|IV|V|VI{1,3}|IX|X)\b\s*[-–—:.]?\s*(.*)$/i;

/** Inline heading inside one long extracted line (PDF text joins). */
const UNIT_HEADING_INLINE =
  /\b(?:UNIT|MODULE)\s*[-–—]?\s*(\d{1,2}|I{1,3}|IV|V|VI{1,3}|IX|X)\b\s*[-–—:.]?\s*/gi;

const STOP_SECTION =
  /^\s*(text\s*books?|reference\s*books?|references|bibliography|course\s*outcomes?|course\s*objectives?|programme\s*outcomes?|program\s*outcomes?|learning\s*outcomes?|total\s*hours?|lecture\s*plan|evaluation|assessment|marks\s*distribution)\b/i;

const SKIP_LINE =
  /^\s*(total\b|hours?\b|credits?\b|co\s*[-.]?\s*\d+\b|po\d+\b|pso\d+\b|page\s*\d+(\s*of\s*\d+)?\s*$|\d+\s*$|l\s*[-–]?\s*t\s*[-–]?\s*p\s*[-–]?\s*c\b|\d+\s+\d+\s+\d+\s+\d+\s*$)/i;

/** Repeated page header/footer lines that must never become topics. */
const HEADER_FOOTER_LINE =
  /(anna\s+university|university\s+regulations?|department\s+of\b|regulations?\s+20\d{2}|semester\s*[-–:]?\s*(i{1,3}|iv|v|\d)|academic\s+year)/i;

function unitNumberFrom(raw: string): number | null {
  if (/^\d+$/.test(raw)) {
    const value = Number(raw);
    return value >= 1 && value <= 20 ? value : null;
  }
  return ROMAN_VALUES[raw.toUpperCase()] ?? null;
}

function cleanText(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—:;,.*•·|]+/, "")
    .replace(/[\s\-–—:;,.*|]+$/, "")
    .trim();
}

/**
 * Strip hour/CO annotations around a heading, in any order:
 * "TITLE (CO1) 9", "TITLE 9 Hours", "(CO1) TITLE", "TITLE [L2]".
 */
function stripAnnotations(value: string): string {
  let result = cleanText(value);
  for (let pass = 0; pass < 4; pass += 1) {
    const before = result;
    result = cleanText(
      result
        .replace(/^[\[(]\s*(?:CO|PO|PSO|L)\s*-?\s*\d+\s*[\])]\s*[-–—:.]?\s*/i, "")
        .replace(/^\(\s*\d+\s*(?:hours?|hrs?)?\s*\)\s*[-–—:.]?\s*/i, "")
        .replace(/\(\s*\d+\s*(?:hours?|hrs?)?\s*\)\s*$/i, "")
        .replace(/[\[(]\s*(?:CO|PO|PSO|L)\s*-?\s*\d+\s*[\])]\s*$/i, "")
        .replace(/\b\d+\s*(?:hours?|hrs?)\s*$/i, "")
        .replace(/\s+\d{1,2}\s*$/, "")
    );
    if (result === before) break;
  }
  return result;
}

function isTitleCaseOrCaps(line: string): boolean {
  const letters = line.replace(/[^A-Za-z]/g, "");
  if (letters.length < 3) return false;
  const upper = letters.replace(/[^A-Z]/g, "").length;
  return upper / letters.length > 0.6;
}

/**
 * Split a topic-list line into individual topics. Syllabus topic lines
 * are comma/semicolon lists ("Arrays, Linked Lists, Stacks - Queues")
 * or dash-separated; only split when the pieces look like topics.
 */
function splitTopicLine(line: string): string[] {
  const withoutBullet = line.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, "").trim();
  if (!withoutBullet) return [];

  let parts: string[];
  if (/[;|]/.test(withoutBullet)) {
    parts = withoutBullet.split(/[;|]+/);
  } else if (withoutBullet.split(",").length >= 3) {
    parts = withoutBullet.split(",");
  } else if (/\s[-–—]\s/.test(withoutBullet) && withoutBullet.length > 40) {
    parts = withoutBullet.split(/\s[-–—]\s/);
  } else {
    parts = [withoutBullet];
  }

  return parts
    .flatMap((part) => {
      // "Stacks and Queues" inside a list is two topics; a lone
      // "Design and Analysis" heading is one. Only split "and" when
      // the line was already a list.
      if (parts.length > 1 && /\s+and\s+/i.test(part) && part.length < 60) {
        return part.split(/\s+and\s+/i);
      }
      return [part];
    })
    .map(stripAnnotations)
    .filter((part) => part.length >= 3 && part.length <= 140)
    .filter((part) => !SKIP_LINE.test(part))
    .filter((part) => !HEADER_FOOTER_LINE.test(part))
    .filter((part) => /[A-Za-z]{2,}/.test(part));
}

/**
 * Normalise raw extracted text into lines. PDF extraction may collapse
 * a page into few long lines; inline UNIT headings are split onto
 * their own lines first so the line parser sees the structure.
 */
function toLines(text: string): string[] {
  const withBreaks = text
    .replace(/\r\n?/g, "\n")
    .replace(UNIT_HEADING_INLINE, (match, _num, offset: number, whole: string) => {
      const before = whole[offset - 1];
      return before && before !== "\n" ? `\n${match}` : match;
    });
  return withBreaks
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/* ------------------------------------------------------------------ */
/* Course outcomes (CO1..CO5)                                          */
/* ------------------------------------------------------------------ */

// "CO1: Explain ...", "CO 2 - Design ...", "C01. Apply ...",
// "CO3) Evaluate ...", "| CO4 | Analyse ... |"
const CO_LINE =
  /^\|?\s*(?:CO|C0)\s*[-.]?\s*(\d{1,2})\s*(?:\||[:.)\-–—])?\s+(.+)$/i;

// Several definitions collapsed into one extracted line:
// "CO1: Explain ... CO2: Design ..."
const CO_INLINE = /\b(?:CO|C0)\s*[-.]?\s*(\d{1,2})\s*[:\-–—]\s*/gi;

function cleanCoDescription(raw: string): string {
  let description = cleanText(raw.replace(/\|/g, " "));
  // Table rows often end with Bloom/mapping columns: "... | L2",
  // "... (CO-PO mapping)", "... PO1, PO2".
  description = cleanText(
    description
      .replace(/[\[(]?\b(?:PO|PSO)\s*-?\s*\d+(?:\s*,\s*(?:PO|PSO)?\s*-?\s*\d+)*[\])]?\s*$/i, "")
      .replace(/[\[(]?\bL[1-6][\])]?\s*$/i, "")
      .replace(/\b(?:bloom'?s?\s*(?:level|taxonomy)?)\s*[:\-]?\s*L?[1-6]?\s*$/i, "")
  );
  // cleanText strips the sentence-ending period; keep it so stored
  // CO descriptions read as complete sentences.
  if (description && /\.$/.test(raw.trim()) && !/\.$/.test(description)) {
    description = `${description}.`;
  }
  return description;
}

function isPlausibleCoDescription(description: string): boolean {
  return (
    description.length >= 12 &&
    description.length <= 600 &&
    /[A-Za-z]{3,}/.test(description) &&
    !/^[,;]/.test(description) &&
    !/^(and|or)\b/i.test(description)
  );
}

function extractCourseOutcomes(lines: string[]): ParsedCourseOutcome[] {
  const byCode = new Map<string, ParsedCourseOutcome>();
  let inCoSection = false;
  let seenUnit = false;
  let last: ParsedCourseOutcome | null = null;
  let lastEndedSentence = true;

  const record = (num: number, rawDescription: string) => {
    if (num < 1 || num > 12) return;
    const description = cleanCoDescription(rawDescription);
    if (!isPlausibleCoDescription(description)) return;
    const coCode = `CO${num}`;
    lastEndedSentence = /[.!?]$/.test(rawDescription.trim());
    const existing = byCode.get(coCode);
    // Keep the longest version: a summary table may repeat a CO in
    // short form before/after the full definition.
    if (!existing || description.length > existing.description.length) {
      const entry = { coCode, description };
      byCode.set(coCode, entry);
      last = entry;
    } else {
      last = existing;
    }
  };

  for (const line of lines) {
    if (UNIT_HEADING.test(line)) {
      seenUnit = true;
      inCoSection = false;
      last = null;
      continue;
    }
    if (/^\s*course\s*outcomes?\b/i.test(line)) {
      inCoSection = true;
      last = null;
      // Heading line itself may carry the first CO inline; fall through.
      if (!CO_INLINE.test(line)) continue;
      CO_INLINE.lastIndex = 0;
    } else if (
      /^\s*(course\s*objectives?|programme\s*outcomes?|program\s*outcomes?|text\s*books?|references|bibliography|syllabus|course\s*content|contents?)\b/i.test(
        line
      ) ||
      /^\s*\d{1,2}[.)]\s+[A-Z]/.test(line)
    ) {
      inCoSection = false;
      last = null;
      continue;
    }

    // Collapsed line with 2+ CO definitions.
    const inlineMatches = [...line.matchAll(CO_INLINE)];
    if (inlineMatches.length >= 2) {
      for (let i = 0; i < inlineMatches.length; i += 1) {
        const match = inlineMatches[i];
        const start = (match.index ?? 0) + match[0].length;
        const end =
          i + 1 < inlineMatches.length
            ? inlineMatches[i + 1].index ?? line.length
            : line.length;
        record(Number(match[1]), line.slice(start, end));
      }
      continue;
    }

    // Table row: "| CO1 | Explain ... | L2 |" (code in its own cell).
    if (line.includes("|")) {
      const cells = line.split("|").map((cell) => cell.trim()).filter(Boolean);
      const codeIndex = cells.findIndex((cell) =>
        /^(?:CO|C0)\s*[-.]?\s*\d{1,2}$/i.test(cell)
      );
      if (codeIndex >= 0) {
        const num = Number(cells[codeIndex].replace(/\D/g, ""));
        const description = cells
          .filter((_, index) => index !== codeIndex)
          .sort((a, b) => b.length - a.length)[0];
        if (description) record(num, description);
        continue;
      }
    }

    const coLine = CO_LINE.exec(line);
    if (coLine) {
      record(Number(coLine[1]), coLine[2]);
      continue;
    }

    // Wrapped continuation of the previous CO definition, only inside
    // the CO section before the units start — never swallow topics.
    const lastCo = last as ParsedCourseOutcome | null;
    if (
      lastCo &&
      inCoSection &&
      !seenUnit &&
      line.length <= 220 &&
      !STOP_SECTION.test(line) &&
      !SKIP_LINE.test(line) &&
      !HEADER_FOOTER_LINE.test(line) &&
      !/^(on completion|at the end|students? (will|should)|course outcomes?)\b/i.test(line) &&
      lastCo.description.length + line.length <= 600 &&
      (/^[a-z]/.test(line) || !lastEndedSentence)
    ) {
      lastEndedSentence = /[.!?]$/.test(line.trim());
      lastCo.description = cleanCoDescription(`${lastCo.description} ${line}`);
    }
  }

  return [...byCode.values()].sort(
    (a, b) => Number(a.coCode.slice(2)) - Number(b.coCode.slice(2))
  );
}

/* ------------------------------------------------------------------ */
/* Course code + title from the header                                 */
/* ------------------------------------------------------------------ */

// CS25C13, AD3501, CS3401, EC8392, MA3151 ...
const COURSE_CODE = /\b([A-Za-z]{2,4}\d{2}[A-Za-z]\d{2}|[A-Za-z]{2,4}\d{3,4})\b/;

const NON_TITLE_LINE =
  /(university|department|semester|regulation|academic\s+year|course\s*(outcomes?|objectives?)|programme|program\s+outcomes?|syllabus\s*$|l\s*[-–]?\s*t\s*[-–]?\s*p\s*[-–]?\s*c|credits?\b|total\s*hours?|text\s*books?|references)/i;

function cleanCourseTitle(raw: string): string | null {
  const title = cleanText(
    raw
      .replace(/\bL\s*[-–]?\s*T\s*[-–]?\s*P\s*[-–]?\s*C\b.*$/i, "")
      .replace(/\bcredits?\s*[:\-]?\s*\d+.*$/i, "")
      .replace(/\(\s*\d+\s*(?:hours?|hrs?|credits?)?\s*\)\s*$/i, "")
  );
  if (title.length < 4 || title.length > 140) return null;
  if (!/[A-Za-z]{3,}/.test(title)) return null;
  if (NON_TITLE_LINE.test(title)) return null;
  if (COURSE_CODE.test(title) && title.replace(COURSE_CODE, "").trim().length < 4) {
    return null;
  }
  // A sentence is not a title.
  if (/[.!?]$/.test(title) && title.split(/\s+/).length > 8) return null;
  return title;
}

function extractCourseHeader(lines: string[]): {
  courseCode: string | null;
  courseTitle: string | null;
} {
  let courseCode: string | null = null;
  let courseTitle: string | null = null;

  // Only the header block: lines before the first unit heading.
  const headerLines: string[] = [];
  for (const line of lines) {
    if (UNIT_HEADING.test(line)) break;
    headerLines.push(line);
    if (headerLines.length >= 60) break;
  }

  for (let i = 0; i < headerLines.length; i += 1) {
    const line = headerLines[i];

    const labelledCode =
      /(?:course|subject)\s*code\s*[:\-–—]\s*([A-Za-z]{2,4}\d{2}[A-Za-z]\d{2}|[A-Za-z]{2,4}\d{3,4})/i.exec(
        line
      );
    if (labelledCode && !courseCode) {
      courseCode = labelledCode[1].toUpperCase();
    }

    const labelledTitle =
      /(?:course|subject)\s*(?:title|name)\s*[:\-–—]\s*(.+)$/i.exec(line);
    if (labelledTitle && !courseTitle) {
      courseTitle = cleanCourseTitle(labelledTitle[1]);
    }

    const codeMatch = COURSE_CODE.exec(line);
    if (codeMatch) {
      if (!courseCode) courseCode = codeMatch[1].toUpperCase();
      if (!courseTitle) {
        // "CS25C13 DATABASE MANAGEMENT SYSTEMS" / "CS25C13 - DBMS"
        const remainder = line
          .slice((codeMatch.index ?? 0) + codeMatch[0].length)
          .replace(/^[\s\-–—:|.]+/, "");
        courseTitle = cleanCourseTitle(remainder);
        if (!courseTitle) {
          // Code alone on its line: title is usually the next line.
          for (let j = i + 1; j < Math.min(i + 3, headerLines.length); j += 1) {
            const candidate = cleanCourseTitle(headerLines[j]);
            if (candidate && isTitleCaseOrCaps(headerLines[j])) {
              courseTitle = candidate;
              break;
            }
          }
        }
      }
    }
    if (courseCode && courseTitle) break;
  }

  if (!courseTitle) {
    // No code line: first heading-like line that is not metadata/CO.
    for (const line of headerLines) {
      if (CO_LINE.test(line) || SKIP_LINE.test(line)) continue;
      if (!isTitleCaseOrCaps(line)) continue;
      const candidate = cleanCourseTitle(line);
      if (candidate) {
        courseTitle = candidate;
        break;
      }
    }
  }

  return { courseCode, courseTitle };
}

/* ------------------------------------------------------------------ */
/* Numbered headings without the word UNIT (fallback)                  */
/* ------------------------------------------------------------------ */

/**
 * Some syllabi list units as bare numbered headings:
 *   1. INTRODUCTION TO DBMS
 *   2. RELATIONAL MODEL AND SQL
 * Only used when no UNIT/MODULE/CHAPTER heading exists at all, and
 * only for a clean 1,2,3,... sequence of heading-like titles outside
 * objectives/outcomes lists — otherwise zero units is the honest
 * answer. Returns rewritten lines with "UNIT n" prefixes.
 */
function applyNumberedHeadingFallback(lines: string[]): string[] {
  if (lines.some((line) => UNIT_HEADING.test(line))) return lines;

  interface Candidate {
    index: number;
    unitNumber: number;
    title: string;
  }
  const candidates: Candidate[] = [];
  let suppressed = false; // inside objectives/outcomes/reference lists

  lines.forEach((line, index) => {
    if (
      /^\s*(text\s*books?|reference\s*books?|references|bibliography)\b/i.test(line)
    ) {
      suppressed = true;
      return;
    }
    if (/^\s*(syllabus|course\s*content|contents?|units?)\s*[:\-]?\s*$/i.test(line)) {
      suppressed = false;
      return;
    }
    if (suppressed) return;

    const dotted = /^\s*(\d{1,2}|I{1,3}|IV|V)[.)]\s+(.+)$/.exec(line);
    const tableRow = /^\s*(\d{1,2})\s+([A-Z][A-Z0-9 ,&\-/()]{4,90})$/.exec(line);
    const match = dotted ?? tableRow;
    if (!match) return;
    const unitNumber = unitNumberFrom(match[1].toUpperCase());
    if (unitNumber === null) return;
    const title = stripAnnotations(match[2]);
    if (title.length < 4 || title.length > 100) return;
    if (/[.!?]$/.test(title)) return; // a sentence, not a heading
    if (!isTitleCaseOrCaps(title) && title.split(/\s+/).some((w) => /^[a-z]/.test(w))) {
      return;
    }
    if (NON_TITLE_LINE.test(title)) return;
    candidates.push({ index, unitNumber, title });
  });

  // Longest clean 1,2,3,... run.
  let best: Candidate[] = [];
  for (let start = 0; start < candidates.length; start += 1) {
    if (candidates[start].unitNumber !== 1) continue;
    const run = [candidates[start]];
    for (let i = start + 1; i < candidates.length; i += 1) {
      if (candidates[i].unitNumber === run.length + 1) run.push(candidates[i]);
    }
    if (run.length > best.length) best = run;
  }
  if (best.length < 3) return lines;

  const rewrite = new Map(best.map((c) => [c.index, c]));
  return lines.map((line, index) => {
    const candidate = rewrite.get(index);
    return candidate
      ? `UNIT ${candidate.unitNumber} ${candidate.title}`
      : line;
  });
}

/* ------------------------------------------------------------------ */
/* Placeholder checks shared with syllabus.service                     */
/* ------------------------------------------------------------------ */

export function normalizeSubjectCode(code: string | null | undefined): string {
  return (code ?? "").toUpperCase().replace(/[\s-]/g, "");
}

/**
 * A subject title staff deliberately set is never overwritten by a
 * syllabus header. Only empty/generic placeholders (or the code
 * itself typed as the name) may be filled from the syllabus.
 */
export function isPlaceholderSubjectTitle(
  subjectName: string | null | undefined,
  subjectCode?: string | null
): boolean {
  const name = (subjectName ?? "").trim();
  if (!name) return true;
  if (
    subjectCode &&
    normalizeSubjectCode(name) === normalizeSubjectCode(subjectCode)
  ) {
    return true;
  }
  return /^(untitled|new\s+subject|subject|course|course\s+title|subject\s+name|to\s+be\s+(added|updated)|tbd|n\/?a)$/i.test(
    name
  );
}

export function isPlaceholderSubjectCode(
  subjectCode: string | null | undefined
): boolean {
  const code = (subjectCode ?? "").trim();
  if (!code) return true;
  return /^(temp|temporary|new|untitled|tbd|placeholder|subject)[\s\-_]?\d*$/i.test(code);
}

/** Generic CO text that a syllabus definition may safely replace. */
export function isPlaceholderCourseOutcomeDescription(
  description: string | null | undefined,
  coCode: string
): boolean {
  const text = (description ?? "").trim();
  if (!text) return true;
  if (text.toUpperCase() === coCode.toUpperCase()) return true;
  return /^(course\s+outcome\s*\d+|outcome\s*\d+|to\s+be\s+(added|updated)|tbd|n\/?a)$/i.test(
    text
  );
}

/* ------------------------------------------------------------------ */
/* Main parser                                                         */
/* ------------------------------------------------------------------ */

export function parseSyllabusText(text: string): ParsedSyllabus {
  const warnings: string[] = [];
  const rawLines = toLines(text ?? "");
  const courseOutcomes = extractCourseOutcomes(rawLines);
  const { courseCode, courseTitle } = extractCourseHeader(rawLines);
  const lines = applyNumberedHeadingFallback(rawLines);

  const unitsByNumber = new Map<number, ParsedSyllabusUnit>();
  let current: ParsedSyllabusUnit | null = null;
  let stopped = false;
  let pendingTitleFor: ParsedSyllabusUnit | null = null;

  const finishUnit = () => {
    if (!current) return;
    const seen = new Set<string>();
    current.topics = current.topics.filter((topic) => {
      const key = topic.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!current.title) current.title = `Unit ${current.unitNumber}`;

    const existing = unitsByNumber.get(current.unitNumber);
    if (existing) {
      // Same unit listed twice (summary table + detail section, or a
      // repeated page header): merge instead of letting the thinner
      // copy wipe out the richer one.
      const mergedTopics = [...existing.topics];
      const known = new Set(mergedTopics.map((t) => t.name.toLowerCase()));
      for (const topic of current.topics) {
        if (!known.has(topic.name.toLowerCase())) mergedTopics.push(topic);
      }
      const generic = /^unit\s+\d+$/i;
      const title =
        generic.test(existing.title) && !generic.test(current.title)
          ? current.title
          : existing.title.length >= current.title.length
            ? existing.title
            : current.title;
      existing.title = title;
      existing.courseOutcome = existing.courseOutcome ?? current.courseOutcome;
      existing.topics = mergedTopics;
      existing.description =
        mergedTopics.length > 0
          ? mergedTopics.map((topic) => topic.name).join(", ")
          : null;
    } else {
      current.description =
        current.topics.length > 0
          ? current.topics.map((topic) => topic.name).join(", ")
          : null;
      unitsByNumber.set(current.unitNumber, current);
    }
    current = null;
  };

  for (const line of lines) {
    const heading = UNIT_HEADING.exec(line);
    if (heading) {
      const unitNumber = unitNumberFrom(heading[1]);
      if (unitNumber !== null) {
        finishUnit();
        stopped = false;
        const inlineTitle = stripAnnotations(heading[2] ?? "");
        // A heading line that continues into a comma topic list keeps
        // only the part before the list as its title when that part
        // looks like a heading; the rest becomes topics below.
        let title = inlineTitle;
        let topicRemainder = "";
        if (inlineTitle.split(",").length >= 3) {
          const firstComma = inlineTitle.indexOf(",");
          const head = inlineTitle.slice(0, firstComma).trim();
          if (head.length >= 3 && head.length <= 80) {
            title = head;
            topicRemainder = inlineTitle.slice(firstComma + 1);
          }
        }
        const coTag = /\(?\bCO\s*[-.]?\s*(\d{1,2})\b\)?/i.exec(line);
        current = {
          unitNumber,
          title: title.length <= 160 ? title : "",
          description: null,
          topics: [],
          courseOutcome: coTag ? `CO${Number(coTag[1])}` : null,
        };
        pendingTitleFor = current.title ? null : current;
        if (topicRemainder) {
          for (const name of splitTopicLine(topicRemainder)) {
            current.topics.push({ name, description: null });
          }
        }
        continue;
      }
    }

    if (!current || stopped) continue;

    if (STOP_SECTION.test(line)) {
      stopped = true;
      pendingTitleFor = null;
      continue;
    }
    if (SKIP_LINE.test(line)) continue;
    if (HEADER_FOOTER_LINE.test(line)) continue;
    // Repeated course header ("CS25C13 DATABASE MANAGEMENT SYSTEMS")
    // at the top of each extracted page is not a topic.
    if (
      courseCode &&
      normalizeSubjectCode(line).startsWith(normalizeSubjectCode(courseCode)) &&
      line.length <= 140
    ) {
      continue;
    }

    // Title on the line after a bare "UNIT I" heading.
    if (pendingTitleFor === current && current.topics.length === 0) {
      const candidate = stripAnnotations(line);
      if (
        candidate.length >= 3 &&
        candidate.length <= 120 &&
        candidate.split(",").length < 3 &&
        (isTitleCaseOrCaps(candidate) || candidate.split(/\s+/).length <= 8)
      ) {
        current.title = candidate;
        pendingTitleFor = null;
        continue;
      }
      pendingTitleFor = null;
    }

    for (const name of splitTopicLine(line)) {
      // The unit title repeated as a topic line is not a topic.
      if (name.toLowerCase() === current.title.toLowerCase()) continue;
      current.topics.push({ name, description: null });
    }
  }
  finishUnit();

  const units = [...unitsByNumber.values()].sort(
    (a, b) => a.unitNumber - b.unitNumber
  );

  if (units.length === 0) {
    warnings.push(
      "No unit headings (for example \"UNIT I\", \"Unit 2\") were found in the uploaded syllabus."
    );
  }
  for (const unit of units) {
    if (unit.topics.length === 0) {
      warnings.push(
        `Unit ${unit.unitNumber} (${unit.title}) has no topics listed under it.`
      );
    }
  }
  if (units.length > 0 && courseOutcomes.length === 0) {
    warnings.push(
      "No course outcomes (CO1, CO2, ...) were found in this syllabus, so the subject's course outcomes were left unchanged."
    );
  }

  return { units, courseOutcomes, courseCode, courseTitle, warnings };
}

export const SYLLABUS_NO_UNITS_MESSAGE =
  "No units could be detected in this syllabus. Upload a syllabus that " +
  "lists its units with headings such as \"UNIT I\", \"UNIT II\" (or " +
  "\"Unit 1\", \"Unit 2\", or numbered unit headings) followed by the " +
  "topics in each unit, in PDF, DOCX or TXT format. If the PDF is a " +
  "scanned image, its text cannot be read — upload a text-based PDF, " +
  "DOCX or TXT version instead, then use Reprocess or re-upload.";
