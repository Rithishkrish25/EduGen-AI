/**
 * Client-side syllabus parsing.
 *
 * A single syllabus document contains all units/topics for a subject.
 * When the uploaded file's text is available in the browser (TXT), we
 * detect UNIT headings and the topic lines under each unit so the
 * upload flow can confirm what was understood before question-paper
 * generation uses the subject's units/topics. PDF/DOCX/PPTX text is
 * extracted server-side during document processing, so the browser
 * honestly reports a processing state instead of pretending to parse.
 */

export interface DetectedSyllabusUnit {
  unitNumber: number;
  title: string;
  topics: string[];
  courseOutcome: string | null;
}

export interface DetectedCourseOutcome {
  coCode: string;
  description: string;
}

export interface SyllabusDetection {
  status: "detected" | "processing" | "no_units_detected";
  detectedUnitCount: number | null;
  detectedTopicCount: number | null;
  units: DetectedSyllabusUnit[];
  /** CO1..CO5 definitions detected in the syllabus, when present. */
  detectedCourseOutcomeCount?: number | null;
  courseOutcomes?: DetectedCourseOutcome[];
  /** Course code/title detected from the syllabus header. */
  courseCode?: string | null;
  courseTitle?: string | null;
  message: string;
}

const ROMAN: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
};

// "UNIT I - DEEP NETWORKS BASICS (CO1)", "Unit 2: Convolutional ...",
// "UNIT III RECURRENT NEURAL NETWORKS", "Unit - 4 Model Evaluation"
const UNIT_HEADING =
  /^unit\s*[-–—:]?\s*(VIII|VII|VI|IV|V|III|II|I|\d{1,2})\b\s*[-–—:.]?\s*(.*)$/i;

const CO_PATTERN = /\(?\b(CO\s*-?\s*\d+)\b\)?/i;

function cleanTitle(raw: string): string {
  return raw
    .replace(/\(?\bCO\s*-?\s*\d+\b\)?/gi, "")
    .replace(/\b\d+\s*(hours?|hrs?)\b/gi, "")
    .replace(/^[-–—:.\s]+|[-–—:.\s]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function titleCaseIfShouting(value: string): string {
  if (value !== value.toUpperCase() || !/[A-Z]/.test(value)) return value;
  return value
    .toLowerCase()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
    .replace(/\b(And|Or|Of|The|In|On|For)\b/g, (m) => m.toLowerCase())
    .replace(/\b(Cnn|Rnn|Lstm|Vae|Gan|Co\d+)\b/g, (m) => m.toUpperCase());
}

function isMetadataLine(line: string): boolean {
  return /^(course outcomes?|department|year\s*\/\s*semester|semester|regulation|credits?|subject code|course code)\b/i.test(
    line
  );
}

/**
 * Parse syllabus text into units + topics. Lines before the first UNIT
 * heading (subject header, CO list, metadata) are ignored. Topic lines
 * may be separated by newlines, semicolons, or bullet markers.
 */
export function parseSyllabusText(text: string): DetectedSyllabusUnit[] {
  const units: DetectedSyllabusUnit[] = [];
  let current: DetectedSyllabusUnit | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/^[\s•\-*·]+/, "").trim();
    if (!line) continue;

    const heading = line.match(UNIT_HEADING);
    if (heading) {
      const token = heading[1].toUpperCase();
      const unitNumber = /^\d+$/.test(token) ? Number(token) : ROMAN[token];
      if (unitNumber) {
        const co = line.match(CO_PATTERN);
        current = {
          unitNumber,
          title:
            titleCaseIfShouting(cleanTitle(heading[2] ?? "")) ||
            `Unit ${unitNumber}`,
          topics: [],
          courseOutcome: co
            ? co[1].toUpperCase().replace(/[\s-]/g, "")
            : null,
        };
        units.push(current);
        continue;
      }
    }

    if (!current || isMetadataLine(line)) continue;
    // CO definition lines belong to the header block, not unit topics.
    if (/^CO\s*-?\s*\d+\s*:/i.test(line)) continue;

    for (const part of line.split(";")) {
      const topic = part.replace(/\s{2,}/g, " ").trim();
      if (topic.length >= 3 && !current.topics.includes(topic)) {
        current.topics.push(topic);
      }
    }
  }

  return units.sort((a, b) => a.unitNumber - b.unitNumber);
}

const CO_LINE =
  /^\|?\s*(?:CO|C0)\s*[-.]?\s*(\d{1,2})\s*(?:\||[:.)\-–—])?\s+(.+)$/i;
