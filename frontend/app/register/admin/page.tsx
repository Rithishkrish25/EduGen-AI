"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState, useSyncExternalStore } from "react";
import AuthLayout from "@/components/AuthLayout";
import FormField from "@/components/FormField";
import {
  ApiError,
  getAdminSetupStatus,
  loginRequest,
  setupAdminRequest,
} from "@/lib/api";
import {
  DemoAccountError,
  hasLocalAdmin,
  registerLocalAdmin,
} from "@/lib/demoAccounts";
import { DEMO_MODE_ENABLED } from "@/lib/mode";
import { useSession } from "@/lib/session";

interface FormState {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
}

const INITIAL_STATE: FormState = {
  fullName: "",
  email: "",
  password: "",
  confirmPassword: "",
};

function subscribeToAdminSetup(onChange: () => void) {
  window.addEventListener("focus", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    window.removeEventListener("storage", onChange);
  };
}

const inputClass =
  "rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary";

export default function AdminRegisterPage() {
  const router = useRouter();
  const { refresh } = useSession();
  const [form, setForm] = useState<FormState>(INITIAL_STATE);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // Whether the one original admin already exists. Demo mode checks
  // this browser; real mode asks the backend
  // (GET /auth/setup-status). If that endpoint is unavailable the
  // form still shows — a 409 on submit means an admin exists.
  const storedAdminExists = useSyncExternalStore<boolean | null>(
    subscribeToAdminSetup,
    () => hasLocalAdmin(),
    () => null
  );
  const [serverAdminExists, setServerAdminExists] = useState<boolean | null>(
    null
  );
  const [checkingSetup, setCheckingSetup] = useState(!DEMO_MODE_ENABLED);
  useEffect(() => {
    if (DEMO_MODE_ENABLED) return;
    let active = true;
    getAdminSetupStatus()
      .then((status) => {
        if (active && status) setServerAdminExists(status.adminExists);
      })
      .finally(() => {
        if (active) setCheckingSetup(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const [adminJustFound, setAdminJustFound] = useState(false);
  const adminExists = adminJustFound
    ? true
    : DEMO_MODE_ENABLED
      ? storedAdminExists
      : serverAdminExists;

  function updateFormField<K extends keyof FormState>(
    field: K,
    value: FormState[K]
  ) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function validate(): string | null {
    if (!form.fullName.trim()) return "Full name is required";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      return "A valid email is required";
    }
    if (form.password.length < 8) {
      return "Password must be at least 8 characters";
    }
    if (form.password !== form.confirmPassword) {
      return "Passwords do not match";
    }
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
    try {
      if (DEMO_MODE_ENABLED) {
        await registerLocalAdmin({
          fullName: form.fullName.trim(),
          email: form.email.trim(),
          password: form.password,
        });
      } else {
        // Real mode: create the original admin on the server.
        await setupAdminRequest({
          fullName: form.fullName.trim(),
          email: form.email.trim(),
          password: form.password,
        });
        // Sign in in case setup did not set a session cookie.
        try {
          await loginRequest(form.email.trim(), form.password);
        } catch {
          /* session may already exist from setup; refresh decides */
        }
      }
      const user = await refresh();
      router.push(user ? "/admin/dashboard" : "/login");
    } catch (err) {
      if (
        (err instanceof DemoAccountError && err.code === "admin_exists") ||
        (err instanceof ApiError && err.status === 409)
      ) {
        setAdminJustFound(true);
      }
      setError(
        err instanceof ApiError || err instanceof DemoAccountError
          ? err.message
          : "Admin account could not be created. Please try again."
      );
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title="Admin Setup"
      subtitle="Create the original admin account for EduGen AI"
      wide
    >
      <div className="rounded-md border border-border bg-background p-7 shadow-[var(--shadow-raised)]">
        {(DEMO_MODE_ENABLED && adminExists === null) || checkingSetup ? (
          <p className="py-6 text-center text-sm text-muted">
            Checking admin setup…
          </p>
        ) : adminExists ? (
          <div className="rounded-md border border-warning/30 bg-warning/10 p-4 text-center text-sm leading-relaxed text-foreground">
            <p className="font-semibold">
              An admin account already exists.
            </p>
            <p className="mt-1">
              Only one original admin is allowed, so a second admin account
              cannot be created. Please sign in with the admin email and
              password instead.
            </p>
            <Link
              href="/login"
              className="mt-3 inline-block font-medium text-primary hover:underline"
            >
              Go to sign in
            </Link>
          </div>
        ) : (
          <>
            <p className="rounded-md border border-accent/30 bg-accent/10 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
              This creates the <strong>one original admin</strong> account
              on the server — you will sign in with this email and
              password, and approve staff registrations from the admin
              workspace.
            </p>

            <form
              onSubmit={handleSubmit}
              noValidate
              className="mt-5 flex flex-col gap-4"
            >
              <FormField label="Full Name" htmlFor="fullName">
                <input
                  id="fullName"
                  type="text"
                  autoComplete="name"
                  value={form.fullName}
                  onChange={(e) => updateFormField("fullName", e.target.value)}
                  className={inputClass}
                />
              </FormField>

              <FormField label="Email" htmlFor="email">
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={form.email}
                  onChange={(e) => updateFormField("email", e.target.value)}
                  className={inputClass}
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
                    className={inputClass}
                  />
                </FormField>

                <FormField label="Confirm Password" htmlFor="confirmPassword">
                  <input
                    id="confirmPassword"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={form.confirmPassword}
                    onChange={(e) =>
                      updateFormField("confirmPassword", e.target.value)
                    }
                    className={inputClass}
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

              {error && (
                <p
                  role="alert"
                  className="rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-sm text-danger"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="mt-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
              >
                {loading ? "Creating admin account..." : "Create admin account"}
              </button>
            </form>

            <p className="mt-6 text-center text-sm text-muted">
              Already have an account?{" "}
              <Link href="/login" className="font-medium text-primary">
                Login
              </Link>
            </p>
          </>
        )}
      </div>
    </AuthLayout>
  );
}
