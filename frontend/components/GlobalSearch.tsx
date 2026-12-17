"use client";

import { useRouter } from "next/navigation";
import {
  KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  listAssignedQuizzes,
  listMySubjects,
  listStaffQuizzes,
  listStudentSubjects,
} from "@/lib/api";
import {
  listStaffAnnouncements,
  listStudentAnnouncements,
} from "@/lib/canvasApi";
import {
  listStaffClassAssignments,
  listStudentClassAssignments,
} from "@/lib/classAssignmentApi";
import {
  SearchItem,
  groupSearchResults,
  searchItems,
} from "@/lib/globalSearch";
import { listStaffResources, listStudentResources } from "@/lib/phase2Api";
import { useSession } from "@/lib/session";

/**
 * Dashboard global search (header). The index is composed lazily on first
 * focus from the existing role-aware list APIs — subjects, class
 * assignments, announcements, resources and quizzes — then filtered and
 * ranked locally with the pure helper in lib/globalSearch.ts.
 */

// One index per role for the page session, shared by the desktop and
// mobile instances and across dashboard navigations.
const indexCache = new Map<string, Promise<SearchItem[]>>();

async function buildIndex(role: "staff" | "student"): Promise<SearchItem[]> {
  const items: SearchItem[] = [];
  const settled = <T,>(promise: Promise<T>) =>
    promise.then(
      (value) => ({ ok: true as const, value }),
      () => ({ ok: false as const, value: null })
    );

  if (role === "staff") {
    const [subjects, assignments, announcements, resources, quizzes] =
      await Promise.all([
        settled(listMySubjects()),
        settled(listStaffClassAssignments()),
        settled(listStaffAnnouncements()),
        settled(listStaffResources()),
        settled(listStaffQuizzes({ limit: 100 })),
      ]);
    if (subjects.ok) {
      for (const subject of subjects.value.subjects) {
        items.push({
          id: `subject-${subject.id}`,
          group: "Subjects",
          title: subject.subject_name,
          subtitle: subject.subject_code,
          href: `/staff/subjects/${subject.id}`,
          keywords: subject.subject_code,
        });
      }
    }
    if (assignments.ok) {
      for (const assignment of assignments.value.assignments) {
        items.push({
          id: `assignment-${assignment.id}`,
          group: "Assignments",
          title: assignment.title,
          subtitle: `${assignment.subjectCode} · ${assignment.subjectName}`,
          href: `/staff/class-assignments/${assignment.id}`,
          keywords: `${assignment.subjectCode} ${assignment.status}`,
        });
      }
    }
    if (announcements.ok) {
      for (const announcement of announcements.value.announcements) {
        items.push({
          id: `announcement-${announcement.id}`,
          group: "Announcements",
          title: announcement.title,
          subtitle: `${announcement.subjectCode} · ${announcement.subjectName}`,
          href: "/staff/announcements",
          keywords: `${announcement.subjectCode} ${announcement.message}`,
        });
      }
    }
    if (resources.ok) {
      for (const resource of resources.value) {
        items.push({
          id: `resource-${resource.id}`,
          group: "Resources",
          title: resource.title,
          subtitle: `${resource.subjectCode} · ${resource.subjectName}`,
          href: "/staff/resources",
          keywords: `${resource.subjectCode} ${resource.resourceType} ${resource.description}`,
        });
      }
    }
    if (quizzes.ok) {
      for (const quiz of quizzes.value.items) {
        items.push({
          id: `quiz-${quiz.id}`,
          group: "Quizzes",
          title: quiz.title || "Untitled quiz",
          subtitle: `${quiz.subject_code} · ${quiz.subject_name}`,
          href: `/staff/quizzes/${quiz.id}`,
          keywords: `${quiz.subject_code} ${quiz.status}`,
        });
      }
    }
    return items;
  }

  const [subjects, assignments, announcements, resources] = await Promise.all([
    settled(listStudentSubjects()),
    settled(listStudentClassAssignments()),
    settled(listStudentAnnouncements()),
    settled(listStudentResources()),
  ]);
  const subjectList = subjects.ok ? subjects.value.subjects : [];
  for (const subject of subjectList) {
    items.push({
      id: `subject-${subject.id}`,
      group: "Subjects",
      title: subject.subject_name,
      subtitle: subject.subject_code,
      href: `/student/subjects/${subject.id}`,
      keywords: subject.subject_code,
    });
  }
  if (assignments.ok) {
    for (const assignment of assignments.value.assignments) {
      items.push({
        id: `assignment-${assignment.id}`,
        group: "Assignments",
        title: assignment.title,
        subtitle: `${assignment.subjectCode} · ${assignment.subjectName}`,
        href: `/student/assignments/${assignment.id}`,
        keywords: assignment.subjectCode,
      });
    }
  }
  if (announcements.ok) {
    for (const announcement of announcements.value.announcements) {
      items.push({
        id: `announcement-${announcement.id}`,
        group: "Announcements",
        title: announcement.title,
        subtitle: `${announcement.subjectCode} · ${announcement.subjectName}`,
        href: "/student/announcements",
        keywords: `${announcement.subjectCode} ${announcement.message}`,
      });
    }
  }
  if (resources.ok) {
    for (const resource of resources.value) {
      items.push({
        id: `resource-${resource.id}`,
        group: "Resources",
        title: resource.title,
        subtitle: `${resource.subjectCode} · ${resource.subjectName}`,
        href: "/student/resources",
        keywords: `${resource.subjectCode} ${resource.resourceType} ${resource.description}`,
      });
    }
  }
  // Student quizzes are listed per subject.
  const quizResults = await Promise.all(
    subjectList.map((subject) =>
      settled(listAssignedQuizzes(subject.id)).then((result) => ({
        subject,
        result,
      }))
    )
  );
  const seenQuizIds = new Set<string>();
  for (const { subject, result } of quizResults) {
    if (!result.ok) continue;
    for (const entry of result.value.quizzes) {
      // A quiz belongs to one subject; never index the same quiz twice
      // under different subject labels.
      if (seenQuizIds.has(entry.quiz.id)) continue;
      seenQuizIds.add(entry.quiz.id);
      items.push({
        id: `quiz-${entry.quiz.id}`,
        group: "Quizzes",
        title: entry.quiz.title || "Untitled quiz",
        subtitle: `${subject.subject_code} · ${subject.subject_name}`,
        href: `/student/quizzes/${entry.quiz.id}`,
        keywords: `${subject.subject_code} ${entry.availability}`,
      });
    }
  }
  return items;
}

