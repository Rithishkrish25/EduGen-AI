import { createHash } from "crypto";
import { env, AiRouterProvider } from "../config/env";
import {
  getEmbeddingProvider,
  isEmbeddingConfigured,
} from "./embedding.service";
import {
  checkGeminiHealth,
  generateFromGemini,
  isGeminiConfigured,
} from "./gemini.service";
import {
  checkOllamaHealth,
  generateFromOllama,
  isOllamaConfigured,
} from "./ollama.service";

export type { AiRouterProvider };

export class AiProviderError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = "AiProviderError";
    this.statusCode = statusCode;
  }
}

const AI_NOT_CONFIGURED_MESSAGE =
  "AI is not configured on this deployment. Set at least one free " +
  "provider key — GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, " +
  "or CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN (or run Ollama " +
  "and set OLLAMA_BASE_URL) — to enable AI features. See " +
  "docs/DEVELOPMENT.md section 85.";

/* ------------------------------------------------------------------ */
/* Secret hygiene                                                      */
/* ------------------------------------------------------------------ */

/** Every configured secret that must never appear in logs or errors. */
function configuredSecrets(): string[] {
  return [
    env.groqApiKey,
    env.geminiApiKey,
    env.openRouterApiKey,
    env.cloudflareApiToken,
  ].filter((secret) => secret.length > 0);
}

/** Strip any configured API key/token from provider error text. */
export function sanitizeAiMessage(message: string): string {
  let sanitized = message;
  for (const secret of configuredSecrets()) {
    sanitized = sanitized.split(secret).join("[redacted]");
  }
  // Defence in depth: also redact anything that looks like a bearer
  // token or a common API-key shape, even if it is not our exact key.
  return sanitized
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [redacted]")
    .replace(/\b(?:gsk|sk-or|sk)-[A-Za-z0-9._\-]{8,}/g, "[redacted]");
}

/* ------------------------------------------------------------------ */
/* Context trimming                                                    */
/* ------------------------------------------------------------------ */

/**
 * Cap a prompt at `maxChars` characters, keeping the head (system /
 * task instructions) and the tail (usually the actual question, in
 * RAG prompts) with an explicit marker where context was cut. Applied
 * by the router to every provider so one huge document context cannot
 * blow a free-tier token-per-minute limit on every attempt.
 */
export function trimAiPrompt(
  prompt: string,
  maxChars: number = env.aiMaxPromptChars
): string {
  if (maxChars <= 0 || prompt.length <= maxChars) return prompt;
  const marker =
    "\n\n[... context trimmed by EduGen AI router to fit provider " +
    "limits ...]\n\n";
  const budget = Math.max(0, maxChars - marker.length);
  const headLength = Math.floor(budget * 0.7);
  const tailLength = budget - headLength;
  return prompt.slice(0, headLength) + marker + prompt.slice(-tailLength);
}

/* ------------------------------------------------------------------ */
/* Provider configuration / status (no secrets, ever)                  */
/* ------------------------------------------------------------------ */

export function isGroqConfigured(): boolean {
  return env.groqApiKey.length > 0;
}

export function isOpenRouterConfigured(): boolean {
  return env.openRouterApiKey.length > 0;
}

export function isCloudflareConfigured(): boolean {
  return env.cloudflareAccountId.length > 0 && env.cloudflareApiToken.length > 0;
}

export interface AiProviderStatus {
  provider: AiRouterProvider;
  configured: boolean;
  /** Model name that would be called; never a key or token. */
  model: string;
}

function providerStatus(provider: AiRouterProvider): AiProviderStatus {
  switch (provider) {
    case "groq":
      return { provider, configured: isGroqConfigured(), model: env.groqModel };
    case "gemini":
      return {
        provider,
        configured: isGeminiConfigured(),
        model: env.geminiModel,
      };
    case "openrouter":
      return {
        provider,
        configured: isOpenRouterConfigured(),
        model: env.openRouterModel,
      };
    case "cloudflare":
      return {
        provider,
        configured: isCloudflareConfigured(),
        model: env.cloudflareAiModel,
      };
    case "ollama":
      return {
        provider,
        configured: isOllamaConfigured(),
        model: env.ollamaModel,
      };
    case "keyword":
      // Always "available": it is the extractive fallback, not a model.
      return {
        provider,
        configured: true,
        model: "keyword/extractive (no model)",
      };
  }
}

/** Status of every provider in the effective router order. */
export function getAiProviderStatuses(): AiProviderStatus[] {
  return env.aiProviderOrder.map(providerStatus);
}

/* ------------------------------------------------------------------ */
/* In-memory response cache                                            */
/* ------------------------------------------------------------------ */

