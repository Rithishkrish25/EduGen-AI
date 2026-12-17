"use client";

import { useCallback } from "react";
import CalendarView from "@/components/CalendarView";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import { getStaffCalendar } from "@/lib/canvasApi";
import { STAFF_LINKS } from "@/lib/staffNav";

export default function StaffCalendarPage() {
  const load = useCallback(async () => {
    const { events } = await getStaffCalendar();
    return events;
  }, []);

  return (
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Calendar" links={STAFF_LINKS}>
        <CalendarView
          eyebrow="Faculty"
          description="Assignment deadlines, online classes and quizzes across your subjects, in one place. Select an event to open it."
          load={load}
        />
      </DashboardLayout>
    </RequireRole>
  );
}
