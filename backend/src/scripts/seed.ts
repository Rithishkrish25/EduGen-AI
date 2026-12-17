/**
 * seed.ts — Idempotent seed, safe to run on every boot (Render start
 * script runs migrations, then this, then the server).
 *
 * Always seeded (production and development):
 * - departments AIDS / CSE / ECE / IT
 * - current academic year + semesters 1-8
 * - AD3501 Deep Learning (AIDS, semester 5): 5 units with topics,
 *   course outcomes CO1-CO5
 *
 * Admin account (production-safe):
 * - Created ONLY when both SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD
 *   are set AND no admin exists yet. Re-running never resets an
 *   existing admin's password, and no demo/default password is ever
 *   used in production. Without those env vars, create the first
 *   admin through POST /api/auth/setup-admin instead.
 *
 * Development only (NODE_ENV != production): demo staff/student (and
 * a demo admin when no SEED_ADMIN_* is set) with the documented dev
 * defaults, so local login works out of the box. These accounts are
 * never created in production.
 *
 * Usage (from backend/, after migrations):
 *   npm run seed        (tsx, dev)
 *   npm run seed:prod   (compiled, prod)
 */

import "dotenv/config";
import { PoolClient } from "pg";
import { pool } from "../config/database";
import { env } from "../config/env";
import { hashPassword } from "../utils/password";
import { isValidEmail } from "../utils/validation";
import { SEED_DEPARTMENTS, SEED_SUBJECT } from "./seedData";

const DEV_DEFAULT_PASSWORDS = {
  admin: "Admin@12345",
  staff: "Staff@12345",
  student: "Student@12345",
} as const;

type SeedRole = keyof typeof DEV_DEFAULT_PASSWORDS;

function devPassword(role: SeedRole): string {
  return (
    process.env[`SEED_${role.toUpperCase()}_PASSWORD`]?.trim() ||
    DEV_DEFAULT_PASSWORDS[role]
  );
}

function devEmail(role: SeedRole): string {
  return (
    process.env[`SEED_${role.toUpperCase()}_EMAIL`]?.trim().toLowerCase() ||
    `${role}@edugen.demo`
  );
}

async function upsertDepartments(
  client: PoolClient
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const department of SEED_DEPARTMENTS) {
    const result = await client.query<{ id: string }>(
      `INSERT INTO departments (name, code, description, is_active)
       VALUES ($1, $2, $3, TRUE)
       ON CONFLICT (code) DO UPDATE
         SET name = EXCLUDED.name,
             description = EXCLUDED.description,
             is_active = TRUE,
             updated_at = NOW()
       RETURNING id`,
      [department.name, department.code, department.description]
    );
    ids.set(department.code, result.rows[0].id);
  }
  return ids;
}

async function upsertAcademicYearAndSemesters(
  client: PoolClient
): Promise<Map<number, string>> {
  const now = new Date();
  // Academic year starts in June: Dec 2026 -> 2026-2027.
  const startYear =
    now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  const name = `${startYear}-${startYear + 1}`;

  await client.query(
    "UPDATE academic_years SET is_current = FALSE WHERE name <> $1",
    [name]
  );
  const year = await client.query<{ id: string }>(
    `INSERT INTO academic_years (name, start_year, end_year, is_current, is_active)
     VALUES ($1, $2, $3, TRUE, TRUE)
     ON CONFLICT (name) DO UPDATE
       SET start_year = EXCLUDED.start_year,
           end_year = EXCLUDED.end_year,
           is_current = TRUE,
           is_active = TRUE,
           updated_at = NOW()
     RETURNING id`,
    [name, startYear, startYear + 1]
  );
  const academicYearId = year.rows[0].id;

  const semesterIds = new Map<number, string>();
  for (let semesterNumber = 1; semesterNumber <= 8; semesterNumber += 1) {
    const semester = await client.query<{ id: string }>(
      `INSERT INTO semesters (academic_year_id, semester_number, name, is_active)
       VALUES ($1, $2, $3, TRUE)
       ON CONFLICT (academic_year_id, semester_number) DO UPDATE
         SET name = EXCLUDED.name, is_active = TRUE, updated_at = NOW()
       RETURNING id`,
      [academicYearId, semesterNumber, `Semester ${semesterNumber}`]
    );
    semesterIds.set(semesterNumber, semester.rows[0].id);
  }
  return semesterIds;
}

/**
 * Create the first admin from SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD.
 * No-op (with a log line) when either is unset/invalid or an admin
 * already exists — an existing admin is never modified here.
 * Returns the admin id when one exists after this step, else null.
 */
