"use client";

import { useCallback } from "react";
import CalendarView from "@/components/CalendarView";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import { getStudentCalendar } from "@/lib/canvasApi";
import { STUDENT_LINKS } from "@/lib/studentNav";

export default function StudentCalendarPage() {
  const load = useCallback(async () => {
    const { events } = await getStudentCalendar();
    return events;
  }, []);

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Calendar" links={STUDENT_LINKS}>
        <CalendarView
          eyebrow="Student"
          description="Assignment deadlines, online classes and quizzes for your subjects, in one place. Select an event to open it."
          load={load}
        />
      </DashboardLayout>
    </RequireRole>
  );
}
