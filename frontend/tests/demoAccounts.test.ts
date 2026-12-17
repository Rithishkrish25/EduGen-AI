import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_ACCOUNTS_STORAGE_KEY, DemoAccountError, FALLBACK_REGISTRATION_DEPARTMENTS, createDemoAccountRecord, departmentDisplayLabel, demoAccountToUser, fallbackDemoPasswordHash, findLocalAdmin, hasLocalAdmin, hashDemoPassword, isFallbackDepartment, isUuid, listPendingStaffAccounts, normalizeDemoEmail, readDemoAccounts, registerDemoAccount, registerLocalAccount, registerLocalAdmin, setLocalAccountApproval, shouldRegisterLocally, signInDemoAccount, validateDemoAccountInput, validateDemoSignInInput, validateLocalAdminInput, verifyDemoPassword } from "../lib/demoAccounts.ts";

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    dump: () => map.get(DEMO_ACCOUNTS_STORAGE_KEY) ?? "",
  };
}

const studentInput = {
  fullName: "  Test Student  ",
  email: "  Test@Example.com ",
  password: "demo-pass-1",
  role: "student" as const,
  department: "Computer Science and Engineering",
  year: 2,
  semester: 3,
};

test("validation: friendly messages for bad input, null for good input", () => {
  assert.equal(validateDemoAccountInput(studentInput), null);
  assert.match(
    validateDemoAccountInput({ ...studentInput, fullName: " " }) ?? "",
    /full name/i
  );
  assert.match(
    validateDemoAccountInput({ ...studentInput, email: "not-an-email" }) ?? "",
    /valid email/i
  );
  assert.match(
    validateDemoAccountInput({
      ...studentInput,
      email: "student@demo.edugen.ai",
    }) ?? "",
    /reserved for the demo/i
  );
  assert.match(
    validateDemoAccountInput({ ...studentInput, password: "123" }) ?? "",
    /at least 6/i
  );
  assert.match(
    validateDemoAccountInput({
      ...studentInput,
      // Admin is intentionally not a self-service demo role.
      role: "admin" as never,
    }) ?? "",
    /Student and Staff/i
  );
  // Any department the form offered is recorded as-is (name + code).
  assert.equal(
    validateDemoAccountInput({
      ...studentInput,
      department: "Information Technology",
      departmentCode: "IT",
    }),
    null
  );
  assert.match(
    validateDemoAccountInput({ ...studentInput, year: 11 }) ?? "",
    /Year/i
  );
  assert.match(
    validateDemoAccountInput({ ...studentInput, semester: 0 }) ?? "",
    /Semester/i
  );
  // Year/semester are optional, and ignored for faculty.
  assert.equal(
    validateDemoAccountInput({ ...studentInput, year: null, semester: null }),
    null
  );
  assert.equal(
    validateDemoAccountInput({
      ...studentInput,
      role: "staff",
      year: 9,
      semester: 9,
    }),
    null
  );

  assert.equal(validateDemoSignInInput("a@b.com", "x"), null);
  assert.match(validateDemoSignInInput("nope", "x") ?? "", /email/i);
  assert.match(validateDemoSignInInput("a@b.com", "") ?? "", /password/i);
  assert.equal(normalizeDemoEmail("  A@B.COM "), "a@b.com");
});

test("hashing: salted SHA-256, never plaintext, verifies correctly", async () => {
  const first = await hashDemoPassword("demo-pass-1", "salt-one");
  const second = await hashDemoPassword("demo-pass-1", "salt-two");
  assert.equal(first.hashVersion, "sha256");
  assert.match(first.passwordHash, /^[0-9a-f]{64}$/);
  assert.notEqual(first.passwordHash, second.passwordHash);
  assert.ok(!first.passwordHash.includes("demo-pass-1"));

  const account = {
    salt: "salt-one",
    passwordHash: first.passwordHash,
    hashVersion: first.hashVersion,
  };
  assert.equal(await verifyDemoPassword("demo-pass-1", account), true);
  assert.equal(await verifyDemoPassword("wrong-pass", account), false);
});

