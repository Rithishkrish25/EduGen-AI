"use client";

import { useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import InboxWorkspace from "@/components/InboxWorkspace";
import RequireRole from "@/components/RequireRole";
import { Notice, PageHeading } from "@/components/ClassAssignmentUI";
import { SubjectOption, toSubjectOptions } from "@/components/Phase2UI";
import { ApiError, listMySubjects } from "@/lib/api";
import { STAFF_LINKS } from "@/lib/staffNav";

export default function StaffInboxPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listMySubjects()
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
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Inbox" links={STAFF_LINKS}>
        <PageHeading
          eyebrow="Faculty Workspace"
          title="Inbox"
          description="Direct messages with students in your subjects. Unread conversations are highlighted — opening one marks it read."
        />
        {error && <Notice kind="error">{error}</Notice>}
        <InboxWorkspace role="staff" subjects={subjects} />
      </DashboardLayout>
    </RequireRole>
  );
}
