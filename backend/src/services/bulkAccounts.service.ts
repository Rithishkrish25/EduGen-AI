import { randomInt } from "crypto";
import { pool } from "../config/database";
import { DepartmentRow } from "../types";
import { isUniqueViolation } from "../utils/errors";
import { hashPassword, verifyPassword } from "../utils/password";
import { isUuid, isValidEmail } from "../utils/validation";

/**
 * Admin bulk account creation + forced password change.
 *
 * Security rules honoured here:
 * - Temporary passwords are generated with crypto.randomInt, bcrypt-hashed
 *   before storage, returned exactly once in the create response, and are
 *   NEVER logged or stored in plaintext anywhere.
 * - Bulk-created accounts get must_change_password = TRUE (migration 022).
 *   If that column does not exist yet the insert still succeeds without
 *   the flag, so code can deploy before the migration is applied.
 * - Admin-created staff are active immediately (the admin creating the
 *   account is the approval); self-registered staff still await approval.
 */

export type BulkRole = "student" | "staff";

export interface BulkAccountRowInput {
  fullName?: unknown;
  email?: unknown;
  role?: unknown;
  departmentId?: unknown;
  /** Department code (e.g. "AIDS") or full department name. */
  department?: unknown;
  registerNumber?: unknown;
  employeeId?: unknown;
  year?: unknown;
  semester?: unknown;
}

export type BulkRowStatus = "created" | "skipped" | "invalid";

export interface BulkRowResult {
  /** 1-based position in the submitted batch (CSV data row / rows index). */
  row: number;
  status: BulkRowStatus;
  fullName: string | null;
  email: string | null;
  role: BulkRole | null;
  /** Present only when status === "created". Shown to the admin once. */
  temporaryPassword?: string;
  userId?: string;
  /** Human-readable reason for skipped / invalid rows. */
  reason?: string;
}

export interface BulkCreateSummary {
  total: number;
  created: number;
  skipped: number;
  invalid: number;
  results: BulkRowResult[];
}

export const MAX_BULK_ROWS = 500;

/* ------------------------------------------------------------------ */
/* Temporary passwords                                                 */
/* ------------------------------------------------------------------ */

// Unambiguous alphabet (no 0/O, 1/l/I) so passwords survive being read
// aloud or copied from a printed credentials sheet. No comma/quote, so
// the credentials CSV never needs escaping for the password itself.
const TEMP_PASSWORD_ALPHABET =
  "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const TEMP_PASSWORD_SYMBOLS = "@#%*+-_";

