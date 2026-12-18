"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import {
  CardField,
  CardFields,
  MobileCard,
  MobileCardActions,
  MobileCardEmpty,
  MobileCardHeader,
  MobileCardList,
} from "@/components/MobileCards";
import FormField from "@/components/FormField";
import { STAFF_LINKS } from "@/lib/staffNav";
import RequireRole from "@/components/RequireRole";
import {
  ApiError,
  getRegistrationOptions,
  listMySubjects,
  RegistrationOptionDepartment,
  RegistrationOptionSemester,
  requestMySubject,
  Subject,
} from "@/lib/api";

const inputClass =
  "rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary";

function statusBadge(subject: Subject) {
  if (subject.assignment_request_status === "pending_approval") {
    return (
      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
        Pending admin approval
      </span>
    );
  }
  if (subject.assignment_request_status === "rejected") {
    return (
      <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">
        Not approved
      </span>
    );
  }
  if (subject.approval_status === "pending_approval") {
    return (
      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
        Pending admin approval
      </span>
    );
  }
  if (subject.approval_status === "rejected") {
    return (
      <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">
        Not approved
      </span>
    );
  }
  return (
    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">
      Active
    </span>
  );
}

function isUsable(subject: Subject) {
  return (
    subject.approval_status !== "pending_approval" &&
    subject.approval_status !== "rejected" &&
    subject.assignment_request_status !== "pending_approval" &&
    subject.assignment_request_status !== "rejected"
  );
}

function subjectAction(subject: Subject, mobile = false) {
  if (isUsable(subject)) {
    return (
      <Link
        href={`/staff/subjects/${subject.id}`}
        className={
          mobile
            ? "inline-flex min-h-11 items-center rounded-md bg-primary px-5 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            : "text-primary hover:underline"
        }
      >
        Manage
      </Link>
    );
  }
  return (
    <span className="text-xs text-muted">
      {subject.approval_status === "pending_approval" ||
      subject.assignment_request_status === "pending_approval"
        ? "Waiting for admin approval"
        : "Not approved"}
    </span>
  );
}

