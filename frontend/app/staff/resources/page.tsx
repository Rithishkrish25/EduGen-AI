"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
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
} from "@/components/ClassAssignmentUI";
import {
  ResourceList,
  SubjectOption,
  SubjectSelect,
  toSubjectOptions,
} from "@/components/Phase2UI";
import { ApiError, listMySubjects } from "@/lib/api";
import { formatFileSize } from "@/lib/format";
import {
  MAX_RESOURCE_BYTES,
  ResourceItem,
  classifyResourceFile,
  createStaffResource,
  deleteStaffResource,
  listStaffResources,
  openResource,
} from "@/lib/phase2Api";
import { STAFF_LINKS } from "@/lib/staffNav";

type SourceKind = "file" | "link";

export default function StaffResourcesPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [filterSubjectId, setFilterSubjectId] = useState("");
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<ResourceItem | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [formSubjectId, setFormSubjectId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [sourceKind, setSourceKind] = useState<SourceKind>("file");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    listMySubjects()
      .then((data) => {
        if (!active) return;
        const options = toSubjectOptions(data.subjects);
        setSubjects(options);
        if (options.length > 0) setFormSubjectId((current) => current || options[0].id);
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

  useEffect(() => {
    let active = true;
    listStaffResources(filterSubjectId || undefined)
      .then((data) => {
        if (active) setResources(data);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : "Unable to load resources.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filterSubjectId]);

  const groupedCount = useMemo(
    () => ({
      files: resources.filter((r) => r.resourceType !== "link").length,
      links: resources.filter((r) => r.resourceType === "link").length,
    }),
    [resources]
  );

  function pickFile(picked: File | null) {
    setFormError("");
    if (!picked) {
      setFile(null);
      return;
    }
    if (!classifyResourceFile(picked)) {
      setFile(null);
      setFormError(`“${picked.name}” is not supported. Please upload a PDF, PowerPoint (PPT / PPTX) or image (JPG / PNG / WebP) file.`);
      return;
    }
    if (picked.size > MAX_RESOURCE_BYTES) {
      setFile(null);
      setFormError(`“${picked.name}” is ${formatFileSize(picked.size)}. The maximum upload size is 20 MB.`);
      return;
    }
    if (picked.size === 0) {
      setFile(null);
      setFormError(`“${picked.name}” appears to be empty. Please choose a valid file.`);
      return;
    }
    setFile(picked);
    if (!title.trim()) {
      setTitle(picked.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "));
    }
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    setNotice("");
    const subjectId = formSubjectId || subjects[0]?.id || "";
    if (!subjectId) return setFormError("Please select a subject.");
    if (!title.trim()) return setFormError("Please enter a resource title.");
    if (sourceKind === "file" && !file) return setFormError("Please choose a file to upload.");
    if (sourceKind === "link") {
      let parsed: URL;
      try {
        parsed = new URL(url.trim());
      } catch {
        return setFormError("Please enter a valid link, starting with https://");
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return setFormError("Please enter a valid link, starting with https://");
      }
    }

    setSaving(true);
    try {
      const created = await createStaffResource({
        subjectId,
        title: title.trim(),
        description: description.trim(),
        file: sourceKind === "file" ? file : null,
        url: sourceKind === "link" ? url.trim() : undefined,
      });
      const subject = subjects.find((s) => s.id === subjectId);
      const resource: ResourceItem = {
        ...created,
        subjectId: created.subjectId || subjectId,
        subjectCode: created.subjectCode || subject?.code || "",
        subjectName: created.subjectName || subject?.name || "",
        title: created.title || title.trim(),
        description: created.description || description.trim(),
        resourceType:
          sourceKind === "link"
            ? "link"
            : created.resourceType || (file ? classifyResourceFile(file) ?? "pdf" : "pdf"),
        url: sourceKind === "link" ? url.trim() : created.url,
        fileName: created.fileName ?? file?.name ?? null,
        fileSize: created.fileSize ?? file?.size ?? null,
        createdAt: created.createdAt || new Date().toISOString(),
      };
      if (!filterSubjectId || filterSubjectId === subjectId) {
        setResources((current) => [resource, ...current]);
      }
      setTitle("");
      setDescription("");
      setFile(null);
      setUrl("");
      setShowForm(false);
      setNotice(`“${resource.title}” is now available to your students.`);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Unable to add the resource. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleOpen(resource: ResourceItem) {
    setBusyId(resource.id);
    setError("");
    try {
      await openResource("staff", resource);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to open this resource.");
    } finally {
      setBusyId("");
    }
  }

  async function handleDelete(resource: ResourceItem) {
    setBusyId(resource.id);
    setError("");
    setNotice("");
    try {
      await deleteStaffResource(resource.id);
      setResources((current) => current.filter((entry) => entry.id !== resource.id));
      setConfirmDelete(null);
      setNotice(`“${resource.title}” was removed.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to delete this resource.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Resources" links={STAFF_LINKS}>
        <PageHeading
          eyebrow="Faculty Workspace"
          title="Resources"
          description="Share study material with your classes — upload a PDF, presentation or image, or add a reference link."
          action={
            <button
              type="button"
              onClick={() => setShowForm((open) => !open)}
              className={primaryBtnClass}
              aria-expanded={showForm}
            >
              {showForm ? "Close form" : "+ Add resource"}
            </button>
          }
        />

        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}

        {showForm && (
          <form
            onSubmit={handleCreate}
            className="mb-8 rounded-lg border border-border bg-background p-5 sm:p-6"
          >
            <span className="section-label">New Resource</span>
            <h3 className="mt-1 text-base font-semibold text-foreground">Add study material</h3>
            {formError && (
              <div className="mt-4">
                <Notice kind="error">{formError}</Notice>
              </div>
            )}
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <SubjectSelect
                id="resource-subject"
                subjects={subjects}
                value={formSubjectId || subjects[0]?.id || ""}
                onChange={setFormSubjectId}
              />
              <div>
                <label htmlFor="resource-title" className={labelClass}>
                  Title
                </label>
                <input
                  id="resource-title"
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="e.g. Unit 2 — Lecture slides"
                  className={inputClass}
                  required
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="resource-description" className={labelClass}>
                  Description (optional)
                </label>
                <textarea
                  id="resource-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="What does this cover? Which unit or topic should students revise from it?"
                  rows={3}
                  className={inputClass}
                />
              </div>
              <fieldset className="sm:col-span-2">
                <legend className={labelClass}>Resource type</legend>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Resource type">
                  {(
                    [
                      { value: "file", label: "Upload a file" },
                      { value: "link", label: "Add a link" },
                    ] as Array<{ value: SourceKind; label: string }>
                  ).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={sourceKind === option.value}
                      onClick={() => setSourceKind(option.value)}
                      className={`rounded-full border px-4 py-1.5 text-sm font-medium ${
                        sourceKind === option.value
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background text-muted hover:border-primary/40 hover:text-foreground"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </fieldset>
              {sourceKind === "file" ? (
                <div className="sm:col-span-2">
                  <label htmlFor="resource-file" className={labelClass}>
                    File — PDF, PowerPoint or image, up to 20 MB
                  </label>
                  <input
                    id="resource-file"
                    type="file"
                    accept=".pdf,application/pdf,.ppt,.pptx,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
                    className={`${inputClass} file:mr-3 file:rounded-md file:border-0 file:bg-primary/10 file:px-3 file:py-1 file:text-sm file:font-medium file:text-primary`}
                  />
                  {file && (
                    <p className="mt-1.5 text-xs text-muted">
                      Selected: <span className="font-medium text-foreground">{file.name}</span> ·{" "}
                      {formatFileSize(file.size)}
                    </p>
                  )}
                </div>
              ) : (
                <div className="sm:col-span-2">
                  <label htmlFor="resource-url" className={labelClass}>
                    Link URL
                  </label>
                  <input
                    id="resource-url"
                    type="url"
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    placeholder="https://example.com/reference-material"
                    className={inputClass}
                    required
                  />
                </div>
              )}
            </div>
            <div className="mt-6 flex flex-wrap gap-2">
              <button type="submit" disabled={saving || subjects.length === 0} className={primaryBtnClass}>
                {saving ? "Adding…" : "Add resource"}
              </button>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-md px-4 py-2 text-sm font-medium text-muted hover:text-foreground"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="mb-5 flex flex-wrap items-end gap-4">
          <div className="w-full max-w-sm">
            <SubjectSelect
              id="resource-filter"
              label="Filter by subject"
              subjects={subjects}
              value={filterSubjectId}
              onChange={(value) => {
                setLoading(true);
                setFilterSubjectId(value);
              }}
              includeAll
            />
          </div>
          <p className="pb-2 text-sm text-muted">
            {resources.length} {resources.length === 1 ? "resource" : "resources"} · {groupedCount.files} files ·{" "}
            {groupedCount.links} links
          </p>
        </div>

        {loading ? (
          <p className="text-sm text-muted">Loading resources…</p>
        ) : resources.length === 0 ? (
          <EmptyState
            title="No resources yet"
            description="Add your first PDF, presentation, image or reference link and students will find it here."
          />
        ) : (
          <ResourceList
            resources={resources}
            busyId={busyId}
            onOpen={handleOpen}
            onDelete={(resource) => setConfirmDelete(resource)}
          />
        )}

        <ConfirmDialog
          open={confirmDelete !== null}
          title="Delete this resource?"
          message={`“${confirmDelete?.title ?? "This resource"}” will be removed for all students. This cannot be undone.`}
          confirmLabel="Delete resource"
          variant="danger"
          loading={busyId !== "" && busyId === confirmDelete?.id}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            if (confirmDelete) void handleDelete(confirmDelete);
          }}
        />
      </DashboardLayout>
    </RequireRole>
  );
}