const COURSE_CODE =
  /\b([A-Za-z]{2,4}\d{2}[A-Za-z]\d{2}|[A-Za-z]{2,4}\d{3,4})\b/;

/** CO1..CO5 definitions + course code/title from the header block. */
export function detectCourseOutcomesAndTitle(text: string): {
  courseOutcomes: DetectedCourseOutcome[];
  courseCode: string | null;
  courseTitle: string | null;
} {
  const byCode = new Map<string, DetectedCourseOutcome>();
  let courseCode: string | null = null;
  let courseTitle: string | null = null;
  let seenUnit = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (UNIT_HEADING.test(line)) seenUnit = true;
    const co = CO_LINE.exec(line);
    if (co) {
      const description = co[2].replace(/\|/g, " ").replace(/\s+/g, " ").trim();
      if (description.length >= 12) {
        const coCode = `CO${Number(co[1])}`;
        const existing = byCode.get(coCode);
        if (!existing || description.length > existing.description.length) {
          byCode.set(coCode, { coCode, description });
        }
      }
      continue;
    }
    if (!seenUnit && !courseCode) {
      const code = COURSE_CODE.exec(line);
      if (code) {
        courseCode = code[1].toUpperCase();
        const remainder = line
          .slice((code.index ?? 0) + code[0].length)
          .replace(/^[\s\-–—:|.]+/, "")
          .trim();
        if (
          remainder.length >= 4 &&
          remainder.length <= 140 &&
          !/(university|department|semester|regulation)/i.test(remainder)
        ) {
          courseTitle = remainder;
        }
      }
    }
  }
  return {
    courseOutcomes: [...byCode.values()].sort(
      (a, b) => Number(a.coCode.slice(2)) - Number(b.coCode.slice(2))
    ),
    courseCode,
    courseTitle,
  };
}

export function detectSyllabusFromText(text: string): SyllabusDetection {
  const units = parseSyllabusText(text);
  if (units.length === 0) {
    const header = detectCourseOutcomesAndTitle(text);
    return {
      status: "no_units_detected",
      detectedUnitCount: 0,
      detectedTopicCount: 0,
      units: [],
      detectedCourseOutcomeCount: header.courseOutcomes.length,
      courseOutcomes: header.courseOutcomes,
      courseCode: header.courseCode,
      courseTitle: header.courseTitle,
      message:
        "No UNIT headings were detected in this syllabus text. Use headings like \"UNIT I - Title\" followed by topic lines so units and topics can be detected.",
    };
  }
  const topicCount = units.reduce((sum, unit) => sum + unit.topics.length, 0);
  const { courseOutcomes, courseCode, courseTitle } =
    detectCourseOutcomesAndTitle(text);
  const extras = [
    courseCode || courseTitle
      ? `Course detected: ${[courseCode, courseTitle].filter(Boolean).join(" - ")}.`
      : "",
    courseOutcomes.length > 0
      ? `Course outcomes detected: ${courseOutcomes.map((co) => co.coCode).join(", ")} — they will be added to this subject.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    status: "detected",
    detectedUnitCount: units.length,
    detectedTopicCount: topicCount,
    units,
    detectedCourseOutcomeCount: courseOutcomes.length,
    courseOutcomes,
    courseCode,
    courseTitle,
    message: `Syllabus understood: detected ${units.length} unit${
      units.length === 1 ? "" : "s"
    } and ${topicCount} topic${topicCount === 1 ? "" : "s"} (${units
      .map((unit) => `Unit ${unit.unitNumber}: ${unit.title}`)
      .join("; ")}). ${extras} Question papers for this subject will be generated from these units and topics.`,
  };
}

/** Honest state for formats whose text is extracted during processing. */
export function syllabusProcessingDetection(
  fileName: string,
  demoMode = false
): SyllabusDetection {
  return {
    status: "processing",
    detectedUnitCount: null,
    detectedTopicCount: null,
    units: [],
    message:
      `Syllabus "${fileName}" uploaded and processing: its text is extracted during document processing, after which the units and topics are detected for question-paper generation.` +
      (demoMode
        ? " (In Demo Mode, PDF/DOCX/PPTX text is not parsed in the browser — upload the TXT version to see unit detection instantly.)"
        : ""),
  };
}

export function isPlainTextFile(fileName: string, mimeType?: string): boolean {
  return /\.txt$/i.test(fileName) || mimeType === "text/plain";
}