export default function StaffSubjectsPage() {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [departments, setDepartments] = useState<RegistrationOptionDepartment[]>([]);
  const [semesters, setSemesters] = useState<RegistrationOptionSemester[]>([]);
  const [form, setForm] = useState({
    subjectCode: "",
    subjectName: "",
    departmentId: "",
    semesterId: "",
    credits: "3",
  });
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(() => {
    listMySubjects()
      .then((data) => setSubjects(data.subjects))
      .catch((err) =>
        setError(err instanceof ApiError ? err.message : "Failed to load subjects")
      )
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    getRegistrationOptions()
      .then((data) => {
        setDepartments(data.departments);
        setSemesters(data.semesters);
      })
      .catch(() => undefined);
  }, [load]);

  const selectedSemester = semesters.find((s) => s.id === form.semesterId);
  const year = selectedSemester
    ? Math.ceil(selectedSemester.semesterNumber / 2)
    : null;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    setMessage("");
    if (!form.subjectCode.trim() || !form.subjectName.trim()) {
      setFormError("Subject code and subject name are required.");
      return;
    }
    if (!form.departmentId || !form.semesterId) {
      setFormError("Please select department and semester.");
      return;
    }
    const credits = Number(form.credits);
    if (!Number.isFinite(credits) || credits <= 0 || credits > 10) {
      setFormError("Credits must be a positive number up to 10.");
      return;
    }
    setSubmitting(true);
    try {
      const result = await requestMySubject({
        subjectCode: form.subjectCode.trim().toUpperCase(),
        subjectName: form.subjectName.trim(),
        departmentId: form.departmentId,
        semesterId: form.semesterId,
        credits,
      });
      setMessage(result.message);
      setForm({
        subjectCode: "",
        subjectName: "",
        departmentId: "",
        semesterId: "",
        credits: "3",
      });
      setShowForm(false);
      load();
    } catch (err) {
      setFormError(
        err instanceof ApiError ? err.message : "Failed to add subject. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="My Subjects" links={STAFF_LINKS}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">
            Your assigned subjects. Add your own subject with its code and name — it
            goes to the admin for approval, and you can start using it once the
            admin accepts it.
          </p>
          <button
            type="button"
            onClick={() => setShowForm((value) => !value)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:opacity-90"
          >
            {showForm ? "Cancel" : "+ Add Subject"}
          </button>
        </div>

        {message && (
          <p className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {message}
          </p>
        )}
        {error && <p className="mb-4 text-sm text-danger">{error}</p>}

        {showForm && (
          <form
            onSubmit={handleSubmit}
            className="mb-6 rounded-lg border border-border bg-background p-5"
          >
            <h2 className="mb-1 text-base font-semibold text-foreground">
              Add your subject
            </h2>
            <p className="mb-4 text-sm text-muted">
              Enter the subject code and name to start. The request goes to the
              admin — after approval the subject becomes active for you. If the
              code already exists, we will request assignment to that subject
              instead of creating a duplicate.
            </p>
            {formError && <p className="mb-3 text-sm text-danger">{formError}</p>}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <FormField label="Subject Code" htmlFor="subjectCode">
                <input
                  id="subjectCode"
                  value={form.subjectCode}
                  onChange={(e) =>
                    setForm({ ...form, subjectCode: e.target.value.toUpperCase() })
                  }
                  placeholder="e.g. AD3501"
                  className={inputClass}
                  required
                />
              </FormField>
              <FormField label="Subject Name" htmlFor="subjectName">
                <input
                  id="subjectName"
                  value={form.subjectName}
                  onChange={(e) => setForm({ ...form, subjectName: e.target.value })}
                  placeholder="e.g. Deep Learning"
                  className={inputClass}
                  required
                />
              </FormField>
              <FormField label="Department" htmlFor="departmentId">
                <select
                  id="departmentId"
                  value={form.departmentId}
                  onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
                  className={inputClass}
                  required
                >
                  <option value="">Select department</option>
                  {departments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.code} — {department.name}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Semester" htmlFor="semesterId">
                <select
                  id="semesterId"
                  value={form.semesterId}
                  onChange={(e) => setForm({ ...form, semesterId: e.target.value })}
                  className={inputClass}
                  required
                >
                  <option value="">Select semester</option>
                  {semesters.map((semester) => (
                    <option key={semester.id} value={semester.id}>
                      {semester.name} (Semester {semester.semesterNumber})
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Year" htmlFor="year">
                <input
                  id="year"
                  value={year ? `Year ${year}` : "Select semester first"}
                  readOnly
                  className={`${inputClass} bg-muted/10 text-muted`}
                />
              </FormField>
              <FormField label="Credits" htmlFor="credits">
                <input
                  id="credits"
                  type="number"
                  min="0.5"
                  max="10"
                  step="0.5"
                  value={form.credits}
                  onChange={(e) => setForm({ ...form, credits: e.target.value })}
                  className={inputClass}
                  required
                />
              </FormField>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="mt-5 rounded-md bg-primary px-5 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-60"
            >
              {submitting ? "Sending to admin..." : "Add Subject — Send for Approval"}
            </button>
          </form>
        )}

        <div className="hidden overflow-x-auto rounded-lg border border-border bg-background md:block">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Department</th>
                <th className="px-4 py-3">Semester</th>
                <th className="px-4 py-3">Credits</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-muted">
                    Loading subjects...
                  </td>
                </tr>
              ) : subjects.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-muted">
                    No subjects yet. Click “+ Add Subject”, enter your subject code
                    and name, and it will go to the admin for approval.
                  </td>
                </tr>
              ) : (
                subjects.map((subject) => (
                  <tr key={subject.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-3 text-foreground">{subject.subject_code}</td>
                    <td className="px-4 py-3 text-foreground">
                      {subject.subject_name}
                      {(subject.rejection_reason ||
                        subject.assignment_request_reason) && (
                        <span className="block text-xs text-danger">
                          Reason:{" "}
                          {subject.rejection_reason ??
                            subject.assignment_request_reason}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted">{subject.department_name}</td>
                    <td className="px-4 py-3 text-muted">{subject.semester_name}</td>
                    <td className="px-4 py-3 text-muted">{subject.credits}</td>
                    <td className="px-4 py-3">{statusBadge(subject)}</td>
                    <td className="px-4 py-3">{subjectAction(subject)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile: stacked subject cards (no side-scroll) */}
        <MobileCardList>
          {loading ? (
            <MobileCardEmpty>Loading subjects...</MobileCardEmpty>
          ) : subjects.length === 0 ? (
            <MobileCardEmpty>
              No subjects yet. Click “+ Add Subject”, enter your subject code
              and name, and it will go to the admin for approval.
            </MobileCardEmpty>
          ) : (
            subjects.map((subject) => (
              <MobileCard key={subject.id}>
                <MobileCardHeader
                  title={subject.subject_name}
                  badge={statusBadge(subject)}
                />
                <p className="mt-1 inline-block rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent-hover">
                  {subject.subject_code}
                </p>
                {(subject.rejection_reason ||
                  subject.assignment_request_reason) && (
                  <p className="mt-2 text-xs break-words text-danger">
                    Reason:{" "}
                    {subject.rejection_reason ??
                      subject.assignment_request_reason}
                  </p>
                )}
                <CardFields>
                  <CardField label="Department">{subject.department_name}</CardField>
                  <CardField label="Semester">{subject.semester_name}</CardField>
                  <CardField label="Credits">{subject.credits}</CardField>
                </CardFields>
                <MobileCardActions>{subjectAction(subject, true)}</MobileCardActions>
              </MobileCard>
            ))
          )}
        </MobileCardList>
      </DashboardLayout>
    </RequireRole>
  );
}