test("hashing fallback: deterministic, salt-sensitive, verifies", async () => {
  const hash = fallbackDemoPasswordHash("demo-pass-1", "salt-one");
  assert.equal(hash, fallbackDemoPasswordHash("demo-pass-1", "salt-one"));
  assert.notEqual(hash, fallbackDemoPasswordHash("demo-pass-1", "salt-two"));
  assert.notEqual(hash, fallbackDemoPasswordHash("other-pass", "salt-one"));
  assert.ok(!hash.includes("demo-pass-1"));

  const account = { salt: "salt-one", passwordHash: hash, hashVersion: "fallback" as const };
  assert.equal(await verifyDemoPassword("demo-pass-1", account), true);
  assert.equal(await verifyDemoPassword("wrong-pass", account), false);
});

test("record + session user: trimmed, labelled (Demo), no fake IDs", async () => {
  const record = await createDemoAccountRecord(studentInput, {
    salt: "fixed-salt",
    id: "demo-account-test",
    createdAt: "2026-12-17T00:00:00.000Z",
  });
  assert.equal(record.fullName, "Test Student");
  assert.equal(record.email, "test@example.com");
  assert.equal(record.year, 2);
  assert.equal(record.semester, 3);
  assert.ok(!JSON.stringify(record).includes("demo-pass-1"));

  const user = demoAccountToUser(record);
  assert.equal(user.fullName, "Test Student (Demo)");
  assert.equal(user.role, "student");
  assert.equal(user.department, "Computer Science and Engineering");
  assert.equal(user.registerNumber, null);
  assert.equal(user.employeeId, null);
  assert.equal(user.isActive, true);

  const faculty = await createDemoAccountRecord({
    ...studentInput,
    role: "staff",
    year: 2,
    semester: 3,
  });
  assert.equal(faculty.year, null);
  assert.equal(faculty.semester, null);
  assert.equal(demoAccountToUser(faculty).role, "staff");
});

test("register then sign in with the same credentials (fake storage)", async () => {
  const storage = fakeStorage();
  const created = await registerDemoAccount(studentInput, storage);
  assert.equal(created.fullName, "Test Student (Demo)");

  // Stored record holds a hash + salt, never the plaintext password.
  assert.ok(!storage.dump().includes("demo-pass-1"));
  const stored = readDemoAccounts(storage);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].email, "test@example.com");
  assert.ok(stored[0].salt.length > 0);
  assert.ok(stored[0].passwordHash.length > 0);

  // Sign-in is case/space-insensitive on email, exact on password.
  const signedIn = await signInDemoAccount(
    " TEST@example.com ",
    "demo-pass-1",
    storage
  );
  assert.equal(signedIn.id, created.id);
  assert.equal(signedIn.fullName, "Test Student (Demo)");
});

test("duplicate, not-found and wrong-password errors are friendly + coded", async () => {
  const storage = fakeStorage();
  await registerDemoAccount(studentInput, storage);

  await assert.rejects(
    registerDemoAccount(
      { ...studentInput, email: "test@EXAMPLE.com" },
      storage
    ),
    (err: unknown) =>
      err instanceof DemoAccountError &&
      err.code === "duplicate" &&
      /already exists/i.test(err.message)
  );

  await assert.rejects(
    signInDemoAccount("nobody@example.com", "demo-pass-1", storage),
    (err: unknown) =>
      err instanceof DemoAccountError &&
      err.code === "not_found" &&
      /No account with that email/i.test(err.message)
  );

  await assert.rejects(
    signInDemoAccount("test@example.com", "wrong-pass", storage),
    (err: unknown) =>
      err instanceof DemoAccountError &&
      err.code === "wrong_password" &&
      /does not match/i.test(err.message)
  );

  // A different email can still register in the same browser.
  const other = await registerLocalAccount(
    { ...studentInput, email: "other@example.com", role: "staff" },
    storage
  );
  assert.equal(other.account.role, "staff");
  assert.equal(readDemoAccounts(storage).length, 2);
});

test("storage edge cases: corrupted data reads as empty, missing storage errors", async () => {
  const corrupted = {
    getItem: () => "{not json",
    setItem: () => {},
  };
  assert.deepEqual(readDemoAccounts(corrupted), []);
  assert.deepEqual(readDemoAccounts(null), []);

  await assert.rejects(
    registerDemoAccount(studentInput, null),
    (err: unknown) =>
      err instanceof DemoAccountError && err.code === "storage_unavailable"
  );
  await assert.rejects(
    signInDemoAccount("test@example.com", "demo-pass-1", null),
    (err: unknown) =>
      err instanceof DemoAccountError && err.code === "storage_unavailable"
  );
});

