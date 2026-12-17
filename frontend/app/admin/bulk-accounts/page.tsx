"use client";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import { ADMIN_LINKS } from "@/lib/adminNav";
import { isDemoActive } from "@/lib/demo";
import {
  BulkCreateResponse,
  BulkRole,
  SAMPLE_CSV,
  SAMPLE_STAFF_CSV,
  buildCredentialsCsv,
  createBulkAccounts,
  parseCsvAccounts,
  previewRowIssue,
} from "@/lib/bulkAccounts";

const STATUS_STYLES: Record<string, string> = {
  created: "bg-emerald-50 text-emerald-800 border-emerald-200",
  skipped: "bg-amber-50 text-amber-800 border-amber-200",
  invalid: "bg-red-50 text-red-800 border-red-200",
};

export default function AdminBulkAccountsPage() {
  const [role, setRole] = useState<BulkRole>("student");
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<BulkCreateResponse | null>(null);
  const demo = useSyncExternalStore(() => () => {}, isDemoActive, () => false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const previewRows = useMemo(
    () => (csvText.trim() ? parseCsvAccounts(csvText) : []),
    [csvText]
  );
  const previewIssues = useMemo(
    () => previewRows.map((row) => previewRowIssue(row, role)),
    [previewRows, role]
  );
  const readyCount = previewIssues.filter((issue) => issue === null).length;

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError("");
    setResult(null);
    setFileName(file.name);
    setCsvText(await file.text());
  }

  function loadSample() {
    setError("");
    setResult(null);
    setFileName("");
    setCsvText(role === "student" ? SAMPLE_CSV : SAMPLE_STAFF_CSV);
  }

  async function handleCreate() {
    setError("");
    setSubmitting(true);
    try {
      const response = await createBulkAccounts(previewRows, role);
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk creation failed");
    } finally {
      setSubmitting(false);
    }
  }

  function downloadCredentials() {
    if (!result) return;
    const blob = new Blob([buildCredentialsCsv(result.results)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = result.demo
      ? "edugen-demo-credentials.csv"
      : "edugen-temporary-credentials.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <RequireRole role="admin">
      <DashboardLayout role="Admin" title="Bulk Accounts" links={ADMIN_LINKS}>
        <div className="mx-auto w-full max-w-5xl">
          <p className="section-label">Academic Management</p>
          <h2 className="mt-2 font-serif text-2xl font-semibold text-primary sm:text-3xl">
            Create accounts in bulk
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Paste or upload a CSV of students or staff. Each new account gets
            a generated temporary password and must set its own password on
            first sign-in. Duplicates and invalid rows are reported per row —
            nothing is overwritten.
          </p>

          {demo && (
            <div className="mt-4 rounded-lg border border-accent/50 bg-[#fdf6e3] px-4 py-3 text-sm text-[#6b5410]">
              <strong>Demo Mode:</strong> accounts and temporary passwords are
              generated in your browser only, for preview. No real accounts
              are created and nothing is saved.
            </div>
          )}

          <section className="mt-6 rounded-lg border border-border bg-background p-4 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-sm font-medium text-foreground">
                Account type
                <select
                  value={role}
                  onChange={(e) => {
                    setRole(e.target.value as BulkRole);
                    setResult(null);
                  }}
                  className="rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
                >
                  <option value="student">Students</option>
                  <option value="staff">Staff</option>
                </select>
              </label>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-md border border-primary px-4 py-2 text-sm font-medium text-primary hover:bg-surface-muted"
              >
                Upload CSV file
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv,text/plain"
                className="hidden"
                onChange={(e) => void handleFile(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={loadSample}
                className="rounded-md border border-border px-4 py-2 text-sm font-medium text-muted hover:bg-surface-muted"
              >
                Load sample
              </button>
              {fileName && (
                <span className="pb-2 text-xs text-muted">{fileName}</span>
              )}
            </div>

            <p className="mt-4 text-xs leading-5 text-muted">
              {role === "student" ? (
                <>
                  Header row:{" "}
                  <code className="rounded bg-surface-muted px-1 py-0.5">
                    fullName,email,department,registerNumber,year,semester
                  </code>{" "}
                  — department can be the code (e.g. AIDS) or full name.
                </>
              ) : (
                <>
                  Header row:{" "}
                  <code className="rounded bg-surface-muted px-1 py-0.5">
                    fullName,email,department,employeeId
                  </code>{" "}
                  — department can be the code (e.g. AIDS) or full name.
                  Admin-created staff are active immediately.
                </>
              )}
            </p>

            <textarea
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setResult(null);
              }}
              rows={8}
              spellCheck={false}
              placeholder={
                role === "student" ? SAMPLE_CSV : SAMPLE_STAFF_CSV
              }
              className="mt-3 w-full rounded-md border border-border bg-surface-muted/40 px-3 py-2 font-mono text-xs leading-5 outline-none focus:border-primary sm:text-sm"
            />

            {previewRows.length > 0 && (
              <>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    Preview — {previewRows.length} row
                    {previewRows.length === 1 ? "" : "s"},{" "}
                    <span className="text-success">{readyCount} ready</span>
                    {previewRows.length - readyCount > 0 && (
                      <span className="text-danger">
                        {" "}
                        · {previewRows.length - readyCount} with issues
                      </span>
                    )}
                  </h3>
                  <button
                    type="button"
                    disabled={submitting || readyCount === 0}
                    onClick={() => void handleCreate()}
                    className="rounded-md bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {submitting
                      ? "Creating…"
                      : demo
                        ? "Generate demo accounts"
                        : `Create ${readyCount} account${readyCount === 1 ? "" : "s"}`}
                  </button>
                </div>

                <div className="mt-3 overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="border-b border-border bg-surface-muted text-xs uppercase tracking-wide text-muted">
                      <tr>
                        <th className="px-3 py-2">#</th>
                        <th className="px-3 py-2">Name</th>
                        <th className="px-3 py-2">Email</th>
                        <th className="px-3 py-2">Department</th>
                        <th className="px-3 py-2">
                          {role === "student" ? "Reg. No. · Year/Sem" : "Employee ID"}
                        </th>
                        <th className="px-3 py-2">Check</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewRows.map((row, index) => (
                        <tr
                          key={index}
                          className="border-b border-border/60 last:border-0"
                        >
                          <td className="px-3 py-2 text-muted">{index + 1}</td>
                          <td className="px-3 py-2 font-medium">
                            {row.fullName || "—"}
                          </td>
                          <td className="px-3 py-2">{row.email || "—"}</td>
                          <td className="px-3 py-2">
                            {row.department || row.departmentId || "—"}
                          </td>
                          <td className="px-3 py-2">
                            {role === "student"
                              ? `${row.registerNumber || "—"} · ${row.year || "—"}/${row.semester || "—"}`
                              : row.employeeId || "—"}
                          </td>
                          <td className="px-3 py-2">
                            {previewIssues[index] ? (
                              <span className="text-danger">
                                {previewIssues[index]}
                              </span>
                            ) : (
                              <span className="text-success">Ready</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {error && <p className="mt-4 text-sm text-danger">{error}</p>}
          </section>

          {result && (
            <section className="mt-6 rounded-lg border border-border bg-background p-4 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-serif text-xl font-semibold text-primary">
                    {result.demo ? "Demo result" : "Creation result"}
                  </h3>
                  <p className="mt-1 text-sm text-muted">
                    {result.summary.created} created ·{" "}
                    {result.summary.skipped} skipped (duplicate) ·{" "}
                    {result.summary.invalid} invalid — of{" "}
                    {result.summary.total} rows.
                  </p>
                </div>
                {result.summary.created > 0 && (
                  <button
                    type="button"
                    onClick={downloadCredentials}
                    className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover"
                  >
                    Download credentials CSV
                  </button>
                )}
              </div>

              {result.summary.created > 0 && (
                <div className="mt-4 rounded-lg border border-accent/50 bg-[#fdf6e3] px-4 py-3 text-sm text-[#6b5410]">
                  Temporary passwords are shown <strong>once</strong>, here
                  only. Download the credentials CSV now and share each
                  password privately with its owner — they cannot be viewed
                  again, and each user must change it on first sign-in.
                  {result.demo &&
                    " (Demo passwords — not usable for real sign-in.)"}
                </div>
              )}

              <div className="mt-4 overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-border bg-surface-muted text-xs uppercase tracking-wide text-muted">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Name / Email</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Temporary password / Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.results.map((row) => (
                      <tr
                        key={row.row}
                        className="border-b border-border/60 last:border-0"
                      >
                        <td className="px-3 py-2 text-muted">{row.row}</td>
                        <td className="px-3 py-2">
                          <span className="font-medium">
                            {row.fullName || "—"}
                          </span>
                          <span className="block text-xs text-muted">
                            {row.email || "—"}
                            {row.role ? ` · ${row.role}` : ""}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-block rounded-full border px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLES[row.status]}`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {row.temporaryPassword ? (
                            <code className="rounded bg-surface-muted px-2 py-1 font-mono text-xs">
                              {row.temporaryPassword}
                            </code>
                          ) : (
                            <span className="text-muted">{row.reason}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      </DashboardLayout>
    </RequireRole>
  );
}
