"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useRef, useState } from "react";
import AuthLayout from "@/components/AuthLayout";
import FormField from "@/components/FormField";
import {
  ApiError,
  getRegistrationOptions,
  loginRequest,
  registerStudentRequest,
  RegistrationOptionDepartment,
  RegistrationOptionSemester,
} from "@/lib/api";
import { clearDemoSession } from "@/lib/demo";
import {
  DemoAccountError,
  FALLBACK_REGISTRATION_DEPARTMENTS,
  FALLBACK_REGISTRATION_SEMESTERS,
  isFallbackDepartment,
  registerLocalAccount,
  shouldRegisterLocally,
} from "@/lib/demoAccounts";
import { DEMO_MODE_ENABLED } from "@/lib/mode";
import { useSession } from "@/lib/session";

interface FormState {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  departmentId: string;
  year: string;
  semester: string;
  registerNumber: string;
}

const INITIAL_STATE: FormState = {
  fullName: "",
  email: "",
  password: "",
  confirmPassword: "",
  departmentId: "",
  year: "",
  semester: "",
  registerNumber: "",
};

export default function StudentRegisterPage() {
  const router = useRouter();
  const { refresh } = useSession();
  const [form, setForm] = useState<FormState>(INITIAL_STATE);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const [departments, setDepartments] = useState<RegistrationOptionDepartment[]>([]);
  const [semesters, setSemesters] = useState<RegistrationOptionSemester[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState("");
  const [optionsReloadKey, setOptionsReloadKey] = useState(0);
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (redirectTimer.current) clearTimeout(redirectTimer.current);
  }, []);

  useEffect(() => {
    let active = true;

    getRegistrationOptions()
      .then((data) => {
        if (!active) return;
        setDepartments(data.departments);
        setSemesters(data.semesters);
      })
      .catch((err) => {
        if (!active) return;
        if (DEMO_MODE_ENABLED) {
          // Demo mode only: sample departments/semesters.
          setDepartments(FALLBACK_REGISTRATION_DEPARTMENTS);
          setSemesters(FALLBACK_REGISTRATION_SEMESTERS);
        } else {
          // Real mode: no demo fallback — show the friendly
          // server-waking-up message with a retry.
          setOptionsError(
            err instanceof ApiError
              ? err.message
              : "Could not load departments. Please try again."
          );
        }
      })
      .finally(() => {
        if (active) setOptionsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [optionsReloadKey]);

  function updateFormField<K extends keyof FormState>(field: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function validate(): string | null {
    if (!form.fullName.trim()) return "Full name is required";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      return "A valid email is required";
    }
    if (form.password.length < 8) return "Password must be at least 8 characters";
    if (form.password !== form.confirmPassword) return "Passwords do not match";
    if (!form.departmentId) return "Department is required";

    const year = Number(form.year);
    if (!Number.isInteger(year) || year < 1 || year > 10) return "Year must be between 1 and 10";

    const semester = Number(form.semester);
    if (!semesters.some((s) => s.semesterNumber === semester)) {
      return "A valid semester is required";
    }

    if (!form.registerNumber.trim()) return "Register number is required";

    return null;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    setError("");

    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);
    clearDemoSession();

    const department = departments.find((d) => d.id === form.departmentId);

    // Browser-local registration: students enter immediately under
    // their own name (demo workspace) when the live server cannot
    // take the registration.
    async function registerLocally() {
      await registerLocalAccount({
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        password: form.password,
        role: "student",
        department: department?.name ?? null,
        departmentCode: department?.code ?? null,
        year: Number(form.year),
        semester: Number(form.semester),
      });
      await refresh();
      router.push("/student/dashboard");
    }

    try {
      // Sample/fallback department options have non-UUID ids the
      // server would reject ("A valid department is required") even
      // though the user selected one — register locally instead.
      if (DEMO_MODE_ENABLED && isFallbackDepartment(department)) {
        await registerLocally();
        return;
      }
      await registerStudentRequest({
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        password: form.password,
        departmentId: form.departmentId,
        year: Number(form.year),
        semester: Number(form.semester),
        registerNumber: form.registerNumber.trim(),
      });
      // Students enter immediately — sign straight in.
      try {
        await loginRequest(form.email.trim(), form.password);
        await refresh();
        router.push("/student/dashboard");
        return;
      } catch {
        setSuccess(true);
        redirectTimer.current = setTimeout(() => router.push("/login"), 1200);
      }
    } catch (err) {
      // Server unavailable or rejected the department itself:
      // register in this browser so the student can still enter.
      if (
        DEMO_MODE_ENABLED &&
        shouldRegisterLocally({
          department,
          errorStatus: err instanceof ApiError ? err.status : null,
          errorMessage: err instanceof Error ? err.message : null,
        })
      ) {
        try {
          await registerLocally();
          return;
        } catch (localErr) {
          setError(
            localErr instanceof DemoAccountError
              ? localErr.message
              : "Registration failed. Please try again."
          );
        }
      } else {
        setError(err instanceof ApiError ? err.message : "Registration failed. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title="Student Registration"
      subtitle="Create your account — you can enter immediately"
      wide
    >
      <div className="rounded-md border border-border bg-background p-7 shadow-[var(--shadow-raised)]">
        {success ? (
          <p role="status" className="text-center text-sm text-success">
            Registration successful. Redirecting to sign in...
          </p>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            {optionsError && (
              <p role="alert" className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-foreground">
                {optionsError}{" "}
                <button
                  type="button"
                  onClick={() => {
                    setOptionsLoading(true);
                    setOptionsError("");
                    setOptionsReloadKey((key) => key + 1);
                  }}
                  className="font-semibold text-primary hover:underline"
                >
                  Retry
                </button>
              </p>
            )}
            <FormField label="Full Name" htmlFor="fullName">
              <input
                id="fullName"
                type="text"
                autoComplete="name"
                required
                value={form.fullName}
                onChange={(e) => updateFormField("fullName", e.target.value)}
                className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </FormField>

            <FormField label="Email" htmlFor="email">
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={form.email}
                onChange={(e) => updateFormField("email", e.target.value)}
                className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </FormField>

            <div className="grid grid-cols-2 gap-4">
              <FormField label="Password" htmlFor="password">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => updateFormField("password", e.target.value)}
                  className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </FormField>

              <FormField label="Confirm Password" htmlFor="confirmPassword">
                <input
                  id="confirmPassword"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={form.confirmPassword}
                  onChange={(e) => updateFormField("confirmPassword", e.target.value)}
                  className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </FormField>
            </div>

            <label className="flex items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={showPassword}
                onChange={(e) => setShowPassword(e.target.checked)}
              />
              Show password
            </label>

            <div className="grid grid-cols-2 gap-4">
              <FormField label="Department" htmlFor="departmentId">
                <select
                  id="departmentId"
                  value={form.departmentId}
                  disabled={optionsLoading}
                  onChange={(e) => updateFormField("departmentId", e.target.value)}
                  className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary disabled:opacity-60"
                >
                  <option value="">
                    {optionsLoading ? "Loading..." : "Select department"}
                  </option>
                  {departments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.name} ({department.code})
                    </option>
                  ))}
                </select>
              </FormField>

              <FormField label="Semester" htmlFor="semester">
                <select
                  id="semester"
                  value={form.semester}
                  disabled={optionsLoading}
                  onChange={(e) => updateFormField("semester", e.target.value)}
                  className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary disabled:opacity-60"
                >
                  <option value="">
                    {optionsLoading ? "Loading..." : "Select semester"}
                  </option>
                  {semesters.map((semester) => (
                    <option key={semester.id} value={semester.semesterNumber}>
                      Semester {semester.semesterNumber}
                    </option>
                  ))}
                </select>
              </FormField>
            </div>

            <FormField label="Year" htmlFor="year">
              <input
                id="year"
                type="number"
                inputMode="numeric"
                min={1}
                max={10}
                value={form.year}
                onChange={(e) => updateFormField("year", e.target.value)}
                className="w-full rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary sm:w-1/2"
              />
            </FormField>

            <FormField label="Register Number" htmlFor="registerNumber">
              <input
                id="registerNumber"
                type="text"
                value={form.registerNumber}
                onChange={(e) => updateFormField("registerNumber", e.target.value)}
                className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
              />
            </FormField>

            {error && (
              <p role="alert" className="rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-sm text-danger">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="mt-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
            >
              {loading ? "Creating account..." : "Register"}
            </button>
          </form>
        )}

        <p className="mt-6 text-center text-sm text-muted">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-primary">
            Sign in
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}
