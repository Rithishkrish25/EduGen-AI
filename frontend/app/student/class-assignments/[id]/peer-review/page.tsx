"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Notification links use /student/class-assignments/:id/peer-review;
 * the student-facing page lives at /student/assignments/:id/peer-review.
 * Redirect so both work (same pattern as the assignment detail page).
 */
export default function StudentPeerReviewRedirectPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  useEffect(() => {
    router.replace(`/student/assignments/${params.id}/peer-review`);
  }, [params.id, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-page">
      <p className="text-sm text-muted">Opening peer reviews…</p>
    </div>
  );
}