test("student registers and enters immediately", async () => {
  const storage = fakeStorage();
  const result = await registerLocalAccount(studentInput, storage);
  assert.equal(result.approvalStatus, "approved");
  assert.ok(result.user);
  assert.equal(result.user?.role, "student");
  const signedIn = await signInDemoAccount("test@example.com", "demo-pass-1", storage);
  assert.equal(signedIn.role, "student");
});

test("staff registration waits for admin approval, then sign-in works", async () => {
  const storage = fakeStorage();
  const result = await registerLocalAccount(
    { ...studentInput, email: "staff@example.com", role: "staff" },
    storage
  );
  assert.equal(result.approvalStatus, "pending");
  assert.equal(result.user, null);

  await assert.rejects(
    signInDemoAccount("staff@example.com", "demo-pass-1", storage),
    (err: unknown) =>
      err instanceof DemoAccountError &&
      err.code === "pending_approval" &&
      /Waiting for admin approval/i.test(err.message)
  );

  const pending = listPendingStaffAccounts(storage);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].email, "staff@example.com");

  setLocalAccountApproval(pending[0].id, "approved", storage);
  assert.equal(listPendingStaffAccounts(storage).length, 0);
  const signedIn = await signInDemoAccount("staff@example.com", "demo-pass-1", storage);
  assert.equal(signedIn.role, "staff");
});

test("rejected staff registration cannot sign in", async () => {
  const storage = fakeStorage();
  const result = await registerLocalAccount(
    { ...studentInput, email: "rejected@example.com", role: "staff" },
    storage
  );
  setLocalAccountApproval(result.account.id, "rejected", storage);
  await assert.rejects(
    signInDemoAccount("rejected@example.com", "demo-pass-1", storage),
    (err: unknown) =>
      err instanceof DemoAccountError &&
      err.code === "rejected" &&
      /not approved/i.test(err.message)
  );
});

test("regression: fallback department selection registers locally, no department error", async () => {
  // Live bug: backend down -> registration-options served sample
  // departments (demo-dept-* ids) -> server 400 "A valid department
  // is required" even though a department was selected, and the
  // local fallback only triggered on 5xx/network.
  assert.ok(FALLBACK_REGISTRATION_DEPARTMENTS.length >= 3);
  for (const department of FALLBACK_REGISTRATION_DEPARTMENTS) {
    assert.equal(isUuid(department.id), false);
    assert.equal(isFallbackDepartment(department), true);
    assert.equal(shouldRegisterLocally({ department }), true);
  }
  const cse = FALLBACK_REGISTRATION_DEPARTMENTS.find((d) => d.code === "CSE");
  assert.ok(cse);

  // Student with fallback CSE department: instant entry.
  const studentStorage = fakeStorage();
  const student = await registerLocalAccount(
    {
      fullName: "Fallback Student",
      email: "fallback.student@example.com",
      password: "demo-pass-1",
      role: "student",
      department: cse.name,
      departmentCode: cse.code,
      year: 3,
      semester: 5,
    },
    studentStorage
  );
  assert.equal(student.approvalStatus, "approved");
  assert.ok(student.user);
  assert.equal(student.account.department, "Computer Science and Engineering");
  assert.equal(student.account.departmentCode, "CSE");
  assert.equal(
    departmentDisplayLabel(student.account),
    "Computer Science and Engineering (CSE)"
  );

  // Staff with fallback AIDS department: pending, admin sees dept+code.
  const staffStorage = fakeStorage();
  const aids = FALLBACK_REGISTRATION_DEPARTMENTS.find((d) => d.code === "AIDS");
  assert.ok(aids);
  const staff = await registerLocalAccount(
    {
      fullName: "Fallback Staff",
      email: "fallback.staff@example.com",
      password: "demo-pass-1",
      role: "staff",
      department: aids.name,
      departmentCode: aids.code,
    },
    staffStorage
  );
  assert.equal(staff.approvalStatus, "pending");
  const pending = listPendingStaffAccounts(staffStorage);
  assert.equal(pending.length, 1);
  assert.equal(
    departmentDisplayLabel(pending[0]),
    "Artificial Intelligence and Data Science (AIDS)"
  );
});

