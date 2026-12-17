/**
 * Fair-use queue + rate limits + in-memory counters/cache for AI question
 * generation (free-quota protection at college scale).
 *
 * Why: free providers (Groq/Gemini/OpenRouter/Cloudflare) have small
 * per-minute and per-day quotas shared by the whole college. Without a
 * queue, 30 staff clicking "Generate" at 9 AM all hit the provider at
 * once, most get 429s, and one heavy user can burn the day's quota.
 * This module serialises generation jobs with a small concurrency cap,
 * per-user hourly/daily caps, and clear "queued / try in X minutes"
 * errors instead of provider failures.
 *
 * LIMITS (honest): everything here is in-memory per process.
 *  - Counters, queue and cache reset on restart/redeploy.
 *  - On serverless/multi-instance deployments each instance has its own
 *    queue, so the effective concurrency/caps multiply by instance count.
 *    That is acceptable as a soft fair-use guard; a hard guarantee needs
 *    a shared store (Redis/Postgres advisory locks) — see
 *    docs/DEVELOPMENT.md "Free-quota question generation".
 *
 * Env (all optional):
 *  AI_GEN_CONCURRENCY        provider jobs running at once   (default 2)
 *  AI_GEN_MAX_QUEUE          max waiting jobs                (default 20)
 *  AI_GEN_PER_USER_HOURLY    generations per user per hour   (default 10)
 *  AI_GEN_PER_USER_DAILY     generations per user per day    (default 40)
 *  AI_GEN_CACHE_TTL_MS       batch candidate cache TTL       (default 6h, 0=off)
 *  AI_GEN_TIMEOUT_MS         per AI call timeout             (default 60000)
 *  AI_GEN_MAX_RETRIES        retries on 429/5xx only         (default 1;
 *                            the provider router already falls back across
 *                            providers, so this only re-runs the chain once)
 */
import { AsyncLocalStorage } from "async_hooks";
import { randomUUID } from "crypto";
import {
  checkSlidingWindow,
  estimateQueueWaitMinutes,
  isRetryableAiError,
  retryBackoffMs,
} from "../utils/freeQuotaGeneration";

function envNumber(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return process.env[name] !== undefined &&
    Number.isFinite(parsed) &&
    parsed >= 0
    ? parsed
    : fallback;
}

export const generationQueueConfig = {
  get concurrency() {
    return Math.max(1, envNumber("AI_GEN_CONCURRENCY", 2));
  },
  get maxQueue() {
    return Math.max(1, envNumber("AI_GEN_MAX_QUEUE", 20));
  },
  get perUserHourly() {
    return Math.max(1, envNumber("AI_GEN_PER_USER_HOURLY", 10));
  },
  get perUserDaily() {
    return Math.max(1, envNumber("AI_GEN_PER_USER_DAILY", 40));
  },
  get cacheTtlMs() {
    return envNumber("AI_GEN_CACHE_TTL_MS", 6 * 60 * 60 * 1000);
  },
  get timeoutMs() {
    return Math.max(1000, envNumber("AI_GEN_TIMEOUT_MS", 60000));
  },
  get maxRetries() {
    return envNumber("AI_GEN_MAX_RETRIES", 1);
  },
};

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export class GenerationBusyError extends Error {
  statusCode = 429;
  retryAfterMinutes: number;
  queuePosition: number | null;

  constructor(
    message: string,
    retryAfterMinutes: number,
    queuePosition: number | null = null
  ) {
    super(message);
    this.name = "GenerationBusyError";
    this.retryAfterMinutes = retryAfterMinutes;
    this.queuePosition = queuePosition;
  }
}

/* ------------------------------------------------------------------ */
/* Job registry (progress / status endpoint)                           */
/* ------------------------------------------------------------------ */

export type GenerationJobStatus = "queued" | "running" | "done" | "failed";

export interface GenerationJobStats {
  bankReused: number;
  aiGenerated: number;
  aiCalls: number;
  cacheHits: number;
}

export interface GenerationJob {
  id: string;
  userId: string;
  label: string;
  status: GenerationJobStatus;
  queuePosition: number | null;
  estimatedWaitMinutes: number | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  stats: GenerationJobStats;
}

const jobs = new Map<string, GenerationJob>();
const jobContext = new AsyncLocalStorage<GenerationJob>();
const MAX_REMEMBERED_JOBS = 200;
let averageJobSeconds = 45;

