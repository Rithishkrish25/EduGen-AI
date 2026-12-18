import { chunkSegments } from "./chunking.service";
import {
  deleteDocumentChunks,
  getDocumentById,
  replaceDocumentChunks,
  setProcessingStatus,
} from "./document.service";
import { embedBatch, EmbeddingUnavailableError } from "./embedding.service";
import { applySyllabusToSubject } from "./syllabus.service";
import { extractText } from "./textExtraction.service";
import {
  FILE_MISSING_MESSAGE,
  materializeStoredFile,
  StoredFileMissingError,
} from "./storage.service";
import {
  parseSyllabusText,
  ParsedSyllabus,
  SYLLABUS_NO_UNITS_MESSAGE,
} from "../utils/syllabusParser";
import { SyllabusDetection } from "../types";
import { ApplySyllabusResult } from "./syllabus.service";

function toSafeErrorMessage(error: unknown): string {
  if (error instanceof StoredFileMissingError) {
    return FILE_MISSING_MESSAGE;
  }
  if (error instanceof Error) {
    // Never surface raw filesystem paths / ENOENT to users.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return FILE_MISSING_MESSAGE;
    }
    const message = error.message;
    // Extraction failures staff can act on, in plain words instead of
    // raw parser errors ("bad XRef entry", "Invalid PDF structure").
    if (/password/i.test(message)) {
      return "This PDF is password-protected, so its text cannot be read. Remove the password and upload it again.";
    }
    if (/unsupported file extension/i.test(message)) {
      return "Unsupported file type. Upload a PDF, DOCX, PPTX or TXT file.";
    }
    if (
      /invalid pdf|bad xref|xref|corrupt|unexpected end|no text|extracted no text/i.test(
        message
      )
    ) {
      return "No readable text could be extracted from this file. It may be a scanned image or a damaged PDF — upload a text-based PDF, DOCX or TXT version, then use Reprocess or re-upload.";
    }
    return message.slice(0, 500);
  }
  return "Document processing failed";
}

/**
 * Process an uploaded document:
 *  1. Extract text (PDF via pdf-parse, DOCX via mammoth, TXT, PPTX).
 *  2. Syllabus documents: parse UNIT headings + topics and store them
 *     as the subject's units/topics (replacing the old structure), so
 *     question generation uses the uploaded syllabus. A syllabus with
 *     no detectable units fails honestly instead of silently storing
 *     nothing.
 *  3. Chunk + embed for RAG. Without an embedding provider the chunks
 *     are still stored (zero vectors) and RAG keyword retrieval serves
 *     them — processing no longer fails just because no AI key is set.
 */
export interface ProcessDocumentResult {
  status: "completed" | "failed" | "missing";
  error: string | null;
  /** For syllabus documents: what was detected/applied, or why not. */
  syllabusDetection: SyllabusDetection | null;
}

function buildSyllabusDetection(
  parsed: ParsedSyllabus,
  applied: ApplySyllabusResult | null
): SyllabusDetection {
  const topicCount = parsed.units.reduce(
    (sum, unit) => sum + unit.topics.length,
    0
  );
  if (parsed.units.length === 0) {
    return {
      status: "no_units_detected",
      detectedUnitCount: 0,
      detectedTopicCount: 0,
      units: [],
      detectedCourseOutcomeCount: parsed.courseOutcomes.length,
      courseOutcomes: parsed.courseOutcomes,
      courseCode: parsed.courseCode,
      courseTitle: parsed.courseTitle,
      message: SYLLABUS_NO_UNITS_MESSAGE,
    };
  }
  const parts = [
    `Syllabus understood: detected ${parsed.units.length} unit${
      parsed.units.length === 1 ? "" : "s"
    } and ${topicCount} topics (${parsed.units
      .map((unit) => `Unit ${unit.unitNumber}: ${unit.title}`)
      .join("; ")}).`,
  ];
  if (parsed.courseCode || parsed.courseTitle) {
    parts.push(
      `Course detected: ${[parsed.courseCode, parsed.courseTitle]
        .filter(Boolean)
        .join(" - ")}${applied?.subjectTitleFilled ? " (subject title filled from the syllabus)" : ""}${applied?.subjectCodeFilled ? " (subject code filled from the syllabus)" : ""}.`
    );
  }
  if (parsed.courseOutcomes.length > 0) {
    parts.push(
      `Course outcomes detected: ${parsed.courseOutcomes
        .map((co) => co.coCode)
        .join(", ")}${
        applied
          ? ` — ${applied.courseOutcomesApplied} added to this subject${
              applied.courseOutcomesKept > 0
                ? `, ${applied.courseOutcomesKept} kept as already written`
                : ""
            }`
          : ""
      }. See the Course Outcomes tab.`
    );
  }
  for (const warning of applied?.warnings ?? []) parts.push(warning);
  parts.push(
    "Question papers for this subject will be generated from these units and topics."
  );
  return {
    status: "detected",
    detectedUnitCount: parsed.units.length,
    detectedTopicCount: topicCount,
    units: parsed.units.map((unit) => ({
      unitNumber: unit.unitNumber,
      title: unit.title,
      topics: unit.topics.map((topic) => topic.name),
      courseOutcome: unit.courseOutcome,
    })),
    detectedCourseOutcomeCount: parsed.courseOutcomes.length,
    courseOutcomes: parsed.courseOutcomes,
    courseCode: parsed.courseCode,
    courseTitle: parsed.courseTitle,
    message: parts.join(" "),
  };
}

