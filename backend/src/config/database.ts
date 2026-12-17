import { Pool, PoolConfig } from "pg";
import { env } from "./env";

/**
 * SSL decision for the Postgres pool.
 *
 * - `sslmode=disable` in DATABASE_URL  -> no SSL (local dev).
 * - `sslmode=verify-ca|verify-full`    -> SSL with certificate checks.
 * - `sslmode=require` (Neon default), a Neon host, or production
 *   -> SSL without strict CA verification (Neon presents a valid cert,
 *      but `require` semantics in pg do not verify the CA chain).
 * - otherwise (local Postgres)         -> no SSL.
 */
function sslConfig(databaseUrl: string): PoolConfig["ssl"] {
  let sslMode: string | null = null;
  let host = "";
  try {
    const parsed = new URL(databaseUrl);
    sslMode = parsed.searchParams.get("sslmode");
    host = parsed.hostname;
  } catch {
    // Unparseable URL: let pg surface the real error on first query.
  }

  if (sslMode === "disable") return false;
  if (sslMode === "verify-ca" || sslMode === "verify-full") {
    return { rejectUnauthorized: true };
  }
  if (
    sslMode === "require" ||
    sslMode === "prefer" ||
    host.endsWith(".neon.tech") ||
    host.endsWith(".render.com") ||
    // Render internal Postgres hostnames look like dpg-xxxx-a (no dot);
    // production covers those, and Render accepts SSL internally.
    env.isProduction
  ) {
    return { rejectUnauthorized: false };
  }
  return false;
}

/**
 * Serverless-safe pool: small max (default 3 per warm function
 * instance), short idle timeout so Neon connections are released
 * between invocations, and a connect timeout so a down database
 * fails fast instead of hanging the request.
 *
 * Creating the pool never connects, so importing this module cannot
 * crash boot when the database is unreachable.
 */
export const pool = new Pool({
  connectionString: env.databaseUrl,
  ssl: sslConfig(env.databaseUrl),
  max: env.dbPoolMax,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 10_000,
  // Let the process/function exit when only idle pool clients remain.
  allowExitOnIdle: true,
});

// An error on an idle client must not crash the whole process
// (pg emits it on the pool; unhandled it is fatal). Never log the
// connection string or credentials.
pool.on("error", (error) => {
  console.error("Idle database client error:", error.message);
});

/** Honest, bounded database probe for the health endpoint. */
export async function checkDatabaseHealth(
  timeoutMs = 3000
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      pool.query("SELECT 1"),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Database health check timed out")),
          timeoutMs
        );
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
