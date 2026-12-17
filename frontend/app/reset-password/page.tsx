"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useState } from "react";
import AuthLayout from "@/components/AuthLayout";
import { ApiError } from "@/lib/api";
import { resetPassword } from "@/lib/passwordReset";

const inputClass =
  "w-full rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent/15";

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");

    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password.length > 128) {
      setError("Password must be at most 128 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match. Please re-enter them.");
      return;
    }

    setLoading(true);
    try {
      const result = await resetPassword(token, password);
      setNotice(result.message);
      setPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Your password could not be reset. Please request a new link and try again."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-background shadow-[var(--shadow-raised)]">
      <div className="h-1 bg-gradient-to-r from-primary via-accent to-primary" />
      <div className="p-7 sm:p-8">
        {notice ? (
          <div className="flex flex-col gap-4">
            <div
              role="status"
              className="rounded-xl border border-accent/35 bg-[#fbf7ec] px-4 py-3.5"
            >
              <p className="text-sm font-bold text-primary">
                Password updated
              </p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                {notice}
              </p>
            </div>
            <Link
              href="/login"
              className="rounded-lg bg-primary px-4 py-3 text-center text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover focus:outline-none focus:ring-4 focus:ring-primary/25"
            >
              Sign in with your new password
            </Link>
          </div>
        ) : !token ? (
          <div className="flex flex-col gap-4">
            <p
              role="alert"
              className="rounded-lg border border-danger/25 bg-danger/5 px-3.5 py-2.5 text-sm leading-relaxed text-danger"
            >
              This page needs the secure link from your reset email. The
              link may have been copied incompletely, or it has already
              been used.
            </p>
            <Link
              href="/forgot-password"
              className="rounded-lg bg-primary px-4 py-3 text-center text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover focus:outline-none focus:ring-4 focus:ring-primary/25"
            >
              Request a new reset link
            </Link>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            noValidate
            className="flex flex-col gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="password"
                className="text-sm font-semibold text-foreground"
              >
                New password
              </label>
              <div className="flex items-stretch gap-2">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="At least 8 characters"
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

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="confirmPassword"
                className="text-sm font-semibold text-foreground"
              >
                Confirm new password
              </label>
              <input
                id="confirmPassword"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Re-enter your new password"
                className={inputClass}
              />
              <p className="text-xs leading-relaxed text-muted">
                This link can be used only once. After resetting, sign in
                again with your new password.
              </p>
            </div>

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
              disabled={loading}
              className="mt-1 rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover focus:outline-none focus:ring-4 focus:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Resetting password…" : "Reset Password"}
            </button>
          </form>
        )}

        <div className="mt-6 flex flex-col items-center gap-1.5 border-t border-border pt-5 text-center text-sm text-muted">
          <span>
            Link expired?{" "}
            <Link
              href="/forgot-password"
              className="font-semibold text-primary hover:underline"
            >
              Request a new one
            </Link>
          </span>
          <span>
            <Link
              href="/login"
              className="font-semibold text-primary hover:underline"
            >
              Back to sign in
            </Link>
          </span>
        </div>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthLayout
      title="Reset Password"
      subtitle="Choose a new password for your EduGen AI account"
    >
      <Suspense
        fallback={
          <div className="rounded-2xl border border-border bg-background p-7 text-center text-sm text-muted shadow-[var(--shadow-raised)]">
            Loading secure reset form…
          </div>
        }
      >
        <ResetPasswordForm />
      </Suspense>
    </AuthLayout>
  );
}
