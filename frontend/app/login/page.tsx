"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState, useSyncExternalStore } from "react";
import AuthLayout from "@/components/AuthLayout";
import { ApiError, getAdminSetupStatus, loginRequest, UserRole } from "@/lib/api";
import { DEMO_MODE_ENABLED, isPendingApprovalMessage } from "@/lib/mode";
import { DemoRole, clearDemoSession, startDemoSession } from "@/lib/demo";
import {
  DemoAccountError,
  findLocalAccount,
  hasLocalAdmin,
  signInDemoAccount,
} from "@/lib/demoAccounts";
import { useSession } from "@/lib/session";

const ROLE_REDIRECTS: Record<UserRole, string> = {
  student: "/student/dashboard",
  staff: "/staff/dashboard",
  admin: "/admin/dashboard",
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
  "w-full min-w-0 rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent/15";

export default function LoginPage() {
  const router = useRouter();
  const { refresh } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState<DemoRole | null>(null);
  // Whether the one original admin already exists (setup link vs
  // sign-in hint). Demo mode checks this browser; real mode asks the
  // backend (GET /auth/setup-status, gracefully null if unavailable).
  const localAdminExists = useSyncExternalStore<boolean | null>(
    subscribeToAdminSetup,
    () => hasLocalAdmin(),
    () => null
  );
  const [serverAdminExists, setServerAdminExists] = useState<boolean | null>(
    null
  );
  useEffect(() => {
    if (DEMO_MODE_ENABLED) return;
    let active = true;
    getAdminSetupStatus().then((status) => {
      if (active && status) setServerAdminExists(status.adminExists);
    });
    return () => {
      active = false;
    };
  }, []);
  const adminExists = DEMO_MODE_ENABLED ? localAdminExists : serverAdminExists;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("Please enter both your email and password.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }

    setLoading(true);
    try {
      // Demo mode only: accounts registered in this browser sign in
      // locally. Real mode always uses the server account.
      if (DEMO_MODE_ENABLED && findLocalAccount(trimmedEmail)) {
        const user = await signInDemoAccount(trimmedEmail, password);
        await refresh();
        router.push(ROLE_REDIRECTS[user.role]);
        return;
      }

      clearDemoSession();
      const result = await loginRequest(trimmedEmail, password);
      await refresh();
      const mustChangePassword =
        (result as { mustChangePassword?: boolean }).mustChangePassword ??
        (result.user as { mustChangePassword?: boolean }).mustChangePassword;
      router.push(
        mustChangePassword
          ? "/change-password"
          : ROLE_REDIRECTS[result.user.role]
      );
    } catch (err) {
      if (
        (err instanceof DemoAccountError && err.code === "pending_approval") ||
        (err instanceof ApiError && isPendingApprovalMessage(err.message))
      ) {
        setNotice(err.message);
      } else {
        setError(
          err instanceof ApiError || err instanceof DemoAccountError
            ? err.message
            : "Sign-in could not be completed. Please try again."
        );
      }
    } finally {
      setLoading(false);
    }
  }

  async function enterDemo(role: DemoRole) {
    setError("");
    setNotice("");
    setDemoLoading(role);
    startDemoSession(role);
    await refresh();
    router.push(ROLE_REDIRECTS[role]);
  }

  return (
    <AuthLayout title="Welcome Back" subtitle="Sign in to EduGen AI">
      <div className="overflow-hidden rounded-2xl border border-border bg-background shadow-[var(--shadow-raised)]">
        <div className="h-1 bg-gradient-to-r from-primary via-accent to-primary" />
        <div className="p-6 sm:p-7">
          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="text-sm font-semibold text-foreground">
                Email
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                className={inputClass}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="password" className="text-sm font-semibold text-foreground">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="flex items-stretch gap-2">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                  className={`${inputClass} flex-1`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-pressed={showPassword}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="shrink-0 rounded-lg border border-border px-3 text-xs font-semibold text-muted transition hover:border-accent hover:text-foreground focus:outline-none focus:ring-4 focus:ring-accent/15"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {notice && (
              <p
                role="status"
                className="rounded-lg border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-sm leading-relaxed text-foreground"
              >
                <strong className="font-semibold">Waiting for admin approval.</strong>{" "}
                Your staff registration has been received — you can sign in
                once an admin accepts it.
              </p>
            )}
            {error && (
              <p
                role="alert"
                className="rounded-lg border border-danger/25 bg-danger/5 px-3.5 py-2.5 text-sm leading-relaxed text-danger"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading || demoLoading !== null}
              className="mt-1 rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover focus:outline-none focus:ring-4 focus:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Signing in…" : "Sign in"}
            </button>
          </form>

          <div className="mt-6 border-t border-border pt-5 text-center">
            <p className="text-sm text-muted">New here? Register</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Link
                href="/register/student"
                className="rounded-lg border border-border px-3 py-2.5 text-sm font-semibold text-primary transition hover:border-accent hover:bg-[#fbf7ec] focus:outline-none focus:ring-4 focus:ring-accent/15"
              >
                Register as Student
              </Link>
              <Link
                href="/register/staff"
                className="rounded-lg border border-border px-3 py-2.5 text-sm font-semibold text-primary transition hover:border-accent hover:bg-[#fbf7ec] focus:outline-none focus:ring-4 focus:ring-accent/15"
              >
                Register as Staff
              </Link>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-muted">
              Students can enter immediately. Staff accounts need admin
              approval before sign-in.
            </p>
          </div>

          {adminExists !== true && (
            <p className="mt-4 text-center text-xs text-muted">
              First-time setup?{" "}
              <Link
                href="/register/admin"
                className="font-semibold text-primary hover:underline"
              >
                Create admin account
              </Link>
            </p>
          )}
          {adminExists === true && (
            <p className="mt-4 text-center text-xs text-muted">
              Admin? Sign in above with your admin email and password.
            </p>
          )}

          {DEMO_MODE_ENABLED && (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-muted">
            <span>Just exploring?</span>
            {(
              [
                { role: "student", label: "Student demo" },
                { role: "staff", label: "Faculty demo" },
                { role: "admin", label: "Admin demo" },
              ] as const
            ).map((option, index) => (
              <span key={option.role} className="flex items-center gap-2">
                {index > 0 && <span aria-hidden="true">·</span>}
                <button
                  type="button"
                  disabled={loading || demoLoading !== null}
                  onClick={() => enterDemo(option.role)}
                  className="font-semibold text-primary hover:underline disabled:opacity-60"
                >
                  {demoLoading === option.role ? "Opening…" : option.label}
                </button>
              </span>
            ))}
          </div>
          )}
        </div>
      </div>
    </AuthLayout>
  );
}
