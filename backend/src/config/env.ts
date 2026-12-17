import "dotenv/config";

export type AiProviderMode = "gemini" | "ollama" | "auto";
export type EmbeddingProviderMode = "gemini" | "ollama" | "auto";
/** One step in the multi-provider free AI router (aiProvider.service). */
export type AiRouterProvider =
  | "groq"
  | "gemini"
  | "openrouter"
  | "cloudflare"
  | "ollama"
  | "keyword";

/**
 * Default router order when AI_PROVIDER_ORDER is unset (and AI_PROVIDER
 * is auto/unset): free cloud providers first, keyword/extractive last.
 * "keyword" is a terminal marker, not a model: the router then reports
 * AI unavailable and RAG serves keyword-retrieved source excerpts
 * (existing behaviour in rag.service), instead of inventing text for
 * JSON-expecting callers such as notes / question-paper generation.
 */
export const DEFAULT_AI_PROVIDER_ORDER: AiRouterProvider[] = [
  "groq",
  "gemini",
  "openrouter",
  "cloudflare",
  "keyword",
];

interface EnvConfig {
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  /** First FRONTEND_URL entry; kept for existing single-origin callers. */
  frontendUrl: string;
  /** All allowed browser origins (FRONTEND_URL may be comma-separated). */
  frontendUrls: string[];
  databaseUrl: string;
  dbPoolMax: number;
  ollamaBaseUrl: string;
  /** True when Ollama should be attempted (explicit URL, or local dev). */
  ollamaConfigured: boolean;
  /** True only when OLLAMA_BASE_URL was set explicitly. The router's
   *  default order inserts ollama (before keyword) only then, so a
   *  clean production env keeps the documented default order exactly,
   *  while local dev copying .env.example keeps its Ollama fallback. */
  ollamaExplicitlyConfigured: boolean;
  ollamaModel: string;
  ollamaTimeoutMs: number;
  jwtSecret: string;
  jwtExpiresIn: string;
  cookieName: string;
  uploadDir: string;
  maxFileSizeMb: number;
  ollamaEmbedModel: string;
  ragTopK: number;
  ragMinSimilarity: number;
  aiProvider: AiProviderMode;
  /** Effective router order (AI_PROVIDER_ORDER, else the default above,
   *  else the single provider named by AI_PROVIDER=gemini|ollama). */
  aiProviderOrder: AiRouterProvider[];
  embeddingProvider: EmbeddingProviderMode;
  geminiApiKey: string;
  geminiModel: string;
  geminiEmbedModel: string;
  geminiTimeoutMs: number;
  /** Per-request timeout for Groq / OpenRouter / Cloudflare (ms). */
  aiTimeoutMs: number;
  /** In-memory response cache TTL (ms); 0 disables caching. */
  aiCacheTtlMs: number;
  aiCacheMaxEntries: number;
  /** Prompt/context cap in characters, trimmed head+tail by the router. */
  aiMaxPromptChars: number;
  groqApiKey: string;
  groqModel: string;
  openRouterApiKey: string;
  openRouterModel: string;
  /** Optional OpenRouter attribution headers (HTTP-Referer / X-Title). */
  openRouterReferer: string;
  openRouterTitle: string;
  cloudflareAccountId: string;
  cloudflareApiToken: string;
  cloudflareAiModel: string;
  /** Optional Vercel Blob token; empty = local-disk storage. */
  blobReadWriteToken: string;
  /** Optional SMTP (password-reset / notification mail). */
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  smtpConfigured: boolean;
}

function parseAiProviderMode(value: string | undefined): AiProviderMode {
  if (value === "gemini" || value === "ollama" || value === "auto") {
    return value;
  }
  return "auto";
}

const AI_ROUTER_ALIASES: Record<string, AiRouterProvider> = {
  groq: "groq",
  gemini: "gemini",
  google: "gemini",
  openrouter: "openrouter",
  "open-router": "openrouter",
  cloudflare: "cloudflare",
  cf: "cloudflare",
  "workers-ai": "cloudflare",
  ollama: "ollama",
  keyword: "keyword",
  extractive: "keyword",
};

/**
 * Parse AI_PROVIDER_ORDER (comma-separated, case-insensitive, unknown
 * tokens ignored, duplicates dropped). When unset:
 * - AI_PROVIDER=gemini|ollama keeps the old single-provider behaviour;
 * - auto/unset uses DEFAULT_AI_PROVIDER_ORDER, with ollama inserted
 *   before keyword only when OLLAMA_BASE_URL was set explicitly.
 * An AI_PROVIDER_ORDER with no valid token falls back to the default.
 */
