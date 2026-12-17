import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";

// env.ts validates required vars at import time; set dummy values first.
process.env.DATABASE_URL ??=
  "postgresql://test:test@localhost:5432/edugen_test";
process.env.JWT_SECRET ??= "test-secret";
process.env.FRONTEND_URL ??= "http://localhost:3000";

type StorageService = typeof import("../src/services/storage.service");
let storage: StorageService;

// In-memory stand-in for the stored_files table (migration 031).
const table = new Map<string, Buffer>();

before(async () => {
  const { pool } = await import("../src/config/database");
  (pool as unknown as { query: unknown }).query = async (
    sql: string,
    params: unknown[] = []
  ) => {
    if (sql.includes("INSERT INTO stored_files")) {
      table.set(params[0] as string, params[1] as Buffer);
      return { rows: [] };
    }
    if (sql.includes("SELECT file_data FROM stored_files")) {
      const data = table.get(params[0] as string);
      return { rows: data ? [{ file_data: data }] : [] };
    }
    if (sql.includes("DELETE FROM stored_files")) {
      table.delete(params[0] as string);
      return { rows: [] };
    }
    throw new Error(`Unexpected SQL in test: ${sql}`);
  };
  storage = await import("../src/services/storage.service");
});

test("storage mode is database (survives redeploys)", () => {
  assert.equal(storage.getStorageMode(), "database");
});

test("uploaded bytes saved to DB, read back after local copy wiped", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "edugen-test-"));
  const localPath = path.join(dir, "syllabus-test.pdf");
  const bytes = Buffer.from("%PDF-fake-syllabus-bytes");
  fs.writeFileSync(localPath, bytes);

  const stored = await storage.persistUploadedFile(
    localPath,
    "syllabus-test.pdf",
    "application/pdf"
  );
  assert.equal(stored.mode, "database");
  assert.equal(stored.size, bytes.length);

  // Simulate Render redeploy wiping /tmp.
  fs.unlinkSync(localPath);
  assert.deepEqual(await storage.readStoredFile("syllabus-test.pdf"), bytes);

  // Reprocess path: materialize restores a local file from DB bytes.
  const materialized = await storage.materializeStoredFile("syllabus-test.pdf");
  assert.deepEqual(fs.readFileSync(materialized), bytes);
  fs.unlinkSync(materialized);

  await storage.deleteStoredFileByKey("syllabus-test.pdf");
  await assert.rejects(
    () => storage.readStoredFile("syllabus-test.pdf"),
    (error: unknown) =>
      error instanceof storage.StoredFileMissingError &&
      error.message === storage.FILE_MISSING_MESSAGE
  );
});

test("missing file: friendly message, never raw ENOENT path", async () => {
  await assert.rejects(
    () => storage.readStoredFile("never-uploaded.pdf"),
    (error: unknown) => {
      assert.ok(error instanceof storage.StoredFileMissingError);
      assert.equal(
        (error as Error).message,
        "File no longer available, please upload again"
      );
      assert.ok(!(error as Error).message.includes("ENOENT"));
      assert.ok(!(error as Error).message.includes("/tmp"));
      return true;
    }
  );
});