export async function processDocument(
  documentId: string
): Promise<ProcessDocumentResult> {
  const document = await getDocumentById(documentId);
  if (!document) {
    return { status: "missing", error: null, syllabusDetection: null };
  }
  let syllabusDetection: SyllabusDetection | null = null;

  await setProcessingStatus(documentId, "processing", { error: null });

  try {
    // Restore bytes from PostgreSQL if the local copy was wiped by a
    // redeploy; throws a friendly missing-file error if gone everywhere.
    const localPath = await materializeStoredFile(document.stored_file_name);
    const { segments, pageCount } = await extractText(localPath);
    const fullText = segments.map((segment) => segment.text).join("\n");

    const isSyllabus = document.document_type === "syllabus";
    const parsedSyllabus = isSyllabus ? parseSyllabusText(fullText) : null;
    if (parsedSyllabus) {
      syllabusDetection = buildSyllabusDetection(parsedSyllabus, null);
    }
    if (parsedSyllabus && parsedSyllabus.units.length === 0) {
      throw new Error(SYLLABUS_NO_UNITS_MESSAGE);
    }

    const chunks = chunkSegments(segments);

    if (chunks.length === 0) {
      throw new Error(
        "No extractable text was found in this document. It may be scanned, empty, or unsupported."
      );
    }

    let embeddings: number[][];
    try {
      embeddings = await embedBatch(chunks.map((chunk) => chunk.content));
    } catch (error) {
      if (!(error instanceof EmbeddingUnavailableError)) throw error;
      console.warn(
        "[DocumentProcessing] Embeddings unavailable; storing chunks " +
          "for keyword retrieval:",
        error.message
      );
      embeddings = chunks.map(() => new Array<number>(768).fill(0));
    }

    if (embeddings.length !== chunks.length) {
      throw new Error("Embedding generation returned an unexpected number of results");
    }

    await replaceDocumentChunks(
      documentId,
      document.subject_id,
      document.unit_id,
      chunks.map((chunk, index) => ({
        content: chunk.content,
        pageNumber: chunk.pageNumber,
        slideNumber: chunk.slideNumber,
        embedding: embeddings[index],
      }))
    );

    if (parsedSyllabus) {
      const applied = await applySyllabusToSubject(
        document.subject_id,
        parsedSyllabus
      );
      syllabusDetection = buildSyllabusDetection(parsedSyllabus, applied);
      console.log("[DocumentProcessing] Syllabus applied", {
        documentId,
        subjectId: document.subject_id,
        units: applied.unitCount,
        topics: applied.topicCount,
        keptUnitNumbers: applied.keptUnitNumbers,
        courseOutcomes: applied.courseOutcomeCount,
        courseOutcomesApplied: applied.courseOutcomesApplied,
        detectedCourseCode: applied.detectedCourseCode,
        warnings: [...parsedSyllabus.warnings, ...applied.warnings],
      });
    }

    await setProcessingStatus(documentId, "completed", {
      error: null,
      pageCount,
      processedAt: true,
    });
    return { status: "completed", error: null, syllabusDetection };
  } catch (error) {
    const safeError = toSafeErrorMessage(error);
    await deleteDocumentChunks(documentId);
    await setProcessingStatus(documentId, "failed", {
      error: safeError,
    });
    return { status: "failed", error: safeError, syllabusDetection };
  }
}