export function parseAiProviderOrder(
  rawOrder: string | undefined,
  mode: AiProviderMode,
  ollamaExplicitlyConfigured: boolean
): AiRouterProvider[] {
  if (rawOrder?.trim()) {
    const parsed: AiRouterProvider[] = [];
    for (const token of rawOrder.split(",")) {
      const provider = AI_ROUTER_ALIASES[token.trim().toLowerCase()];
      if (provider && !parsed.includes(provider)) parsed.push(provider);
    }
    if (parsed.length > 0) return parsed;
  }
  if (mode === "gemini") return ["gemini"];
  if (mode === "ollama") return ["ollama"];
  const order = [...DEFAULT_AI_PROVIDER_ORDER];
  if (ollamaExplicitlyConfigured) {
    order.splice(order.indexOf("keyword"), 0, "ollama");
  }
  return order;
}

/** Like parseNumber, but 0 is a valid value (used to disable cache). */
function parseNonNegativeNumber(
  value: string | undefined,
  fallback: number
): number {
  const parsed = Number(value);
  return value !== undefined && Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : fallback;
}

function parseEmbeddingProviderMode(
  value: string | undefined
): EmbeddingProviderMode {
  if (value === "gemini" || value === "ollama" || value === "auto") {
    return value;
  }
  return "auto";
}

function parseNumber(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return value !== undefined && Number.isFinite(parsed) && parsed > 0
    ? parsed
    : fallback;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value.toLowerCase() === "true" || value === "1";
}

/**
 * Only these three variables are required to boot. AI (Gemini/Ollama),
 * Blob storage and SMTP are all optional: missing values degrade those
 * features honestly (see /api/health) instead of crashing the process —
 * important on Vercel, where there is no local Ollama.
 */
const REQUIRED_ENV_VARS = ["DATABASE_URL", "JWT_SECRET", "FRONTEND_URL"] as const;

function requireEnvVars(): Record<(typeof REQUIRED_ENV_VARS)[number], string> {
  const missing = REQUIRED_ENV_VARS.filter(
    (name) => !process.env[name]?.trim()
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(", ")}. ` +
        "Set them in backend/.env locally, in the Render service " +
        "environment, or in the Vercel project settings " +
        "(see backend/.env.example). Optional variables such as " +
        "GEMINI_API_KEY, OLLAMA_*, BLOB_READ_WRITE_TOKEN and SMTP_* may be " +
        "left unset."
    );
  }
  return {
    DATABASE_URL: process.env.DATABASE_URL!.trim(),
    JWT_SECRET: process.env.JWT_SECRET!.trim(),
    FRONTEND_URL: process.env.FRONTEND_URL!.trim(),
  };
}

const required = requireEnvVars();
const nodeEnv = process.env.NODE_ENV ?? "development";
const isProduction = nodeEnv === "production";

const frontendUrls = required.FRONTEND_URL.split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

// On Vercel the deployment's own origins are also legitimate browser
// origins (same-project frontend + /api function, preview URLs).
for (const vercelHost of [
  process.env.VERCEL_PROJECT_PRODUCTION_URL,
  process.env.VERCEL_URL,
]) {
  if (vercelHost) {
    const origin = `https://${vercelHost.replace(/^https?:\/\//, "")}`;
    if (!frontendUrls.includes(origin)) frontendUrls.push(origin);
  }
}

// Local development origins are always allowed so a localhost
// frontend can talk to a deployed (Render) backend during testing.
// A browser only sends these Origin values for pages actually served
// from localhost, so this does not widen access for remote sites.
for (const localOrigin of [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]) {
  if (!frontendUrls.includes(localOrigin)) frontendUrls.push(localOrigin);
}

const ollamaBaseUrlRaw = process.env.OLLAMA_BASE_URL?.trim();
const smtpHost = process.env.SMTP_HOST?.trim() ?? "";
const aiProviderMode = parseAiProviderMode(process.env.AI_PROVIDER);

