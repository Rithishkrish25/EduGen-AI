"use client";

import { useEffect, useMemo, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  EmptyState,
  Notice,
  PageHeading,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from "@/components/ClassAssignmentUI";
import { SubjectOption, SubjectSelect, toSubjectOptions } from "@/components/Phase2UI";
import { ApiError, listMySubjects } from "@/lib/api";
import {
  AttendanceRosterEntry,
  AttendanceStatus,
  getStaffAttendance,
  saveStaffAttendance,
} from "@/lib/phase2Api";
import { STAFF_LINKS } from "@/lib/staffNav";

const STATUS_OPTIONS: Array<{ value: AttendanceStatus; label: string; active: string }> = [
  { value: "present", label: "Present", active: "bg-success text-white" },
  { value: "absent", label: "Absent", active: "bg-danger text-white" },
  { value: "late", label: "Late", active: "bg-warning text-white" },
];

function todayValue(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export default function StaffAttendancePage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [subjectId, setSubjectId] = useState("");
  const [date, setDate] = useState(todayValue);
  const [roster, setRoster] = useState<AttendanceRosterEntry[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    listMySubjects()
      .then((data) => {
        if (!active) return;
        const options = toSubjectOptions(data.subjects);
        setSubjects(options);
        if (options.length > 0) setSubjectId((current) => current || options[0].id);
        else setLoading(false);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : "Unable to load your subjects.");
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!subjectId || !date) return;
    let active = true;
    getStaffAttendance(subjectId, date)
      .then((data) => {
        if (!active) return;
        setRoster(data.roster);
        setDirty(false);
      })
      .catch((err) => {
        if (active) {
          setRoster([]);
          setError(err instanceof ApiError ? err.message : "Unable to load the class roster.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [subjectId, date]);

  const summary = useMemo(
    () => ({
      present: roster.filter((r) => r.status === "present").length,
      absent: roster.filter((r) => r.status === "absent").length,
      late: roster.filter((r) => r.status === "late").length,
      unmarked: roster.filter((r) => r.status === null).length,
      total: roster.length,
    }),
    [roster]
  );

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return roster;
    return roster.filter(
      (entry) =>
        entry.studentName.toLowerCase().includes(query) ||
        (entry.registerNumber ?? "").toLowerCase().includes(query)
    );
  }, [roster, search]);

  function setStatus(studentId: string, status: AttendanceStatus) {
    setRoster((current) =>
      current.map((entry) =>
        entry.studentId === studentId ? { ...entry, status } : entry
      )
    );
    setDirty(true);
    setNotice("");
  }

  function markAllPresent() {
    setRoster((current) => current.map((entry) => ({ ...entry, status: "present" as const })));
    setDirty(true);
    setNotice("");
  }

  async function handleSave() {
    if (!subjectId) return;
    if (summary.unmarked > 0) {
      setError(
        `${summary.unmarked} student${summary.unmarked === 1 ? " is" : "s are"} still unmarked. Please mark every student before saving.`
      );
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await saveStaffAttendance({
        subjectId,
        date,
        records: roster
          .filter((entry) => entry.status !== null)
          .map((entry) => ({ studentId: entry.studentId, status: entry.status as AttendanceStatus })),
      });
      setDirty(false);
      setNotice(
        `Attendance saved for ${summary.total} students — ${summary.present} present, ${summary.absent} absent, ${summary.late} late.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to save attendance. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const subject = subjects.find((s) => s.id === subjectId);

  return (
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Attendance" links={STAFF_LINKS}>
        <PageHeading
          eyebrow="Faculty Workspace"
          title="Attendance"
          description="Mark daily attendance for your class. Choose the subject and date, set each student's status, then save."
        />

        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}

        <div className="mb-5 grid grid-cols-1 gap-4 rounded-lg border border-border bg-background p-5 sm:grid-cols-3">
          <SubjectSelect
            id="attendance-subject"
            subjects={subjects}
            value={subjectId}
            onChange={(value) => {
              setLoading(true);
              setError("");
              setSubjectId(value);
            }}
          />
          <div>
            <label htmlFor="attendance-date" className={labelClass}>
              Date
            </label>
            <input
              id="attendance-date"
              type="date"
              value={date}
              max={todayValue()}
              onChange={(event) => {
                setLoading(true);
                setError("");
                setDate(event.target.value);
              }}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="attendance-search" className={labelClass}>
              Search students
            </label>
            <input
              id="attendance-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name or register number…"
              className={inputClass}
            />
          </div>
        </div>

        <div className="mb-5 flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-success/30 bg-success/10 px-3 py-1 text-sm font-semibold text-success">
            Present {summary.present}
          </span>
          <span className="rounded-full border border-danger/30 bg-danger/10 px-3 py-1 text-sm font-semibold text-danger">
            Absent {summary.absent}
          </span>
          <span className="rounded-full border border-warning/30 bg-warning/10 px-3 py-1 text-sm font-semibold text-warning">
            Late {summary.late}
          </span>
          <span className="rounded-full border border-border bg-surface-muted px-3 py-1 text-sm font-semibold text-muted">
            Unmarked {summary.unmarked} of {summary.total}
          </span>
          <div className="ml-auto flex flex-wrap gap-2">
            <button type="button" onClick={markAllPresent} disabled={roster.length === 0} className={secondaryBtnClass}>
              Mark all present
            </button>
            <button type="button" onClick={handleSave} disabled={saving || roster.length === 0} className={primaryBtnClass}>
              {saving ? "Saving…" : dirty ? "Save attendance" : "Save attendance"}
            </button>
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-muted">Loading class roster…</p>
        ) : subjects.length === 0 ? (
          <EmptyState
            title="No subjects assigned"
            description="Attendance can be marked once a subject is assigned to you by the administrator."
          />
        ) : roster.length === 0 ? (
          <EmptyState
            title="No students on this roster"
            description={`No students were found for ${subject ? `${subject.code} — ${subject.name}` : "this subject"} on the selected date.`}
          />
        ) : visible.length === 0 ? (
          <EmptyState title="No matching students" description="Try a different name or register number." />
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
            {visible.map((entry) => (
              <li key={entry.studentId} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-navy text-xs font-bold text-navy-foreground"
                >
                  {entry.studentName
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((part) => part.charAt(0).toUpperCase())
                    .join("") || "S"}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{entry.studentName}</p>
                  {entry.registerNumber && <p className="text-xs text-muted">{entry.registerNumber}</p>}
                </div>
                <div
                  role="group"
                  aria-label={`Attendance status for ${entry.studentName}`}
                  className="flex shrink-0 overflow-hidden rounded-md border border-border"
                >
                  {STATUS_OPTIONS.map((option) => {
                    const active = entry.status === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setStatus(entry.studentId, option.value)}
                        className={`min-h-11 px-3 py-2 text-sm font-medium transition-colors ${
                          active ? option.active : "bg-background text-muted hover:bg-surface-muted hover:text-foreground"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