export function generateTemporaryPassword(): string {
  const pick = (alphabet: string) => alphabet[randomInt(alphabet.length)];
  // Guarantee at least one upper, lower, digit and symbol, then fill and
  // shuffle so the guaranteed characters are not in predictable slots.
  const chars = [
    pick("ABCDEFGHJKLMNPQRSTUVWXYZ"),
    pick("abcdefghijkmnpqrstuvwxyz"),
    pick("23456789"),
    pick(TEMP_PASSWORD_SYMBOLS),
  ];
  while (chars.length < 14) chars.push(pick(TEMP_PASSWORD_ALPHABET));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

/* ------------------------------------------------------------------ */
/* CSV parsing (server-side, so raw CSV text can be posted directly)   */
/* ------------------------------------------------------------------ */

const HEADER_ALIASES: Record<string, keyof BulkAccountRowInput> = {
  fullname: "fullName",
  full_name: "fullName",
  name: "fullName",
  email: "email",
  emailaddress: "email",
  role: "role",
  departmentid: "departmentId",
  department_id: "departmentId",
  department: "department",
  departmentcode: "department",
  department_code: "department",
  dept: "department",
  code: "department",
  registernumber: "registerNumber",
  register_number: "registerNumber",
  regno: "registerNumber",
  reg_no: "registerNumber",
  employeeid: "employeeId",
  employee_id: "employeeId",
  empid: "employeeId",
  year: "year",
  semester: "semester",
  sem: "semester",
};

/** Minimal RFC-4180-style parser: quoted fields, escaped quotes, CRLF. */
export function parseCsvText(csv: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  const text = csv.replace(/^\uFEFF/, "");

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

/**
 * Parse CSV text with a header row into bulk-account rows.
 * Recognised headers (case/space-insensitive): fullName/name, email, role,
 * departmentId, department/departmentCode/code, registerNumber/regNo,
 * employeeId, year, semester.
 */
export function parseCsvAccounts(csv: string): BulkAccountRowInput[] {
  const table = parseCsvText(csv);
  if (table.length === 0) return [];

  const headers = table[0].map((header) => {
    const key = header.trim().toLowerCase().replace(/[\s-]+/g, "");
    return HEADER_ALIASES[key] ?? HEADER_ALIASES[header.trim().toLowerCase()];
  });

  return table.slice(1).map((cells) => {
    const record: BulkAccountRowInput = {};
    headers.forEach((fieldName, index) => {
      if (!fieldName) return;
      const value = (cells[index] ?? "").trim();
      if (value) record[fieldName] = value;
    });
    return record;
  });
}

/* ------------------------------------------------------------------ */
/* Row normalisation / validation                                      */
/* ------------------------------------------------------------------ */

interface NormalizedRow {
  fullName: string;
  email: string;
  role: BulkRole;
  departmentId: string | null;
  departmentRef: string | null;
  registerNumber: string | null;
  employeeId: string | null;
  year: number | null;
  semester: number | null;
}

function asTrimmedString(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }
  return null;
}

function normalizeRow(
  input: BulkAccountRowInput,
  defaultRole: BulkRole | null
): { row: NormalizedRow } | { error: string } {
  const fullName = asTrimmedString(input.fullName);
  if (!fullName) return { error: "Full name is required" };
  if (fullName.length > 150) return { error: "Full name is too long" };

  const emailRaw = asTrimmedString(input.email);
  if (!emailRaw || !isValidEmail(emailRaw)) {
    return { error: "A valid email is required" };
  }
  const email = emailRaw.toLowerCase();

  const roleRaw = asTrimmedString(input.role)?.toLowerCase();
  const role =
    roleRaw === "student" || roleRaw === "staff" ? roleRaw : defaultRole;
  if (!role) {
    return {
      error: roleRaw
        ? `Role "${roleRaw}" is not allowed here (student or staff only)`
        : "Role is required (student or staff)",
    };
  }

  const departmentId = asTrimmedString(input.departmentId);
  const departmentRef = asTrimmedString(input.department);
  if (!departmentId && !departmentRef) {
    return { error: "Department (id, code or name) is required" };
  }
  if (departmentId && !isUuid(departmentId)) {
    return { error: "departmentId is not a valid department id" };
  }

  const registerNumber = asTrimmedString(input.registerNumber);
  const employeeId = asTrimmedString(input.employeeId);
  const year = asInteger(input.year);
  const semester = asInteger(input.semester);

  if (role === "student") {
    if (!registerNumber) return { error: "Register number is required for students" };
    if (year === null || year < 1 || year > 6) {
      return { error: "Year must be a number between 1 and 6 for students" };
    }
    if (semester === null || semester < 1 || semester > 8) {
      return { error: "Semester must be a number between 1 and 8 for students" };
    }
  } else if (!employeeId) {
    return { error: "Employee ID is required for staff" };
  }

  return {
    row: {
      fullName,
      email,
      role,
      departmentId,
      departmentRef,
      registerNumber: role === "student" ? registerNumber : null,
      employeeId: role === "staff" ? employeeId : null,
      year: role === "student" ? year : null,
      semester: role === "student" ? semester : null,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Database helpers                                                    */
/* ------------------------------------------------------------------ */

let mustChangeColumnCheck: Promise<boolean> | null = null;

/** True once migration 022 has been applied. Cached per process. */
function hasMustChangePasswordColumn(): Promise<boolean> {
  if (!mustChangeColumnCheck) {
    mustChangeColumnCheck = pool
      .query<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'users' AND column_name = 'must_change_password'
         ) AS exists`
      )
      .then((result) => Boolean(result.rows[0]?.exists))
      .catch(() => {
        mustChangeColumnCheck = null; // retry next request
        return false;
      });
  }
  return mustChangeColumnCheck;
}

async function loadDepartments(): Promise<DepartmentRow[]> {
  const result = await pool.query<DepartmentRow>(
    `SELECT id, name, code, description, is_active, created_at, updated_at
     FROM departments`
  );
  return result.rows;
}

function resolveDepartment(
  row: NormalizedRow,
  departments: DepartmentRow[]
): DepartmentRow | null {
  if (row.departmentId) {
    return departments.find((d) => d.id === row.departmentId) ?? null;
  }
  const ref = (row.departmentRef ?? "").trim();
  return (
    departments.find((d) => d.code.toUpperCase() === ref.toUpperCase()) ??
    departments.find((d) => d.name.toLowerCase() === ref.toLowerCase()) ??
    null
  );
}

function duplicateReason(error: unknown): string {
  const constraint =
    typeof error === "object" && error !== null
      ? String((error as { constraint?: string }).constraint ?? "")
      : "";
  if (constraint.includes("email")) {
    return "An account with this email already exists";
  }
  if (constraint.includes("register_number")) {
    return "An account with this register number already exists";
  }
  if (constraint.includes("employee_id")) {
    return "An account with this employee ID already exists";
  }
  return "An account with these details already exists";
}

/* ------------------------------------------------------------------ */
/* Bulk creation                                                       */
/* ------------------------------------------------------------------ */

export async function createBulkAccounts(
  inputs: BulkAccountRowInput[],
  defaultRole: BulkRole | null
): Promise<BulkCreateSummary> {
  const departments = await loadDepartments();
  const withMustChangeFlag = await hasMustChangePasswordColumn();

  const results: BulkRowResult[] = [];
  const seenEmails = new Set<string>();
  const seenRegisterNumbers = new Set<string>();
  const seenEmployeeIds = new Set<string>();

  for (let index = 0; index < inputs.length; index++) {
    const rowNumber = index + 1;
    const normalized = normalizeRow(inputs[index] ?? {}, defaultRole);

    if ("error" in normalized) {
      results.push({
        row: rowNumber,
        status: "invalid",
        fullName: asTrimmedString(inputs[index]?.fullName),
        email: asTrimmedString(inputs[index]?.email),
        role: null,
        reason: normalized.error,
      });
      continue;
    }

    const row = normalized.row;
    const base = {
      row: rowNumber,
      fullName: row.fullName,
      email: row.email,
      role: row.role,
    };

    const department = resolveDepartment(row, departments);
    if (!department) {
      results.push({
        ...base,
        status: "invalid",
        reason: `Department "${row.departmentRef ?? row.departmentId}" was not found`,
      });
      continue;
    }
    if (!department.is_active) {
      results.push({
        ...base,
        status: "invalid",
        reason: `Department "${department.name}" is inactive`,
      });
      continue;
    }

    // Duplicates inside the submitted batch itself.
    const regKey = row.registerNumber?.toLowerCase();
    const empKey = row.employeeId?.toLowerCase();
    if (
      seenEmails.has(row.email) ||
      (regKey && seenRegisterNumbers.has(regKey)) ||
      (empKey && seenEmployeeIds.has(empKey))
    ) {
      results.push({
        ...base,
        status: "skipped",
        reason: "Duplicate within this batch (email / register number / employee ID)",
      });
      continue;
    }
    seenEmails.add(row.email);
    if (regKey) seenRegisterNumbers.add(regKey);
    if (empKey) seenEmployeeIds.add(empKey);

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);

    try {
      const insert = await pool.query<{ id: string }>(
        withMustChangeFlag
          ? `INSERT INTO users
               (full_name, email, password_hash, role, department, department_id,
                year, semester, register_number, employee_id, is_active,
                must_change_password)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE, TRUE)
             RETURNING id`
          : `INSERT INTO users
               (full_name, email, password_hash, role, department, department_id,
                year, semester, register_number, employee_id, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE)
             RETURNING id`,
        [
          row.fullName,
          row.email,
          passwordHash,
          row.role,
          department.name,
          department.id,
          row.year,
          row.semester,
          row.registerNumber,
          row.employeeId,
        ]
      );
      results.push({
        ...base,
        status: "created",
        userId: insert.rows[0].id,
        temporaryPassword,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        results.push({ ...base, status: "skipped", reason: duplicateReason(error) });
      } else {
        // Never include the temporary password (or hash) in any log line.
        console.error(`Bulk account row ${rowNumber} failed to insert`);
        results.push({
          ...base,
          status: "invalid",
          reason: "Could not create this account; please retry this row",
        });
      }
    }
  }

  return {
    total: results.length,
    created: results.filter((r) => r.status === "created").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    invalid: results.filter((r) => r.status === "invalid").length,
    results,
  };
}

/* ------------------------------------------------------------------ */
/* Change password (own account; clears must_change_password)          */
/* ------------------------------------------------------------------ */

export type ChangePasswordOutcome =
  | { ok: true }
  | { ok: false; status: number; message: string };

export async function changeOwnPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<ChangePasswordOutcome> {
  const result = await pool.query<{
    password_hash: string;
    is_active: boolean;
  }>(`SELECT password_hash, is_active FROM users WHERE id = $1`, [userId]);
  const user = result.rows[0];

  if (!user || !user.is_active) {
    return { ok: false, status: 401, message: "Not authenticated" };
  }

  const matches = await verifyPassword(currentPassword, user.password_hash);
  if (!matches) {
    return {
      ok: false,
      status: 401,
      message: "Current password is incorrect",
    };
  }
  if (newPassword === currentPassword) {
    return {
      ok: false,
      status: 400,
      message: "New password must be different from the current password",
    };
  }

  const passwordHash = await hashPassword(newPassword);
  const withMustChangeFlag = await hasMustChangePasswordColumn();
  await pool.query(
    withMustChangeFlag
      ? `UPDATE users
         SET password_hash = $1, must_change_password = FALSE,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`
      : `UPDATE users
         SET password_hash = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
    [passwordHash, userId]
  );
  return { ok: true };
}