/**
 * Per-process cache (on Vercel: per warm function instance — a cold
 * start simply starts empty). Keyed by a hash of the trimmed prompt,
 * the router order + model names, and generation parameters, so the
 * same Ask AI / notes prompt inside the TTL spends no free-tier quota
 * twice. Failures and the keyword fallback are never cached.
 */
const responseCache = new Map<string, { text: string; expiresAt: number }>();

export function clearAiResponseCache(): void {
  responseCache.clear();
}

export function getAiCacheStats(): {
  entries: number;
  ttlMs: number;
  maxEntries: number;
} {
  return {
    entries: responseCache.size,
    ttlMs: env.aiCacheTtlMs,
    maxEntries: env.aiCacheMaxEntries,
  };
}

function cacheKey(
  prompt: string,
  options: GenerateAiTextOptions
): string {
  const models = getAiProviderStatuses()
    .map((status) => `${status.provider}:${status.model}`)
    .join(",");
  return createHash("sha256")
    .update(
      JSON.stringify({
        prompt,
        models,
        temperature: options.temperature ?? null,
        maxTokens: options.maxTokens ?? null,
      })
    )
    .digest("hex");
}

function readCache(key: string): string | null {
  if (env.aiCacheTtlMs <= 0) return null;
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    responseCache.delete(key);
    return null;
  }
  // Refresh LRU position.
  responseCache.delete(key);
  responseCache.set(key, entry);
  return entry.text;
}

function writeCache(key: string, text: string): void {
  if (env.aiCacheTtlMs <= 0) return;
  responseCache.delete(key);
  responseCache.set(key, { text, expiresAt: Date.now() + env.aiCacheTtlMs });
  while (responseCache.size > env.aiCacheMaxEntries) {
    const oldest = responseCache.keys().next().value;
    if (oldest === undefined) break;
    responseCache.delete(oldest);
  }
}

/* ------------------------------------------------------------------ */
/* Provider calls                                                      */
/* ------------------------------------------------------------------ */

class ProviderAttemptError extends Error {
  provider: AiRouterProvider;
  /** HTTP status from the provider, 0 for network/timeout failures. */
  status: number;

  constructor(provider: AiRouterProvider, status: number, message: string) {
    super(sanitizeAiMessage(message));
    this.name = "ProviderAttemptError";
    this.provider = provider;
    this.status = status;
  }
}

export interface GenerateAiTextOptions {
  /** Set false to bypass the response cache for this call. */
  cache?: boolean;
  /** Override AI_MAX_PROMPT_CHARS for this call. */
  maxPromptChars?: number;
  /** Passed to Groq/OpenRouter/Cloudflare; Gemini/Ollama keep defaults. */
  temperature?: number;
  maxTokens?: number;
}

async function fetchProviderJson(
  provider: AiRouterProvider,
  url: string,
  init: RequestInit
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.aiTimeoutMs);
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    throw new ProviderAttemptError(
      provider,
      timedOut ? 504 : 0,
      timedOut
        ? `${provider} request timed out after ${env.aiTimeoutMs}ms`
        : `${provider} request failed: ${
            error instanceof Error ? error.message : "network error"
          }`
    );
  } finally {
    clearTimeout(timeout);
  }

  const bodyText = await response.text().catch(() => "");
  let body: unknown = null;
  try {
    body = bodyText ? JSON.parse(bodyText) : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    // 429 (rate limit / quota), 5xx, bad key (401/403), unknown model
    // (404) etc. all land here; the router moves to the next provider.
    const detail = extractErrorDetail(body);
    throw new ProviderAttemptError(
      provider,
      response.status,
      `${provider} returned HTTP ${response.status}${
        detail ? `: ${detail}` : ""
      }`
    );
  }
  return body;
}

function extractErrorDetail(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  const error = record.error;
  if (error && typeof error === "object") {
    const message = (error as Record<string, unknown>).message;
    if (typeof message === "string") return message.slice(0, 200);
  }
  if (typeof error === "string") return error.slice(0, 200);
  const errors = record.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const first = errors[0] as Record<string, unknown>;
    if (typeof first?.message === "string") {
      return first.message.slice(0, 200);
    }
  }
  return "";
}

function extractChatContent(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const choices = (body as Record<string, unknown>).choices;
  if (!Array.isArray(choices) || choices.length === 0) return "";
  const message = (choices[0] as Record<string, unknown>)?.message as
    | Record<string, unknown>
    | undefined;
  const content = message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        const text = (part as Record<string, unknown>)?.text;
        return typeof text === "string" ? text : "";
      })
      .join("");
  }
  return "";
}

