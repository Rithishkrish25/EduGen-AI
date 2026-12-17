"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { ADMIN_LINKS } from "@/lib/adminNav";
import Pagination from "@/components/Pagination";
import RequireRole from "@/components/RequireRole";
import ConfirmDialog from "@/components/ConfirmDialog";
import StatusBadge from "@/components/StatusBadge";
import { formatDate } from "@/lib/format";
import {
  AdminUserProfile,
  ApiError,
  listAdminUsers,
  setAdminUserStatus,
  UserRole,
} from "@/lib/api";
import { DEMO_MODE_ENABLED } from "@/lib/mode";
import {
  StoredDemoAccount,
  listPendingStaffAccounts,
  setLocalAccountApproval,
  departmentDisplayLabel,
} from "@/lib/demoAccounts";

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUserProfile[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  // Debounced copies drive the API so typing does not fire a request
  // (and a full-table "Loading..." flash) on every keystroke.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [debouncedDepartment, setDebouncedDepartment] = useState("");
  const [pendingDeactivate, setPendingDeactivate] = useState<AdminUserProfile | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setDebouncedDepartment(departmentFilter.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, departmentFilter]);

  const [refreshKey, setRefreshKey] = useState(0);
  const [actionId, setActionId] = useState<string | null>(null);

  // Pending staff registrations. Demo mode: browser-local accounts.
  // Real mode: fetched from the server below (staff + inactive).
  // Snapshot is a JSON string so useSyncExternalStore is stable.
  const pendingSnapshot = useSyncExternalStore(
    () => () => {},
    () =>
      JSON.stringify(DEMO_MODE_ENABLED ? listPendingStaffAccounts() : []),
    () => "[]"
  );
  const [serverPendingStaff, setServerPendingStaff] = useState<
    AdminUserProfile[]
  >([]);
  useEffect(() => {
    if (DEMO_MODE_ENABLED) return;
    let active = true;
    listAdminUsers({ page: 1, limit: 50, role: "staff", isActive: false })
      .then((result) => {
        if (active) setServerPendingStaff(result.items);
      })
      .catch(() => {
        /* main list error already surfaces server problems */
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);
  const pendingStaff = useMemo<StoredDemoAccount[]>(
    () => JSON.parse(pendingSnapshot) as StoredDemoAccount[],
    [pendingSnapshot]
  );

  function handleLocalApproval(account: StoredDemoAccount, decision: "approved" | "rejected") {
    setError("");
    try {
      setLocalAccountApproval(account.id, decision);
      setMessage(
        decision === "approved"
          ? `${account.fullName} has been approved and can now sign in.`
          : `${account.fullName}'s staff registration has been rejected.`
      );
      setRefreshKey((key) => key + 1);
    } catch {
      setError("Could not update this registration. Please try again.");
    }
  }

  function applyFilter(setter: (value: string) => void, value: string) {
    setLoading(true);
    setPage(1);
    setter(value);
  }

  useEffect(() => {
    let active = true;

    listAdminUsers({
      page,
      limit: 15,
      search: debouncedSearch || undefined,
      role: (roleFilter as UserRole) || undefined,
      department: debouncedDepartment || undefined,
      isActive: statusFilter === "" ? undefined : statusFilter === "true",
    })
      .then((result) => {
        if (!active) return;
        setError("");
        setUsers(result.items);
        setTotalPages(result.totalPages);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : "Failed to load users");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [page, debouncedSearch, roleFilter, debouncedDepartment, statusFilter, refreshKey]);

  const hasFilters = Boolean(search || roleFilter || departmentFilter || statusFilter);

  function clearFilters() {
    setSearch("");
    setRoleFilter("");
    setDepartmentFilter("");
    setStatusFilter("");
    setPage(1);
    setLoading(true);
  }

  async function handleToggleStatus(user: AdminUserProfile) {
    setError("");
    setMessage("");
    setActionId(user.id);
    try {
      await setAdminUserStatus(user.id, !user.isActive);
      const verb = user.isActive ? "deactivated" : user.role === "staff" ? "approved" : "activated";
      setMessage(`${user.fullName} has been ${verb}`);
      setLoading(true);
      setRefreshKey((key) => key + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update user status");
    } finally {
      setActionId(null);
    }
  }

  return (
    <RequireRole role="admin">
      <DashboardLayout role="Admin" title="User Management" links={ADMIN_LINKS}>
        {message && <p role="status" className="mb-4 text-sm text-success">{message}</p>}
        {error && <p role="alert" className="mb-4 text-sm text-danger">{error}</p>}

        <section
          aria-label="Pending staff approvals"
          className="mb-4 rounded-lg border border-warning/30 bg-warning/5 p-4"
        >
          <h2 className="text-sm font-bold text-foreground">
            Pending staff approvals{" "}
            <span className="ml-1 rounded-full bg-warning/15 px-2 py-0.5 text-xs font-bold text-warning">
              {DEMO_MODE_ENABLED
                ? pendingStaff.length
                : serverPendingStaff.length}
            </span>
          </h2>
          {(DEMO_MODE_ENABLED ? pendingStaff.length : serverPendingStaff.length) === 0 ? (
            <p className="mt-1.5 text-sm text-muted">
              No staff registrations are waiting for approval.
            </p>
          ) : !DEMO_MODE_ENABLED ? (
            <ul className="mt-3 flex flex-col gap-2">
              {serverPendingStaff.map((account) => (
                <li
                  key={account.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background px-3.5 py-2.5"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-foreground">
                      {account.fullName}
                    </span>
                    <span className="block text-xs text-muted">
                      {account.email}
                      {account.department ? ` · ${account.department}` : ""} ·
                      Registered {formatDate(account.createdAt)}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={actionId === account.id}
                    onClick={() => handleToggleStatus(account)}
                    className="shrink-0 rounded-md bg-success px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 focus:outline-none focus:ring-4 focus:ring-success/25 disabled:opacity-60"
                  >
                    Approve
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="mt-3 flex flex-col gap-2">
              {pendingStaff.map((account) => (
                <li
                  key={account.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background px-3.5 py-2.5"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-foreground">
                      {account.fullName}
                    </span>
                    <span className="block text-xs text-muted">
                      {account.email}
                      {departmentDisplayLabel(account) ? ` · ${departmentDisplayLabel(account)}` : ""} ·
                      Registered {formatDate(account.createdAt)}
                    </span>
                  </span>
                  <span className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      onClick={() => handleLocalApproval(account, "approved")}
                      className="rounded-md bg-success px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 focus:outline-none focus:ring-4 focus:ring-success/25"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => handleLocalApproval(account, "rejected")}
                      className="rounded-md border border-danger/40 px-3 py-1.5 text-xs font-semibold text-danger transition hover:bg-danger/5 focus:outline-none focus:ring-4 focus:ring-danger/20"
                    >
                      Reject
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="mb-4 flex flex-wrap gap-2 rounded-lg border border-border bg-surface-muted p-3">
          <input
            type="search"
            aria-label="Search users by name, email, register number or employee ID"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, register no., employee ID"
            className="min-w-[260px] rounded-md border border-border px-3 py-1.5 text-sm outline-none focus:border-primary"
          />
          <select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => applyFilter(setRoleFilter, e.target.value)}
            className="rounded-md border border-border px-3 py-1.5 text-sm outline-none focus:border-primary"
          >
            <option value="">All roles</option>
            <option value="admin">Admin</option>
            <option value="staff">Staff</option>
            <option value="student">Student</option>
          </select>
          <input
            type="search"
            aria-label="Filter by department"
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            placeholder="Department"
            className="rounded-md border border-border px-3 py-1.5 text-sm outline-none focus:border-primary"
          />
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => applyFilter(setStatusFilter, e.target.value)}
            className="rounded-md border border-border px-3 py-1.5 text-sm outline-none focus:border-primary"
          >
            <option value="">Active + Inactive</option>
            <option value="true">Active only</option>
            <option value="false">Inactive only</option>
          </select>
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
                <th scope="col" className="px-4 py-3">Name</th>
                <th scope="col" className="px-4 py-3">Email</th>
                <th scope="col" className="px-4 py-3">Role</th>
                <th scope="col" className="px-4 py-3">Department</th>
                <th scope="col" className="px-4 py-3">Created</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-muted">
                    Loading users...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-muted">
                    {hasFilters ? "No users match these filters. Try clearing them." : "No users found."}
                  </td>
                </tr>
              ) : (
                users.map((user) => {
                  const busy = actionId === user.id;
                  return (
                    <tr key={user.id} className="border-b border-border last:border-0">
                      <td className="px-4 py-3 text-foreground">{user.fullName}</td>
                      <td className="px-4 py-3 text-muted">{user.email}</td>
                      <td className="px-4 py-3 text-muted capitalize">{user.role}</td>
                      <td className="px-4 py-3 text-muted">{user.department ?? "-"}</td>
                      <td className="px-4 py-3 text-muted">
                        {formatDate(user.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        {user.role === "staff" && !user.isActive ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/20 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
                            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-warning" />
                            Pending Approval
                          </span>
                        ) : (
                          <StatusBadge isActive={user.isActive} />
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-2 text-xs">
                          <Link
                            href={`/admin/users/${user.id}`}
                            aria-label={`View ${user.fullName}`}
                            className="text-primary hover:underline"
                          >
                            View
                          </Link>
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`${user.isActive ? "Deactivate" : user.role === "staff" ? "Approve" : "Activate"} ${user.fullName}`}
                            onClick={() =>
                              user.isActive
                                ? setPendingDeactivate(user)
                                : handleToggleStatus(user)
                            }
                            className={`hover:underline disabled:opacity-50 ${
                              user.isActive ? "text-danger" : "text-success"
                            }`}
                          >
                            {user.isActive
                              ? "Deactivate"
                              : user.role === "staff"
                                ? "Approve"
                                : "Activate"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />

        <ConfirmDialog
          open={pendingDeactivate !== null}
          title="Deactivate this user?"
          message={
            pendingDeactivate
              ? `${pendingDeactivate.fullName} (${pendingDeactivate.email}) will no longer be able to sign in. You can reactivate the account later.`
              : ""
          }
          confirmLabel="Deactivate"
          variant="danger"
          loading={actionId !== null}
          onCancel={() => setPendingDeactivate(null)}
          onConfirm={async () => {
            if (!pendingDeactivate) return;
            await handleToggleStatus(pendingDeactivate);
            setPendingDeactivate(null);
          }}
        />
      </DashboardLayout>
    </RequireRole>
  );
}