function rememberJob(job: GenerationJob): void {
  jobs.set(job.id, job);
  if (jobs.size > MAX_REMEMBERED_JOBS) {
    // Drop oldest finished jobs first; never drop queued/running ones.
    for (const [id, candidate] of jobs) {
      if (jobs.size <= MAX_REMEMBERED_JOBS) break;
      if (candidate.status === "done" || candidate.status === "failed") {
        jobs.delete(id);
      }
    }
  }
}

export function getGenerationJob(jobId: string): GenerationJob | null {
  const job = jobs.get(jobId);
  if (!job) return null;
  return { ...job, queuePosition: queuePositionOf(jobId), stats: { ...job.stats } };
}

/** Stats bucket for the job currently running on this async context. */
export function currentJobStats(): GenerationJobStats | null {
  return jobContext.getStore()?.stats ?? null;
}

/* ------------------------------------------------------------------ */
/* Counters (admin usage panel; in-memory, reset on restart)           */
/* ------------------------------------------------------------------ */

interface DayCounters {
  day: string;
  aiCallsByProvider: Record<string, number>;
  aiCallFailures: number;
  cacheHits: number;
  cacheMisses: number;
  bankReused: number;
  aiGenerated: number;
  jobsCompleted: number;
  jobsRejectedBusy: number;
  perUserJobs: Record<string, number>;
}

function todayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

let counters: DayCounters = freshCounters();

function freshCounters(): DayCounters {
  return {
    day: todayKey(),
    aiCallsByProvider: {},
    aiCallFailures: 0,
    cacheHits: 0,
    cacheMisses: 0,
    bankReused: 0,
    aiGenerated: 0,
    jobsCompleted: 0,
    jobsRejectedBusy: 0,
    perUserJobs: {},
  };
}

function rollDayIfNeeded(): void {
  if (counters.day !== todayKey()) counters = freshCounters();
}

export function recordAiCall(provider: string, success: boolean): void {
  rollDayIfNeeded();
  counters.aiCallsByProvider[provider] =
    (counters.aiCallsByProvider[provider] ?? 0) + 1;
  if (!success) counters.aiCallFailures += 1;
  const stats = currentJobStats();
  if (stats) stats.aiCalls += 1;
}

export function recordCacheHit(hit: boolean): void {
  rollDayIfNeeded();
  if (hit) counters.cacheHits += 1;
  else counters.cacheMisses += 1;
  const stats = currentJobStats();
  if (stats && hit) stats.cacheHits += 1;
}

export function recordBankReuse(reused: number, aiGenerated: number): void {
  rollDayIfNeeded();
  counters.bankReused += reused;
  counters.aiGenerated += aiGenerated;
  const stats = currentJobStats();
  if (stats) {
    stats.bankReused += reused;
    stats.aiGenerated += aiGenerated;
  }
}

export interface GenerationUsageSnapshot {
  day: string;
  aiCallsTodayByProvider: Record<string, number>;
  aiCallsToday: number;
  aiCallFailuresToday: number;
  cacheHitsToday: number;
  cacheMissesToday: number;
  cacheHitRate: number | null;
  bankReusedToday: number;
  aiGeneratedToday: number;
  bankReuseRate: number | null;
  jobsCompletedToday: number;
  jobsRejectedBusyToday: number;
  queueLength: number;
  runningJobs: number;
  concurrency: number;
  topUsersToday: { userId: string; generations: number }[];
  note: string;
}

export function getGenerationUsageSnapshot(): GenerationUsageSnapshot {
  rollDayIfNeeded();
  const aiCallsToday = Object.values(counters.aiCallsByProvider).reduce(
    (sum, n) => sum + n,
    0
  );
  const cacheTotal = counters.cacheHits + counters.cacheMisses;
  const questionTotal = counters.bankReused + counters.aiGenerated;
  return {
    day: counters.day,
    aiCallsTodayByProvider: { ...counters.aiCallsByProvider },
    aiCallsToday,
    aiCallFailuresToday: counters.aiCallFailures,
    cacheHitsToday: counters.cacheHits,
    cacheMissesToday: counters.cacheMisses,
    cacheHitRate:
      cacheTotal === 0
        ? null
        : Math.round((counters.cacheHits / cacheTotal) * 1000) / 1000,
    bankReusedToday: counters.bankReused,
    aiGeneratedToday: counters.aiGenerated,
    bankReuseRate:
      questionTotal === 0
        ? null
        : Math.round((counters.bankReused / questionTotal) * 1000) / 1000,
    jobsCompletedToday: counters.jobsCompleted,
    jobsRejectedBusyToday: counters.jobsRejectedBusy,
    queueLength: waiting.length,
    runningJobs: runningCount,
    concurrency: generationQueueConfig.concurrency,
    topUsersToday: Object.entries(counters.perUserJobs)
      .map(([userId, generations]) => ({ userId, generations }))
      .sort((a, b) => b.generations - a.generations)
      .slice(0, 10),
    note: "In-memory counters for this server instance; reset on restart and not shared across instances. Provider split is an estimate from the generation layer.",
  };
}

