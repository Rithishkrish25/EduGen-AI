"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import AuthLayout from "@/components/AuthLayout";
import { ApiError } from "@/lib/api";
import { requestPasswordReset } from "@/lib/passwordReset";

const inputClass =
  "w-full rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent/15";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");

    if (!email.trim()) {
      setError("Please enter your account email address.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Please enter a valid email address.");
      return;
    }

    setLoading(true);
    try {
      // The server answers identically whether or not the account
      // exists, so this message is safe to show verbatim.
      const result = await requestPasswordReset(email.trim());
      setNotice(result.message);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "The reset request could not be completed. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout
      title="Forgot Password"
      subtitle="We will email you a secure link to set a new password"
    >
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
                  Check your inbox
                </p>
                <p className="mt-1 text-sm leading-relaxed text-muted">
                  {notice}
                </p>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  The link expires in 60 minutes and can be used only once.
                  If it does not arrive, check your spam folder or try again
                  with the email you registered with.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNotice("")}
                className="rounded-lg border border-border px-4 py-2.5 text-sm font-semibold text-foreground transition hover:border-accent focus:outline-none focus:ring-4 focus:ring-accent/15"
              >
                Use a different email
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              noValidate
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="email"
                  className="text-sm font-semibold text-foreground"
                >
                  Account email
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
                <p className="text-xs leading-relaxed text-muted">
                  Enter the email you registered with. For your security, we
                  will not confirm whether an account exists for it.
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
                {loading ? "Sending reset link…" : "Send Reset Link"}
              </button>
            </form>
          )}

          <div className="mt-6 border-t border-border pt-5 text-center text-sm text-muted">
            Remembered it?{" "}
            <Link
              href="/login"
              className="font-semibold text-primary hover:underline"
            >
              Back to sign in
            </Link>
          </div>
        </div>
      </div>
    </AuthLayout>
  );
}
