import { Router } from "express";
import { checkDatabaseHealth } from "../config/database";
import { env } from "../config/env";
import { getAiHealthHandler } from "../controllers/ai.controller";
import { getAiProviderHealth } from "../services/aiProvider.service";
import { getStorageMode } from "../services/storage.service";

const router = Router();

router.get("/ai/health", getAiHealthHandler);

/**
 * Honest deployment health. Reports booleans/modes only — never
 * connection strings, URLs with credentials, or secret values.
 *
 * - 200 + status "ok"       database up, AI configured
 * - 200 + status "degraded" database up, AI/storage in fallback mode
 * - 503 + status "down"     database unreachable
 *
 * `?deep=1` additionally probes Gemini with a real generation call
 * (uses API quota); by default Gemini is reported as configured /
 * not configured without spending quota.
 */
router.get("/health", async (req, res) => {
  const deep = req.query.deep === "1" || req.query.deep === "true";

  const [databaseUp, ai] = await Promise.all([
    checkDatabaseHealth(),
    getAiProviderHealth(deep).catch(() => null),
  ]);

  const storageMode = getStorageMode();
  const degraded =
    !ai?.aiConfigured ||
    !ai?.embeddingConfigured ||
    (env.isProduction && storageMode === "local-disk");

  res.status(databaseUp ? 200 : 503).json({
    success: databaseUp,
    status: !databaseUp ? "down" : degraded ? "degraded" : "ok",
    message: databaseUp
      ? "EduGen AI backend is running"
      : "EduGen AI backend cannot reach the database",
    database: databaseUp ? "up" : "down",
    ai: ai
      ? {
          providerMode: ai.providerMode,
          // Multi-provider router: effective order plus each
          // provider's configured flag + model name. Booleans and
          // model names only — never keys, tokens, or account ids.
          providerOrder: ai.providerOrder,
          providers: ai.providers,
          configured: ai.aiConfigured,
          geminiConfigured: ai.geminiConfigured,
          geminiAvailable: ai.geminiAvailable,
          ollamaConfigured: ai.ollamaConfigured,
          ollamaAvailable: ai.ollamaAvailable,
          embeddingProvider: ai.embeddingProvider,
          embeddingConfigured: ai.embeddingConfigured,
          cache: ai.cache,
        }
      : { configured: false },
    storage: storageMode,
    smtpConfigured: env.smtpConfigured,
  });
});

router.get("/database/health", async (_req, res) => {
  const databaseUp = await checkDatabaseHealth();
  res.status(databaseUp ? 200 : 503).json({
    success: databaseUp,
    message: databaseUp
      ? "Database connection is healthy"
      : "Database connection failed",
  });
});

export default router;
