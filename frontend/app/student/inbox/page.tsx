"use client";

import { useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import InboxWorkspace from "@/components/InboxWorkspace";
import RequireRole from "@/components/RequireRole";
import { Notice, PageHeading } from "@/components/ClassAssignmentUI";
import { SubjectOption, toSubjectOptions } from "@/components/Phase2UI";
import { ApiError, listStudentSubjects } from "@/lib/api";
import { STUDENT_LINKS } from "@/lib/studentNav";

export default function StudentInboxPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listStudentSubjects()
      .then((result) => {
        if (active) setSubjects(toSubjectOptions(result.subjects));
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Unable to load your subjects."
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Inbox" links={STUDENT_LINKS}>
        <PageHeading
          eyebrow="Student Workspace"
          title="Inbox"
          description="Direct messages with your faculty. Unread conversations are highlighted — opening one marks it read."
        />
        {error && <Notice kind="error">{error}</Notice>}
        <InboxWorkspace role="student" subjects={subjects} />
      </DashboardLayout>
    </RequireRole>
  );
}
