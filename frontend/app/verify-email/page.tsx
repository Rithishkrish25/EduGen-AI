"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import AuthLayout from "@/components/AuthLayout";
import { verifyEmail } from "@/lib/passwordReset";

function VerifyEmailInner() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"idle" | "working" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function handleVerify() {
    setState("working");
    try {
      const result = await verifyEmail(token);
      setMessage(result.message);
      setState("done");
    } catch (err) {
      setMessage(
        err instanceof Error
          ? err.message
          : "This verification link is invalid or has expired."
      );
      setState("error");
    }
  }

  return (
    <AuthLayout title="Verify Email" subtitle="Confirm your EduGen AI account email">
      <div className="overflow-hidden rounded-2xl border border-border bg-background shadow-[var(--shadow-raised)]">
        <div className="h-1 bg-gradient-to-r from-primary via-accent to-primary" />
        <div className="flex flex-col gap-4 p-7 sm:p-8">
          {!token ? (
            <p role="alert" className="text-sm text-danger">
              This verification link is missing its token. Please use the link
              from your email, or sign in and request a new one.
            </p>
          ) : state === "done" ? (
            <p role="status" className="text-sm text-foreground">
              {message || "Your email has been verified."}
            </p>
          ) : (
            <>
              <p className="text-sm text-muted">
                Tap below to confirm this email address for your account.
              </p>
              {state === "error" && (
                <p role="alert" className="text-sm text-danger">
                  {message}
                </p>
              )}
              <button
                type="button"
                onClick={handleVerify}
                disabled={state === "working"}
                className="rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
              >
                {state === "working" ? "Verifying..." : "Verify my email"}
              </button>
            </>
          )}
          <Link href="/login" className="text-center text-sm font-medium text-primary hover:underline">
            Back to sign in
          </Link>
        </div>
      </div>
    </AuthLayout>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense>
      <VerifyEmailInner />
    </Suspense>
  );
}