/** Groq and OpenRouter both speak the OpenAI chat-completions shape. */
async function generateOpenAiCompatible(
  provider: "groq" | "openrouter",
  prompt: string,
  options: GenerateAiTextOptions
): Promise<string> {
  const isGroq = provider === "groq";
  const url = isGroq
    ? "https://api.groq.com/openai/v1/chat/completions"
    : "https://openrouter.ai/api/v1/chat/completions";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${isGroq ? env.groqApiKey : env.openRouterApiKey}`,
  };
  if (!isGroq) {
    // Optional OpenRouter attribution headers.
    if (env.openRouterReferer) headers["HTTP-Referer"] = env.openRouterReferer;
    if (env.openRouterTitle) headers["X-Title"] = env.openRouterTitle;
  }

  const body = await fetchProviderJson(provider, url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: isGroq ? env.groqModel : env.openRouterModel,
      messages: [{ role: "user", content: prompt }],
      ...(options.temperature !== undefined
        ? { temperature: options.temperature }
        : {}),
      ...(options.maxTokens !== undefined
        ? { max_tokens: options.maxTokens }
        : {}),
    }),
  });

  const text = extractChatContent(body);
  if (!text.trim()) {
    throw new ProviderAttemptError(provider, 502, `${provider} returned an empty response`);
  }
  return text;
}

async function generateFromCloudflare(
  prompt: string,
  options: GenerateAiTextOptions
): Promise<string> {
  // Workers AI REST shape:
  // POST /client/v4/accounts/{account_id}/ai/run/{model}
  // The model id keeps its slashes (e.g. @cf/meta/llama-3.3-...).
  const url =
    `https://api.cloudflare.com/client/v4/accounts/` +
    `${encodeURIComponent(env.cloudflareAccountId)}/ai/run/${env.cloudflareAiModel}`;
  const body = await fetchProviderJson("cloudflare", url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.cloudflareApiToken}`,
    },
    body: JSON.stringify({
      messages: [{ role: "user", content: prompt }],
      ...(options.temperature !== undefined
        ? { temperature: options.temperature }
        : {}),
      ...(options.maxTokens !== undefined
        ? { max_tokens: options.maxTokens }
        : {}),
    }),
  });

  const record = (body ?? {}) as Record<string, unknown>;
  if (record.success === false) {
    throw new ProviderAttemptError(
      "cloudflare",
      502,
      `cloudflare returned an error: ${extractErrorDetail(body) || "unknown"}`
    );
  }
  const result = record.result as Record<string, unknown> | string | undefined;
  const text =
    typeof result === "string"
      ? result
      : typeof result?.response === "string"
        ? result.response
        : extractChatContent(result) || extractChatContent(body);
  if (!text.trim()) {
    throw new ProviderAttemptError(
      "cloudflare",
      502,
      "cloudflare returned an empty response"
    );
  }
  return text;
}

async function generateFromProvider(
  provider: AiRouterProvider,
  prompt: string,
  options: GenerateAiTextOptions
): Promise<string> {
  switch (provider) {
    case "groq":
      return generateOpenAiCompatible("groq", prompt, options);
    case "openrouter":
      return generateOpenAiCompatible("openrouter", prompt, options);
    case "cloudflare":
      return generateFromCloudflare(prompt, options);
    case "gemini":
      return generateFromGemini(prompt);
    case "ollama":
      return generateFromOllama(prompt);
    case "keyword":
      // Never called: the router treats keyword as terminal (below).
      throw new AiProviderError(AI_NOT_CONFIGURED_MESSAGE);
  }
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

/**
 * Single entry point every AI feature (Ask AI / RAG, notes, important
 * questions, quiz, question bank, question paper, answer key,
 * assignments, study planner) goes through for text generation, so
 * all of them get the multi-provider router automatically.
 *
 * Order comes from AI_PROVIDER_ORDER (default
 * groq,gemini,openrouter,cloudflare,keyword; see env.ts for the
 * AI_PROVIDER=gemini|ollama single-provider compatibility and the
 * explicit-Ollama insertion). Unconfigured providers are skipped, not
 * probed. Any provider failure — 429/quota, 5xx, timeout, bad key,
 * empty response — moves to the next provider; only when every
 * configured provider has failed (or none is configured) does this
 * throw an honest AiProviderError (503), which RAG already converts
 * into keyword-retrieved source excerpts. It never hangs or crashes
 * boot: the rest of the app works without AI.
 */
export async function generateAiText(
  prompt: string,
  options: GenerateAiTextOptions = {}
): Promise<string> {
  if (!prompt.trim()) {
    throw new AiProviderError("AI prompt cannot be empty", 400);
  }

  const trimmedPrompt = trimAiPrompt(
    prompt,
    options.maxPromptChars ?? env.aiMaxPromptChars
  );
  const key = cacheKey(trimmedPrompt, options);
  if (options.cache !== false) {
    const cached = readCache(key);
    if (cached !== null) return cached;
  }

  const failures: { provider: AiRouterProvider; status: number }[] = [];
  let attempted = 0;

  for (const provider of env.aiProviderOrder) {
    if (provider === "keyword") {
      // Terminal extractive fallback: stop here (put keyword last in
      // AI_PROVIDER_ORDER). RAG turns the 503 below into keyword
      // retrieval + quoted source excerpts; JSON-expecting callers
      // get a clear unavailable instead of fabricated text.
      break;
    }
    if (!providerStatus(provider).configured) continue;

    attempted += 1;
    try {
      const text = await generateFromProvider(provider, trimmedPrompt, options);
      if (!text.trim()) {
        throw new ProviderAttemptError(
          provider,
          502,
          `${provider} returned an empty response`
        );
      }
      if (options.cache !== false) writeCache(key, text);
      return text;
    } catch (error) {
      const status =
        error instanceof ProviderAttemptError
          ? error.status
          : error instanceof Error &&
              "statusCode" in error &&
              typeof (error as { statusCode: unknown }).statusCode === "number"
            ? (error as { statusCode: number }).statusCode
            : 502;
      failures.push({ provider, status });
      console.warn(
        `AI provider ${provider} failed (status ${status}), ` +
          `trying next provider: ` +
          sanitizeAiMessage(
            error instanceof Error ? error.message : "unknown error"
          )
      );
    }
  }

  if (attempted === 0) {
    throw new AiProviderError(AI_NOT_CONFIGURED_MESSAGE);
  }
  const tried = failures
    .map((failure) => `${failure.provider}: ${failure.status || "network"}`)
    .join(", ");
  throw new AiProviderError(
    `AI service is temporarily unavailable (tried ${tried}). ` +
      "Please try again."
  );
}

/* ------------------------------------------------------------------ */
/* Health                                                              */
/* ------------------------------------------------------------------ */

export interface AiProviderHealth {
  providerMode: "gemini" | "ollama" | "auto";
  /** Effective router order actually used by generateAiText. */
  providerOrder: AiRouterProvider[];
  /** Per-provider configured flag + model name. Never secrets. */
  providers: AiProviderStatus[];
  /** Any model provider in the router order is configured. */
  aiConfigured: boolean;
  geminiConfigured: boolean;
  /**
   * Live Gemini probe result. Only probed on deep health checks
   * (it spends API quota); null = not probed.
   */
  geminiAvailable: boolean | null;
  ollamaConfigured: boolean;
  ollamaAvailable: boolean;
  embeddingProvider: "gemini" | "ollama" | "none";
  embeddingConfigured: boolean;
  embeddingModelAvailable: boolean;
  cache: { entries: number; ttlMs: number; maxEntries: number };
}

/**
 * @param deep when true (default, preserving the admin dashboard's
 *             existing live-probe behaviour via /api/ai/health), also
 *             probes Gemini with a real generation call (quota-using)
 *             when Gemini is in the router order. Pass false for cheap
 *             configured-flag health checks; geminiAvailable is then
 *             null (not probed). Groq/OpenRouter/Cloudflare are never
 *             probed — configured flags + model names only, so health
 *             checks spend no free-tier quota.
 */
export async function getAiProviderHealth(
  deep = true
): Promise<AiProviderHealth> {
  const providers = getAiProviderStatuses();
  const geminiConfigured = isGeminiConfigured();
  const ollamaConfigured = isOllamaConfigured();
  const embeddingProvider = getEmbeddingProvider();
  const geminiInOrder = env.aiProviderOrder.includes("gemini");
  const ollamaInOrder = env.aiProviderOrder.includes("ollama");

  const [geminiAvailable, ollamaHealth] = await Promise.all([
    deep && geminiConfigured && geminiInOrder
      ? checkGeminiHealth()
      : Promise.resolve<boolean | null>(null),
    ollamaConfigured && ollamaInOrder
      ? checkOllamaHealth(2000).catch(() => ({
          available: false,
          models: [] as string[],
        }))
      : Promise.resolve({ available: false, models: [] as string[] }),
  ]);

  return {
    providerMode: env.aiProvider,
    providerOrder: [...env.aiProviderOrder],
    providers,
    aiConfigured: providers.some(
      (status) => status.provider !== "keyword" && status.configured
    ),
    geminiConfigured,
    geminiAvailable,
    ollamaConfigured,
    ollamaAvailable: ollamaHealth.available,
    embeddingProvider,
    embeddingConfigured: isEmbeddingConfigured(),
    embeddingModelAvailable:
      embeddingProvider === "gemini"
        ? geminiConfigured
        : ollamaHealth.models.includes(env.ollamaEmbedModel),
    cache: getAiCacheStats(),
  };
}
