/**
 * Admin bulk account creation — client helpers.
 *
 * Demo Mode: handled entirely here (standalone, no server call). Rows are
 * parsed/validated in the browser and temporary passwords are generated
 * client-side, clearly labelled as demo. Nothing is stored.
 *
 * Real mode: POSTs to the backend admin API with credentials included.
 * Temporary passwords come back exactly once in the response.
 */
import { API_BASE_URL } from "./api";
import { isDemoActive } from "./demo";

export type BulkRole = "student" | "staff";

export interface BulkAccountRow {
  fullName?: string;
  email?: string;
  role?: string;
  departmentId?: string;
  /** Department code (e.g. "AIDS") or full department name. */
  department?: string;
  registerNumber?: string;
  employeeId?: string;
  year?: string;
  semester?: string;
}

export type BulkRowStatus = "created" | "skipped" | "invalid";

export interface BulkRowResult {
  row: number;
  status: BulkRowStatus;
  fullName: string | null;
  email: string | null;
  role: BulkRole | null;
  temporaryPassword?: string;
  userId?: string;
  reason?: string;
}

export interface BulkCreateResponse {
  success: boolean;
  /** True when produced locally in Demo Mode — no real accounts exist. */
  demo: boolean;
  summary: { total: number; created: number; skipped: number; invalid: number };
  results: BulkRowResult[];
}

export const SAMPLE_CSV = [
  "fullName,email,department,registerNumber,year,semester",
  "Anitha Raj,anitha.raj@example.edu,AIDS,953624243101,3,5",
  "Karthik Vel,karthik.vel@example.edu,AIDS,953624243102,3,5",
  "Priya Nair,priya.nair@example.edu,CSE,953624243201,2,3",
].join("\n");

export const SAMPLE_STAFF_CSV = [
  "fullName,email,department,employeeId",
  "Dr. Suresh Kumar,suresh.kumar@example.edu,AIDS,EMP-1042",
  "Prof. Divya Menon,divya.menon@example.edu,CSE,EMP-1043",
].join("\n");

/* ------------------------------------------------------------------ */
/* CSV parsing (mirrors the server parser so preview matches reality)  */
/* ------------------------------------------------------------------ */