/* ------------------------------------------------------------------ */
/* TTL cache for batch candidate texts                                 */
/* ------------------------------------------------------------------ */

const cache = new Map<string, { value: string[]; expiresAt: number }>();
const MAX_CACHE_ENTRIES = 500;

export function getCachedBatch(key: string): string[] | null {
  if (generationQueueConfig.cacheTtlMs === 0) return null;
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return [...entry.value];
}

export function setCachedBatch(key: string, value: string[]): void {
  const ttl = generationQueueConfig.cacheTtlMs;
  if (ttl === 0 || value.length === 0) return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { value: [...value], expiresAt: Date.now() + ttl });
}

/* ------------------------------------------------------------------ */
/* Queue + per-user fair-use caps                                      */
/* ------------------------------------------------------------------ */

interface WaitingJob {
  job: GenerationJob;
  run: () => Promise<unknown>;
  resolve: (value: never) => void;
  reject: (error: unknown) => void;
}

const waiting: WaitingJob[] = [];
let runningCount = 0;
const runningByUser = new Map<string, number>();
const userHitTimestamps = new Map<string, number[]>();

function queuePositionOf(jobId: string): number | null {
  const index = waiting.findIndex((entry) => entry.job.id === jobId);
  return index === -1 ? null : index + 1;
}

function checkPerUserCaps(userId: string): void {
  const now = Date.now();
  const hits = (userHitTimestamps.get(userId) ?? []).filter(
    (t) => now - t < 24 * 60 * 60 * 1000
  );
  userHitTimestamps.set(userId, hits);

  const hourly = checkSlidingWindow(
    hits,
    generationQueueConfig.perUserHourly,
    60 * 60 * 1000,
    now
  );
  if (!hourly.allowed) {
    throw new GenerationBusyError(
      `You have reached the fair-use limit of ${hourly.limit} AI generations per hour. ` +
        `Please try again in about ${hourly.retryAfterMinutes} minute(s). ` +
        `Questions already in the shared bank can still be reused without AI.`,
      hourly.retryAfterMinutes
    );
  }
  const daily = checkSlidingWindow(
    hits,
    generationQueueConfig.perUserDaily,
    24 * 60 * 60 * 1000,
    now
  );
  if (!daily.allowed) {
    throw new GenerationBusyError(
      `You have reached the fair-use limit of ${daily.limit} AI generations per day. ` +
        `Please try again in about ${daily.retryAfterMinutes} minute(s), or ask an admin to raise AI_GEN_PER_USER_DAILY.`,
      daily.retryAfterMinutes
    );
  }
}

function pumpQueue(): void {
  while (
    runningCount < generationQueueConfig.concurrency &&
    waiting.length > 0
  ) {
    // Fairness: prefer the first waiting job whose user is not already
    // running one, so one user cannot occupy every slot.
    let index = waiting.findIndex(
      (entry) => (runningByUser.get(entry.job.userId) ?? 0) === 0
    );
    if (index === -1) index = 0;
    const [entry] = waiting.splice(index, 1);
    void execute(entry);
  }
  // Refresh positions/ETAs for everyone still waiting.
  waiting.forEach((entry, i) => {
    entry.job.queuePosition = i + 1;
    entry.job.estimatedWaitMinutes = estimateQueueWaitMinutes(
      i + runningCount,
      generationQueueConfig.concurrency,
      averageJobSeconds
    );
  });
}

