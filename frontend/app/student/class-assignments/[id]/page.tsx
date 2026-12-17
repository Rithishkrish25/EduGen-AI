"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Notification links use /student/class-assignments/:id; the student-facing
 * page lives at /student/assignments/:id. Redirect so both work.
 */
export default function StudentClassAssignmentRedirectPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();

  useEffect(() => {
    router.replace(`/student/assignments/${params.id}`);
  }, [params.id, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-page">
      <p className="text-sm text-muted">Opening assignment…</p>
    </div>
  );
}