export const env: EnvConfig = {
  port: parseNumber(process.env.PORT, 5000),
  nodeEnv,
  isProduction,
  frontendUrl: frontendUrls[0] ?? required.FRONTEND_URL,
  frontendUrls,
  databaseUrl: required.DATABASE_URL,
  // Serverless-safe default: each warm function instance holds at most
  // this many Neon connections. Raise only for a long-lived server.
  dbPoolMax: parseNumber(process.env.DB_POOL_MAX, 3),
  ollamaBaseUrl: (ollamaBaseUrlRaw ?? "http://localhost:11434").replace(
    /\/+$/,
    ""
  ),
  // In production an unset OLLAMA_BASE_URL means "no Ollama" (there is
  // none on Vercel) — skip it instead of probing localhost. Locally the
  // default localhost URL keeps `npm run dev` working as before.
  ollamaConfigured: Boolean(ollamaBaseUrlRaw) || !isProduction,
  ollamaExplicitlyConfigured: Boolean(ollamaBaseUrlRaw),
  ollamaModel: process.env.OLLAMA_MODEL?.trim() || "llama3.2",
  ollamaTimeoutMs: parseNumber(process.env.OLLAMA_TIMEOUT_MS, 120000),
  jwtSecret: required.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "1d",
  cookieName: process.env.COOKIE_NAME ?? "edugen_token",
  // Vercel's filesystem is read-only except /tmp (ephemeral). Default
  // uploads there when running on Vercel; Blob is the durable option.
  uploadDir:
    process.env.UPLOAD_DIR ??
    (process.env.VERCEL ? "/tmp/edugen-uploads" : "uploads"),
  maxFileSizeMb: parseNumber(process.env.MAX_FILE_SIZE_MB, 20),
  ollamaEmbedModel:
    process.env.OLLAMA_EMBED_MODEL?.trim() || "nomic-embed-text",
  ragTopK: parseNumber(process.env.RAG_TOP_K, 5),
  ragMinSimilarity: (() => {
    const parsed = Number(process.env.RAG_MIN_SIMILARITY);
    return Number.isFinite(parsed) ? parsed : 0.25;
  })(),
  aiProvider: aiProviderMode,
  aiProviderOrder: parseAiProviderOrder(
    process.env.AI_PROVIDER_ORDER,
    aiProviderMode,
    Boolean(ollamaBaseUrlRaw)
  ),
  embeddingProvider: parseEmbeddingProviderMode(
    process.env.EMBEDDING_PROVIDER
  ),
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() ?? "",
  // Default changed gemini-3.6-flash -> gemini-2.5-flash-lite: Flash-Lite
  // has the friendliest free-tier quota, which suits a fallback router.
  // Deployments that set GEMINI_MODEL explicitly are unaffected; set
  // GEMINI_MODEL=gemini-3.6-flash to keep the previous model.
  geminiModel: process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash-lite",
  geminiEmbedModel:
    process.env.GEMINI_EMBED_MODEL?.trim() || "gemini-embedding-001",
  geminiTimeoutMs: parseNumber(process.env.GEMINI_TIMEOUT_MS, 30000),
  aiTimeoutMs: parseNumber(process.env.AI_TIMEOUT_MS, 30000),
  aiCacheTtlMs: parseNonNegativeNumber(
    process.env.AI_CACHE_TTL_MS,
    10 * 60 * 1000
  ),
  aiCacheMaxEntries: parseNumber(process.env.AI_CACHE_MAX_ENTRIES, 200),
  aiMaxPromptChars: parseNumber(process.env.AI_MAX_PROMPT_CHARS, 48000),
  groqApiKey: process.env.GROQ_API_KEY?.trim() ?? "",
  groqModel: process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b",
  openRouterApiKey: process.env.OPENROUTER_API_KEY?.trim() ?? "",
  openRouterModel:
    process.env.OPENROUTER_MODEL?.trim() || "openrouter/free",
  openRouterReferer:
    process.env.OPENROUTER_HTTP_REFERER?.trim() ||
    process.env.OPENROUTER_REFERER?.trim() ||
    frontendUrls[0] ||
    "",
  openRouterTitle:
    process.env.OPENROUTER_X_TITLE?.trim() ||
    process.env.OPENROUTER_TITLE?.trim() ||
    "EduGen AI",
  cloudflareAccountId: process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "",
  cloudflareApiToken: process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "",
  cloudflareAiModel:
    process.env.CLOUDFLARE_AI_MODEL?.trim() ||
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  blobReadWriteToken: process.env.BLOB_READ_WRITE_TOKEN?.trim() ?? "",
  smtpHost,
  smtpPort: parseNumber(process.env.SMTP_PORT, 587),
  smtpSecure: parseBoolean(process.env.SMTP_SECURE, false),
  smtpUser: process.env.SMTP_USER?.trim() ?? "",
  smtpPass: process.env.SMTP_PASS ?? "",
  smtpFrom: process.env.SMTP_FROM?.trim() ?? "",
  smtpConfigured: Boolean(smtpHost),
};