async function seedAdminFromEnv(
  client: PoolClient
): Promise<string | null> {
  const existing = await client.query<{ id: string }>(
    "SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1"
  );
  if (existing.rows[0]) return existing.rows[0].id;

  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase() ?? "";
  const password = process.env.SEED_ADMIN_PASSWORD ?? "";
  if (!email && !password) {
    console.log(
      "[seed] No admin yet and SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD " +
        "not set; create the first admin via POST /api/auth/setup-admin."
    );
    return null;
  }
  if (!isValidEmail(email) || password.length < 8) {
    console.warn(
      "[seed] SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD incomplete or " +
        "invalid (valid email + password of 8+ characters required); " +
        "skipping admin seed. Use POST /api/auth/setup-admin instead."
    );
    return null;
  }

  const fullName =
    process.env.SEED_ADMIN_NAME?.trim() || "Administrator";
  const result = await client.query<{ id: string }>(
    `INSERT INTO users (full_name, email, password_hash, role, is_active)
     VALUES ($1, $2, $3, 'admin', TRUE)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    [fullName, email, await hashPassword(password)]
  );
  if (result.rows[0]) {
    console.log(`[seed] First admin created for ${email}.`);
    return result.rows[0].id;
  }
  console.warn(
    "[seed] SEED_ADMIN_EMAIL already belongs to a non-admin account; " +
      "admin seed skipped."
  );
  return null;
}

/** Development-only demo accounts. Never called in production. */
async function seedDevDemoUsers(
  client: PoolClient,
  aidsId: string,
  aidsName: string
): Promise<{ adminId: string | null; staffId: string }> {
  async function upsertDemoUser(input: {
    role: SeedRole;
    fullName: string;
    departmentName: string | null;
    departmentId: string | null;
    year: number | null;
    semester: number | null;
    registerNumber: string | null;
    employeeId: string | null;
  }): Promise<string> {
    const result = await client.query<{ id: string }>(
      `INSERT INTO users (
         full_name, email, password_hash, role, department, department_id,
         year, semester, register_number, employee_id, is_active
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE)
       ON CONFLICT (email) DO UPDATE
         SET full_name = EXCLUDED.full_name,
             password_hash = EXCLUDED.password_hash,
             role = EXCLUDED.role,
             department = EXCLUDED.department,
             department_id = EXCLUDED.department_id,
             year = EXCLUDED.year,
             semester = EXCLUDED.semester,
             register_number = EXCLUDED.register_number,
             employee_id = EXCLUDED.employee_id,
             is_active = TRUE,
             updated_at = NOW()
       RETURNING id`,
      [
        input.fullName,
        devEmail(input.role),
        await hashPassword(devPassword(input.role)),
        input.role,
        input.departmentName,
        input.departmentId,
        input.year,
        input.semester,
        input.registerNumber,
        input.employeeId,
      ]
    );
    return result.rows[0].id;
  }

  // Demo admin only if the env-admin step did not already create one
  // with a different email (avoids two admins locally by surprise is
  // not a concern, but keep the documented single demo admin).
  let adminId: string | null = null;
  const anyAdmin = await client.query(
    "SELECT 1 FROM users WHERE role = 'admin' LIMIT 1"
  );
  if (!anyAdmin.rows[0]) {
    adminId = await upsertDemoUser({
      role: "admin",
      fullName: "Demo Admin",
      departmentName: null,
      departmentId: null,
      year: null,
      semester: null,
      registerNumber: null,
      employeeId: null,
    });
  }
  const staffId = await upsertDemoUser({
    role: "staff",
    fullName: "Demo Staff",
    departmentName: aidsName,
    departmentId: aidsId,
    year: null,
    semester: null,
    registerNumber: null,
    employeeId: "DEMO-STAFF-001",
  });
  await upsertDemoUser({
    role: "student",
    fullName: "Demo Student",
    departmentName: aidsName,
    departmentId: aidsId,
    year: 3,
    semester: SEED_SUBJECT.semester,
    registerNumber: "DEMO-STU-001",
    employeeId: null,
  });
  return { adminId, staffId };
}

async function seedSubject(
  client: PoolClient,
  departmentId: string,
  semesterId: string,
  createdBy: string | null
): Promise<string> {
  const subject = SEED_SUBJECT;
  const result = await client.query<{ id: string }>(
    `INSERT INTO subjects (
       subject_code, subject_name, description, department_id,
       semester_id, credits, is_active, created_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)
     ON CONFLICT (subject_code) DO UPDATE
       SET subject_name = EXCLUDED.subject_name,
           description = EXCLUDED.description,
           department_id = EXCLUDED.department_id,
           semester_id = EXCLUDED.semester_id,
           credits = EXCLUDED.credits,
           is_active = TRUE,
           created_by = COALESCE(subjects.created_by, EXCLUDED.created_by),
           updated_at = NOW()
     RETURNING id`,
    [
      subject.code,
      subject.name,
      subject.description,
      departmentId,
      semesterId,
      subject.credits,
      createdBy,
    ]
  );
  const subjectId = result.rows[0].id;

  for (const [unitIndex, unit] of subject.units.entries()) {
    const unitResult = await client.query<{ id: string }>(
      `INSERT INTO units (subject_id, unit_number, unit_title, display_order)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (subject_id, unit_number) DO UPDATE
         SET unit_title = EXCLUDED.unit_title,
             display_order = EXCLUDED.display_order,
             updated_at = NOW()
       RETURNING id`,
      [subjectId, unitIndex + 1, unit.title, unitIndex + 1]
    );
    const unitId = unitResult.rows[0].id;

    for (const [topicIndex, topicName] of unit.topics.entries()) {
      // Unique index is on (unit_id, LOWER(topic_name)); insert-if-absent
      // then refresh display_order — idempotent without expression
      // conflict-target quirks.
      await client.query(
        `INSERT INTO topics (unit_id, topic_name, display_order)
         SELECT $1::uuid, $2::text, $3::int
         WHERE NOT EXISTS (
           SELECT 1 FROM topics
           WHERE unit_id = $1::uuid AND LOWER(topic_name) = LOWER($2::text)
         )`,
        [unitId, topicName, topicIndex + 1]
      );
      await client.query(
        `UPDATE topics SET display_order = $3, updated_at = NOW()
         WHERE unit_id = $1 AND LOWER(topic_name) = LOWER($2)`,
        [unitId, topicName, topicIndex + 1]
      );
    }
  }

  for (const outcome of subject.courseOutcomes) {
    await client.query(
      `INSERT INTO course_outcomes (subject_id, co_code, description)
       VALUES ($1, $2, $3)
       ON CONFLICT (subject_id, co_code) DO UPDATE
         SET description = EXCLUDED.description, updated_at = NOW()`,
      [subjectId, outcome.code, outcome.description]
    );
  }
  return subjectId;
}

export async function runSeed(
  options: { closePool?: boolean } = {}
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize concurrent boots seeding the same database.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('edugen_seed'))"
    );

    const departmentIds = await upsertDepartments(client);
    const aidsId = departmentIds.get("AIDS")!;
    const aidsName = SEED_DEPARTMENTS[0].name;
    const semesterIds = await upsertAcademicYearAndSemesters(client);

    let adminId = await seedAdminFromEnv(client);
    let staffId: string | null = null;
    if (!env.isProduction) {
      const demo = await seedDevDemoUsers(client, aidsId, aidsName);
      adminId = adminId ?? demo.adminId;
      staffId = demo.staffId;
    }

    const subjectId = await seedSubject(
      client,
      departmentIds.get(SEED_SUBJECT.departmentCode)!,
      semesterIds.get(SEED_SUBJECT.semester)!,
      adminId
    );

    if (staffId) {
      await client.query(
        `INSERT INTO staff_subject_assignments (staff_id, subject_id, assigned_by, is_active)
         SELECT $1::uuid, $2::uuid, $3::uuid, TRUE
         WHERE NOT EXISTS (
           SELECT 1 FROM staff_subject_assignments
           WHERE staff_id = $1::uuid AND subject_id = $2::uuid AND is_active = TRUE
         )`,
        [staffId, subjectId, adminId]
      );
    }

    await client.query("COMMIT");
    console.log(
      `[seed] Done (${env.isProduction ? "production" : "development"}): ` +
        `${SEED_DEPARTMENTS.length} departments, semesters 1-8, ` +
        `${SEED_SUBJECT.code} ${SEED_SUBJECT.name} with ` +
        `${SEED_SUBJECT.units.length} units/topics and CO1-CO5; ` +
        (adminId ? "admin present." : "no admin yet (setup-admin).")
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    if (options.closePool !== false) await pool.end();
  }
}

if (require.main === module) {
  runSeed().catch((error) => {
    console.error(
      "Seed failed:",
      error instanceof Error ? error.message : error
    );
    process.exit(1);
  });
}
