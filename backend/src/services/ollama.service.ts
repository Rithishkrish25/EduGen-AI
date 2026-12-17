import { env } from "../config/env";
import { OllamaGenerateResponse, OllamaTagsResponse } from "../types";

export class OllamaError extends Error {
  statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = "OllamaError";
    this.statusCode = statusCode;
  }
}

/**
 * Ollama is optional. In production without OLLAMA_BASE_URL it is
 * treated as not configured (there is no Ollama on Vercel) and every
 * entry point fails fast with a clear 503 instead of probing
 * localhost. Locally the default http://localhost:11434 applies.
 */
export function isOllamaConfigured(): boolean {
  return env.ollamaConfigured;
}

function assertOllamaConfigured(): void {
  if (!env.ollamaConfigured) {
    throw new OllamaError(
      "Ollama is not configured (set OLLAMA_BASE_URL or use Gemini)",
      503
    );
  }
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new OllamaError("Ollama request timed out", 504);
    }
    throw new OllamaError("Unable to connect to Ollama server", 503);
  } finally {
    clearTimeout(timeout);
  }
}

export async function checkOllamaHealth(
  timeoutMs = 5000
): Promise<{ available: boolean; models: string[] }> {
  if (!env.ollamaConfigured) {
    return { available: false, models: [] };
  }

  const response = await fetchWithTimeout(
    `${env.ollamaBaseUrl}/api/tags`,
    { method: "GET" },
    timeoutMs
  );

  if (!response.ok) {
    throw new OllamaError("Ollama server responded with an error", 502);
  }

  const data = (await response.json()) as OllamaTagsResponse;

  return {
    available: true,
    models: data.models?.map((model) => model.name) ?? [],
  };
}

export async function generateFromOllama(prompt: string): Promise<string> {
  assertOllamaConfigured();

  const response = await fetchWithTimeout(
    `${env.ollamaBaseUrl}/api/generate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: env.ollamaModel,
        prompt,
        stream: false,
      }),
    },
    env.ollamaTimeoutMs
  );

  if (response.status === 404) {
    throw new OllamaError(
      `Model "${env.ollamaModel}" is not installed in Ollama`,
      404
    );
  }

  if (!response.ok) {
    throw new OllamaError("Ollama server responded with an error", 502);
  }

  const data = (await response.json()) as OllamaGenerateResponse;
  if (!data.response?.trim()) {
    throw new OllamaError("Ollama returned an empty response", 502);
  }
  return data.response;
}

interface OllamaEmbedResponse {
  embeddings?: number[][];
  embedding?: number[];
}

/**
 * Embed texts with the local Ollama embedding model
 * (OLLAMA_EMBED_MODEL, default nomic-embed-text, 768 dimensions —
 * same dimensionality as the Gemini embeddings stored today, but a
 * different vector space: do not mix providers on one dataset
 * without re-embedding documents).
 */
export async function embedWithOllama(texts: string[]): Promise<number[][]> {
  assertOllamaConfigured();

  const response = await fetchWithTimeout(
    `${env.ollamaBaseUrl}/api/embed`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: env.ollamaEmbedModel, input: texts }),
    },
    env.ollamaTimeoutMs
  );

  if (response.status === 404) {
    throw new OllamaError(
      `Embedding model "${env.ollamaEmbedModel}" is not installed in Ollama`,
      404
    );
  }
  if (!response.ok) {
    throw new OllamaError("Ollama embedding request failed", 502);
  }

  const data = (await response.json()) as OllamaEmbedResponse;
  const embeddings = data.embeddings ?? (data.embedding ? [data.embedding] : []);
  if (
    embeddings.length !== texts.length ||
    embeddings.some((vector) => !Array.isArray(vector) || vector.length === 0)
  ) {
    throw new OllamaError("Ollama returned an invalid embedding response", 502);
  }
  return embeddings;
}
