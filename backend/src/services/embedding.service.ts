import { env } from "../config/env";
import {
  generateGeminiEmbedding,
  generateGeminiEmbeddings,
  GeminiError,
  isGeminiConfigured,
} from "./gemini.service";
import { embedWithOllama, isOllamaConfigured } from "./ollama.service";

export { GeminiError };

/**
 * Thrown when no embedding provider is usable. RAG catches this and
 * falls back to keyword retrieval (degraded mode) instead of failing
 * the whole request; document processing surfaces it as a processing
 * failure so chunks are never stored without real embeddings.
 */
export class EmbeddingUnavailableError extends Error {
  statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = "EmbeddingUnavailableError";
  }
}

export type EmbeddingProvider = "gemini" | "ollama" | "none";

/**
 * Which embedding provider will be used, honouring EMBEDDING_PROVIDER:
 * - gemini / ollama: that provider only (even if unconfigured, so the
 *   failure is explicit rather than silently switching vector space).
 * - auto (default): Gemini when GEMINI_API_KEY is set, else Ollama
 *   when configured, else none (keyword fallback in RAG).
 *
 * IMPORTANT: stored document embeddings and query embeddings must come
 * from the same model. Both defaults are 768-dimensional
 * (gemini-embedding-001 at outputDimensionality 768 and
 * nomic-embed-text), but they are different vector spaces — switching
 * provider on an existing dataset requires re-embedding documents.
 */
export function getEmbeddingProvider(): EmbeddingProvider {
  if (env.embeddingProvider === "gemini") return "gemini";
  if (env.embeddingProvider === "ollama") return "ollama";
  if (isGeminiConfigured()) return "gemini";
  if (isOllamaConfigured()) return "ollama";
  return "none";
}

export function isEmbeddingConfigured(): boolean {
  const provider = getEmbeddingProvider();
  if (provider === "gemini") return isGeminiConfigured();
  if (provider === "ollama") return isOllamaConfigured();
  return false;
}

async function embedTexts(texts: string[]): Promise<number[][]> {
  const provider = getEmbeddingProvider();

  if (provider === "gemini") {
    if (!isGeminiConfigured()) {
      throw new EmbeddingUnavailableError(
        "Embeddings unavailable: GEMINI_API_KEY is not configured"
      );
    }
    try {
      return texts.length === 1
        ? [await generateGeminiEmbedding(texts[0])]
        : await generateGeminiEmbeddings(texts);
    } catch (error) {
      if (error instanceof GeminiError && error.statusCode === 400) {
        throw error;
      }
      throw new EmbeddingUnavailableError(
        "Embeddings unavailable: Gemini embedding request failed"
      );
    }
  }

  if (provider === "ollama") {
    if (!isOllamaConfigured()) {
      throw new EmbeddingUnavailableError(
        "Embeddings unavailable: Ollama is not configured"
      );
    }
    try {
      return await embedWithOllama(texts);
    } catch {
      throw new EmbeddingUnavailableError(
        "Embeddings unavailable: Ollama embedding request failed"
      );
    }
  }

  throw new EmbeddingUnavailableError(
    "Embeddings unavailable: no embedding provider configured " +
      "(set GEMINI_API_KEY or OLLAMA_BASE_URL)"
  );
}

/** Generate a single query embedding. */
export async function embedQuery(text: string): Promise<number[]> {
  const normalizedText = text.trim();
  if (!normalizedText) {
    throw new GeminiError("Text to embed cannot be empty", 400);
  }
  const [embedding] = await embedTexts([normalizedText]);
  return embedding;
}

/**
 * Generate document embeddings. The returned array always has the
 * same length/order as the input; empty inputs get a zero vector of
 * the provider's dimensionality instead of silently shifting indexes.
 */
export async function embedBatch(texts: string[]): Promise<number[][]> {
  const trimmed = texts.map((text) => text.trim());
  const nonEmptyIndexes = trimmed
    .map((text, index) => (text.length > 0 ? index : -1))
    .filter((index) => index >= 0);

  if (nonEmptyIndexes.length === 0) {
    throw new GeminiError("No text provided for embedding", 400);
  }

  const embeddings = await embedTexts(
    nonEmptyIndexes.map((index) => trimmed[index])
  );
  const dimension = embeddings[0]?.length ?? 768;

  const result: number[][] = trimmed.map(() =>
    new Array<number>(dimension).fill(0)
  );
  nonEmptyIndexes.forEach((inputIndex, position) => {
    result[inputIndex] = embeddings[position];
  });
  return result;
}