test("shouldRegisterLocally: department rejection + server down fall back, real errors surface", () => {
  const realDepartment = {
    id: "123e4567-e89b-12d3-a456-426614174000",
    name: "Information Technology",
    code: "IT",
  };
  assert.equal(isUuid(realDepartment.id), true);
  assert.equal(isFallbackDepartment(realDepartment), false);
  // Server rejected the department itself (400) -> local fallback.
  assert.equal(
    shouldRegisterLocally({
      department: realDepartment,
      errorStatus: 400,
      errorMessage: "A valid department is required",
    }),
    true
  );
  assert.equal(
    shouldRegisterLocally({
      department: realDepartment,
      errorStatus: 400,
      errorMessage: "Selected department was not found",
    }),
    true
  );
  // Server unreachable / down -> local fallback.
  assert.equal(
    shouldRegisterLocally({ department: realDepartment, errorStatus: 0 }),
    true
  );
  assert.equal(
    shouldRegisterLocally({ department: realDepartment, errorStatus: 503 }),
    true
  );
  // Genuine input errors still surface to the user.
  assert.equal(
    shouldRegisterLocally({
      department: realDepartment,
      errorStatus: 409,
      errorMessage: "An account with this email already exists",
    }),
    false
  );
  assert.equal(
    shouldRegisterLocally({
      department: realDepartment,
      errorStatus: 400,
      errorMessage: "Password must be at least 8 characters",
    }),
    false
  );
  assert.equal(isFallbackDepartment(null), false);
  assert.equal(isFallbackDepartment(undefined), false);
});

test("original admin: create once, second blocked, sign-in works, wrong password blocked", async () => {
  const storage = fakeStorage();
  assert.equal(hasLocalAdmin(storage), false);
  assert.equal(findLocalAdmin(storage), null);

  const adminInput = {
    fullName: "Original Admin",
    email: "Admin@Example.com",
    password: "admin-pass-1",
  };
  assert.equal(validateLocalAdminInput(adminInput), null);
  assert.match(
    validateLocalAdminInput({ ...adminInput, password: "short" }) ?? "",
    /at least 8/i
  );
  assert.match(
    validateLocalAdminInput({
      ...adminInput,
      email: "admin@demo.edugen.ai",
    }) ?? "",
    /reserved for the demo/i
  );

  const created = await registerLocalAdmin(adminInput, storage);
  assert.equal(created.approvalStatus, "approved");
  assert.equal(created.account.role, "admin");
  assert.equal(created.account.email, "admin@example.com");
  assert.ok(created.user);
  assert.equal(created.user?.role, "admin");
  assert.equal(hasLocalAdmin(storage), true);
  assert.equal(findLocalAdmin(storage)?.email, "admin@example.com");
  // Salted hash only — never the plaintext password.
  assert.ok(!storage.dump().includes("admin-pass-1"));

  // Only one original admin per browser: a second creation (even
  // with a different email) is blocked with a clear message.
  await assert.rejects(
    registerLocalAdmin(
      {
        fullName: "Second Admin",
        email: "second.admin@example.com",
        password: "admin-pass-2",
      },
      storage
    ),
    (err: unknown) =>
      err instanceof DemoAccountError &&
      err.code === "admin_exists" &&
      /Only one original admin/i.test(err.message)
  );
  assert.equal(readDemoAccounts(storage).length, 1);

  // Admin signs in with email + password and lands as admin.
  const signedIn = await signInDemoAccount(
    " admin@example.com ",
    "admin-pass-1",
    storage
  );
  assert.equal(signedIn.role, "admin");
  assert.equal(signedIn.id, created.account.id);

  await assert.rejects(
    signInDemoAccount("admin@example.com", "wrong-pass", storage),
    (err: unknown) =>
      err instanceof DemoAccountError &&
      err.code === "wrong_password" &&
      /does not match/i.test(err.message)
  );

  // Staff registered in the same browser still wait for approval,
  // and approving them (admin Users flow) lets them sign in.
  const staff = await registerLocalAccount(
    { ...studentInput, email: "pending.staff@example.com", role: "staff" },
    storage
  );
  assert.equal(staff.approvalStatus, "pending");
  const pending = listPendingStaffAccounts(storage);
  assert.equal(pending.length, 1);
  setLocalAccountApproval(pending[0].id, "approved", storage);
  const staffSignedIn = await signInDemoAccount(
    "pending.staff@example.com",
    "demo-pass-1",
    storage
  );
  assert.equal(staffSignedIn.role, "staff");

  // The admin account itself can never be approval-rejected away.
  assert.throws(
    () => setLocalAccountApproval(created.account.id, "rejected", storage),
    (err: unknown) =>
      err instanceof DemoAccountError && err.code === "validation"
  );
});