function loadIndex(role: "staff" | "student"): Promise<SearchItem[]> {
  const cached = indexCache.get(role);
  if (cached) return cached;
  const promise = buildIndex(role).catch(() => {
    indexCache.delete(role);
    return [] as SearchItem[];
  });
  indexCache.set(role, promise);
  return promise;
}

export default function GlobalSearch({ idSuffix = "main" }: { idSuffix?: string }) {
  const { user } = useSession();
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState<SearchItem[] | null>(null);
  const [loadingIndex, setLoadingIndex] = useState(false);

  const role =
    user?.role === "staff" || user?.role === "student" ? user.role : null;

  // Debounce typing before filtering.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  function ensureIndex() {
    if (!role || index !== null || loadingIndex) return;
    setLoadingIndex(true);
    loadIndex(role)
      .then((items) => setIndex(items))
      .finally(() => setLoadingIndex(false));
  }

  const groups = useMemo(() => {
    if (!index || debouncedQuery.length < 2) return [];
    return groupSearchResults(searchItems(index, debouncedQuery), 5);
  }, [index, debouncedQuery]);

  const firstResult = groups[0]?.items[0] ?? null;
  const showDropdown = open && query.trim().length > 0;
  // While the typed query has not yet settled into debouncedQuery, the
  // result list still reflects the previous (often empty) query — show
  // the searching state instead of flashing 'No results for ""'.
  const isDebouncing = query.trim() !== debouncedQuery;

  function navigate(href: string) {
    setOpen(false);
    setQuery("");
    setDebouncedQuery("");
    inputRef.current?.blur();
    router.push(href);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      inputRef.current?.blur();
    } else if (event.key === "Enter" && firstResult) {
      event.preventDefault();
      navigate(firstResult.href);
    }
  }

  if (!role) return null;

  const inputId = `global-search-${idSuffix}`;

  return (
    <div ref={containerRef} className="relative w-full">
      <label htmlFor={inputId} className="sr-only">
        Search subjects, assignments, announcements, resources and quizzes
      </label>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted"
      >
        ⌕
      </span>
      <input
        ref={inputRef}
        id={inputId}
        type="search"
        value={query}
        autoComplete="off"
        placeholder="Search subjects, assignments, resources…"
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          ensureIndex();
        }}
        onFocus={() => {
          setOpen(true);
          ensureIndex();
        }}
        onKeyDown={handleKeyDown}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showDropdown}
        aria-controls={`${inputId}-results`}
        className="w-full rounded-full border border-border bg-surface-muted/60 py-2 pl-9 pr-4 text-sm text-foreground placeholder:text-muted/80 focus:bg-background"
      />

      {showDropdown && (
        <div
          id={`${inputId}-results`}
          role="listbox"
          aria-label="Search results"
          className="absolute left-0 right-0 top-full z-50 mt-2 max-h-[70vh] overflow-y-auto rounded-lg border border-border bg-background shadow-[var(--shadow-raised)]"
        >
          {query.trim().length < 2 ? (
            <p className="px-4 py-3 text-sm text-muted">
              Type at least 2 characters to search.
            </p>
          ) : loadingIndex || index === null || isDebouncing ? (
            <p className="px-4 py-3 text-sm text-muted">Searching…</p>
          ) : groups.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted">
              No results for “{debouncedQuery}”. Try a subject code, assignment
              or resource title.
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.group} className="py-1.5">
                <p className="px-4 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-accent-hover">
                  {group.group}
                </p>
                <ul>
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={item === firstResult}
                        onClick={() => navigate(item.href)}
                        className="block w-full px-4 py-2 text-left hover:bg-primary/5"
                      >
                        <span className="block truncate text-sm font-medium text-foreground">
                          {item.title}
                        </span>
                        {item.subtitle && (
                          <span className="block truncate text-xs text-muted">
                            {item.subtitle}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
