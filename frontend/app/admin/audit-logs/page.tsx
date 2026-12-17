"use client";

import { useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { ADMIN_LINKS } from "@/lib/adminNav";
import Pagination from "@/components/Pagination";
import RequireRole from "@/components/RequireRole";
import { formatDateTime } from "@/lib/format";
import { ApiError, AuditLogEntry, listAuditLogs } from "@/lib/api";

export default function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [actionFilter, setActionFilter] = useState("");
  const [entityTypeFilter, setEntityTypeFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const [debouncedAction, setDebouncedAction] = useState("");
  const [debouncedEntityType, setDebouncedEntityType] = useState("");

  // Debounce text filters so each keystroke is not an API request.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedAction(actionFilter.trim());
      setDebouncedEntityType(entityTypeFilter.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [actionFilter, entityTypeFilter]);

  const invalidRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const hasFilters = Boolean(actionFilter || entityTypeFilter || dateFrom || dateTo);

  function applyDateFilter(setter: (value: string) => void, value: string) {
    setLoading(true);
    setPage(1);
    setter(value);
  }

  function clearFilters() {
    setActionFilter("");
    setEntityTypeFilter("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
    setLoading(true);
  }

  useEffect(() => {
    let active = true;
    if (invalidRange) return;

    listAuditLogs({
      page,
      limit: 20,
      action: debouncedAction || undefined,
      entityType: debouncedEntityType || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
    })
      .then((result) => {
        if (!active) return;
        setError("");
        setLogs(result.items);
        setTotalPages(result.totalPages);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : "Failed to load audit logs");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [page, debouncedAction, debouncedEntityType, dateFrom, dateTo, invalidRange]);

  return (
    <RequireRole role="admin">
      <DashboardLayout role="Admin" title="Audit Logs" links={ADMIN_LINKS}>
        {error && <p role="alert" className="mb-4 text-sm text-danger">{error}</p>}
        {invalidRange && (
          <p role="alert" className="mb-4 text-sm text-danger">
            The “from” date is after the “to” date. Adjust the dates to see audit events.
          </p>
        )}

        <div className="mb-4 flex flex-wrap gap-2 rounded-lg border border-border bg-surface-muted p-3">
          <input
            type="search"
            aria-label="Filter by action"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            placeholder="Action (e.g. user_deactivated)"
            className="rounded-md border border-border px-3 py-1.5 text-sm outline-none focus:border-primary"
          />
          <input
            type="search"
            aria-label="Filter by entity type"
            value={entityTypeFilter}
            onChange={(e) => setEntityTypeFilter(e.target.value)}
            placeholder="Entity type (e.g. user)"
            className="rounded-md border border-border px-3 py-1.5 text-sm outline-none focus:border-primary"
          />
          <input
            type="date"
            aria-label="From date"
            max={dateTo || undefined}
            value={dateFrom}
            onChange={(e) => applyDateFilter(setDateFrom, e.target.value)}
            className="rounded-md border border-border px-3 py-1.5 text-sm outline-none focus:border-primary"
          />
          <input
            type="date"
            aria-label="To date"
            min={dateFrom || undefined}
            value={dateTo}
            onChange={(e) => applyDateFilter(setDateTo, e.target.value)}
            className="rounded-md border border-border px-3 py-1.5 text-sm outline-none focus:border-primary"
          />
          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground hover:bg-primary/5"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="overflow-x-auto rounded-lg border border-border bg-background">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted">
              <tr>
                <th scope="col" className="px-4 py-3">Time</th>
                <th scope="col" className="px-4 py-3">User</th>
                <th scope="col" className="px-4 py-3">Role</th>
                <th scope="col" className="px-4 py-3">Action</th>
                <th scope="col" className="px-4 py-3">Entity</th>
                <th scope="col" className="px-4 py-3">Summary</th>
              </tr>
            </thead>
            <tbody>
              {loading && !invalidRange ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-muted">
                    Loading audit logs...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-muted">
                    {hasFilters ? "No audit events match these filters. Try clearing them." : "No audit events found."}
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="border-b border-border last:border-0 align-top">
                    <td className="px-4 py-3 text-muted">
                      {formatDateTime(log.created_at)}
                    </td>
                    <td className="px-4 py-3 text-foreground">{log.actor_full_name ?? "System"}</td>
                    <td className="px-4 py-3 capitalize text-muted">{log.actor_role ?? "-"}</td>
                    <td className="px-4 py-3 text-muted">{log.action}</td>
                    <td className="px-4 py-3 text-muted">{log.entity_type}</td>
                    <td className="px-4 py-3 text-foreground">{log.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
      </DashboardLayout>
    </RequireRole>
  );
}