const HEADER_ALIASES: Record<string, keyof BulkAccountRow> = {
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

function parseCsvText(csv: string): string[][] {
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

export function parseCsvAccounts(csv: string): BulkAccountRow[] {
  const table = parseCsvText(csv);
  if (table.length === 0) return [];
  const headers = table[0].map((header) => {
    const key = header.trim().toLowerCase().replace(/[\s-]+/g, "");
    return HEADER_ALIASES[key] ?? HEADER_ALIASES[header.trim().toLowerCase()];
  });
  return table.slice(1).map((cells) => {
    const record: BulkAccountRow = {};
    headers.forEach((fieldName, index) => {
      if (!fieldName) return;
      const value = (cells[index] ?? "").trim();
      if (value) record[fieldName] = value;
    });
    return record;
  });
}

/** Quick client-side issue check for the preview table (server re-checks). */
export function previewRowIssue(
  row: BulkAccountRow,
  defaultRole: BulkRole
): string | null {
  if (!row.fullName?.trim()) return "Missing full name";
  if (!row.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email.trim())) {
    return "Invalid email";
  }
  const role = (row.role?.trim().toLowerCase() || defaultRole) as string;
  if (role !== "student" && role !== "staff") return "Role must be student/staff";
  if (!row.department?.trim() && !row.departmentId?.trim()) {
    return "Missing department";
  }
  if (role === "student") {
    if (!row.registerNumber?.trim()) return "Missing register number";
    const year = Number(row.year);
    const semester = Number(row.semester);
    if (!Number.isInteger(year) || year < 1 || year > 6) return "Year 1–6 needed";
    if (!Number.isInteger(semester) || semester < 1 || semester > 8) {
      return "Semester 1–8 needed";
    }
  } else if (!row.employeeId?.trim()) {
    return "Missing employee ID";
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Demo-mode creation (client-side only, honestly labelled)            */
/* ------------------------------------------------------------------ */

function generateDemoTemporaryPassword(): string {
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#%*+-_";
  const bytes = new Uint32Array(14);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (n) => alphabet[n % alphabet.length]).join("");
}

function createDemoBulkAccounts(
  rows: BulkAccountRow[],
  defaultRole: BulkRole
): BulkCreateResponse {
  const seen = new Set<string>();
  const results: BulkRowResult[] = rows.map((row, index) => {
    const base = {
      row: index + 1,
      fullName: row.fullName?.trim() || null,
      email: row.email?.trim().toLowerCase() || null,
      role: ((row.role?.trim().toLowerCase() || defaultRole) as BulkRole) ?? null,
    };
    const issue = previewRowIssue(row, defaultRole);
    if (issue) {
      return { ...base, role: null, status: "invalid" as const, reason: issue };
    }
    const keys = [
      base.email ?? "",
      row.registerNumber?.trim().toLowerCase() ?? "",
      row.employeeId?.trim().toLowerCase() ?? "",
    ].filter(Boolean);
    if (keys.some((key) => seen.has(key))) {
      return {
        ...base,
        status: "skipped" as const,
        reason: "Duplicate within this batch (demo check)",
      };
    }
    keys.forEach((key) => seen.add(key));
    return {
      ...base,
      status: "created" as const,
      userId: `demo-bulk-${index + 1}`,
      temporaryPassword: generateDemoTemporaryPassword(),
    };
  });

  return {
    success: true,
    demo: true,
    summary: {
      total: results.length,
      created: results.filter((r) => r.status === "created").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      invalid: results.filter((r) => r.status === "invalid").length,
    },
    results,
  };
}

/* ------------------------------------------------------------------ */
/* API calls                                                           */
/* ------------------------------------------------------------------ */

export async function createBulkAccounts(
  rows: BulkAccountRow[],
  defaultRole: BulkRole
): Promise<BulkCreateResponse> {
  if (isDemoActive()) {
    return createDemoBulkAccounts(rows, defaultRole);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/admin/bulk-accounts`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rows, defaultRole }),
    });
  } catch {
    throw new Error(
      "Could not reach the server. Check your connection and try again."
    );
  }
  const data = (await response.json().catch(() => null)) as
    | (Omit<BulkCreateResponse, "demo"> & { message?: string })
    | null;
  if (!response.ok || !data?.success) {
    throw new Error(
      data?.message || "Bulk account creation failed. Please try again."
    );
  }
  return { ...data, demo: false };
}

/**
 * Change own password. Real mode calls POST /auth/change-password
 * (handler: backend postChangePasswordHandler — coordinator mounts it in
 * auth.routes.ts). Demo mode simulates success without storing anything.
 */
export async function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<{ demo: boolean; message: string }> {
  if (isDemoActive()) {
    if (newPassword === currentPassword) {
      throw new Error("New password must be different from the current password");
    }
    return {
      demo: true,
      message:
        "Demo Mode: password change simulated — no real account was changed.",
    };
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/auth/change-password`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  } catch {
    throw new Error(
      "Could not reach the server. Check your connection and try again."
    );
  }
  const data = (await response.json().catch(() => null)) as {
    success?: boolean;
    message?: string;
  } | null;
  if (!response.ok || !data?.success) {
    throw new Error(data?.message || "Could not change password.");
  }
  return { demo: false, message: data.message || "Password changed successfully" };
}

/** One-time credentials CSV (created rows only) for admin download. */
export function buildCredentialsCsv(results: BulkRowResult[]): string {
  const escape = (value: string) =>
    /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const lines = ["fullName,email,role,temporaryPassword"];
  for (const result of results) {
    if (result.status !== "created" || !result.temporaryPassword) continue;
    lines.push(
      [
        escape(result.fullName ?? ""),
        escape(result.email ?? ""),
        escape(result.role ?? ""),
        escape(result.temporaryPassword),
      ].join(",")
    );
  }
  return lines.join("\n");
}
