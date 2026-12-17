/**
 * Self-service demo accounts for EduGen AI.
 *
 * The real backend/database is not live for every visitor, so besides the
 * one-click Student/Faculty/Admin demo workspaces, a visitor can create
 * their own demo account (student or faculty) and sign back in with it.
 * One first-time "original admin" account can also be created in this
 * browser (see registerLocalAdmin); a second admin creation is blocked.
 *
 * Honesty rules, enforced here:
 * - Accounts live ONLY in this browser's localStorage. Nothing is sent to
 *   a server, and the account will not exist on another device/browser.
 * - The password is never stored in plaintext and never leaves the
 *   browser: only a salted SHA-256 hash (crypto.subtle) is kept, with a
 *   simple iterated-hash fallback where WebCrypto is unavailable. This
 *   is a demo convenience, not real credential security — the UI tells
 *   users not to reuse an important password.
 * - Signing in starts the existing demo session (lib/demoCore.ts), so
 *   the workspace shows sample data under the visitor's own name,
 *   clearly labelled "(Demo)". Real institution login is untouched and
 *   is never answered by this module.
 */

// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_USERS, departments, semesters, startDemoSessionForUser } from "./demoCore.ts";
import type { DemoUser } from "./demoCore.ts";

export type DemoAccountRole = "student" | "staff";
/** Stored local accounts may also be the one original admin. */
export type LocalAccountRole = DemoAccountRole | "admin";
/** Students enter immediately; staff wait for admin approval. */
export type DemoAccountApprovalStatus = "approved" | "pending" | "rejected";

export interface DemoAccountInput {
  fullName: string;
  email: string;
  password: string;
  role: DemoAccountRole;
  department?: string | null;
  /** Short department code (e.g. "CSE"), shown to the admin. */
  departmentCode?: string | null;
  /** Students only; ignored for faculty. */
  year?: number | null;
  /** Students only; ignored for faculty. */
  semester?: number | null;
}

export type DemoPasswordHashVersion = "sha256" | "fallback";

export interface StoredDemoAccount {
  id: string;
  fullName: string;
  email: string;
  role: LocalAccountRole;
  department: string | null;
  departmentCode: string | null;
  year: number | null;
  semester: number | null;
  salt: string;
  passwordHash: string;
  hashVersion: DemoPasswordHashVersion;
  approvalStatus: DemoAccountApprovalStatus;
  createdAt: string;
}

export type DemoAccountErrorCode =
  | "validation"
  | "duplicate"
  | "not_found"
  | "wrong_password"
  | "pending_approval"
  | "rejected"
  | "admin_exists"
  | "storage_unavailable";

export class DemoAccountError extends Error {
  code: DemoAccountErrorCode;

  constructor(code: DemoAccountErrorCode, message: string) {
    super(message);
    this.name = "DemoAccountError";
    this.code = code;
  }
}

export const DEMO_ACCOUNTS_STORAGE_KEY = "edugen-demo-accounts";

export const DEMO_ACCOUNT_DEPARTMENTS: string[] = departments.map(
  (department) => department.name
);

/**
 * Sample department/semester options served when the backend is down
 * (see lib/api.ts registration-options fallback). Their ids are NOT
 * database UUIDs, so the real server rejects them with
 * "A valid department is required" — registration with one of these
 * selected must go browser-local instead of hitting the server.
 */
export interface RegistrationDepartmentOption {
  id: string;
  name: string;
  code: string;
}

export const FALLBACK_REGISTRATION_DEPARTMENTS: RegistrationDepartmentOption[] =
  departments.map((department) => ({
    id: department.id,
    name: department.name,
    code: department.code,
  }));

