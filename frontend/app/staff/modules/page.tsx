"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import ConfirmDialog from "@/components/ConfirmDialog";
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
import {
  ModuleItemIcon,
  ProgressBar,
  itemTypeLabel,
} from "@/components/CanvasExtraUI";
import {
  SubjectOption,
  SubjectSelect,
  toSubjectOptions,
} from "@/components/Phase2UI";
import { ApiError, listMySubjects } from "@/lib/api";
import {
  ModuleStatus,
  StaffModules,
  addModuleItem,
  createModule,
  deleteModule,
  deleteModuleItem,
  listStaffModules,
  moduleItemHref,
  reorderModuleItems,
  reorderModules,
  updateModule,
  updateModuleItem,
} from "@/lib/canvasExtraApi";
import { formatDate } from "@/lib/format";
import { STAFF_LINKS } from "@/lib/staffNav";

type StaffModule = StaffModules["modules"][number];

export default function StaffModulesPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [subjectId, setSubjectId] = useState("");
  const [data, setData] = useState<StaffModules | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<ModuleStatus>("draft");

  const [addSelection, setAddSelection] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<StaffModule | null>(null);

  useEffect(() => {
    let active = true;
    listMySubjects()
      .then((result) => {
        if (!active) return;
        const options = toSubjectOptions(result.subjects);
        setSubjects(options);
        if (options.length > 0) {
          setSubjectId((current) => current || options[0].id);
        } else {
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Unable to load your subjects."
          );
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(async (id: string) => {
    setData(await listStaffModules(id));
  }, []);

  useEffect(() => {
    if (!subjectId) return;
    let active = true;
    listStaffModules(subjectId)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((err) => {
        if (active) {
          setData(null);
          setError(
            err instanceof ApiError ? err.message : "Unable to load modules."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [subjectId]);

  async function run(busyKey: string, action: () => Promise<void>, done: string) {
    setBusyId(busyKey);
    setError("");
    setNotice("");
    try {
      await action();
      await load(subjectId);
      setNotice(done);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setBusyId("");
    }
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError("Please enter a module title.");
      return;
    }
    await run(
      "create",
      async () => {
        await createModule({
          subjectId,
          title: title.trim(),
          description: description.trim() || null,
          status,
        });
        setTitle("");
        setDescription("");
        setStatus("draft");
        setShowForm(false);
      },
      status === "published"
        ? "Module created and published to students."
        : "Draft module created — publish it when ready."
    );
  }

  function moveModule(module: StaffModule, direction: -1 | 1) {
    if (!data) return;
    const ids = data.modules.map((m) => m.id);
    const index = ids.indexOf(module.id);
    const swap = index + direction;
    if (swap < 0 || swap >= ids.length) return;
    [ids[index], ids[swap]] = [ids[swap], ids[index]];
    void run(
      `move-${module.id}`,
      async () => {
        setData(await reorderModules(subjectId, ids));
      },
      "Module order updated."
    );
  }

  function moveItem(module: StaffModule, itemId: string, direction: -1 | 1) {
    const ids = module.items.map((item) => item.id);
    const index = ids.indexOf(itemId);
    const swap = index + direction;
    if (swap < 0 || swap >= ids.length) return;
    [ids[index], ids[swap]] = [ids[swap], ids[index]];
    void run(
      `move-item-${itemId}`,
      async () => {
        await reorderModuleItems(module.id, ids);
      },
      "Item order updated."
    );
  }

  function handleAddItem(module: StaffModule) {
    const selection = addSelection[module.id] ?? "";
    const [itemType, targetId] = selection.split(":");
    if (!itemType || !targetId) {
      setError("Choose a resource, assignment or quiz to add.");
      return;
    }
    void run(
      `add-${module.id}`,
      async () => {
        await addModuleItem(module.id, {
          itemType: itemType as "resource" | "assignment" | "quiz",
          targetId,
          title: null,
          isRequired: true,
        });
        setAddSelection((current) => ({ ...current, [module.id]: "" }));
      },
      "Item added to the module."
    );
  }

  return (
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Course Modules" links={STAFF_LINKS}>
        <PageHeading
          eyebrow="Faculty Workspace"
          title="Course Modules"
          description="Organise resources, assignments and quizzes into ordered modules. Students see published modules and their completion is tracked automatically."
          action={
            <button
              type="button"
              className={primaryBtnClass}
              onClick={() => setShowForm((current) => !current)}
            >
              {showForm ? "Close" : "New module"}
            </button>
          }
        />

        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}

        <div className="mb-5 max-w-md rounded-lg border border-border bg-background p-5">
          <SubjectSelect
            id="modules-subject"
            subjects={subjects}
            value={subjectId}
            onChange={(value) => {
              setLoading(true);
              setError("");
              setNotice("");
              setSubjectId(value);
            }}
          />
        </div>

        {showForm && (
          <form
            onSubmit={handleCreate}
            className="mb-5 rounded-lg border border-border bg-background p-5"
          >
            <h3 className="text-base font-semibold text-foreground">
              New module
            </h3>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="module-title" className={labelClass}>
                  Title
                </label>
                <input
                  id="module-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={255}
                  placeholder="e.g. Module 1 — Foundations"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="module-status" className={labelClass}>
                  Visibility
                </label>
                <select
                  id="module-status"
                  value={status}
                  onChange={(event) =>
                    setStatus(event.target.value as ModuleStatus)
                  }
                  className={inputClass}
                >
                  <option value="draft">Draft — only faculty</option>
                  <option value="published">Published — students</option>
                </select>
              </div>
            </div>
            <div className="mt-4">
              <label htmlFor="module-description" className={labelClass}>
                Description (optional)
              </label>
              <textarea
                id="module-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={5000}
                rows={2}
                placeholder="What students will cover in this module…"
                className={inputClass}
              />
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="submit"
                disabled={busyId === "create"}
                className={primaryBtnClass}
              >
                {busyId === "create" ? "Creating…" : "Create module"}
              </button>
              <button
                type="button"
                className={secondaryBtnClass}
                onClick={() => setShowForm(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <p className="text-sm text-muted">Loading modules…</p>
        ) : subjects.length === 0 ? (
          <EmptyState
            title="No subjects assigned"
            description="Modules appear once a subject is assigned to you by the administrator."
          />
        ) : !data || data.modules.length === 0 ? (
          <EmptyState
            title="No modules yet"
            description="Create your first module, then add resources, assignments and quizzes in teaching order."
          />
        ) : (
          <div className="space-y-5">
            {data.modules.map((module, moduleIndex) => {
              const inModule = new Set(module.items.map((item) => item.targetId));
              const addable = data.availableItems.filter(
                (item) => !inModule.has(item.targetId)
              );
              return (
                <section
                  key={module.id}
                  className="overflow-hidden rounded-lg border border-border bg-background"
                >
                  <header className="border-b border-border bg-surface-muted/50 px-5 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2">
                          <span
                            className="text-xs font-bold uppercase tracking-wide text-accent-hover"
                            style={{ fontFamily: "var(--font-serif)" }}
                          >
                            Module {moduleIndex + 1}
                          </span>
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${
                              module.status === "published"
                                ? "border-success/30 bg-success/10 text-success"
                                : "border-warning/30 bg-warning/10 text-warning"
                            }`}
                          >
                            {module.status}
                          </span>
                        </p>
                        <h3 className="mt-1 text-base font-semibold text-foreground">
                          {module.title}
                        </h3>
                        {module.description && (
                          <p className="mt-0.5 max-w-2xl text-sm text-muted">
                            {module.description}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={moduleIndex === 0 || busyId !== ""}
                          onClick={() => moveModule(module, -1)}
                          aria-label={`Move ${module.title} up`}
                          className="rounded-md border border-border px-2.5 py-1.5 text-sm text-foreground hover:bg-primary/5 disabled:opacity-40"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          disabled={
                            moduleIndex === data.modules.length - 1 ||
                            busyId !== ""
                          }
                          onClick={() => moveModule(module, 1)}
                          aria-label={`Move ${module.title} down`}
                          className="rounded-md border border-border px-2.5 py-1.5 text-sm text-foreground hover:bg-primary/5 disabled:opacity-40"
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          disabled={busyId !== ""}
                          onClick={() =>
                            void run(
                              `status-${module.id}`,
                              async () => {
                                await updateModule(module.id, {
                                  status:
                                    module.status === "published"
                                      ? "draft"
                                      : "published",
                                });
                              },
                              module.status === "published"
                                ? "Module unpublished — students no longer see it."
                                : "Module published to students."
                            )
                          }
                          className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:bg-primary/5 disabled:opacity-50"
                        >
                          {module.status === "published"
                            ? "Unpublish"
                            : "Publish"}
                        </button>
                        <button
                          type="button"
                          disabled={busyId !== ""}
                          onClick={() => setConfirmDelete(module)}
                          className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-danger hover:bg-danger/5 disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <div className="w-48">
                        <ProgressBar
                          percentage={module.averageCompletionPercentage}
                          label={`${module.title} average completion ${module.averageCompletionPercentage} percent`}
                        />
                      </div>
                      <p className="text-xs text-muted">
                        <span className="font-semibold text-foreground">
                          {Math.round(module.averageCompletionPercentage)}%
                        </span>{" "}
                        average completion · {module.fullyCompletedStudents} of{" "}
                        {module.eligibleStudents} students finished all
                        required items
                      </p>
                    </div>
                  </header>

                  {module.items.length === 0 ? (
                    <p className="px-5 py-4 text-sm text-muted">
                      No items yet — add a resource, assignment or quiz below.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {module.items.map((item, itemIndex) => (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center gap-3 px-5 py-3.5"
                        >
                          <ModuleItemIcon itemType={item.itemType} />
                          <div className="min-w-0 flex-1">
                            <Link
                              href={moduleItemHref("staff", item)}
                              className="block truncate text-sm font-semibold text-foreground hover:text-primary hover:underline"
                            >
                              {item.title}
                            </Link>
                            <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
                              <span>
                                {itemTypeLabel(item.itemType)}
                                {item.detail ? ` · ${item.detail}` : ""}
                              </span>
                              <span className="capitalize">
                                {item.targetStatus}
                              </span>
                              {item.dueAt && (
                                <span>Due {formatDate(item.dueAt)}</span>
                              )}
                              <span>
                                {item.completedStudents}/
                                {item.eligibleStudents} completed (
                                {Math.round(item.completionPercentage)}%)
                              </span>
                            </p>
                          </div>
                          <label className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted">
                            <input
                              type="checkbox"
                              checked={item.isRequired}
                              disabled={busyId !== ""}
                              onChange={(event) =>
                                void run(
                                  `required-${item.id}`,
                                  async () => {
                                    await updateModuleItem(module.id, item.id, {
                                      isRequired: event.target.checked,
                                    });
                                  },
                                  event.target.checked
                                    ? "Item marked required."
                                    : "Item marked optional."
                                )
                              }
                              className="h-4 w-4 accent-[var(--primary)]"
                            />
                            Required
                          </label>
                          <div className="flex shrink-0 gap-1">
                            <button
                              type="button"
                              disabled={itemIndex === 0 || busyId !== ""}
                              onClick={() => moveItem(module, item.id, -1)}
                              aria-label={`Move ${item.title} up`}
                              className="rounded-md border border-border px-2 py-1 text-sm text-foreground hover:bg-primary/5 disabled:opacity-40"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              disabled={
                                itemIndex === module.items.length - 1 ||
                                busyId !== ""
                              }
                              onClick={() => moveItem(module, item.id, 1)}
                              aria-label={`Move ${item.title} down`}
                              className="rounded-md border border-border px-2 py-1 text-sm text-foreground hover:bg-primary/5 disabled:opacity-40"
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              disabled={busyId !== ""}
                              onClick={() =>
                                void run(
                                  `remove-${item.id}`,
                                  async () => {
                                    await deleteModuleItem(module.id, item.id);
                                  },
                                  "Item removed from the module."
                                )
                              }
                              aria-label={`Remove ${item.title} from module`}
                              className="rounded-md border border-border px-2 py-1 text-sm text-danger hover:bg-danger/5 disabled:opacity-50"
                            >
                              ×
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="flex flex-wrap items-end gap-2 border-t border-border bg-surface-muted/40 px-5 py-4">
                    <div className="min-w-56 flex-1">
                      <label
                        htmlFor={`add-item-${module.id}`}
                        className={labelClass}
                      >
                        Add item
                      </label>
                      <select
                        id={`add-item-${module.id}`}
                        value={addSelection[module.id] ?? ""}
                        onChange={(event) =>
                          setAddSelection((current) => ({
                            ...current,
                            [module.id]: event.target.value,
                          }))
                        }
                        className={inputClass}
                      >
                        <option value="">
                          {addable.length === 0
                            ? "Everything is already in this module"
                            : "Choose a resource, assignment or quiz…"}
                        </option>
                        {addable.map((item) => (
                          <option
                            key={`${item.itemType}:${item.targetId}`}
                            value={`${item.itemType}:${item.targetId}`}
                          >
                            {itemTypeLabel(item.itemType)} — {item.title} (
                            {item.status})
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      disabled={
                        busyId !== "" || !(addSelection[module.id] ?? "")
                      }
                      onClick={() => handleAddItem(module)}
                      className={primaryBtnClass}
                    >
                      Add to module
                    </button>
                  </div>
                </section>
              );
            })}
          </div>
        )}

        <ConfirmDialog
          open={confirmDelete !== null}
          title="Delete this module?"
          message={
            confirmDelete
              ? `“${confirmDelete.title}” and its item order will be removed. The resources, assignments and quizzes themselves are not deleted.`
              : ""
          }
          confirmLabel="Delete module"
          variant="danger"
          loading={busyId === "delete-module"}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            if (!confirmDelete) return;
            const courseModule = confirmDelete;
            void run(
              "delete-module",
              async () => {
                await deleteModule(courseModule.id);
                setConfirmDelete(null);
              },
              "Module deleted."
            );
          }}
        />
      </DashboardLayout>
    </RequireRole>
  );
}