async function execute(entry: WaitingJob): Promise<void> {
  const { job } = entry;
  runningCount += 1;
  runningByUser.set(job.userId, (runningByUser.get(job.userId) ?? 0) + 1);
  job.status = "running";
  job.queuePosition = null;
  job.estimatedWaitMinutes = null;
  job.startedAt = new Date().toISOString();
  const startedMs = Date.now();
  try {
    const result = await jobContext.run(job, entry.run);
    job.status = "done";
    rollDayIfNeeded();
    counters.jobsCompleted += 1;
    entry.resolve(result as never);
  } catch (error) {
    job.status = "failed";
    job.error = error instanceof Error ? error.message : String(error);
    entry.reject(error);
  } finally {
    job.finishedAt = new Date().toISOString();
    const seconds = Math.max(1, (Date.now() - startedMs) / 1000);
    averageJobSeconds = averageJobSeconds * 0.7 + seconds * 0.3;
    runningCount -= 1;
    runningByUser.set(
      job.userId,
      Math.max(0, (runningByUser.get(job.userId) ?? 1) - 1)
    );
    pumpQueue();
  }
}

/**
 * Run a generation job through the fair-use queue.
 * Throws GenerationBusyError (HTTP 429 shape) when the user is over their
 * hourly/daily cap or the global queue is full — with a clear
 * try-in-X-minutes message instead of a provider 429.
 */
export async function runQueuedGeneration<T>(
  userId: string,
  label: string,
  run: () => Promise<T>
): Promise<{ result: T; job: GenerationJob }> {
  rollDayIfNeeded();
  try {
    checkPerUserCaps(userId);
  } catch (error) {
    counters.jobsRejectedBusy += 1;
    throw error;
  }
  if (waiting.length >= generationQueueConfig.maxQueue) {
    counters.jobsRejectedBusy += 1;
    const wait = estimateQueueWaitMinutes(
      waiting.length,
      generationQueueConfig.concurrency,
      averageJobSeconds
    );
    throw new GenerationBusyError(
      `AI generation is busy right now (${waiting.length} job(s) queued). ` +
        `Please try again in about ${wait} minute(s).`,
      wait,
      waiting.length + 1
    );
  }

  const job: GenerationJob = {
    id: randomUUID(),
    userId,
    label,
    status: "queued",
    queuePosition: waiting.length + 1,
    estimatedWaitMinutes: estimateQueueWaitMinutes(
      waiting.length,
      generationQueueConfig.concurrency,
      averageJobSeconds
    ),
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
    error: null,
    stats: { bankReused: 0, aiGenerated: 0, aiCalls: 0, cacheHits: 0 },
  };
  rememberJob(job);

  // Count the hit at acceptance time so caps also cover queued jobs.
  const hits = userHitTimestamps.get(userId) ?? [];
  hits.push(Date.now());
  userHitTimestamps.set(userId, hits);
  counters.perUserJobs[userId] = (counters.perUserJobs[userId] ?? 0) + 1;

  const result = await new Promise<T>((resolve, reject) => {
    waiting.push({
      job,
      run: run as () => Promise<unknown>,
      resolve: resolve as (value: never) => void,
      reject,
    });
    pumpQueue();
  });
  return { result, job: getGenerationJob(job.id) ?? job };
}

/* ------------------------------------------------------------------ */
/* AI call wrapper: timeout + retry (429/5xx only) + counters          */
/* ------------------------------------------------------------------ */

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            `AI generation timed out after ${Math.round(timeoutMs / 1000)}s. Please try again.`
          )
        ),
      timeoutMs
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Call the AI provider (via the aiProvider router) with a timeout and
 * bounded retries on 429/5xx only. Non-retryable errors (validation,
 * not-configured, auth) fail immediately so quota is not wasted.
 * `providerLabel` is for admin counters; the router decides the real
 * provider, so this is an estimate unless the router reports it.
 */
export async function callAiWithRetry(
  call: () => Promise<string>,
  providerLabel = "router"
): Promise<string> {
  const maxRetries = generationQueueConfig.maxRetries;
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const text = await withTimeout(call(), generationQueueConfig.timeoutMs);
      recordAiCall(providerLabel, true);
      return text;
    } catch (error) {
      recordAiCall(providerLabel, false);
      lastError = error;
      if (attempt >= maxRetries || !isRetryableAiError(error)) throw error;
      await sleep(retryBackoffMs(attempt) + Math.floor(Math.random() * 250));
    }
  }
  throw lastError;
}

/** Test-only reset of in-memory state. */
export function __resetGenerationQueueForTests(): void {
  waiting.length = 0;
  runningCount = 0;
  runningByUser.clear();
  userHitTimestamps.clear();
  jobs.clear();
  cache.clear();
  counters = freshCounters();
  averageJobSeconds = 45;
}
