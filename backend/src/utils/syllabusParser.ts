/**
 * syllabusParser.ts — parse an uploaded syllabus (extracted PDF / DOCX /
 * TXT text) into units + topics so generation can use the stored
 * syllabus structure. Handles the common Indian university formats:
 *
 *   UNIT I  INTRODUCTION TO DATA STRUCTURES
 *   Arrays, Linked Lists, Stacks and Queues ...
 *   Unit 2: Trees and Graphs
 *   - Binary Search Trees
 *   - AVL Trees ...
 *   MODULE III - SORTING AND SEARCHING (9)
 *
 * Parsing is conservative: text before the first unit heading and
 * trailing sections (Text Books, References, Course Outcomes, ...)
 * are ignored, and a document with no unit headings yields zero units
 * so the caller can report an honest error instead of inventing a
 * structure.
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
}

export interface ParsedSyllabus {
  units: ParsedSyllabusUnit[];
  warnings: string[];
}

const ROMAN_VALUES: Record<string, number> = {
  I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10,
};

const UNIT_HEADING =
  /^\s*(?:UNIT|MODULE|CHAPTER)\s*[-–—:.]?\s*(\d{1,2}|I{1,3}|IV|V|VI{1,3}|IX|X)\b\s*[-–—:.]?\s*(.*)$/i;

/** Inline heading inside one long extracted line (PDF text joins). */
const UNIT_HEADING_INLINE =
  /\b(?:UNIT|MODULE)\s*[-–—]?\s*(\d{1,2}|I{1,3}|IV|V|VI{1,3}|IX|X)\b\s*[-–—:.]?\s*/gi;

const STOP_SECTION =
  /^\s*(text\s*books?|reference\s*books?|references|bibliography|course\s*outcomes?|course\s*objectives?|programme\s*outcomes?|learning\s*outcomes?|total\s*hours?|l\s*[-–]\s*t\s*[-–]\s*p|lecture\s*plan|evaluation|assessment|marks\s*distribution)\b/i;

const SKIP_LINE =
  /^\s*(total|hours?|credits?|co\d+\b|po\d+\b|pso\d+\b|page\s*\d+|\d+\s*$)/i;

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
    .replace(/^[\s\-–—:;,.*•·]+/, "")
    .replace(/[\s\-–—:;,.*]+$/, "")
    .trim();
}

/** Strip trailing hour counts like "(9)", "9 Hours", "[CO1]". */
function stripAnnotations(value: string): string {
  return cleanText(
    value
      .replace(/\(\s*\d+\s*(?:hours?|hrs?)?\s*\)\s*$/i, "")
      .replace(/[\[(]\s*(?:CO|PO|PSO)\s*-?\s*\d+\s*[\])]\s*$/i, "")
      .replace(/\b\d+\s*(?:hours?|hrs?)\s*$/i, "")
  );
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

export function parseSyllabusText(text: string): ParsedSyllabus {
  const warnings: string[] = [];
  const lines = toLines(text ?? "");
  const unitsByNumber = new Map<number, ParsedSyllabusUnit>();
  let current: ParsedSyllabusUnit | null = null;
  let stopped = false;
  let pendingTitleFor: ParsedSyllabusUnit | null = null;

  const finishUnit = () => {
    if (!current) return;
    // Dedupe topics, keep order.
    const seen = new Set<string>();
    current.topics = current.topics.filter((topic) => {
      const key = topic.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!current.title) current.title = `Unit ${current.unitNumber}`;
    current.description =
      current.topics.length > 0
        ? current.topics.map((topic) => topic.name).join(", ")
        : null;
    unitsByNumber.set(current.unitNumber, current);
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
        current = {
          unitNumber,
          title: title.length <= 160 ? title : "",
          description: null,
          topics: [],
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

  return { units, warnings };
}

export const SYLLABUS_NO_UNITS_MESSAGE =
  "No units could be detected in this syllabus. Upload a syllabus that " +
  "lists its units with headings such as \"UNIT I\", \"UNIT II\" (or " +
  "\"Unit 1\", \"Unit 2\") followed by the topics in each unit, in PDF, " +
  "DOCX or TXT format.";
