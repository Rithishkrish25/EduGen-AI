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
  SYLLABUS_NO_UNITS_MESSAGE,
} from "../utils/syllabusParser";

function toSafeErrorMessage(error: unknown): string {
  if (error instanceof StoredFileMissingError) {
    return FILE_MISSING_MESSAGE;
  }
  if (error instanceof Error) {
    // Never surface raw filesystem paths / ENOENT to users.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return FILE_MISSING_MESSAGE;
    }
    return error.message.slice(0, 500);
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
export async function processDocument(documentId: string): Promise<void> {
  const document = await getDocumentById(documentId);
  if (!document) {
    return;
  }

  await setProcessingStatus(documentId, "processing", { error: null });

  try {
    // Restore bytes from PostgreSQL if the local copy was wiped by a
    // redeploy; throws a friendly missing-file error if gone everywhere.
    const localPath = await materializeStoredFile(document.stored_file_name);
    const { segments, pageCount } = await extractText(localPath);
    const fullText = segments.map((segment) => segment.text).join("\n");

    const isSyllabus = document.document_type === "syllabus";
    const parsedSyllabus = isSyllabus ? parseSyllabusText(fullText) : null;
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
      console.log("[DocumentProcessing] Syllabus applied", {
        documentId,
        subjectId: document.subject_id,
        units: applied.unitCount,
        topics: applied.topicCount,
        keptUnitNumbers: applied.keptUnitNumbers,
        warnings: parsedSyllabus.warnings,
      });
    }

    await setProcessingStatus(documentId, "completed", {
      error: null,
      pageCount,
      processedAt: true,
    });
  } catch (error) {
    await deleteDocumentChunks(documentId);
    await setProcessingStatus(documentId, "failed", {
      error: toSafeErrorMessage(error),
    });
  }
}
