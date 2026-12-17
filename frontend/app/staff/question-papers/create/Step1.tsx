"use client";

import FormField from "@/components/FormField";
import {
  QuestionPaperSourceMode,
  UnitQuestionSource,
} from "@/lib/api";
import {
  SELECT_CLASS,
  INPUT_CLASS,
  CUSTOM_OPTION,
  EXAM_TYPE_OPTIONS,
  YEAR_OPTIONS,
  SEMESTER_OPTIONS,
  DURATION_OPTIONS,
  MAX_MARKS_OPTIONS,
  UNIT_SOURCE_OPTIONS,
  unitSourceDescription,
  InternalTestNumber,
  MarksPreview
} from "./helpers";
import type { CreateQuestionPaperState } from "./useCreateQuestionPaper";

export function Step1({ s }: { s: CreateQuestionPaperState }) {
  const {
    subjects,
    units,
    subjectId,
    examTitle,
    setExamTitle,
    examTitleCustom,
    examTitlePlaceholder,
    examType,
    setExamType,
    departmentName,
    setDepartmentName,
    departmentId,
    departmentSource,
    customField,
    facultyDisplayName,
    setFacultyDisplayName,
    yearLabel,
    setYearLabel,
    semesterLabel,
    setSemesterLabel,
    examDate,
    setExamDate,
    durationMinutes,
    setDurationMinutes,
    maximumMarks,
    setMaximumMarks,
    instructions,
    setInstructions,
    sourceMode,
    setSourceMode,
    unitSourceSelection,
    internalTestNumber,
    setQuestionPatternPreset,
    useUnitBlueprint,
    isRegulation2021,
    regulation2021TestNumber,
    isRegulation2025,
    isRegulation2026,
    visibleUnits,
    isLockedPreset,
    supportsUnitWiseSource,
    regulation2025TestNumber,
    regulation2026TestNumber,
    effectiveMaximumMarks,
    unitBlueprintMarksTotal,
    regulationValue,
    departmentOptions,
    marksAllocationTotal,
    sectionBreakdown,
    autoBalancedSections,
    setCustom,
    handleSubjectChange,
    updateUnitSource,
    applyAutoBalance,
    handleDepartmentChange,
    handleRegulationChange,
    handleTestNumberChange
  } = s;
  return (
            <div className="flex flex-col gap-4 rounded-lg border border-border bg-background p-5">
              <h2 className="text-base font-semibold text-foreground">
                Basic Exam Details
              </h2>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label="Regulation" htmlFor="regulation">
                  <select
                    id="regulation"
                    value={regulationValue}
                    onChange={(event) =>
                      handleRegulationChange(event.target.value)
                    }
                    className={SELECT_CLASS}
                  >
                    <option value="custom">Custom / Generic</option>
                    <option value="2021">Regulation 2021</option>
                    <option value="2025">Regulation 2025</option>
                    <option value="2026">Regulation 2026</option>
                  </select>
                </FormField>

                <FormField
                  label="Internal Assessment Test"
                  htmlFor="internalTestNumberTop"
                >
                  <select
                    id="internalTestNumberTop"
                    value={internalTestNumber}
                    disabled={!isLockedPreset}
                    onChange={(event) =>
                      handleTestNumberChange(
                        event.target.value as InternalTestNumber
                      )
                    }
                    className={SELECT_CLASS}
                  >
                    <option value="I">IAT I</option>
                    <option value="II">IAT II</option>
                  </select>
                  {!isLockedPreset && (
                    <span className="text-xs text-muted">
                      Select a regulation to lock the IAT pattern, CO mapping
                      and 100-mark structure.
                    </span>
                  )}
                </FormField>
              </div>

              {supportsUnitWiseSource ? (
                <div className="rounded-lg border border-border bg-surface p-4">
                  <div className="mb-4">
                    <p className="text-sm font-semibold text-foreground">
                      Question Source by Unit
                    </p>

                    <p className="mt-1 text-xs text-muted">
                      Select the exact source for each Unit. The backend will use only
                      the selected source for that Unit and will not automatically fall
                      back to another source.
                    </p>
                  </div>

                  {!subjectId ? (
                    <div className="rounded-md border border-border bg-surface-muted p-3 text-xs text-muted">
                      Select a subject first to configure Unit-wise question sources.
                    </div>
                  ) : units.length === 0 ? (
                    <div className="rounded-md border border-warning/20 bg-warning/5 p-3 text-xs text-warning">
                      No Units are configured for this subject.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {visibleUnits
                        .slice()
                        .sort(
                          (a, b) =>
                            Number(
                              a.unit_number
                            ) -
                            Number(
                              b.unit_number
                            )
                        )
                        .map(
                          (unit) => {
                            const selectedSource =
                              unitSourceSelection[
                                unit.id
                              ] ?? "staff_notes";

                            return (
                              <div
                                key={unit.id}
                                className="grid gap-3 rounded-md border border-border bg-surface-muted p-3 sm:grid-cols-[minmax(0,1fr)_220px] sm:items-center"
                              >
                                <div>
                                  <p className="text-sm font-medium text-foreground">
                                    Unit {unit.unit_number}
                                    {unit.unit_title
                                      ? ` - ${unit.unit_title}`
                                      : ""}
                                  </p>

                                  <p className="mt-1 text-xs text-muted">
                                    {unitSourceDescription(
                                      selectedSource
                                    )}
                                  </p>
                                </div>

                                <select
                                  value={
                                    selectedSource
                                  }
                                  onChange={(
                                    event
                                  ) =>
                                    updateUnitSource(
                                      unit.id,
                                      event
                                        .target
                                        .value as UnitQuestionSource
                                    )
                                  }
                                  className="rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
                                >
                                  {UNIT_SOURCE_OPTIONS.map(
                                    (option) => (
                                      <option
                                        key={option.value}
                                        value={option.value}
                                      >
                                        {option.label}
                                      </option>
                                    )
                                  )}
                                </select>
                              </div>
                            );
                          }
                        )}
                    </div>
                  )}

                  <div className="mt-4 rounded-md border border-primary/20 bg-primary/5 p-3">
                    <p className="text-xs font-medium text-foreground">
                      Strict source rule
                    </p>

                    <p className="mt-1 text-xs text-muted">
                      Example: Unit 1 = Staff Notes, Unit 2 = Question Bank,
                      Unit 3 = Syllabus. Every Unit uses only its selected source.
                      If the selected Unit source has insufficient approved material,
                      generation stops instead of switching to another source.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <FormField
                    label="Question Source"
                    htmlFor="sourceMode"
                  >
                    <select
                      id="sourceMode"
                      value={sourceMode}
                      onChange={(event) =>
                        setSourceMode(
                          event.target.value as QuestionPaperSourceMode
                        )
                      }
                      className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                    >
                      <option value="notes">
                        Approved Notes
                      </option>

                      <option value="syllabus">
                        Approved Syllabus
                      </option>
                    </select>
                  </FormField>

                  <div
                    className={`rounded-lg border p-4 ${
                      sourceMode ===
                      "syllabus"
                        ? "border-primary/20 bg-primary/5"
                        : "border-border bg-surface-muted"
                    }`}
                  >
                    <p className="text-sm font-semibold text-foreground">
                      {sourceMode ===
                      "syllabus"
                        ? "Syllabus-Based Generation"
                        : "Notes-Based Generation"}
                    </p>

                    <p className="mt-1 text-xs text-muted">
                      {sourceMode ===
                      "syllabus"
                        ? "Questions will be generated only from approved syllabus material. Notes and textbook material will not be used as fallback."
                        : "Questions will be generated only from approved staff notes and textbook material. Syllabus material will not be used as fallback."}
                    </p>
                  </div>
                </>
              )}

              {isRegulation2025 && (
                <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                  <p className="text-sm font-semibold text-foreground">
                    Regulation 2025 - Internal Assessment Test {regulation2025TestNumber}
                  </p>

                  <p className="mt-1 text-xs text-muted">
                    Normal-course pattern: Part A = 10 × 2 marks and Part B = 5 × 16 marks.
                    CO mapping is locked by the selected IAT. Each Part B question has A/B
                    alternatives, and every option can independently use 16, 8+8 or 10+6 marks.
                  </p>
                </div>
              )}


              {isRegulation2026 && (
                <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                  <p className="text-sm font-semibold text-foreground">
                    Regulation 2026 - Internal Assessment Test {regulation2026TestNumber}
                  </p>

                  <p className="mt-1 text-xs text-muted">
                    Part A = 10 × 2 marks with L1. Part B = 5 × 16 marks with A/B alternatives.
                    Part B covers L2, L3 and L4. Each A and B option can independently use
                    16, 8+8 or 10+6 marks.
                  </p>
                </div>
              )}

              {isRegulation2021 && (
                <>
                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                    <p className="text-sm font-semibold text-foreground">
                      Regulation 2021 -
                      Internal Assessment Test {regulation2021TestNumber}
                    </p>

                    <p className="mt-1 text-xs text-muted">
                      The 100-mark
                      structure, question
                      numbers, unit mapping
                      and Part C split are
                      locked. AI will
                      generate only the
                      question text.
                    </p>
                  </div>


                </>
              )}

              <FormField
                label="Subject"
                htmlFor="subjectId"
              >
                <select
                  id="subjectId"
                  value={subjectId}
                  onChange={(event) =>
                    handleSubjectChange(
                      event.target.value
                    )
                  }
                  className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                >
                  <option value="">
                    Select a subject
                  </option>

                  {subjects.map(
                    (subject) => (
                      <option
                        key={
                          subject.id
                        }
                        value={
                          subject.id
                        }
                      >
                        {
                          subject.subject_code
                        }{" "}
                        -{" "}
                        {
                          subject.subject_name
                        }
                      </option>
                    )
                  )}
                </select>
              </FormField>

              <FormField
                label="Faculty Name / Designation"
                htmlFor="facultyDisplayName"
              >
                <input
                  id="facultyDisplayName"
                  value={facultyDisplayName}
                  onChange={(event) =>
                    setFacultyDisplayName(
                      event.target.value
                    )
                  }
                  placeholder="Mr. M. Ramnath, AP - III/AD"
                  className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </FormField>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField
                  label="Exam Title"
                  htmlFor="examTitle"
                >
                  <input
                    id="examTitle"
                    value={examTitle}
                    onChange={(event) =>
                      setExamTitle(
                        event.target.value
                      )
                    }
                    placeholder={examTitlePlaceholder}
                    className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                  <span className="text-xs text-muted">
                    {examTitleCustom
                      ? "Custom title — it will not change when subject or IAT changes. Clear the field to auto-fill again."
                      : "Auto-filled from regulation, IAT and subject. You can edit it."}
                  </span>
                </FormField>

                <FormField label="Exam Type" htmlFor="examType">
                  <select
                    id="examType"
                    value={
                      customField.examType
                        ? CUSTOM_OPTION
                        : EXAM_TYPE_OPTIONS.includes(examType)
                          ? examType
                          : CUSTOM_OPTION
                    }
                    onChange={(event) => {
                      if (event.target.value === CUSTOM_OPTION) {
                        setCustom("examType", true);
                        if (EXAM_TYPE_OPTIONS.includes(examType)) {
                          setExamType("");
                        }
                      } else {
                        setCustom("examType", false);
                        setExamType(event.target.value);
                      }
                    }}
                    className={SELECT_CLASS}
                  >
                    {EXAM_TYPE_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                    <option value={CUSTOM_OPTION}>Custom exam type…</option>
                  </select>
                  {(customField.examType ||
                    !EXAM_TYPE_OPTIONS.includes(examType)) && (
                    <input
                      aria-label="Custom exam type"
                      value={examType}
                      onChange={(event) => setExamType(event.target.value)}
                      placeholder="Type the exam type"
                      className={INPUT_CLASS}
                    />
                  )}
                </FormField>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <FormField label="Department" htmlFor="departmentId">
                  <select
                    id="departmentId"
                    value={
                      customField.department
                        ? CUSTOM_OPTION
                        : (departmentId ?? "")
                    }
                    onChange={(event) =>
                      handleDepartmentChange(event.target.value)
                    }
                    className={SELECT_CLASS}
                  >
                    <option value="">Select department</option>
                    {departmentOptions.map((dept) => (
                      <option key={dept.id} value={dept.id}>
                        {dept.code ? `${dept.code} — ${dept.name}` : dept.name}
                      </option>
                    ))}
                    <option value={CUSTOM_OPTION}>Other / custom…</option>
                  </select>
                  {customField.department && (
                    <input
                      aria-label="Custom department name"
                      value={departmentName}
                      onChange={(event) =>
                        setDepartmentName(event.target.value)
                      }
                      placeholder="Type the department name"
                      className={INPUT_CLASS}
                    />
                  )}
                  <span className="text-xs text-muted">
                    {departmentSource === "api"
                      ? "Departments loaded from the system. Selecting a subject fills this automatically."
                      : "Standard department list shown (system list unavailable). Selecting a subject fills this automatically."}
                  </span>
                </FormField>

                <FormField label="Year (optional)" htmlFor="yearLabel">
                  <select
                    id="yearLabel"
                    value={
                      customField.year
                        ? CUSTOM_OPTION
                        : YEAR_OPTIONS.includes(yearLabel)
                          ? yearLabel
                          : yearLabel
                            ? CUSTOM_OPTION
                            : ""
                    }
                    onChange={(event) => {
                      if (event.target.value === CUSTOM_OPTION) {
                        setCustom("year", true);
                        if (YEAR_OPTIONS.includes(yearLabel)) setYearLabel("");
                      } else {
                        setCustom("year", false);
                        setYearLabel(event.target.value);
                      }
                    }}
                    className={SELECT_CLASS}
                  >
                    <option value="">Select year</option>
                    {YEAR_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                    <option value={CUSTOM_OPTION}>Custom…</option>
                  </select>
                  {(customField.year ||
                    (yearLabel && !YEAR_OPTIONS.includes(yearLabel))) && (
                    <input
                      aria-label="Custom year label"
                      value={yearLabel}
                      onChange={(event) => setYearLabel(event.target.value)}
                      placeholder="e.g. III Year / 2026–2027"
                      className={INPUT_CLASS}
                    />
                  )}
                </FormField>

                <FormField label="Semester (optional)" htmlFor="semesterLabel">
                  <select
                    id="semesterLabel"
                    value={
                      customField.semester
                        ? CUSTOM_OPTION
                        : SEMESTER_OPTIONS.includes(semesterLabel)
                          ? semesterLabel
                          : semesterLabel
                            ? CUSTOM_OPTION
                            : ""
                    }
                    onChange={(event) => {
                      if (event.target.value === CUSTOM_OPTION) {
                        setCustom("semester", true);
                        if (SEMESTER_OPTIONS.includes(semesterLabel)) {
                          setSemesterLabel("");
                        }
                      } else {
                        setCustom("semester", false);
                        setSemesterLabel(event.target.value);
                      }
                    }}
                    className={SELECT_CLASS}
                  >
                    <option value="">Select semester</option>
                    {SEMESTER_OPTIONS.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                    <option value={CUSTOM_OPTION}>Custom…</option>
                  </select>
                  {(customField.semester ||
                    (semesterLabel &&
                      !SEMESTER_OPTIONS.includes(semesterLabel))) && (
                    <input
                      aria-label="Custom semester label"
                      value={semesterLabel}
                      onChange={(event) =>
                        setSemesterLabel(event.target.value)
                      }
                      placeholder="Type the semester label"
                      className={INPUT_CLASS}
                    />
                  )}
                </FormField>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <FormField
                  label="Exam Date (optional)"
                  htmlFor="examDate"
                >
                  <input
                    id="examDate"
                    type="date"
                    value={examDate}
                    onChange={(event) =>
                      setExamDate(
                        event.target.value
                      )
                    }
                    className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                </FormField>

                <FormField label="Duration" htmlFor="durationMinutes">
                  <select
                    id="durationMinutes"
                    value={
                      customField.duration
                        ? CUSTOM_OPTION
                        : DURATION_OPTIONS.includes(Number(durationMinutes))
                          ? durationMinutes
                          : CUSTOM_OPTION
                    }
                    onChange={(event) => {
                      if (event.target.value === CUSTOM_OPTION) {
                        setCustom("duration", true);
                      } else {
                        setCustom("duration", false);
                        setDurationMinutes(event.target.value);
                      }
                    }}
                    className={SELECT_CLASS}
                  >
                    {DURATION_OPTIONS.map((minutes) => (
                      <option key={minutes} value={String(minutes)}>
                        {minutes} minutes
                        {minutes % 60 === 0
                          ? ` (${minutes / 60} hr${minutes > 60 ? "s" : ""})`
                          : ""}
                      </option>
                    ))}
                    <option value={CUSTOM_OPTION}>Custom duration…</option>
                  </select>
                  {(customField.duration ||
                    !DURATION_OPTIONS.includes(Number(durationMinutes))) && (
                    <input
                      aria-label="Custom duration in minutes"
                      type="number"
                      min={1}
                      value={durationMinutes}
                      onChange={(event) =>
                        setDurationMinutes(event.target.value)
                      }
                      placeholder="Minutes"
                      className={INPUT_CLASS}
                    />
                  )}
                </FormField>

                <FormField label="Maximum Marks" htmlFor="maximumMarks">
                  <select
                    id="maximumMarks"
                    value={
                      isLockedPreset
                        ? "100"
                        : customField.maxMarks
                          ? CUSTOM_OPTION
                          : MAX_MARKS_OPTIONS.includes(Number(maximumMarks))
                            ? maximumMarks
                            : CUSTOM_OPTION
                    }
                    disabled={isLockedPreset}
                    onChange={(event) => {
                      if (event.target.value === CUSTOM_OPTION) {
                        setCustom("maxMarks", true);
                      } else {
                        setCustom("maxMarks", false);
                        setMaximumMarks(event.target.value);
                        setQuestionPatternPreset("custom");
                      }
                    }}
                    className={SELECT_CLASS}
                  >
                    {MAX_MARKS_OPTIONS.map((marks) => (
                      <option key={marks} value={String(marks)}>
                        {marks} marks
                      </option>
                    ))}
                    <option value={CUSTOM_OPTION}>Custom marks…</option>
                  </select>
                  {!isLockedPreset &&
                    (customField.maxMarks ||
                      !MAX_MARKS_OPTIONS.includes(
                        Number(maximumMarks)
                      )) && (
                      <input
                        aria-label="Custom maximum marks"
                        type="number"
                        min={1}
                        value={maximumMarks}
                        onChange={(event) => {
                          setMaximumMarks(event.target.value);
                          setQuestionPatternPreset("custom");
                        }}
                        placeholder="Maximum marks"
                        className={INPUT_CLASS}
                      />
                    )}
                  {isLockedPreset && (
                    <span className="text-xs text-muted">
                      Fixed at 100 marks by the regulation pattern.
                    </span>
                  )}
                </FormField>
              </div>

              <MarksPreview
                maximumMarks={effectiveMaximumMarks}
                allocationTotal={marksAllocationTotal}
                breakdown={sectionBreakdown}
                unitTotal={
                  !isLockedPreset && useUnitBlueprint
                    ? unitBlueprintMarksTotal
                    : null
                }
                onAutoBalance={
                  autoBalancedSections ? applyAutoBalance : null
                }
              />

              <FormField
                label="Instructions"
                htmlFor="instructions"
              >
                <textarea
                  id="instructions"
                  rows={2}
                  value={instructions}
                  onChange={(event) =>
                    setInstructions(
                      event.target.value
                    )
                  }
                  className="rounded-md border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </FormField>
            </div>
  );
}
