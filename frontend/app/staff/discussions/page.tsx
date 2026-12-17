"use client";

import { useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import DiscussionBoard from "@/components/DiscussionBoard";
import RequireRole from "@/components/RequireRole";
import { Notice } from "@/components/ClassAssignmentUI";
import { SubjectOption, toSubjectOptions } from "@/components/Phase2UI";
import { ApiError, listMySubjects } from "@/lib/api";
import { STAFF_LINKS } from "@/lib/staffNav";

export default function StaffDiscussionsPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listMySubjects()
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
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Discussions" links={STAFF_LINKS}>
        {error && <Notice kind="error">{error}</Notice>}
        <DiscussionBoard role="staff" subjects={subjects} />
      </DashboardLayout>
    </RequireRole>
  );
}
