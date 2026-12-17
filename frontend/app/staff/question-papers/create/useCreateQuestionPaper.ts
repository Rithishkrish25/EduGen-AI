"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import {
  ApiError,
  BloomLevel,
  CourseOutcome,
  generateQuestionPapers,
  getRegistrationOptions,
  GenerateQuestionPaperInput,
  getCurrentUser,
  listCourseOutcomes,
  listMySubjects,
  listUnits,
  QuestionPaperSectionInput,
  QuestionPaperSourceMode,
  Subject,
  Unit,
  UnitBlueprintEntry,
  UnitQuestionSource,
  validateQuestionPaperBlueprint,
} from "@/lib/api";
import { QuestionType, SubjectCategory } from "@/src/lib/questionType";
import {
  buildAutoExamTitle,
  EXAM_TITLE_PLACEHOLDER,
  isCustomExamTitle,
} from "@/lib/examTitle";
import {
  BLOOM_LEVELS,
  CUSTOM_OPTION,
  DepartmentOption,
  FALLBACK_DEPARTMENTS,
  SEMESTER_OPTIONS,
  DEFAULT_FIXED_CO_CODES,
  CoPreset,
  coCodesForPreset,
  DifficultyPreset,
  DIFFICULTY_PRESETS,
  BloomPreset,
  BLOOM_PRESETS,
  unitSourceLabel,
  SectionFormRow,
  PaperPresetMode,
  InternalTestNumber,
  PartBQuestionNumber,
  PartBSplitState,
  REGULATION_2021_SECTIONS,
  REGULATION_2025_SECTIONS,
  REGULATION_2026_SECTIONS,
  PART_B_QUESTION_NUMBERS,
  DEFAULT_PART_B_SPLITS,
  Regulation2025SplitState,
  DEFAULT_REGULATION_2025_SPLITS,
  Regulation2026SplitState,
  DEFAULT_REGULATION_2026_SPLITS,
  emptySectionRow,
  QuestionPatternPreset,
  QUESTION_PATTERN_PRESETS,
  planAutoBalance,
  UnitPatternRow,
  UnitBlueprintRow,
  unitEffectiveMarks
} from "./helpers";

