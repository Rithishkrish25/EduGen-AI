import { NextFunction, Request, Response } from "express";
import {
  getGenerationJob,
  getGenerationUsageSnapshot,
} from "../services/generationQueue.service";
import { getQuestionBankStats } from "../services/questionBankReuse.service";
import {
  getAiCacheStats,
  getAiProviderStatuses,
} from "../services/aiProvider.service";
import { handleKnownError } from "../utils/errors";

/**
 * GET /api/admin/ai-usage — free-quota generation usage for admins:
 * AI calls today (per provider, estimate), cache hit rate, bank size /
 * reuse rate, queue length and top users today. Counters are in-memory
 * per instance (reset on restart); bank stats come from the DB.
 * Mounted behind the admin router guard.
 */
export async function getAdminAiUsageHandler(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const [usage, questionBank] = await Promise.all([
      Promise.resolve(getGenerationUsageSnapshot()),
      getQuestionBankStats().catch(() => null),
    ]);
    res.json({
      success: true,
      usage,
      questionBank,
      providers: getAiProviderStatuses(),
      routerCache: getAiCacheStats(),
    });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}

/**
 * GET /api/staff/question-papers/generation-status/:jobId — progress of a
 * queued/running generation job (status, queue position, ETA, reuse/AI
 * stats). Staff can only see their own jobs; admins can see any.
 */
export async function getGenerationStatusHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const job = getGenerationJob(req.params.jobId);
    if (
      !job ||
      (req.user!.role !== "admin" && job.userId !== req.user!.id)
    ) {
      res.status(404).json({
        success: false,
        message:
          "Generation job not found. Jobs are kept in memory only and are cleared when the server restarts.",
      });
      return;
    }
    res.json({ success: true, job });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}
