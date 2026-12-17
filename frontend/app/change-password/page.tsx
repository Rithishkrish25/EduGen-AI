"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { isDemoActive } from "@/lib/demo";
import { changePassword } from "@/lib/bulkAccounts";

/**
 * Set a new password — for first sign-in with an admin-issued temporary
 * password (must_change_password) and for any signed-in user changing
 * their own password. Calls POST /auth/change-password via lib/bulkAccounts.
 */
export default function ChangePasswordPage() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const demo = useSyncExternalStore(() => () => {}, isDemoActive, () => false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setSuccess("");

    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New password and confirmation do not match.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("New password must be different from the current password.");
      return;
    }

    setSubmitting(true);
    try {
      const outcome = await changePassword(currentPassword, newPassword);
      setSuccess(outcome.message);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change password.");
    } finally {
      setSubmitting(false);
    }
  }

  const inputClass =
    "w-full rounded-md border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary";

  return (
    <main className="flex min-h-screen items-center justify-center bg-page px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-border bg-background p-6 shadow-[var(--shadow-raised)] sm:p-8">
        <p className="section-label">EduGen AI</p>
        <h1 className="mt-2 font-serif text-2xl font-semibold text-primary">
          Set a new password
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted">
          If you signed in with a temporary password from your institution,
          enter it below and choose your own password. You will use the new
          password from now on.
        </p>

        {demo && (
          <div className="mt-4 rounded-lg border border-accent/50 bg-[#fdf6e3] px-4 py-3 text-sm text-[#6b5410]">
            <strong>Demo Mode:</strong> this form is simulated — no real
            password is changed or stored.
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
          <label className="flex flex-col gap-1 text-sm font-medium text-foreground">
            Current / temporary password
            <input
              id="currentPassword"
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-foreground">
            New password
            <input
              id="newPassword"
              type="password"
              autoComplete="new-password"
              aria-describedby="newPasswordHint"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputClass}
            />
            <span id="newPasswordHint" className="text-xs font-normal text-muted">
              At least 8 characters.
            </span>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-foreground">
            Confirm new password
            <input
              id="confirmPassword"
              type="password"
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className={inputClass}
            />
          </label>

          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          {success && (
            <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              {success}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? "Updating…" : "Change password"}
          </button>
        </form>

        <p className="mt-5 text-center text-sm text-muted">
          <Link href="/login" className="font-medium text-primary hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