export const FALLBACK_REGISTRATION_SEMESTERS = semesters.map((semester) => ({
  id: semester.id,
  semesterNumber: semester.semester_number,
  name: semester.name,
}));

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): boolean {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

/** True when the selected option is a sample/fallback department. */
export function isFallbackDepartment(
  department: RegistrationDepartmentOption | null | undefined
): boolean {
  return Boolean(department) && !isUuid(department?.id);
}

/**
 * Decides whether a failed server registration should fall back to a
 * browser-local account (student: instant entry, staff: pending admin
 * approval) instead of showing an error. Falls back when the selected
 * department is a sample option, the server is unreachable/down, or
 * the server rejected the department itself — the user DID select a
 * department, so "A valid department is required" is never their
 * fault to fix. Genuine input errors (duplicate email, weak password)
 * still surface.
 */
export function shouldRegisterLocally(input: {
  department?: RegistrationDepartmentOption | null;
  errorStatus?: number | null;
  errorMessage?: string | null;
}): boolean {
  if (isFallbackDepartment(input.department)) return true;
  if (input.errorStatus === 0 || (input.errorStatus ?? 0) >= 500) return true;
  const message = input.errorMessage ?? "";
  return /valid department|department (was )?not found|selected department/i.test(
    message
  );
}

/** "Computer Science and Engineering (CSE)" for admin/session display. */
export function departmentDisplayLabel(account: {
  department: string | null;
  departmentCode?: string | null;
}): string | null {
  if (!account.department) return null;
  return account.departmentCode
    ? `${account.department} (${account.departmentCode})`
    : account.department;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESERVED_DEMO_EMAILS = new Set(
  Object.values(DEMO_USERS).map((user) => user.email.toLowerCase())
);

/* ------------------------------------------------------------------ */
/* Pure validation helpers                                             */
/* ------------------------------------------------------------------ */

export function normalizeDemoEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Returns a friendly error message, or null when the input is valid. */
export function validateDemoAccountInput(
  input: DemoAccountInput
): string | null {
  const fullName = input.fullName?.trim() ?? "";
  if (fullName.length < 2) {
    return "Please enter your full name (at least 2 characters).";
  }
  if (fullName.length > 80) {
    return "That name is a little too long — please keep it under 80 characters.";
  }

  const email = normalizeDemoEmail(input.email ?? "");
  if (!EMAIL_PATTERN.test(email) || email.length > 254) {
    return "Please enter a valid email address.";
  }
  if (RESERVED_DEMO_EMAILS.has(email)) {
    return "That email is reserved for the demo workspace — please use a different email to register.";
  }

  if (!input.password || input.password.length < 6) {
    return "Please choose a password of at least 6 characters.";
  }
  if (input.password.length > 128) {
    return "That password is too long — please keep it under 128 characters.";
  }

  if (input.role !== "student" && input.role !== "staff") {
    return "Registration is available for Student and Staff accounts.";
  }

  const department = input.department?.trim() ?? "";
  // Any department the registration form offered is accepted — the
  // local account just records the selected name/code. (The form
  // itself requires a selection; this module does not second-guess it.)
  if (department.length > 160) {
    return "That department name is too long.";
  }
  if ((input.departmentCode?.trim() ?? "").length > 20) {
    return "That department code is too long.";
  }

  if (input.role === "student") {
    if (
      input.year != null &&
      (!Number.isInteger(input.year) || input.year < 1 || input.year > 10)
    ) {
      return "Year must be between 1 and 10, or left blank.";
    }
    if (
      input.semester != null &&
      (!Number.isInteger(input.semester) ||
        input.semester < 1 ||
        input.semester > 8)
    ) {
      return "Semester must be between 1 and 8, or left blank.";
    }
  }

  return null;
}

/** Returns a friendly error message, or null when the input is valid. */
export function validateDemoSignInInput(
  email: string,
  password: string
): string | null {
  if (!EMAIL_PATTERN.test(normalizeDemoEmail(email ?? ""))) {
    return "Please enter your email address.";
  }
  if (!password) {
    return "Please enter your password.";
  }
  return null;
}

export interface LocalAdminInput {
  fullName: string;
  email: string;
  password: string;
}

/**
 * First-time original-admin setup input. Reuses the same name/email
 * rules as student/staff registration (including reserved demo
 * emails), with the same 8-character minimum the register forms use.
 */
export function validateLocalAdminInput(
  input: LocalAdminInput
): string | null {
  if (!input.password || input.password.length < 8) {
    return "Please choose a password of at least 8 characters.";
  }
  return validateDemoAccountInput({ ...input, role: "staff" });
}

/* ------------------------------------------------------------------ */
/* Password hashing (browser-only, never plaintext)                    */
/* ------------------------------------------------------------------ */

function randomHex(byteCount: number): string {
  const cryptoObject = globalThis.crypto;
  if (cryptoObject?.getRandomValues) {
    const bytes = new Uint8Array(byteCount);
    cryptoObject.getRandomValues(bytes);
    return Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("");
  }
  let hex = "";
  while (hex.length < byteCount * 2) {
    hex += Math.floor(Math.random() * 0xffffffff)
      .toString(16)
      .padStart(8, "0");
  }
  return hex.slice(0, byteCount * 2);
}

export function generateDemoSalt(): string {
  return randomHex(16);
}

/**
 * Fallback for environments without WebCrypto (e.g. non-secure origin):
 * an iterated cyrb53-style hash. Still never plaintext, but weaker than
 * SHA-256 — acceptable only because this guards a local demo account.
 */
export function fallbackDemoPasswordHash(
  password: string,
  salt: string
): string {
  const input = `${salt}:${password}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let round = 0; round < 1000; round += 1) {
    for (let i = 0; i < input.length; i += 1) {
      const ch = input.charCodeAt(i) + round;
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 =
      Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
      Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 =
      Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
      Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  }
  const part = (value: number) =>
    (value >>> 0).toString(16).padStart(8, "0");
  return `${part(h2)}${part(h1)}${part(h1 ^ h2)}${part(
    Math.imul(h1, 31) ^ h2
  )}`;
}

export async function hashDemoPassword(
  password: string,
  salt: string
): Promise<{ passwordHash: string; hashVersion: DemoPasswordHashVersion }> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle?.digest) {
    try {
      const encoded = new TextEncoder().encode(`${salt}:${password}`);
      const digest = await subtle.digest("SHA-256", encoded);
      const passwordHash = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0")
      ).join("");
      return { passwordHash, hashVersion: "sha256" };
    } catch {
      /* fall through to the non-WebCrypto hash below */
    }
  }
  return {
    passwordHash: fallbackDemoPasswordHash(password, salt),
    hashVersion: "fallback",
  };
}

function hashesMatch(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyDemoPassword(
  password: string,
  account: Pick<StoredDemoAccount, "salt" | "passwordHash" | "hashVersion">
): Promise<boolean> {
  if (account.hashVersion === "fallback") {
    return hashesMatch(
      fallbackDemoPasswordHash(password, account.salt),
      account.passwordHash
    );
  }
  const { passwordHash, hashVersion } = await hashDemoPassword(
    password,
    account.salt
  );
  // If SHA-256 was used at registration but is unavailable now, the
  // fallback hash can never match — report a mismatch rather than
  // pretending the password was checked.
  return hashVersion === "sha256" && hashesMatch(passwordHash, account.passwordHash);
}

/* ------------------------------------------------------------------ */
/* Account record + demo session user                                  */
/* ------------------------------------------------------------------ */

export async function createDemoAccountRecord(
  input: DemoAccountInput | (LocalAdminInput & { role: "admin" }),
  options: { salt?: string; id?: string; createdAt?: string } = {}
): Promise<StoredDemoAccount> {
  const validationError =
    input.role === "admin"
      ? validateLocalAdminInput(input)
      : validateDemoAccountInput(input);
  if (validationError) {
    throw new DemoAccountError("validation", validationError);
  }
  const salt = options.salt ?? generateDemoSalt();
  const { passwordHash, hashVersion } = await hashDemoPassword(
    input.password,
    salt
  );
  const department =
    input.role === "admin"
      ? "Administration"
      : input.department?.trim() || null;
  return {
    id: options.id ?? `demo-account-${randomHex(8)}`,
    fullName: input.fullName.trim(),
    email: normalizeDemoEmail(input.email),
    role: input.role,
    department,
    departmentCode:
      input.role === "admin" ? null : input.departmentCode?.trim() || null,
    year:
      input.role === "student" ? ((input as DemoAccountInput).year ?? null) : null,
    semester:
      input.role === "student"
        ? ((input as DemoAccountInput).semester ?? null)
        : null,
    salt,
    passwordHash,
    hashVersion,
    approvalStatus: input.role === "staff" ? "pending" : "approved",
    createdAt: options.createdAt ?? new Date().toISOString(),
  };
}

/** The demo-session user shown in the workspace, honestly labelled. */
export function demoAccountToUser(account: StoredDemoAccount): DemoUser {
  const fullName = /\(demo\)\s*$/i.test(account.fullName)
    ? account.fullName
    : `${account.fullName} (Demo)`;
  return {
    id: account.id,
    fullName,
    email: account.email,
    role: account.role,
    department: account.department,
    year: account.year,
    semester: account.semester,
    registerNumber: null,
    employeeId: null,
    isActive: account.approvalStatus === "approved",
  };
}

/* ------------------------------------------------------------------ */
/* localStorage-backed register / sign-in                              */
/* ------------------------------------------------------------------ */

export interface DemoAccountStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function defaultStorage(): DemoAccountStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function isStoredDemoAccount(value: unknown): value is StoredDemoAccount {
  if (!value || typeof value !== "object") return false;
  const account = value as Partial<StoredDemoAccount>;
  return (
    typeof account.id === "string" &&
    typeof account.fullName === "string" &&
    typeof account.email === "string" &&
    (account.role === "student" ||
      account.role === "staff" ||
      account.role === "admin") &&
    typeof account.salt === "string" &&
    typeof account.passwordHash === "string" &&
    (account.hashVersion === "sha256" || account.hashVersion === "fallback")
  );
}

export function readDemoAccounts(
  storage: DemoAccountStorage | null = defaultStorage()
): StoredDemoAccount[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(DEMO_ACCOUNTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isStoredDemoAccount).map((account) => ({
      ...account,
      department: account.department ?? null,
      departmentCode: account.departmentCode ?? null,
      year: account.year ?? null,
      semester: account.semester ?? null,
      approvalStatus:
        account.approvalStatus === "pending" ||
        account.approvalStatus === "rejected"
          ? account.approvalStatus
          : "approved",
      createdAt: account.createdAt ?? "",
    }));
  } catch {
    /* corrupted demo accounts — treat as none in this browser */
    return [];
  }
}

function requireStorage(
  storage: DemoAccountStorage | null
): DemoAccountStorage {
  if (!storage) {
    throw new DemoAccountError(
      "storage_unavailable",
      "This browser is not allowing local storage, so registration cannot be saved here. You can still explore the demo below."
    );
  }
  return storage;
}

export interface LocalRegistrationResult {
  account: StoredDemoAccount;
  /** Set only when access is immediate (students). Staff must wait. */
  user: DemoUser | null;
  approvalStatus: DemoAccountApprovalStatus;
}

function writeDemoAccounts(
  store: DemoAccountStorage,
  accounts: StoredDemoAccount[]
): void {
  try {
    store.setItem(DEMO_ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts));
  } catch {
    throw new DemoAccountError(
      "storage_unavailable",
      "Your account could not be saved in this browser (storage may be full or blocked). Please try again, or explore the demo below."
    );
  }
}

/**
 * Registers a browser-local account. Students enter immediately;
 * staff are saved as "pending" and cannot sign in until an admin
 * approves them (Admin Demo -> Users -> Pending staff approvals).
 */
export async function registerLocalAccount(
  input: DemoAccountInput,
  storage: DemoAccountStorage | null = defaultStorage()
): Promise<LocalRegistrationResult> {
  const validationError = validateDemoAccountInput(input);
  if (validationError) {
    throw new DemoAccountError("validation", validationError);
  }
  const store = requireStorage(storage);
  const accounts = readDemoAccounts(store);
  const email = normalizeDemoEmail(input.email);
  if (accounts.some((account) => account.email === email)) {
    throw new DemoAccountError(
      "duplicate",
      "An account with this email already exists. Please sign in instead, or register with a different email."
    );
  }
  const account = await createDemoAccountRecord(input);
  writeDemoAccounts(store, [...accounts, account]);
  const user =
    account.approvalStatus === "approved"
      ? startDemoSessionForUser(demoAccountToUser(account))
      : null;
  return { account, user, approvalStatus: account.approvalStatus };
}

/** Back-compat wrapper: students only get a session immediately. */
export async function registerDemoAccount(
  input: DemoAccountInput,
  storage: DemoAccountStorage | null = defaultStorage()
): Promise<DemoUser> {
  const result = await registerLocalAccount(input, storage);
  if (!result.user) {
    throw new DemoAccountError(
      "pending_approval",
      "Registration submitted. Your staff account is waiting for admin approval — you can sign in once an admin accepts it."
    );
  }
  return result.user;
}

export function findLocalAccount(
  email: string,
  storage: DemoAccountStorage | null = defaultStorage()
): StoredDemoAccount | null {
  if (!storage) return null;
  const normalized = normalizeDemoEmail(email ?? "");
  return (
    readDemoAccounts(storage).find((account) => account.email === normalized) ??
    null
  );
}

/**
 * Signs in to a browser-local account. Pending staff and rejected
 * accounts are blocked with a clear message; approved users enter
 * the demo workspace under their own name. Never contacts a server.
 */
export async function signInDemoAccount(
  email: string,
  password: string,
  storage: DemoAccountStorage | null = defaultStorage()
): Promise<DemoUser> {
  const validationError = validateDemoSignInInput(email, password);
  if (validationError) {
    throw new DemoAccountError("validation", validationError);
  }
  const store = requireStorage(storage);
  const account = findLocalAccount(email, store);
  if (!account) {
    throw new DemoAccountError(
      "not_found",
      "No account with that email was found. Please check the email, or register below if you are new here."
    );
  }
  if (!(await verifyDemoPassword(password, account))) {
    throw new DemoAccountError(
      "wrong_password",
      "That password does not match this account. Please try again."
    );
  }
  if (account.approvalStatus === "pending") {
    throw new DemoAccountError(
      "pending_approval",
      "Waiting for admin approval. Your staff registration has been received — you can sign in once an admin accepts it."
    );
  }
  if (account.approvalStatus === "rejected") {
    throw new DemoAccountError(
      "rejected",
      "This staff registration was not approved by the admin, so access is not available. Please contact your institution admin."
    );
  }
  return startDemoSessionForUser(demoAccountToUser(account));
}

/* ------------------------------------------------------------------ */
/* First-time original admin (one per browser)                         */
/* ------------------------------------------------------------------ */

/** The one original admin account in this browser, if created. */
export function findLocalAdmin(
  storage: DemoAccountStorage | null = defaultStorage()
): StoredDemoAccount | null {
  if (!storage) return null;
  return (
    readDemoAccounts(storage).find((account) => account.role === "admin") ??
    null
  );
}

export function hasLocalAdmin(
  storage: DemoAccountStorage | null = defaultStorage()
): boolean {
  return findLocalAdmin(storage) !== null;
}

/**
 * Creates the ONE original admin account for this browser and signs
 * straight into the admin workspace (pending staff approvals for
 * staff registered in this same browser work from there). A second
 * admin creation is blocked — the existing admin signs in instead.
 *
 * Honest limit: until the real database is live this account lives
 * only in this browser's localStorage (salted hash, never plaintext);
 * after Neon DB is connected, the seeded server admin takes over.
 */
export async function registerLocalAdmin(
  input: LocalAdminInput,
  storage: DemoAccountStorage | null = defaultStorage()
): Promise<LocalRegistrationResult> {
  const validationError = validateLocalAdminInput(input);
  if (validationError) {
    throw new DemoAccountError("validation", validationError);
  }
  const store = requireStorage(storage);
  const accounts = readDemoAccounts(store);
  if (accounts.some((account) => account.role === "admin")) {
    throw new DemoAccountError(
      "admin_exists",
      "An admin account has already been created in this browser. Only one original admin is allowed — please sign in with that admin email instead."
    );
  }
  const email = normalizeDemoEmail(input.email);
  if (accounts.some((account) => account.email === email)) {
    throw new DemoAccountError(
      "duplicate",
      "An account with this email already exists. Please sign in instead, or create the admin account with a different email."
    );
  }
  const account = await createDemoAccountRecord({ ...input, role: "admin" });
  writeDemoAccounts(store, [...accounts, account]);
  const user = startDemoSessionForUser(demoAccountToUser(account));
  return { account, user, approvalStatus: account.approvalStatus };
}

/* ------------------------------------------------------------------ */
/* Admin approval of local staff registrations                         */
/* ------------------------------------------------------------------ */

export function listPendingStaffAccounts(
  storage: DemoAccountStorage | null = defaultStorage()
): StoredDemoAccount[] {
  return readDemoAccounts(storage).filter(
    (account) =>
      account.role === "staff" && account.approvalStatus === "pending"
  );
}

export function setLocalAccountApproval(
  accountId: string,
  decision: "approved" | "rejected",
  storage: DemoAccountStorage | null = defaultStorage()
): StoredDemoAccount {
  const store = requireStorage(storage);
  const accounts = readDemoAccounts(store);
  const index = accounts.findIndex((account) => account.id === accountId);
  if (index === -1) {
    throw new DemoAccountError(
      "not_found",
      "That registration could not be found in this browser."
    );
  }
  if (accounts[index].role !== "staff") {
    throw new DemoAccountError(
      "validation",
      "Only staff registrations can be approved or rejected."
    );
  }
  const updated = { ...accounts[index], approvalStatus: decision };
  accounts[index] = updated;
  writeDemoAccounts(store, accounts);
  return updated;
}
