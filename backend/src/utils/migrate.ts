/**
 * migrate.ts — Database migration runner
 *
 * Applies, in order:
 *   1. database/*.sql          (repo root, numbered 001_, 002_, ...)
 *   2. backend/migrations/*.sql (timestamped follow-ups)
 *
 * Files already recorded in schema_migrations are skipped, so the
 * runner is safe to re-run. Each file runs in its own transaction
 * (Postgres DDL is transactional) and is recorded in the same
 * transaction. An advisory lock prevents two runners (e.g. a local
 * run and a CI run against Neon) from applying files concurrently.
 *
 * Works against Neon and Render Postgres: SSL and pool settings come
 * from config/database.ts via DATABASE_URL. On Render it runs at boot
 * from the compiled start script (src/scripts/start.ts); the repo
 * root database/ folder is present in the clone even though the
 * service rootDir is backend/.
 *
 * Usage (from backend/):  npm run migrate        (tsx, dev)
 *                         npm run migrate:prod   (compiled, prod)
 */

import "dotenv/config";
import fs from "fs";
import path from "path";
import { PoolClient } from "pg";
import { pool } from "../config/database";

interface MigrationFile {
  /** Tracking key, e.g. "database/001_initial_schema.sql". */
  key: string;
  absolutePath: string;
}

function collectMigrations(): MigrationFile[] {
  // Works from both src/utils (tsx) and dist/utils (compiled):
  // ../../ = backend/, ../../../ = repo root.
  const backendDir = path.resolve(__dirname, "../..");
  const repoRoot = path.resolve(__dirname, "../../..");

  const sources: Array<{ label: string; dir: string }> = [
    { label: "database", dir: path.join(repoRoot, "database") },
    { label: "backend/migrations", dir: path.join(backendDir, "migrations") },
  ];

  const files: MigrationFile[] = [];
  for (const source of sources) {
    if (!fs.existsSync(source.dir)) {
      // database/ holds the base schema (001-029); booting without it
      // would silently create a broken, near-empty database. Fail loud.
      throw new Error(
        `Migration directory not found: ${source.dir} (${source.label}). ` +
          "Deploy the whole repo (Render rootDir=backend still clones " +
          "the repo root, so ../database must exist)."
      );
    }
    const names = fs
      .readdirSync(source.dir)
      .filter((name) => name.endsWith(".sql"))
      .sort();
    for (const name of names) {
      files.push({
        key: `${source.label}/${name}`,
        absolutePath: path.join(source.dir, name),
      });
    }
  }
  return files;
}

/**
 * Postgres error codes meaning "this object already exists" — happens
 * when a database was provisioned by hand from the same SQL files
 * before the tracking table existed. The file is then recorded as
 * applied instead of failing the whole run.
 */
const ALREADY_EXISTS_CODES = new Set([
  "42P07", // duplicate_table
  "42701", // duplicate_column
  "42710", // duplicate_object
  "42P06", // duplicate_schema
]);

async function applyMigration(
  client: PoolClient,
  migration: MigrationFile
): Promise<"applied" | "skipped" | "already-present"> {
  const { rowCount } = await client.query(
    "SELECT 1 FROM schema_migrations WHERE filename = $1",
    [migration.key]
  );
  if (rowCount && rowCount > 0) {
    console.log(`[skip]  ${migration.key}`);
    return "skipped";
  }

  console.log(`[run]   ${migration.key}`);
  const sql = fs.readFileSync(migration.absolutePath, "utf8");

  await client.query("BEGIN");
  try {
    await client.query(sql);
    await client.query(
      "INSERT INTO schema_migrations (filename) VALUES ($1)",
      [migration.key]
    );
    await client.query("COMMIT");
    console.log(`[done]  ${migration.key}`);
    return "applied";
  } catch (error) {
    await client.query("ROLLBACK");
    const code = (error as { code?: string }).code;
    if (code && ALREADY_EXISTS_CODES.has(code)) {
      console.warn(
        `[warn]  ${migration.key}: objects already exist (${code}); ` +
          "recording as applied. Verify the schema matches the file."
      );
      await client.query(
        "INSERT INTO schema_migrations (filename) VALUES ($1) " +
          "ON CONFLICT (filename) DO NOTHING",
        [migration.key]
      );
      return "already-present";
    }
    console.error(`[fail]  ${migration.key}`);
    throw error;
  }
}

export async function runMigrations(
  options: { closePool?: boolean } = {}
): Promise<void> {
  const migrations = collectMigrations();
  if (migrations.length === 0) {
    throw new Error("No migration files found; refusing to boot.");
  }

  const client = await pool.connect();
  try {
    // Serialize concurrent runners against the same database.
    await client.query("SELECT pg_advisory_lock(hashtext('edugen_migrations'))");
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          filename   VARCHAR(255) PRIMARY KEY,
          applied_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
        )
      `);

      let applied = 0;
      let skipped = 0;
      for (const migration of migrations) {
        const result = await applyMigration(client, migration);
        if (result === "skipped") skipped += 1;
        else applied += 1;
      }
      console.log(
        `Migrations complete: ${applied} applied/recorded, ${skipped} skipped.`
      );
    } finally {
      await client.query(
        "SELECT pg_advisory_unlock(hashtext('edugen_migrations'))"
      );
    }
  } finally {
    client.release();
    if (options.closePool !== false) await pool.end();
  }
}

if (require.main === module) {
  runMigrations().catch((error) => {
    console.error(
      "Migration runner failed:",
      error instanceof Error ? error.message : error
    );
    process.exit(1);
  });
}
