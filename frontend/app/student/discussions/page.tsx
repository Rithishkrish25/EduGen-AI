"use client";

import { useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import DiscussionBoard from "@/components/DiscussionBoard";
import RequireRole from "@/components/RequireRole";
import { Notice } from "@/components/ClassAssignmentUI";
import { SubjectOption, toSubjectOptions } from "@/components/Phase2UI";
import { ApiError, listStudentSubjects } from "@/lib/api";
import { STUDENT_LINKS } from "@/lib/studentNav";

export default function StudentDiscussionsPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listStudentSubjects()
      .then((data) => {
        if (active) setSubjects(toSubjectOptions(data.subjects));
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : "Unable to load your subjects.");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Discussions" links={STUDENT_LINKS}>
        {error && <Notice kind="error">{error}</Notice>}
        <DiscussionBoard role="student" subjects={subjects} />
      </DashboardLayout>
    </RequireRole>
  );
}