export function useCreateQuestionPaper() {
  const router = useRouter();

  const [step, setStep] = useState(1);
  const [stepError, setStepError] = useState("");

  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [courseOutcomes, setCourseOutcomes] = useState<CourseOutcome[]>([]);

  const [subjectId, setSubjectId] = useState("");
  const [customExamTitle, setCustomExamTitle] = useState("");
  const [examTitleCustom, setExamTitleCustom] = useState(false);
  const [examType, setExamType] = useState("Internal Assessment");
  const [departmentName, setDepartmentName] = useState("");
  const [departmentId, setDepartmentId] = useState<string | null>(null);
  const [departmentCode, setDepartmentCode] = useState<string | null>(null);
  const [departments, setDepartments] =
    useState<DepartmentOption[]>(FALLBACK_DEPARTMENTS);
  const [departmentSource, setDepartmentSource] = useState<
    "api" | "fallback"
  >("fallback");
  // Which dropdown fields are currently showing their custom input.
  const [customField, setCustomField] = useState({
    department: false,
    examType: false,
    year: false,
    semester: false,
    duration: false,
    maxMarks: false,
  });
  function setCustom(name: keyof typeof customField, value: boolean) {
    setCustomField((prev) => ({ ...prev, [name]: value }));
  }
  const [facultyDisplayName, setFacultyDisplayName] = useState("");
  const [yearLabel, setYearLabel] = useState("");
  const [semesterLabel, setSemesterLabel] = useState("");
  const [examDate, setExamDate] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("180");
  const [maximumMarks, setMaximumMarks] = useState("100");
  const [instructions, setInstructions] = useState(
    "Answer all questions."
  );

  const [paperPreset, setPaperPreset] =
    useState<PaperPresetMode>("custom");

  const [sourceMode, setSourceMode] =
    useState<QuestionPaperSourceMode>("notes");

  const [
    unitSourceSelection,
    setUnitSourceSelection,
  ] = useState<
    Record<
      string,
      UnitQuestionSource
    >
  >({});

  const [internalTestNumber, setInternalTestNumber] =
    useState<InternalTestNumber>("I");

  const [partBSplits, setPartBSplits] =
    useState<Record<PartBQuestionNumber, PartBSplitState>>(
      DEFAULT_PART_B_SPLITS
    );

  const [regulation2025PartBSplits, setRegulation2025PartBSplits] =
    useState<
      Record<
        PartBQuestionNumber,
        Regulation2025SplitState
      >
    >(DEFAULT_REGULATION_2025_SPLITS);

  const [regulation2026PartBSplits, setRegulation2026PartBSplits] =
    useState<
      Record<
        PartBQuestionNumber,
        Regulation2026SplitState
      >
    >(DEFAULT_REGULATION_2026_SPLITS);

  const [questionPatternPreset, setQuestionPatternPreset] =
    useState<QuestionPatternPreset>("standard_100");

  // Default custom pattern totals exactly the default 100 maximum marks.
  const [sections, setSections] = useState<SectionFormRow[]>(() =>
    QUESTION_PATTERN_PRESETS.standard_100.sections.map((section) => ({
      ...section,
    }))
  );

  const [useUnitBlueprint, setUseUnitBlueprint] = useState(false);

  const [unitBlueprintRows, setUnitBlueprintRows] = useState<
    Record<string, UnitBlueprintRow>
  >({});

  const [difficultyPreset, setDifficultyPreset] =
    useState<DifficultyPreset>("balanced");
  const [difficultyEasy, setDifficultyEasy] = useState("30");
  const [difficultyMedium, setDifficultyMedium] = useState("50");
  const [difficultyHard, setDifficultyHard] = useState("20");

  const [bloomPreset, setBloomPreset] = useState<BloomPreset>("default");

  const [useBloomDistribution, setUseBloomDistribution] =
    useState(false);

  const [bloomDistribution, setBloomDistribution] = useState<
    Record<string, string>
  >({});

  const [
    useCourseOutcomeDistribution,
    setUseCourseOutcomeDistribution,
  ] = useState(false);

  const [courseOutcomeDistribution, setCourseOutcomeDistribution] =
    useState<Record<string, string>>({});

  const [coPreset, setCoPreset] = useState<CoPreset>("fixed_regulation");
  const [customSelectedCOs, setCustomSelectedCOs] =
    useState<string[]>(DEFAULT_FIXED_CO_CODES);

  const [numberOfSets, setNumberOfSets] = useState(1);

  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState("");

  // Per-slot question type map. Keys use the backend slot key scheme:
  //   Part B main:    "section:1:q:{questionNumber}"
  //   Part C R2021 option A sub-i:  "section:2:q:16:sub:0" / ":sub:1"
  //   Part C R2021 option B sub-i:  "section:2:q:16:sub:2" / ":sub:3"
  //   Part C R2025/R2026 (single):  "section:1:q:{questionNumber}:sub:{subIndex}"
  const [questionTypeMap, setQuestionTypeMap] = useState<
    Record<string, QuestionType | null>
  >({});

  function setSlotQuestionType(
    slotKey: string,
    value: QuestionType | null
  ) {
    setQuestionTypeMap((prev) => ({ ...prev, [slotKey]: value }));
  }

  const [validating, setValidating] = useState(false);
  const [blueprintErrors, setBlueprintErrors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;

    Promise.all([
      listMySubjects(),
      getCurrentUser(),
    ])
      .then(([subjectData, authData]) => {
        if (!active) {
          return;
        }

        // Only admin-approved, assigned subjects can be used for papers;
        // pending/rejected subject requests stay out of this dropdown.
        setSubjects(
          subjectData.subjects.filter(
            (subject) =>
              subject.approval_status !== "pending_approval" &&
              subject.approval_status !== "rejected" &&
              subject.assignment_request_status !== "pending_approval" &&
              subject.assignment_request_status !== "rejected"
          )
        );

        /*
         * Prefill the paper-specific faculty display name from the
         * logged-in staff profile. Staff can still edit this field
         * before generation, for example:
         * "Mr. M. Ramnath, AP - III/AD".
         */
        setFacultyDisplayName(
          authData.user.fullName?.trim() || ""
        );
      })
      .catch(() => {
        if (active) {
          setSubjects([]);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  // Department dropdown: existing registration-options API (also served
  // by demo mode); fall back to the standard department list.
  useEffect(() => {
    let active = true;

    getRegistrationOptions()
      .then((data) => {
        if (!active) return;
        const options = (data.departments ?? [])
          .filter((dept) => dept.id && dept.name)
          .map((dept) => ({
            id: dept.id,
            name: dept.name,
            code: dept.code ?? "",
          }));
        if (options.length > 0) {
          setDepartments(options);
          setDepartmentSource("api");
        }
      })
      .catch(() => {
        // Keep the fallback list (AIDS/CSE/ECE/IT/EEE/MECH/CIVIL).
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!subjectId) {
      return;
    }

    let active = true;

    Promise.all([
      listUnits(subjectId),
      listCourseOutcomes(subjectId),
    ])
      .then(([unitsResult, coResult]) => {
        if (!active) {
          return;
        }

        setUnits(unitsResult.units);
        setCourseOutcomes(coResult.courseOutcomes);

        setUnitSourceSelection(
          (previous) => {
            const next: Record<
              string,
              UnitQuestionSource
            > = {};

            unitsResult.units.forEach(
              (unit) => {
                next[unit.id] =
                  previous[unit.id] ??
                  "staff_notes";
              }
            );

            return next;
          }
        );
      })
      .catch(() => {
        if (active) {
          setUnits([]);
          setCourseOutcomes([]);
        }
      });

    return () => {
      active = false;
    };
  }, [subjectId]);

  function handleSubjectChange(value: string) {
    setSubjectId(value);
    setUnits([]);
    setCourseOutcomes([]);
    setUnitSourceSelection({});

    const subject = subjects.find(
      (item) => item.id === value
    );

    if (subject) {
      setDepartmentName(subject.department_name);
      setDepartmentId(subject.department_id || null);
      setDepartmentCode(subject.department_code || null);
      setCustom("department", false);
      setSemesterLabel(subject.semester_name);
      setCustom(
        "semester",
        Boolean(subject.semester_name) &&
          !SEMESTER_OPTIONS.includes(subject.semester_name)
      );
    }
  }

  // Derive subject_category from the selected subject for QuestionTypeSelector filtering.
  const subjectCategory: SubjectCategory | null = (() => {
    const subject = subjects.find((s) => s.id === subjectId);
    const raw = subject?.subject_category;
    if (raw === "programming" || raw === "data_structures" || raw === "mathematics" || raw === "general") {
      return raw;
    }
    return null;
  })();

  function handlePresetChange(value: PaperPresetMode) {
    setPaperPreset(value);

    if (value !== "custom") {
      setExamType("Internal Assessment Test");
      setCustom("examType", false);
      setCustom("maxMarks", false);
    }

    if (value === "regulation_2021_internal_test_1") {
      setInternalTestNumber("I");
      setMaximumMarks("100");
    } else if (value === "regulation_2021_iat_2") {
      setInternalTestNumber("II");
      setMaximumMarks("100");
    } else if (value === "regulation_2025_iat_1") {
      setInternalTestNumber("I");
      setMaximumMarks("100");
    } else if (value === "regulation_2025_iat_2") {
      setInternalTestNumber("II");
      setMaximumMarks("100");
    } else if (value === "regulation_2026_iat_1") {
      setInternalTestNumber("I");
      setMaximumMarks("100");
    } else if (value === "regulation_2026_iat_2") {
      setInternalTestNumber("II");
      setMaximumMarks("100");
    }

    setStepError("");
    setBlueprintErrors([]);
  }

  function setPartBSplit(
    questionNumber: PartBQuestionNumber,
    option: "optionA" | "optionB",
    split: boolean
  ) {
    setPartBSplits((prev) => ({
      ...prev,

      [questionNumber]: {
        ...prev[questionNumber],
        [option]: split,
      },
    }));
  }

  const isRegulation2021Iat1 =
    paperPreset === "regulation_2021_internal_test_1";

  const isRegulation2021Iat2 =
    paperPreset === "regulation_2021_iat_2";

  const isRegulation2021 =
    isRegulation2021Iat1 || isRegulation2021Iat2;

  const regulation2021TestNumber: InternalTestNumber =
    isRegulation2021Iat2 ? "II" : "I";

  const regulation2021RequiredUnits =
    isRegulation2021Iat2 ? [3, 4, 5] : [1, 2, 3];

  const regulation2021CoCodes =
    isRegulation2021Iat2 ? ["CO3", "CO4", "CO5"] : ["CO1", "CO2", "CO3"];

  const isRegulation2025Iat1 =
    paperPreset === "regulation_2025_iat_1";

  const isRegulation2025Iat2 =
    paperPreset === "regulation_2025_iat_2";

  const isRegulation2025 =
    isRegulation2025Iat1 ||
    isRegulation2025Iat2;

  const isRegulation2026Iat1 =
    paperPreset === "regulation_2026_iat_1";

  const isRegulation2026Iat2 =
    paperPreset === "regulation_2026_iat_2";

  const isRegulation2026 =
    isRegulation2026Iat1 ||
    isRegulation2026Iat2;

  // All three regulations share the same IAT unit split:
  //   IAT 1 → Units 1, 2, 3 only
  //   IAT 2 → Units 3, 4, 5 only
  // Custom/generic presets show all units unfiltered.
  const isIat1 = isRegulation2021Iat1 || isRegulation2025Iat1 || isRegulation2026Iat1;
  const isIat2 = isRegulation2021Iat2 || isRegulation2025Iat2 || isRegulation2026Iat2;

  const visibleUnits = isIat2
    ? units.filter((unit) => [3, 4, 5].includes(Number(unit.unit_number)))
    : isIat1
      ? units.filter((unit) => [1, 2, 3].includes(Number(unit.unit_number)))
      : units;

  const isLockedPreset =
    isRegulation2021 ||
    isRegulation2025 ||
    isRegulation2026;

  const supportsUnitWiseSource = true;

  const unitSourceSummary =
    visibleUnits
      .slice()
      .sort(
        (a, b) =>
          Number(a.unit_number) -
          Number(b.unit_number)
      )
      .map((unit) => {
        const source =
          unitSourceSelection[unit.id] ??
          "staff_notes";

        const label =
          unitSourceLabel(source);

        return `Unit ${unit.unit_number}: ${label}`;
      })
      .join(", ");

  function updateUnitSource(
    unitId: string,
    source: UnitQuestionSource
  ) {
    setUnitSourceSelection(
      (previous) => ({
        ...previous,
        [unitId]: source,
      })
    );

    setStepError("");
    setBlueprintErrors([]);
  }

  const regulation2025TestNumber:
    InternalTestNumber =
    isRegulation2025Iat2
      ? "II"
      : "I";

  const regulation2025CoCodes =
    isRegulation2025Iat2
      ? ["CO4", "CO5", "CO6"]
      : ["CO1", "CO2", "CO3"];

  const regulation2026TestNumber:
    InternalTestNumber =
    isRegulation2026Iat2
      ? "II"
      : "I";

  const regulation2026CoCodes =
    isRegulation2026Iat2
      ? ["CO3", "CO4", "CO5"]
      : ["CO1", "CO2", "CO3"];

  const regulation2026CoMarks =
    isRegulation2026Iat2
      ? [20, 40, 40]
      : [40, 40, 20];

  const activeSections = isRegulation2021
    ? REGULATION_2021_SECTIONS
    : isRegulation2025
      ? REGULATION_2025_SECTIONS
      : isRegulation2026
        ? REGULATION_2026_SECTIONS
        : sections;

  const effectiveMaximumMarks = isLockedPreset
    ? 100
    : Number(maximumMarks) || 0;

  const sectionMarksTotal = activeSections.reduce(
    (sum, section) =>
      sum +
      (Number(section.questionCount) || 0) *
        (Number(section.marksPerQuestion) || 0),
    0
  );

  const difficultyTotal =
    (Number(difficultyEasy) || 0) +
    (Number(difficultyMedium) || 0) +
    (Number(difficultyHard) || 0);

  const unitBlueprintMarksTotal = isLockedPreset
    ? 100
    : useUnitBlueprint
      ? Object.values(unitBlueprintRows).reduce(
          (sum, row) => sum + unitEffectiveMarks(row),
          0
        )
      : 0;

  const unitsCoveredCount = isRegulation2021
    ? regulation2021RequiredUnits.filter((unitNumber) =>
        units.some(
          (unit) =>
            Number(unit.unit_number) === unitNumber
        )
      ).length
    : useUnitBlueprint && !isLockedPreset
      ? Object.values(unitBlueprintRows).filter(
          (row) => unitEffectiveMarks(row) > 0
        ).length
      : visibleUnits.length;

  const bloomTotal = Object.values(
    bloomDistribution
  ).reduce(
    (sum, value) =>
      sum + (Number(value) || 0),
    0
  );

  const courseOutcomeDistributionTotal = Object.values(
    courseOutcomeDistribution
  ).reduce(
    (sum, value) =>
      sum + (Number(value) || 0),
    0
  );

  const lockedCoCodes = isRegulation2021
    ? regulation2021CoCodes
    : isRegulation2025
      ? regulation2025CoCodes
      : isRegulation2026
        ? regulation2026CoCodes
        : [];

  // Fixed CO mapping: locked by regulation, else CO1–CO5 by default.
  const fixedCoCodes = isLockedPreset
    ? lockedCoCodes
    : DEFAULT_FIXED_CO_CODES;

  const selectedCOs = coCodesForPreset(
    coPreset,
    fixedCoCodes,
    customSelectedCOs
  );

  // Existing courseOutcomeIds payload, derived from the CO preset so
  // generation honours it even before the backend reads coPreset.
  const selectedCourseOutcomeIds = courseOutcomes
    .filter((co) =>
      selectedCOs.includes(co.co_code.trim().toUpperCase())
    )
    .map((co) => co.id);

  const coCoveredCount = isLockedPreset
    ? lockedCoCodes.filter((requiredCode) =>
        courseOutcomes.some(
          (co) =>
            co.co_code
              .trim()
              .toUpperCase() ===
            requiredCode
        )
      ).length
    : useCourseOutcomeDistribution
      ? Object.values(courseOutcomeDistribution).filter(
          (value) => Number(value) > 0
        ).length
      : selectedCourseOutcomeIds.length;

  const coCoverageTarget = isLockedPreset
    ? lockedCoCodes.length
    : courseOutcomes.length;

  /* ---- Dropdown/preset derived values ---- */

  const regulationValue = isRegulation2021
    ? "2021"
    : isRegulation2025
      ? "2025"
      : isRegulation2026
        ? "2026"
        : "custom";

  // Exam title auto-fills from regulation + IAT + subject (editable).
  // It keeps updating when subject/IAT/regulation changes until the
  // user types a custom title; clearing the field re-enables auto-fill.
  const selectedSubject = subjects.find((item) => item.id === subjectId);
  const autoExamTitle = buildAutoExamTitle({
    regulation: regulationValue,
    internalTestNumber,
    examType,
    subjectCode: selectedSubject?.subject_code,
    subjectName: selectedSubject?.subject_name,
  });
  const examTitle = examTitleCustom ? customExamTitle : autoExamTitle;
  function setExamTitle(value: string) {
    const custom = isCustomExamTitle(value, autoExamTitle);
    setExamTitleCustom(custom);
    setCustomExamTitle(custom ? value : "");
  }

  // Department options = API/demo list + any department on my subjects.
  const departmentOptions: DepartmentOption[] = (() => {
    const merged = [...departments];
    subjects.forEach((subject) => {
      if (
        subject.department_id &&
        !merged.some(
          (dept) =>
            dept.id === subject.department_id ||
            dept.name === subject.department_name
        )
      ) {
        merged.push({
          id: subject.department_id,
          name: subject.department_name,
          code: subject.department_code ?? "",
        });
      }
    });
    return merged;
  })();

  const marksAllocationTotal = sectionMarksTotal;
  const marksBalanced =
    effectiveMaximumMarks > 0 &&
    marksAllocationTotal === effectiveMaximumMarks &&
    (!useUnitBlueprint ||
      isLockedPreset ||
      unitBlueprintMarksTotal === effectiveMaximumMarks);

  const sectionBreakdown = activeSections
    .map(
      (section) =>
        `${section.sectionName || "Section"} ${section.questionCount || 0}×${section.marksPerQuestion || 0} = ${
          (Number(section.questionCount) || 0) *
          (Number(section.marksPerQuestion) || 0)
        }`
    )
    .join(" · ");

  const autoBalancedSections = isLockedPreset
    ? null
    : planAutoBalance(sections, effectiveMaximumMarks);

  function applyAutoBalance() {
    if (autoBalancedSections) {
      setSections(autoBalancedSections);
      setQuestionPatternPreset("custom");
      setStepError("");
    }
  }

  function handleDepartmentChange(value: string) {
    if (value === CUSTOM_OPTION) {
      setCustom("department", true);
      setDepartmentId(null);
      setDepartmentCode(null);
      setDepartmentName("");
      return;
    }
    setCustom("department", false);
    const dept = departmentOptions.find((item) => item.id === value);
    setDepartmentId(dept ? dept.id : value || null);
    setDepartmentCode(dept?.code || null);
    setDepartmentName(dept ? dept.name : "");
  }

  function handleRegulationChange(value: string) {
    if (value === "custom") {
      handlePresetChange("custom");
    } else if (value === "2021") {
      handlePresetChange(
        internalTestNumber === "II"
          ? "regulation_2021_iat_2"
          : "regulation_2021_internal_test_1"
      );
    } else if (value === "2025") {
      handlePresetChange(
        internalTestNumber === "II"
          ? "regulation_2025_iat_2"
          : "regulation_2025_iat_1"
      );
    } else if (value === "2026") {
      handlePresetChange(
        internalTestNumber === "II"
          ? "regulation_2026_iat_2"
          : "regulation_2026_iat_1"
      );
    }
  }

  function handleTestNumberChange(value: InternalTestNumber) {
    setInternalTestNumber(value);
    if (isRegulation2021) {
      setPaperPreset(
        value === "II"
          ? "regulation_2021_iat_2"
          : "regulation_2021_internal_test_1"
      );
    } else if (isRegulation2025) {
      setPaperPreset(
        value === "II" ? "regulation_2025_iat_2" : "regulation_2025_iat_1"
      );
    } else if (isRegulation2026) {
      setPaperPreset(
        value === "II" ? "regulation_2026_iat_2" : "regulation_2026_iat_1"
      );
    }
    setStepError("");
    setBlueprintErrors([]);
  }

  function handleQuestionPatternChange(value: QuestionPatternPreset) {
    setQuestionPatternPreset(value);
    if (value !== "custom") {
      const preset = QUESTION_PATTERN_PRESETS[value];
      setSections(preset.sections.map((section) => ({ ...section })));
      setMaximumMarks(String(preset.maximumMarks));
      setCustom("maxMarks", false);
    }
    setStepError("");
  }

  function handleDifficultyPresetChange(value: DifficultyPreset) {
    setDifficultyPreset(value);
    if (value !== "custom") {
      const preset = DIFFICULTY_PRESETS[value];
      setDifficultyEasy(preset.easy);
      setDifficultyMedium(preset.medium);
      setDifficultyHard(preset.hard);
    }
  }

  function handleBloomPresetChange(value: BloomPreset) {
    setBloomPreset(value);
    if (value === "default") {
      setUseBloomDistribution(false);
    } else if (value === "custom") {
      toggleBloomDistribution(true);
    } else {
      setUseBloomDistribution(true);
      setBloomDistribution({ ...BLOOM_PRESETS[value].values });
    }
  }

  function toggleCustomCO(code: string) {
    setCustomSelectedCOs((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code]
    );
  }

  function updateSection(
    index: number,
    patch: Partial<SectionFormRow>
  ) {
    setQuestionPatternPreset("custom");
    setSections((prev) =>
      prev.map((section, currentIndex) =>
        currentIndex === index
          ? {
              ...section,
              ...patch,
            }
          : section
      )
    );
  }

  function addSection() {
    setQuestionPatternPreset("custom");
    setSections((prev) => [
      ...prev,
      emptySectionRow(),
    ]);
  }

  function removeSection(index: number) {
    setQuestionPatternPreset("custom");
    setSections((prev) =>
      prev.filter(
        (_, currentIndex) =>
          currentIndex !== index
      )
    );
  }

  function toggleAllowedUnit(
    sectionIndex: number,
    unitId: string
  ) {
    setSections((prev) =>
      prev.map((section, index) => {
        if (index !== sectionIndex) {
          return section;
        }

        const has =
          section.allowedUnitIds.includes(
            unitId
          );

        return {
          ...section,

          allowedUnitIds: has
            ? section.allowedUnitIds.filter(
                (id) => id !== unitId
              )
            : [
                ...section.allowedUnitIds,
                unitId,
              ],
        };
      })
    );
  }

  function toggleCourseOutcome(coCode: string) {
    const code = coCode.trim().toUpperCase();
    const next = selectedCOs.includes(code)
      ? selectedCOs.filter((item) => item !== code)
      : [...selectedCOs, code];
    setCustomSelectedCOs(next);
    setCoPreset("custom");
  }

  function toggleBloomDistribution(
    enabled: boolean
  ) {
    setUseBloomDistribution(enabled);

    if (
      enabled &&
      Object.keys(bloomDistribution).length === 0
    ) {
      setBloomDistribution({
        L1: "10",
        L2: "30",
        L3: "30",
        L4: "20",
        L5: "5",
        L6: "5",
      });
    }
  }

  function getUnitRow(
    unitId: string
  ): UnitBlueprintRow {
    return (
      unitBlueprintRows[unitId] ?? {
        targetMarks: "",
        pattern: [],
      }
    );
  }

  function setUnitTargetMarks(
    unitId: string,
    targetMarks: string
  ) {
    setUnitBlueprintRows((prev) => ({
      ...prev,

      [unitId]: {
        ...getUnitRow(unitId),
        targetMarks,
      },
    }));
  }

  function addUnitPattern(unitId: string) {
    setUnitBlueprintRows((prev) => {
      const row = getUnitRow(unitId);

      return {
        ...prev,

        [unitId]: {
          ...row,

          pattern: [
            ...row.pattern,
            {
              marks: "",
              questionCount: "",
            },
          ],
        },
      };
    });
  }

  function updateUnitPattern(
    unitId: string,
    index: number,
    patch: Partial<UnitPatternRow>
  ) {
    setUnitBlueprintRows((prev) => {
      const row = getUnitRow(unitId);

      const pattern = row.pattern.map(
        (item, currentIndex) =>
          currentIndex === index
            ? {
                ...item,
                ...patch,
              }
            : item
      );

      return {
        ...prev,

        [unitId]: {
          ...row,
          pattern,
        },
      };
    });
  }

  function removeUnitPattern(
    unitId: string,
    index: number
  ) {
    setUnitBlueprintRows((prev) => {
      const row = getUnitRow(unitId);

      return {
        ...prev,

        [unitId]: {
          ...row,

          pattern: row.pattern.filter(
            (_, currentIndex) =>
              currentIndex !== index
          ),
        },
      };
    });
  }

  async function goNext(
    event: FormEvent
  ) {
    event.preventDefault();

    setStepError("");
    setBlueprintErrors([]);

    if (step === 1) {
      if (!subjectId) {
        return setStepError(
          "Please select a subject"
        );
      }

      if (!examTitle.trim()) {
        return setStepError(
          "Exam title is required"
        );
      }

      if (!examType.trim()) {
        return setStepError(
          "Exam type is required"
        );
      }

      if (!departmentName.trim()) {
        return setStepError(
          "Department name is required"
        );
      }

      if (!facultyDisplayName.trim()) {
        return setStepError(
          "Faculty name / designation is required"
        );
      }

      const duration =
        Number(durationMinutes);

      const maxMarks =
        effectiveMaximumMarks;

      if (
        !Number.isInteger(duration) ||
        duration <= 0
      ) {
        return setStepError(
          "Duration must be a positive number"
        );
      }

      if (
        !Number.isInteger(maxMarks) ||
        maxMarks <= 0
      ) {
        return setStepError(
          "Maximum marks must be a positive number"
        );
      }
    }

    if (step === 2) {
      if (activeSections.length === 0) {
        return setStepError(
          "At least one section is required"
        );
      }

      for (const section of activeSections) {
        if (!section.sectionName.trim()) {
          return setStepError(
            "Every section needs a name"
          );
        }

        const count =
          Number(section.questionCount);

        const marks =
          Number(section.marksPerQuestion);

        if (
          !Number.isInteger(count) ||
          count <= 0
        ) {
          return setStepError(
            `Invalid question count for "${section.sectionName}"`
          );
        }

        if (
          !Number.isInteger(marks) ||
          marks <= 0
        ) {
          return setStepError(
            `Invalid marks per question for "${section.sectionName}"`
          );
        }

        if (
          section.answerRule ===
          "answer_any"
        ) {
          const anyCount =
            Number(section.answerAnyCount);

          if (
            !Number.isInteger(anyCount) ||
            anyCount <= 0 ||
            anyCount > count
          ) {
            return setStepError(
              `Invalid "answer any" count for "${section.sectionName}"`
            );
          }
        }
      }

      if (
        sectionMarksTotal !==
        effectiveMaximumMarks
      ) {
        return setStepError(
          `Section marks total (${sectionMarksTotal}) must equal maximum marks (${effectiveMaximumMarks})`
        );
      }
    }

    if (
      step === 3 &&
      isRegulation2021
    ) {
      const requiredUnits =
        regulation2021RequiredUnits;

      const missingUnits =
        requiredUnits.filter(
          (unitNumber) =>
            !units.some(
              (unit) =>
                Number(
                  unit.unit_number
                ) === unitNumber
            )
        );

      if (
        missingUnits.length > 0
      ) {
        return setStepError(
          `Regulation 2021 - IAT ${regulation2021TestNumber} requires Unit ${missingUnits.join(
            ", Unit "
          )} to be configured for this subject.`
        );
      }
    }

    if (
      step === 3 &&
      isRegulation2025
    ) {
      const missingCos =
        regulation2025CoCodes.filter(
          (requiredCode) =>
            !courseOutcomes.some(
              (co) =>
                co.co_code
                  .trim()
                  .toUpperCase() ===
                requiredCode
            )
        );

      if (missingCos.length > 0) {
        return setStepError(
          `Regulation 2025 - IAT ${regulation2025TestNumber} requires ${missingCos.join(
            ", "
          )} to be configured for this subject.`
        );
      }
    }

    if (
      step === 3 &&
      isRegulation2026
    ) {
      const missingCos =
        regulation2026CoCodes.filter(
          (requiredCode) =>
            !courseOutcomes.some(
              (co) =>
                co.co_code
                  .trim()
                  .toUpperCase() ===
                requiredCode
            )
        );

      if (missingCos.length > 0) {
        return setStepError(
          `Regulation 2026 - IAT ${regulation2026TestNumber} requires ${missingCos.join(
            ", "
          )} to be configured for this subject.`
        );
      }
    }

    if (
      step === 3 &&
      !isLockedPreset &&
      useUnitBlueprint &&
      unitBlueprintMarksTotal !==
        effectiveMaximumMarks
    ) {
      return setStepError(
        `Unit distribution totals ${unitBlueprintMarksTotal} marks but Maximum Marks is ${effectiveMaximumMarks}.`
      );
    }

    if (step === 4) {
      if (selectedCOs.length === 0) {
        return setStepError(
          "Select at least one Course Outcome (CO) for the CO distribution preset"
        );
      }

      if (difficultyTotal !== 100) {
        return setStepError(
          `Difficulty distribution must total 100 (currently ${difficultyTotal})`
        );
      }

      if (
        !isLockedPreset &&
        useBloomDistribution &&
        bloomTotal !== 100
      ) {
        return setStepError(
          `Bloom distribution must total 100 (currently ${bloomTotal})`
        );
      }

      if (
        !isLockedPreset &&
        useCourseOutcomeDistribution &&
        courseOutcomeDistributionTotal !==
          100
      ) {
        return setStepError(
          `Course outcome distribution must total 100 (currently ${courseOutcomeDistributionTotal})`
        );
      }
    }

    if (step === 6) {
      if (!marksBalanced) {
        return setStepError(
          `Marks allocation (${marksAllocationTotal}) must equal maximum marks (${effectiveMaximumMarks}) before generating. Go back to Sections & Question Pattern and balance the total.`
        );
      }

      setValidating(true);

      try {
        const result =
          await validateQuestionPaperBlueprint(
            buildInput()
          );

        if (!result.valid) {
          setBlueprintErrors(
            result.errors
          );

          setStepError(
            "Please resolve the blueprint issues below before generating."
          );

          setValidating(false);

          return;
        }
      } catch (err) {
        setValidating(false);

        return setStepError(
          err instanceof ApiError
            ? err.message
            : "Could not validate the blueprint. Please try again."
        );
      }

      setValidating(false);
    }

    setStep((prev) =>
      Math.min(prev + 1, 7)
    );
  }

  function goBack() {
    setStepError("");

    setStep((prev) =>
      Math.max(prev - 1, 1)
    );
  }

  function buildInput(): GenerateQuestionPaperInput & {
    departmentId: string | null;
    departmentCode: string | null;
    regulation: string;
    coPreset: CoPreset;
    selectedCOs: string[];
    fixedCOs: string[];
    difficultyPreset: DifficultyPreset;
    bloomPreset: BloomPreset | "regulation_locked";
    questionPatternPreset: QuestionPatternPreset | "regulation_locked";
    marksAllocationTotal: number;
  } {
    const sectionInputs: QuestionPaperSectionInput[] =
      activeSections.map(
        (section) => ({
          sectionName:
            section.sectionName.trim(),

          questionCount:
            Number(
              section.questionCount
            ),

          marksPerQuestion:
            Number(
              section.marksPerQuestion
            ),

          answerRule:
            section.answerRule,

          answerAnyCount:
            section.answerRule ===
            "answer_any"
              ? Number(
                  section.answerAnyCount
                )
              : null,

          internalChoice:
            section.internalChoice,

          allowedUnitIds:
            section.allowedUnitIds.length >
            0
              ? section.allowedUnitIds
              : null,
        })
      );

    const unitBlueprint: UnitBlueprintEntry[] =
      [];

    if (
      !isLockedPreset &&
      useUnitBlueprint
    ) {
      Object.entries(
        unitBlueprintRows
      ).forEach(
        ([unitId, row]) => {
          const pattern =
            row.pattern
              .map((item) => ({
                marks:
                  Number(
                    item.marks
                  ) || 0,

                questionCount:
                  Number(
                    item.questionCount
                  ) || 0,
              }))
              .filter(
                (item) =>
                  item.marks > 0 &&
                  item.questionCount > 0
              );

          const targetMarksNum =
            Number(
              row.targetMarks
            ) || 0;

          if (pattern.length > 0) {
            unitBlueprint.push({
              unitId,
              questionPattern:
                pattern,

              targetMarks:
                targetMarksNum > 0
                  ? targetMarksNum
                  : null,
            });
          } else if (
            targetMarksNum > 0
          ) {
            unitBlueprint.push({
              unitId,
              questionPattern: [],
              targetMarks:
                targetMarksNum,
            });
          }
        }
      );
    }

    let bloomInput:
      | Partial<
          Record<
            BloomLevel,
            number
          >
        >
      | null = null;

    if (
      !isLockedPreset &&
      useBloomDistribution
    ) {
      bloomInput = {};

      BLOOM_LEVELS.forEach(
        (level) => {
          const num =
            Number(
              bloomDistribution[
                level
              ] ?? "0"
            );

          if (num > 0) {
            bloomInput![level] =
              num;
          }
        }
      );
    }

    let courseOutcomeDistributionInput:
      | Record<string, number>
      | null = null;

    if (
      !isLockedPreset &&
      useCourseOutcomeDistribution
    ) {
      courseOutcomeDistributionInput =
        {};

      Object.entries(
        courseOutcomeDistribution
      ).forEach(
        ([coId, value]) => {
          const num =
            Number(value);

          if (num > 0) {
            courseOutcomeDistributionInput![
              coId
            ] = num;
          }
        }
      );
    }

    const unitSourceSelectionInput =
      supportsUnitWiseSource
        ? visibleUnits.map(
            (unit) => ({
              unitId: unit.id,
              source:
                unitSourceSelection[
                  unit.id
                ] ?? "staff_notes",
            })
          )
        : [];

    return {
      subjectId,

      examTitle:
        examTitle.trim(),

      examType:
        examType.trim(),

      departmentName:
        departmentName.trim(),

      departmentId,

      departmentCode,

      regulation: regulationValue,

      coPreset,

      selectedCOs,

      fixedCOs: fixedCoCodes,

      difficultyPreset,

      bloomPreset: isLockedPreset
        ? "regulation_locked"
        : bloomPreset,

      questionPatternPreset: isLockedPreset
        ? "regulation_locked"
        : questionPatternPreset,

      marksAllocationTotal,

      facultyDisplayName:
        facultyDisplayName.trim() ||
        null,

      internalTestNumber:
        isRegulation2021
          ? regulation2021TestNumber
          : isRegulation2025
            ? regulation2025TestNumber
            : isRegulation2026
              ? regulation2026TestNumber
              : null,

      sourceMode,

      yearLabel:
        yearLabel.trim() || null,

      semesterLabel:
        semesterLabel.trim() ||
        null,

      examDate:
        examDate || null,

      durationMinutes:
        Number(
          durationMinutes
        ),

      maximumMarks:
        effectiveMaximumMarks,

      instructions:
        instructions.trim() ||
        null,

      sections:
        sectionInputs,

      unitBlueprint,

      unitSourceSelection:
        unitSourceSelectionInput,

      difficultyDistribution: {
        easy:
          Number(
            difficultyEasy
          ),

        medium:
          Number(
            difficultyMedium
          ),

        hard:
          Number(
            difficultyHard
          ),
      },

      bloomDistribution:
        isLockedPreset
          ? null
          : bloomInput,

      courseOutcomeIds:
        isLockedPreset
          ? []
          : useCourseOutcomeDistribution
            ? []
            : selectedCourseOutcomeIds,

      courseOutcomeDistribution:
        isLockedPreset
          ? null
          : courseOutcomeDistributionInput,

      numberOfSets,

      preset:
        isRegulation2021 ||
        isRegulation2025 ||
        isRegulation2026
          ? paperPreset
          : null,

      regulation2021PartBSplits:
        isRegulation2021
          ? PART_B_QUESTION_NUMBERS.map(
              (
                questionNumber
              ) => ({
                questionNumber,

                optionA: {
                  split:
                    partBSplits[
                      questionNumber
                    ].optionA,

                  firstMarks: 7,
                  secondMarks: 6,
                },

                optionB: {
                  split:
                    partBSplits[
                      questionNumber
                    ].optionB,

                  firstMarks: 7,
                  secondMarks: 6,
                },
              })
            )
          : undefined,
      regulation2025PartBSplits:
        isRegulation2025
          ? PART_B_QUESTION_NUMBERS.map(
              (questionNumber) => ({
                questionNumber,
                optionA:
                  regulation2025PartBSplits[
                    questionNumber
                  ].optionA,
                optionB:
                  regulation2025PartBSplits[
                    questionNumber
                  ].optionB,
              })
            )
          : undefined,

      regulation2026PartBSplits:
        isRegulation2026
          ? PART_B_QUESTION_NUMBERS.map(
              (questionNumber) => ({
                questionNumber,
                optionA:
                  regulation2026PartBSplits[
                    questionNumber
                  ].optionA,
                optionB:
                  regulation2026PartBSplits[
                    questionNumber
                  ].optionB,
              })
            )
          : undefined,

      // Include per-slot question type selections (non-null entries only).
      questionTypeMap:
        Object.keys(questionTypeMap).length > 0
          ? questionTypeMap
          : undefined,

    };
  }

  async function handleGenerate() {
    if (!marksBalanced) {
      setGenerateError(
        `Generation blocked: section allocation totals ${marksAllocationTotal} marks but maximum marks is ${effectiveMaximumMarks}. Balance the allocation to ${effectiveMaximumMarks} first.`
      );
      return;
    }

    if (selectedCOs.length === 0) {
      setGenerateError(
        "Generation blocked: select at least one Course Outcome (CO)."
      );
      return;
    }

    setGenerateError("");
    setGenerating(true);

    try {
      const result =
        await generateQuestionPapers(
          buildInput()
        );

      if (
        result.papers.length > 0
      ) {
        router.push(
          `/staff/question-papers/${result.papers[0].id}`
        );
      } else {
        setGenerateError(
          "No question papers were generated"
        );
      }
    } catch (err) {
      setGenerateError(
        err instanceof ApiError
          ? err.message
          : "Failed to generate question paper"
      );
    } finally {
      setGenerating(false);
    }
  }


  return {
    step,
    setStep,
    stepError,
    setStepError,
    subjects,
    setSubjects,
    units,
    setUnits,
    courseOutcomes,
    setCourseOutcomes,
    subjectId,
    setSubjectId,
    examTitle,
    setExamTitle,
    autoExamTitle,
    examTitleCustom,
    examTitlePlaceholder: EXAM_TITLE_PLACEHOLDER,
    examType,
    setExamType,
    departmentName,
    setDepartmentName,
    departmentId,
    setDepartmentId,
    departmentCode,
    setDepartmentCode,
    departments,
    setDepartments,
    departmentSource,
    setDepartmentSource,
    customField,
    setCustomField,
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
    paperPreset,
    setPaperPreset,
    sourceMode,
    setSourceMode,
    unitSourceSelection,
    setUnitSourceSelection,
    internalTestNumber,
    setInternalTestNumber,
    partBSplits,
    setPartBSplits,
    regulation2025PartBSplits,
    setRegulation2025PartBSplits,
    regulation2026PartBSplits,
    setRegulation2026PartBSplits,
    questionPatternPreset,
    setQuestionPatternPreset,
    sections,
    setSections,
    useUnitBlueprint,
    setUseUnitBlueprint,
    unitBlueprintRows,
    setUnitBlueprintRows,
    difficultyPreset,
    setDifficultyPreset,
    difficultyEasy,
    setDifficultyEasy,
    difficultyMedium,
    setDifficultyMedium,
    difficultyHard,
    setDifficultyHard,
    bloomPreset,
    setBloomPreset,
    useBloomDistribution,
    setUseBloomDistribution,
    bloomDistribution,
    setBloomDistribution,
    useCourseOutcomeDistribution,
    setUseCourseOutcomeDistribution,
    courseOutcomeDistribution,
    setCourseOutcomeDistribution,
    coPreset,
    setCoPreset,
    customSelectedCOs,
    setCustomSelectedCOs,
    numberOfSets,
    setNumberOfSets,
    generating,
    setGenerating,
    generateError,
    setGenerateError,
    questionTypeMap,
    setQuestionTypeMap,
    validating,
    setValidating,
    blueprintErrors,
    setBlueprintErrors,
    router,
    subjectCategory,
    isRegulation2021Iat1,
    isRegulation2021Iat2,
    isRegulation2021,
    regulation2021TestNumber,
    regulation2021RequiredUnits,
    regulation2021CoCodes,
    isRegulation2025Iat1,
    isRegulation2025Iat2,
    isRegulation2025,
    isRegulation2026Iat1,
    isRegulation2026Iat2,
    isRegulation2026,
    isIat1,
    isIat2,
    visibleUnits,
    isLockedPreset,
    supportsUnitWiseSource,
    unitSourceSummary,
    regulation2025TestNumber,
    regulation2025CoCodes,
    regulation2026TestNumber,
    regulation2026CoCodes,
    regulation2026CoMarks,
    activeSections,
    effectiveMaximumMarks,
    sectionMarksTotal,
    difficultyTotal,
    unitBlueprintMarksTotal,
    unitsCoveredCount,
    bloomTotal,
    courseOutcomeDistributionTotal,
    lockedCoCodes,
    fixedCoCodes,
    selectedCOs,
    selectedCourseOutcomeIds,
    coCoveredCount,
    coCoverageTarget,
    regulationValue,
    departmentOptions,
    marksAllocationTotal,
    marksBalanced,
    sectionBreakdown,
    autoBalancedSections,
    setCustom,
    setSlotQuestionType,
    handleSubjectChange,
    handlePresetChange,
    setPartBSplit,
    updateUnitSource,
    applyAutoBalance,
    handleDepartmentChange,
    handleRegulationChange,
    handleTestNumberChange,
    handleQuestionPatternChange,
    handleDifficultyPresetChange,
    handleBloomPresetChange,
    toggleCustomCO,
    updateSection,
    addSection,
    removeSection,
    toggleAllowedUnit,
    toggleCourseOutcome,
    toggleBloomDistribution,
    getUnitRow,
    setUnitTargetMarks,
    addUnitPattern,
    updateUnitPattern,
    removeUnitPattern,
    goNext,
    goBack,
    buildInput,
    handleGenerate,
  };
}

export type CreateQuestionPaperState = ReturnType<
  typeof useCreateQuestionPaper
>;
