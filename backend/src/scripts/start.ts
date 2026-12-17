/**
 * start.ts — production entry point (Render: `npm start` ->
 * `node dist/scripts/start.js`).
 *
 * Boot order, all idempotent so every restart/redeploy is safe:
 *   1. migrations (database/*.sql + backend/migrations/*.sql)
 *   2. seed (departments/year/semesters/AD3501; admin only from
 *      SEED_ADMIN_* env when none exists — see seed.ts)
 *   3. HTTP server (server.ts binds 0.0.0.0:$PORT)
 *
 * If migrations or seed fail the process exits non-zero instead of
 * serving a broken API; Render restarts it and the logs show why.
 * Set SEED_ON_START=false to skip step 2 (migrations still run).
 */

import { runMigrations } from "../utils/migrate";
import { runSeed } from "./seed";

async function start(): Promise<void> {
  console.log("[start] Running migrations...");
  await runMigrations({ closePool: false });

  if (process.env.SEED_ON_START?.trim().toLowerCase() === "false") {
    console.log("[start] SEED_ON_START=false; skipping seed.");
  } else {
    console.log("[start] Running seed...");
    await runSeed({ closePool: false });
  }

  // Imported last so the server only listens once the DB is ready.
  await import("../server");
}

start().catch((error) => {
  console.error(
    "[start] Boot failed:",
    error instanceof Error ? error.message : error
  );
  process.exit(1);
});
