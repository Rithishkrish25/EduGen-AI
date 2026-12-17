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
} from "@/components/ClassAssignmentUI";
import {
  ResourceList,
  SubjectOption,
  SubjectSelect,
  toSubjectOptions,
} from "@/components/Phase2UI";
import { ApiError, listStudentSubjects } from "@/lib/api";
import {
  ResourceItem,
  listStudentResources,
  openResource,
} from "@/lib/phase2Api";
import { STUDENT_LINKS } from "@/lib/studentNav";

export default function StudentResourcesPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [filterSubjectId, setFilterSubjectId] = useState("");
  const [resources, setResources] = useState<ResourceItem[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");

  useEffect(() => {
    let active = true;
    listStudentSubjects()
      .then((data) => {
        if (active) setSubjects(toSubjectOptions(data.subjects));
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
    listStudentResources(filterSubjectId || undefined)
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

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return resources;
    return resources.filter(
      (resource) =>
        resource.title.toLowerCase().includes(query) ||
        resource.description.toLowerCase().includes(query) ||
        resource.subjectCode.toLowerCase().includes(query) ||
        resource.subjectName.toLowerCase().includes(query)
    );
  }, [resources, search]);

  async function handleOpen(resource: ResourceItem) {
    setBusyId(resource.id);
    setError("");
    try {
      await openResource("student", resource);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to open this resource.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Resources" links={STUDENT_LINKS}>
        <PageHeading
          eyebrow="Student Workspace"
          title="Resources"
          description="Study material shared by your faculty — notes, slides, images and reference links for every subject."
        />

        {error && <Notice kind="error">{error}</Notice>}

        <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SubjectSelect
            id="student-resource-filter"
            label="Filter by subject"
            subjects={subjects}
            value={filterSubjectId}
            onChange={(value) => {
              setLoading(true);
              setFilterSubjectId(value);
            }}
            includeAll
          />
          <div>
            <label htmlFor="student-resource-search" className={labelClass}>
              Search resources
            </label>
            <input
              id="student-resource-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Title, topic or subject…"
              className={inputClass}
            />
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-muted">Loading resources…</p>
        ) : resources.length === 0 ? (
          <EmptyState
            title="No resources shared yet"
            description="When your faculty share notes, slides or reference links, they will appear here."
          />
        ) : visible.length === 0 ? (
          <EmptyState
            title="Nothing matches your search"
            description="Try a different title, topic or subject."
          />
        ) : (
          <ResourceList resources={visible} busyId={busyId} onOpen={handleOpen} />
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
