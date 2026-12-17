/**
 * Honest Demo Mode for EduGen AI.
 *
 * The public deployment's backend/database can be unavailable, which used to
 * surface as a raw "Internal server error" on login. Demo Mode lets visitors
 * (and reviewers/HR) explore every role workspace with clearly-labelled
 * sample data, entirely in the browser. Nothing here talks to a server,
 * stores real credentials, or pretends sample data is real.
 */

// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_MODE_ENABLED } from "./mode.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { buildSubtopicCoverage, computeCrossSetOverlap, CrossSetQuestionTracker, expandDemoSubtopics, QUESTION_ANGLES, type QuestionAngle } from "./questionPaperCoverage.ts";

export type DemoRole = "student" | "staff" | "admin";

export interface DemoUser {
  id: string;
  fullName: string;
  email: string;
  role: DemoRole;
  department: string | null;
  year: number | null;
  semester: number | null;
  registerNumber: string | null;
  employeeId: string | null;
  isActive: boolean;
}

const STORAGE_KEY = "edugen-demo-session";

export const DEMO_USERS: Record<DemoRole, DemoUser> = {
  student: {
    id: "demo-student",
    fullName: "Aarav Sharma (Demo)",
    email: "student@demo.edugen.ai",
    role: "student",
    department: "Artificial Intelligence and Data Science",
    year: 3,
    semester: 5,
    registerNumber: "DEMO-2026-001",
    employeeId: null,
    isActive: true,
  },
  staff: {
    id: "demo-staff",
    fullName: "Dr. Meera Nair (Demo)",
    email: "staff@demo.edugen.ai",
    role: "staff",
    department: "Artificial Intelligence and Data Science",
    year: null,
    semester: null,
    registerNumber: null,
    employeeId: "DEMO-FAC-001",
    isActive: true,
  },
  admin: {
    id: "demo-admin",
    fullName: "Institution Admin (Demo)",
    email: "admin@demo.edugen.ai",
    role: "admin",
    department: "Administration",
    year: null,
    semester: null,
    registerNumber: null,
    employeeId: "DEMO-ADM-001",
    isActive: true,
  },
};

export function startDemoSession(role: DemoRole): DemoUser {
  return startDemoSessionForUser(DEMO_USERS[role]);
}

/**
 * Starts a demo session for a specific demo user — used by self-service
 * demo accounts (lib/demoAccounts.ts) so the workspace shows the
 * visitor's own name, still clearly labelled "(Demo)".
 */
export function startDemoSessionForUser(user: DemoUser): DemoUser {
  // Real mode (default): never create a demo session.
  if (!DEMO_MODE_ENABLED) return user;
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
    }
  } catch {
    /* storage unavailable — session still works for this page load */
  }
  return user;
}

export function getDemoUser(): DemoUser | null {
  // Real mode (default): ignore any stale demo session left in this
  // browser so no API call is ever intercepted by demo mocks.
  if (!DEMO_MODE_ENABLED) return null;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DemoUser;
    if (
      parsed &&
      (parsed.role === "student" ||
        parsed.role === "staff" ||
        parsed.role === "admin")
    ) {
      return { ...DEMO_USERS[parsed.role], ...parsed };
    }
  } catch {
    /* corrupted demo session — treat as signed out */
  }
  return null;
}

export function clearDemoSession(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function isDemoActive(): boolean {
  return getDemoUser() !== null;
}

/* ------------------------------------------------------------------ */
/* Sample academic data                                                */
/* ------------------------------------------------------------------ */

export const NOW = "2026-12-16T09:00:00.000Z";
export const DEPT_ID = "demo-dept-aids";
export const DEPT_NAME = "Artificial Intelligence and Data Science";

export const departments = [
  { id: DEPT_ID, name: DEPT_NAME, code: "AIDS", description: "Demo department", is_active: true, created_at: NOW, updated_at: NOW },
  { id: "demo-dept-cse", name: "Computer Science and Engineering", code: "CSE", description: "Demo department", is_active: true, created_at: NOW, updated_at: NOW },
  { id: "demo-dept-ece", name: "Electronics and Communication Engineering", code: "ECE", description: "Demo department", is_active: true, created_at: NOW, updated_at: NOW },
];

export const academicYears = [
  { id: "demo-year-2026", name: "2026–2027", start_year: 2026, end_year: 2027, is_current: true, is_active: true, created_at: NOW, updated_at: NOW },
];

export const semesters = [3, 4, 5, 6].map((n) => ({
  id: `demo-sem-${n}`,
  academic_year_id: "demo-year-2026",
  semester_number: n,
  name: `Semester ${n}`,
  is_active: true,
  created_at: NOW,
  updated_at: NOW,
  academic_year_name: "2026–2027",
  is_current: n === 5,
}));

export function subject(id: string, code: string, name: string, credits = 4, description?: string) {
  return {
    id,
    subject_code: code,
    subject_name: name,
    description: description ?? `Demo subject covering the core syllabus of ${name}.`,
    department_id: DEPT_ID,
    semester_id: "demo-sem-5",
    credits,
    is_active: true,
    created_by: "demo-staff",
    created_at: NOW,
    updated_at: NOW,
    department_name: DEPT_NAME,
    department_code: "AIDS",
    semester_number: 5,
    semester_name: "Semester 5",
    academic_year_name: "2026–2027",
    subject_category: "Professional Core",
  };
}


/* ------------------------------------------------------------------ */
/* AD3501 Deep Learning — Anna University Regulation 2021, AIDS,      */
/* III Year / V Semester. Real units, topics and CO mapping (CO1–CO5 */
/* mapped one-to-one to Units 1–5) so upload dropdowns, documents    */
/* and demo question generation use the actual syllabus instead of   */
/* generic placeholder units. The internal id stays "demo-sub-ml"    */
/* for backward compatibility with saved demo state/links.           */
/* ------------------------------------------------------------------ */

export const DEEP_LEARNING_SUBJECT_ID = "demo-sub-ml";

export const DEEP_LEARNING_UNITS: {
  title: string;
  courseOutcome: string;
  topics: string[];
}[] = [
  {
    title: "Deep Networks Basics",
    courseOutcome: "CO1",
    topics: [
      "Linear Algebra: Scalars, Vectors, Matrices and Tensors",
      "Probability Distributions",
      "Gradient-based Optimization",
      "Machine Learning Basics: Capacity, Overfitting and Underfitting",
      "Hyperparameters and Validation Sets",
      "Estimators, Bias and Variance",
      "Stochastic Gradient Descent",
      "Challenges Motivating Deep Learning",
      "Deep Feedforward Networks",
      "Regularization and Optimization",
    ],
  },
  {
    title: "Convolutional Neural Networks",
    courseOutcome: "CO2",
    topics: [
      "Convolution Operation",
      "Sparse Interactions, Parameter Sharing and Equivariance",
      "Pooling",
      "Convolution Variants: Strided, Tiled, Transposed and Dilated Convolutions",
      "CNN Learning: Nonlinearity Functions",
      "Loss Functions and Regularization",
      "Optimizers and Gradient Computation",
    ],
  },
  {
    title: "Recurrent Neural Networks",
    courseOutcome: "CO3",
    topics: [
      "Unfolding Computational Graphs",
      "RNN Design Patterns: Acceptor, Encoder, Transducer",
      "Gradient Computation in RNN",
      "Sequence Modelling Conditioned on Contexts",
      "Bidirectional RNN and Sequence-to-Sequence RNN",
      "Deep Recurrent Networks and Recursive Neural Networks",
      "Long-Term Dependencies and Vanishing Gradient Problem",
      "Leaky Units: Skip Connections and Dropout",
      "Gated Architecture: LSTM",
    ],
  },
  {
    title: "Model Evaluation",
    courseOutcome: "CO4",
    topics: [
      "Performance Metrics: Accuracy, Precision, Recall, F1-Score, Confusion Matrix, ROC and AUC",
      "Baseline Models",
      "Hyperparameters: Manual Hyperparameter Tuning",
      "Automatic Hyperparameter Tuning",
      "Grid Search and Random Search",
      "Debugging Strategies for Deep Learning Models",
    ],
  },
  {
    title: "Autoencoders and Generative Models",
    courseOutcome: "CO5",
    topics: [
      "Autoencoders: Undercomplete Autoencoders",
      "Regularized Autoencoders",
      "Stochastic Encoders and Decoders",
      "Learning with Autoencoders",
      "Deep Generative Models",
      "Variational Autoencoders (VAE)",
      "Generative Adversarial Networks (GAN)",
    ],
  },
];

export const DEEP_LEARNING_COURSE_OUTCOMES = [
  "Explain deep network basics, optimization and regularization concepts.",
  "Design and analyse convolutional neural networks for image tasks.",
  "Apply recurrent neural networks and LSTM for sequence modelling.",
  "Evaluate deep learning models using performance metrics and hyperparameter tuning.",
  "Explain autoencoders and generative models including VAE and GAN.",
];

export const subjects = [
  subject(
    DEEP_LEARNING_SUBJECT_ID,
    "AD3501",
    "Deep Learning",
    3,
    "Anna University Regulation 2021 — Artificial Intelligence and Data Science, III Year / V Semester. Deep networks, CNN, RNN, model evaluation, autoencoders and generative models (Demo subject with the real AD3501 syllabus units and topics)."
  ),
  subject("demo-sub-dv", "AD3301", "Data Visualization", 3),
  subject("demo-sub-dbms", "CS3402", "Database Management Systems"),
  subject("demo-sub-cn", "CS3591", "Computer Networks", 3),
];

export function unitsFor(subjectId: string) {
  if (subjectId === DEEP_LEARNING_SUBJECT_ID) {
    return DEEP_LEARNING_UNITS.map((unit, i) => ({
      id: `${subjectId}-unit-${i + 1}`,
      subject_id: subjectId,
      unit_number: i + 1,
      unit_title: unit.title,
      description: `${unit.courseOutcome} — ${unit.topics.join("; ")}.`,
      display_order: i + 1,
      created_at: NOW,
      updated_at: NOW,
    }));
  }
  const titles = [
    "Foundations and Core Concepts",
    "Methods and Techniques",
    "Applications and Case Studies",
    "Advanced Topics",
    "Revision and Assessment",
  ];
  return titles.map((title, i) => ({
    id: `${subjectId}-unit-${i + 1}`,
    subject_id: subjectId,
    unit_number: i + 1,
    unit_title: title,
    description: `Demo unit ${i + 1} for guided exploration.`,
    display_order: i + 1,
    created_at: NOW,
    updated_at: NOW,
  }));
}

export function topicsFor(unitId: string) {
  const dlUnit = unitId.match(
    new RegExp(`^${DEEP_LEARNING_SUBJECT_ID}-unit-(\\d+)$`)
  );
  const names = dlUnit
    ? (DEEP_LEARNING_UNITS[Number(dlUnit[1]) - 1]?.topics ?? [])
    : ["Key definitions", "Worked examples", "Common exam patterns"];
  return names.map((name, i) => ({
    id: `${unitId}-topic-${i + 1}`,
    unit_id: unitId,
    topic_name: name,
    description: null as string | null,
    display_order: i + 1,
    created_at: NOW,
    updated_at: NOW,
  }));
}

export function courseOutcomesFor(subjectId: string) {
  return [1, 2, 3, 4, 5].map((n) => ({
    id: `${subjectId}-co-${n}`,
    subject_id: subjectId,
    co_code: `CO${n}`,
    description:
      subjectId === DEEP_LEARNING_SUBJECT_ID
        ? DEEP_LEARNING_COURSE_OUTCOMES[n - 1]
        : `Apply core concept ${n} to solve structured academic problems.`,
    created_at: NOW,
    updated_at: NOW,
  }));
}

export const documents = [
  {
    id: "demo-doc-ad3501-syllabus",
    subjectId: DEEP_LEARNING_SUBJECT_ID,
    unitId: null as string | null,
    documentType: "syllabus",
    originalFileName: "AD3501-Deep-Learning-Syllabus.pdf",
    mimeType: "application/pdf",
    fileSize: 24_000,
    uploadedBy: "demo-staff",
    processingStatus: "completed",
    processingError: null,
    pageCount: 2,
    isApproved: true,
    createdAt: NOW,
    updatedAt: NOW,
    processedAt: NOW,
    syllabusDetection: {
      status: "detected",
      detectedUnitCount: DEEP_LEARNING_UNITS.length,
      detectedTopicCount: DEEP_LEARNING_UNITS.reduce(
        (sum, unit) => sum + unit.topics.length,
        0
      ),
      units: DEEP_LEARNING_UNITS.map((unit, i) => ({
        unitNumber: i + 1,
        title: unit.title,
        topics: unit.topics,
        courseOutcome: unit.courseOutcome,
      })),
      message:
        "Syllabus understood: detected 5 units and 39 topics for AD3501 Deep Learning. Question papers are generated from these units and topics.",
    },
  },
  ...subjects.map((s, i) => ({
    id: `demo-doc-${i + 1}`,
    subjectId: s.id,
    unitId: `${s.id}-unit-1` as string | null,
    documentType: "staff_notes",
    originalFileName:
      s.id === DEEP_LEARNING_SUBJECT_ID
        ? "AD3501-Deep-Learning-Unit-1-Deep-Networks-Basics-notes.pdf"
        : `${s.subject_code}-unit-notes.pdf`,
    mimeType: "application/pdf",
    fileSize: 482_000,
    uploadedBy: "demo-staff",
    processingStatus: "completed",
    processingError: null,
    pageCount: 24,
    isApproved: true,
    createdAt: NOW,
    updatedAt: NOW,
    processedAt: NOW,
  })),
];

export const citation = {
  documentId: "demo-doc-1",
  documentName: "AD3501-Deep-Learning-Unit-1-Deep-Networks-Basics-notes.pdf",
  pageNumber: 4,
  slideNumber: null,
  excerpt: "Demo excerpt from approved AD3501 Deep Learning material: overfitting, validation sets and regularization in deep feedforward networks.",
  similarity: 0.87,
};

export const notes = subjects.slice(0, 3).map((s, i) => ({
  id: `demo-note-${i + 1}`,
  student_id: "demo-student",
  subject_id: s.id,
  unit_id: `${s.id}-unit-1`,
  topic_id: null,
  topic_text:
      s.id === DEEP_LEARNING_SUBJECT_ID
        ? "Deep Feedforward Networks, Overfitting and Regularization"
        : "Core concepts revision",
  output_type: "exam_notes",
  detail_level: "medium",
  language: "english",
  content:
    `## ${s.subject_name} — Demo Exam Notes\n\n` +
    "These are sample notes shown in Demo Mode.\n\n" +
    "- Start with the core definitions and notation.\n" +
    "- Work through one solved example step by step.\n" +
    "- Finish with common exam patterns and revision checks.",
  citations: [citation],
  created_at: NOW,
}));

export const generatedQuestions = subjects.slice(0, 3).map((s, i) => ({
  id: `demo-gq-${i + 1}`,
  student_id: "demo-student",
  subject_id: s.id,
  unit_id: `${s.id}-unit-1`,
  topic_id: null,
  marks: [2, 5, 13][i],
  difficulty: ["easy", "medium", "hard"][i],
  question_text: `Explain the core principles of ${s.subject_name} with a suitable example. (Demo question)`,
  relevance_label: "high_relevance",
  citations: [citation],
  created_at: NOW,
}));

export const quizQuestions = [
  {
    id: "demo-qq-1",
    quiz_id: "demo-quiz-1",
    question_text: "Which option best describes overfitting in a deep network?",
    question_type: "mcq",
    options: [
      "Low training error but poor performance on unseen data",
      "Equal error on training and test data",
      "Training without any data",
      "Using a validation set for hyperparameter tuning",
    ],
    correct_answer: ["Low training error but poor performance on unseen data"],
    explanation: "Overfitting means the model memorises training data and generalises poorly; validation sets and regularization help control it.",
    topic_label: "Overfitting and Underfitting",
    display_order: 1,
    source: "manual",
  },
  {
    id: "demo-qq-2",
    quiz_id: "demo-quiz-1",
    question_text: "A validation set helps tune hyperparameters and estimate performance on unseen data.",
    question_type: "true_false",
    options: null,
    correct_answer: true,
    explanation: "Held-out validation data gives a fairer estimate of generalisation while tuning hyperparameters.",
    topic_label: "Hyperparameters and Validation Sets",
    display_order: 2,
    source: "manual",
  },
  {
    id: "demo-qq-3",
    quiz_id: "demo-quiz-1",
    question_text: "Which technique directly penalises large weights to reduce overfitting?",
    question_type: "mcq",
    options: ["L2 regularization", "Increasing model capacity only", "Removing the validation set", "Larger batch size only"],
    correct_answer: ["L2 regularization"],
    explanation: "L2 regularization adds a weight-decay penalty that discourages overly large weights.",
    topic_label: "Regularization and Optimization",
    display_order: 3,
    source: "ai_generated",
  },
];

export function quiz(id: string, subjectId: string, title: string, status = "published") {
  return {
    id,
    student_id: null,
    subject_id: subjectId,
    unit_id: `${subjectId}-unit-1`,
    topic_id: null,
    quiz_type: "mixed",
    difficulty: "medium",
    question_count: quizQuestions.length,
    time_limit_minutes: 15,
    created_by: "demo-staff",
    title,
    instructions: "Demo quiz — answer all questions.",
    status,
    start_at: null,
    end_at: null,
    attempt_limit: 3,
    shuffle_questions: false,
    shuffle_options: false,
    published_at: NOW,
    created_at: NOW,
  };
}

export const quizzes = [
  quiz("demo-quiz-1", "demo-sub-ml", "Deep Learning — Unit 1 Deep Networks Basics Check"),
  quiz("demo-quiz-2", "demo-sub-dv", "Data Visualization — Visual Encoding"),
  quiz("demo-quiz-3", "demo-sub-dbms", "Database Management Systems — Normalisation Check"),
  quiz("demo-quiz-4", "demo-sub-cn", "Computer Networks — TCP/IP Basics Check"),
];

export const attempt = {
  id: "demo-attempt-1",
  quiz_id: "demo-quiz-1",
  student_id: "demo-student",
  started_at: NOW,
  submitted_at: NOW,
  score: 2,
  total_questions: 3,
  correct_count: 2,
  wrong_count: 1,
  percentage: "66.67",
  subject_id: "demo-sub-ml",
  quiz_difficulty: "medium",
};

export const questionBank = [2, 5, 13].map((marks, i) => ({
  id: `demo-qb-${i + 1}`,
  subject_id: "demo-sub-ml",
  unit_id: "demo-sub-ml-unit-1",
  topic_id: null,
  question_text: [
      "Define overfitting and underfitting in deep networks. (Demo question)",
      "Explain hyperparameters, validation sets, bias and variance with an example. (Demo question)",
      "Discuss deep feedforward networks, stochastic gradient descent and regularization in detail. (Demo question)",
    ][i],
  marks,
  difficulty: ["easy", "medium", "hard"][i],
  bloom_level: ["L1", "L2", "L4"][i],
  course_outcome_id: "demo-sub-ml-co-1",
  question_type: marks === 2 ? "short_answer" : "descriptive",
  source: "manual",
  source_document_id: null,
  created_by: "demo-staff",
  is_approved: true,
  is_active: true,
  usage_count: i + 1,
  last_used_at: NOW,
  created_at: NOW,
  updated_at: NOW,
}));

/* ------------------------------------------------------------------ */
/* Demo question-paper generation                                      */
/*                                                                     */
/* Root cause of "100 marks selected, 50 generated": demo generation   */
/* ignored the request body and always returned one static paper with  */
/* maximum_marks 50 (whose questions summed to only 20). Generation    */
/* now honours maximumMarks / maxMarks (default: the existing 50),     */
/* the configured sections, department and CO selection/distribution,  */
/* and auto-balances question marks so they sum EXACTLY to the         */
/* requested maximum for 50 / 75 / 100 / custom totals.                */
/* ------------------------------------------------------------------ */

type DemoBody = Record<string, unknown>;

function demoPositiveInt(value: unknown): number | null {
  const num = typeof value === "string" ? Number(value) : value;
  return typeof num === "number" && Number.isInteger(num) && num > 0
    ? num
    : null;
}

function demoString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Per-question marks summing exactly to maximumMarks (2-mark shorts + longs). */
export function allocateDemoQuestionMarks(maximumMarks: number): number[] {
  if (maximumMarks < 10) {
    const marks: number[] = [];
    let remaining = maximumMarks;
    while (remaining > 2) {
      marks.push(2);
      remaining -= 2;
    }
    marks.push(remaining);
    return marks;
  }
  const shortCount = maximumMarks >= 40 ? 10 : 5;
  const remainder = maximumMarks - shortCount * 2;
  const longCount = remainder >= 30 ? 5 : remainder >= 15 ? 3 : 2;
  const base = Math.floor(remainder / longCount);
  const extra = remainder - base * longCount;
  return [
    ...Array.from({ length: shortCount }, () => 2),
    ...Array.from({ length: longCount }, (_, i) => base + (i < extra ? 1 : 0)),
  ];
}

/** Scale question marks proportionally (largest remainder) to an exact total. */
function scaleDemoQuestionMarks(marks: number[], maximumMarks: number): number[] {
  const total = marks.reduce((a, b) => a + b, 0);
  if (total === maximumMarks) return [...marks];
  if (total <= 0 || marks.length === 0) return allocateDemoQuestionMarks(maximumMarks);
  const exact = marks.map((m) => (m / total) * maximumMarks);
  const scaled = exact.map((v) => Math.max(1, Math.floor(v)));
  let assigned = scaled.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac)
    .map((entry) => entry.i);
  let cursor = 0;
  while (assigned < maximumMarks) {
    scaled[order[cursor % order.length]] += 1;
    assigned += 1;
    cursor += 1;
  }
  while (assigned > maximumMarks) {
    const idx = order
      .slice()
      .reverse()
      .find((i) => scaled[i] > 1);
    if (idx === undefined) break;
    scaled[idx] -= 1;
    assigned -= 1;
  }
  return scaled;
}

const DEMO_CO_PRESETS: Record<string, string[]> = {
  balanced_co1_co5: ["CO1", "CO2", "CO3", "CO4", "CO5"],
  co1_co3_focus: ["CO1", "CO2", "CO3"],
  co3_co5_focus: ["CO3", "CO4", "CO5"],
};

/** Normalise a CO code ("CO4") or id to the subject's demo CO id. */
function demoCoId(subjectId: string, ref: string): string {
  const code = ref.trim().toUpperCase().match(/^CO\s*-?\s*(\d+)$/);
  return code ? `${subjectId}-co-${code[1]}` : ref;
}

function demoCoRefs(
  body: DemoBody,
  subjectId: string
): { refs: string[]; distribution: Record<string, number> | null } {
  const distributionRaw =
    (body.courseOutcomeDistribution as DemoBody | null) ??
    (body.coDistribution as DemoBody | null) ??
    null;
  const distribution: Record<string, number> | null =
    distributionRaw && typeof distributionRaw === "object" && !Array.isArray(distributionRaw)
      ? Object.fromEntries(
          (
            Object.entries(distributionRaw).filter(
              ([, v]) => typeof v === "number" && v > 0
            ) as [string, number][]
          ).map(([key, v]) => [demoCoId(subjectId, key), v])
        )
      : null;
  const refs: string[] = [];
  const pushRef = (value: unknown) => {
    const raw =
      demoString(value) ??
      (value && typeof value === "object"
        ? demoString(
            (value as DemoBody).id ??
              (value as DemoBody).coId ??
              (value as DemoBody).code ??
              (value as DemoBody).coCode ??
              (value as DemoBody).co_code
          )
        : null);
    const ref = raw ? demoCoId(subjectId, raw) : null;
    if (ref && !refs.includes(ref)) refs.push(ref);
  };
  // Explicit selection wins: selectedCOs (codes from the wizard) and
  // courseOutcomeIds (ids derived from the same selection) describe the
  // same set; coPreset/fixedCOs are the fallback when neither is sent.
  if (Array.isArray(body.selectedCOs)) body.selectedCOs.forEach(pushRef);
  if (Array.isArray(body.courseOutcomeIds)) body.courseOutcomeIds.forEach(pushRef);
  if (Array.isArray(body.coSelection)) body.coSelection.forEach(pushRef);
  if (refs.length === 0) {
    const preset = demoString(body.coPreset);
    const presetCodes = preset ? DEMO_CO_PRESETS[preset] : undefined;
    if (presetCodes) presetCodes.forEach(pushRef);
    else if (Array.isArray(body.fixedCOs)) body.fixedCOs.forEach(pushRef);
  }
  if (distribution) Object.keys(distribution).forEach(pushRef);
  return { refs, distribution: distribution && Object.keys(distribution).length ? distribution : null };
}

export interface DemoQuestionPaperBundle {
  paper: Record<string, unknown> & { id: string; maximum_marks: number };
  sections: Record<string, unknown>[];
  questions: Record<string, unknown>[];
  answerKeys: Record<string, unknown>[];
}

const DEMO_QUESTION_CONTEXTS = [
  "a hospital triage desk sorting incoming patient records",
  "a factory store tracking spare parts and reorder levels",
  "a college timetable office resolving room and faculty clashes",
  "a weather station validating daily sensor readings",
  "an online bookstore recommending titles from purchase history",
  "a city traffic cell timing signals at busy junctions",
  "a municipal water board detecting leakage in supply lines",
  "a central library managing reservations and overdue returns",
  "a farm cooperative scheduling irrigation from soil readings",
  "a bank monitoring transactions for unusual spending patterns",
  "a railway helpdesk predicting platform crowding at peak hours",
  "a school office grouping students for remedial sessions",
];

const DEMO_ANGLE_BLOOM: Record<QuestionAngle, string> = {
  define: "L1",
  compare: "L2",
  apply: "L3",
  numerical: "L3",
  scenario: "L4",
  design: "L6",
  justify: "L5",
};

function demoQuestionText(
  angle: QuestionAngle,
  subtopic: string,
  unitTitle: string,
  context: string,
  seed: number
): string {
  const firstValue = 12 + ((seed * 7) % 68);
  const secondValue = 3 + ((seed * 5) % 17);
  switch (angle) {
    case "compare":
      return `Compare the approaches within ${subtopic} (${unitTitle}) for ${context}, using clear criteria, similarities, differences and a reasoned preference. (Demo question)`;
    case "apply":
      return `Apply ${subtopic} (${unitTitle}) to ${context}: outline the steps, inputs and checks needed to complete the task correctly. (Demo question)`;
    case "numerical":
      return `For ${context}, ${firstValue} records are processed in ${secondValue} batches using ${subtopic} (${unitTitle}). Calculate the per-batch load and interpret what the result means. (Demo question)`;
    case "scenario":
      return `Scenario: ${context} faces a sudden failure linked to ${subtopic} (${unitTitle}). Analyse the likely causes and propose a corrective plan with priorities. (Demo question)`;
    case "design":
      return `Design a practical solution based on ${subtopic} (${unitTitle}) for ${context}, specifying components, workflow, safeguards and evaluation criteria. (Demo question)`;
    case "justify":
      return `Justify whether ${subtopic} (${unitTitle}) is the right choice for ${context}, weighing benefits, limitations, risks and alternatives. (Demo question)`;
    default:
      return `Define ${subtopic} (${unitTitle}), state its purpose and key properties, and illustrate it through ${context}. (Demo question)`;
  }
}

type DemoDifficulty = "easy" | "medium" | "hard";
const DEMO_DIFFICULTIES: DemoDifficulty[] = ["easy", "medium", "hard"];

/** Wizard difficulty target (percent), normalised to total 100. */
function demoDifficultyTarget(
  body: DemoBody
): Record<DemoDifficulty, number> {
  const raw =
    body.difficultyDistribution && typeof body.difficultyDistribution === "object"
      ? (body.difficultyDistribution as DemoBody)
      : body.difficulty_distribution &&
          typeof body.difficulty_distribution === "object"
        ? (body.difficulty_distribution as DemoBody)
        : null;
  const fallback: Record<DemoDifficulty, number> = {
    easy: 30,
    medium: 50,
    hard: 20,
  };
  if (!raw) return fallback;
  const values = DEMO_DIFFICULTIES.map((key) => {
    const value = Number(raw[key]);
    return Number.isFinite(value) && value > 0 ? value : 0;
  });
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return fallback;
  const target = Object.fromEntries(
    DEMO_DIFFICULTIES.map((key, i) => [
      key,
      Math.round((values[i] / total) * 1000) / 10,
    ])
  ) as Record<DemoDifficulty, number>;
  // Keep the reported target summing to exactly 100 after rounding.
  const drift =
    Math.round(
      (100 - DEMO_DIFFICULTIES.reduce((sum, key) => sum + target[key], 0)) * 10
    ) / 10;
  if (drift !== 0) {
    const largest = DEMO_DIFFICULTIES.reduce((a, b) =>
      target[a] >= target[b] ? a : b
    );
    target[largest] = Math.round((target[largest] + drift) * 10) / 10;
  }
  return target;
}

/**
 * Assign a difficulty to every question so the marks-weighted split is
 * as close to the target as the question marks allow. (Cycling
 * easy/medium/hard by position ignored marks: 10x2 + 5x16 at a
 * 30/50/20 target produced 24/38/38.) Small DP over easy/medium mark
 * sums; a tiny penalty keeps difficulties spread through the paper
 * instead of clustered when several splits are equally close.
 */
function assignDemoDifficulties(
  marks: number[],
  target: Record<DemoDifficulty, number>
): DemoDifficulty[] {
  const total = marks.reduce((sum, value) => sum + value, 0);
  if (marks.length === 0 || total <= 0) return marks.map(() => "medium");

  // Preferred spread sequence (largest-deficit / Bresenham style).
  const preferred: DemoDifficulty[] = [];
  const preferredCounts: Record<DemoDifficulty, number> = {
    easy: 0,
    medium: 0,
    hard: 0,
  };
  for (let i = 0; i < marks.length; i += 1) {
    const pick = DEMO_DIFFICULTIES.reduce((a, b) =>
      (target[a] / 100) * (i + 1) - preferredCounts[a] >=
      (target[b] / 100) * (i + 1) - preferredCounts[b]
        ? a
        : b
    );
    preferred.push(pick);
    preferredCounts[pick] += 1;
  }

  interface DpState {
    cost: number;
    prevKey: string | null;
    choice: DemoDifficulty | null;
  }
  const layers: Map<string, DpState>[] = [
    new Map([["0,0", { cost: 0, prevKey: null, choice: null }]]),
  ];
  marks.forEach((mark, i) => {
    const prev = layers[layers.length - 1];
    const next = new Map<string, DpState>();
    for (const [key, state] of prev) {
      const [easy, medium] = key.split(",").map(Number);
      for (const choice of DEMO_DIFFICULTIES) {
        const nextKey = `${easy + (choice === "easy" ? mark : 0)},${
          medium + (choice === "medium" ? mark : 0)
        }`;
        const cost = state.cost + (choice === preferred[i] ? 0 : 0.01);
        const existing = next.get(nextKey);
        if (!existing || cost < existing.cost) {
          next.set(nextKey, { cost, prevKey: key, choice });
        }
      }
    }
    layers.push(next);
  });

  const targetMarks = DEMO_DIFFICULTIES.map(
    (key) => (target[key] / 100) * total
  );
  let bestKey = "";
  let bestCost = Number.POSITIVE_INFINITY;
  for (const [key, state] of layers[layers.length - 1]) {
    const [easy, medium] = key.split(",").map(Number);
    const sums = [easy, medium, total - easy - medium];
    const deviation = sums.reduce(
      (sum, value, i) => sum + (value - targetMarks[i]) ** 2,
      0
    );
    const cost = deviation + state.cost;
    if (cost < bestCost) {
      bestCost = cost;
      bestKey = key;
    }
  }

  const assigned: DemoDifficulty[] = new Array(marks.length);
  let key: string | null = bestKey;
  for (let i = marks.length; i >= 1; i -= 1) {
    const state: DpState = layers[i].get(key as string)!;
    assigned[i - 1] = state.choice as DemoDifficulty;
    key = state.prevKey;
  }
  return assigned;
}

/** Local calendar date (YYYY-MM-DD) for the generated demo paper. */
function demoCurrentDate(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function buildDemoQuestionPaper(
  body: DemoBody = {},
  setIndex = 0,
  sharedTracker: CrossSetQuestionTracker = new CrossSetQuestionTracker()
): DemoQuestionPaperBundle {
  const maximumMarks =
    demoPositiveInt(body.maximumMarks) ??
    demoPositiveInt(body.maxMarks) ??
    demoPositiveInt(body.totalMarks) ??
    50;
  const subjectId =
    demoString(body.subjectId) ?? demoString(body.subject_id) ?? "demo-sub-ml";
  const paperId = setIndex === 0 ? "demo-paper-1" : `demo-paper-${setIndex + 1}`;

  // Department: explicit name wins, then departmentId lookup, then default.
  const departmentIdInput =
    demoString(body.departmentId) ?? demoString(body.department_id);
  const departmentById = departments.find((d) => d.id === departmentIdInput);
  const departmentName =
    demoString(body.departmentName) ??
    demoString(body.department_name) ??
    demoString(body.department) ??
    departmentById?.name ??
    DEPT_NAME;
  const departmentId = departmentById?.id ?? departmentIdInput ?? DEPT_ID;

  // Question specs from configured sections, else a default exact pattern.
  interface Spec { sectionName: string; marks: number; answerRule: string; answerAnyCount: number | null; internalChoice: boolean }
  const warnings: string[] = [];
  let specs: Spec[] = [];
  const sectionInputs = Array.isArray(body.sections) ? body.sections : [];
  for (const raw of sectionInputs) {
    if (!raw || typeof raw !== "object") continue;
    const section = raw as DemoBody;
    const count = demoPositiveInt(section.questionCount);
    const marksPerQuestion = demoPositiveInt(section.marksPerQuestion);
    if (!count || !marksPerQuestion) continue;
    for (let i = 0; i < count; i += 1) {
      specs.push({
        sectionName: demoString(section.sectionName) ?? "Part A",
        marks: marksPerQuestion,
        answerRule: section.answerRule === "answer_any" ? "answer_any" : "answer_all",
        answerAnyCount: demoPositiveInt(section.answerAnyCount),
        internalChoice: Boolean(section.internalChoice),
      });
    }
  }
  if (specs.length === 0) {
    let partIndex = 0;
    let previousMarks: number | null = null;
    specs = allocateDemoQuestionMarks(maximumMarks).map((marks) => {
      if (previousMarks !== null && marks !== previousMarks) partIndex += 1;
      previousMarks = marks;
      return {
        sectionName: `Part ${String.fromCharCode(65 + partIndex)}`,
        marks,
        answerRule: "answer_all",
        answerAnyCount: null,
        internalChoice: false,
      };
    });
  } else {
    const printedTotal = specs.reduce((sum, spec) => sum + spec.marks, 0);
    if (maximumMarks < specs.length) {
      // Fewer marks than configured questions: keep one 1-mark question
      // per mark so the total still equals the requested maximum.
      specs = specs.slice(0, maximumMarks).map((spec) => ({ ...spec, marks: 1 }));
      warnings.push(
        `Configured sections had more questions than the ${maximumMarks}-mark maximum; generated ${maximumMarks} 1-mark question(s). (Demo Mode)`
      );
    } else if (printedTotal !== maximumMarks) {
      const scaled = scaleDemoQuestionMarks(
        specs.map((spec) => spec.marks),
        maximumMarks
      );
      specs = specs.map((spec, i) => ({ ...spec, marks: scaled[i] }));
      warnings.push(
        `Section pattern totalled ${printedTotal} marks for a ${maximumMarks}-mark paper; question marks were auto-balanced so the generated total equals ${maximumMarks} marks. (Demo Mode)`
      );
    }
  }

  // Course outcomes: selection / distribution from the payload, else defaults.
  const { refs: coRefs, distribution: coDistribution } = demoCoRefs(body, subjectId);
  const defaultCos = courseOutcomesFor(subjectId);
  const effectiveCoRefs = coRefs.length ? coRefs : defaultCos.map((co) => co.id);
  const coForQuestion: string[] = [];
  if (coDistribution && coRefs.length) {
    const counts = scaleDemoQuestionMarks(
      coRefs.map((ref) => Math.max(1, Math.round(coDistribution[ref] ?? 0))),
      specs.length
    );
    coRefs.forEach((ref, i) => {
      for (let n = 0; n < counts[i]; n += 1) coForQuestion.push(ref);
    });
    while (coForQuestion.length < specs.length) coForQuestion.push(coRefs[0]);
    coForQuestion.length = specs.length;
  } else {
    specs.forEach((_, i) => coForQuestion.push(effectiveCoRefs[i % effectiveCoRefs.length]));
  }

  const units = unitsFor(subjectId);
  // AD3501 maps CO1–CO5 one-to-one to Units 1–5: when the unit's CO is
  // in the selected set, questions from that unit carry that CO.
  if (subjectId === DEEP_LEARNING_SUBJECT_ID && !coDistribution) {
    specs.forEach((_, i) => {
      const unitCo = `${subjectId}-co-${(i % units.length) + 1}`;
      if (effectiveCoRefs.includes(unitCo)) coForQuestion[i] = unitCo;
    });
  }
  const difficultyTarget = demoDifficultyTarget(body);
  const difficultyForQuestion = assignDemoDifficulties(
    specs.map((spec) => spec.marks),
    difficultyTarget
  );
  // Generated papers are stamped with the actual current date/time,
  // not the fixed sample-data date.
  const generatedAt = new Date().toISOString();
  const blooms = ["L1", "L2", "L4"];
  const sectionIdByName = new Map<string, string>();
  const sections: Record<string, unknown>[] = [];
  for (const spec of specs) {
    if (!sectionIdByName.has(spec.sectionName)) {
      const id = `${paperId}-section-${sections.length + 1}`;
      sectionIdByName.set(spec.sectionName, id);
      sections.push({
        id,
        question_paper_id: paperId,
        section_name: spec.sectionName,
        display_order: sections.length + 1,
        answer_rule: spec.answerRule,
        answer_any_count: spec.answerAnyCount,
        marks_per_question: spec.marks,
        created_at: generatedAt,
      });
    }
  }

  // Strictly disjoint sets + subtopic expansion: one shared tracker
  // across Set A/B/C rejects shared ids, exact text and near-duplicates
  // (token-Jaccard >= 0.72); few demo topics are expanded into many
  // subtopics and each question gets a varied angle/context/values.
  const expandedByUnit = new Map<string, string[]>();
  const unitOccurrence = new Map<string, number>();
  const questions = specs.map((spec, i) => {
    const unit = units[i % units.length];
    if (!expandedByUnit.has(unit.id)) {
      expandedByUnit.set(
        unit.id,
        expandDemoSubtopics(
          topicsFor(unit.id).map((topic) => topic.topic_name),
          48
        )
      );
    }
    const expanded = expandedByUnit.get(unit.id)!;
    const occurrence = unitOccurrence.get(unit.id) ?? 0;
    unitOccurrence.set(unit.id, occurrence + 1);
    const questionBankId = `demo-qb-set-${setIndex + 1}-q-${i + 1}`;

    let chosen: { text: string; subtopic: string; angle: QuestionAngle } | null =
      null;
    for (let attempt = 0; attempt < 120 && !chosen; attempt += 1) {
      const subtopic =
        expanded[
          (occurrence + setIndex * 3 + attempt) % expanded.length
        ];
      const angle =
        QUESTION_ANGLES[
          (i + setIndex * 2 + attempt) % QUESTION_ANGLES.length
        ];
      const context =
        DEMO_QUESTION_CONTEXTS[
          (sharedTracker.size + attempt) % DEMO_QUESTION_CONTEXTS.length
        ];
      const text = demoQuestionText(
        angle,
        subtopic,
        unit.unit_title,
        context,
        sharedTracker.size + attempt + 1
      );
      if (
        sharedTracker.add({ questionBankId, text }) === null
      ) {
        chosen = { text, subtopic, angle };
      }
    }
    if (!chosen) {
      throw new Error(
        `Could not complete strictly disjoint demo question sets: question ${i + 1} of Set ${String.fromCharCode(65 + setIndex)} could not be filled without repeating an earlier set. No repeated question was substituted; reduce the number of sets or questions. (Demo Mode)`
      );
    }

    return {
      id: setIndex === 0 ? `demo-paper-q-${i + 1}` : `${paperId}-q-${i + 1}`,
      question_paper_id: paperId,
      section_id: sectionIdByName.get(spec.sectionName),
      question_bank_id: questionBankId,
      question_number: i + 1,
      question_text: chosen.text,
      marks: spec.marks,
      unit_id: unit.id,
      topic_id:
        topicsFor(unit.id)[occurrence % Math.max(1, topicsFor(unit.id).length)]
          ?.id ?? null,
      subtopic: chosen.subtopic,
      question_angle: chosen.angle,
      difficulty: difficultyForQuestion[i],
      bloom_level: DEMO_ANGLE_BLOOM[chosen.angle] ?? blooms[i % blooms.length],
      course_outcome_id: coForQuestion[i],
      internal_choice_group: spec.internalChoice
        ? `${spec.sectionName}:${i + 1}`
        : null,
      display_order: i + 1,
      created_at: generatedAt,
      updated_at: generatedAt,
    };
  });

  const achieved = questions.reduce((sum, q) => sum + (q.marks as number), 0);
  const sectionTotals = sections.map((section) => {
    const sectionQuestions = questions.filter((q) => q.section_id === section.id);
    const total = sectionQuestions.reduce((sum, q) => sum + (q.marks as number), 0);
    return { sectionName: section.section_name, requested: total, achieved: total };
  });
  // Keyed by unit id (backend format) so the detail page can resolve
  // "Unit N" labels; label keys rendered as "-: 20/20" chips.
  const unitDistribution: Record<string, number> = {};
  questions.forEach((q) => {
    const unitId = q.unit_id as string;
    unitDistribution[unitId] = (unitDistribution[unitId] ?? 0) + (q.marks as number);
  });
  const coveredCos = [...new Set(coForQuestion)];
  const difficultyAchieved: Record<DemoDifficulty, number> = {
    easy: 0,
    medium: 0,
    hard: 0,
  };
  questions.forEach((q) => {
    difficultyAchieved[q.difficulty as DemoDifficulty] +=
      ((q.marks as number) / maximumMarks) * 100;
  });
  DEMO_DIFFICULTIES.forEach((key) => {
    difficultyAchieved[key] = Math.round(difficultyAchieved[key] * 10) / 10;
  });
  if (
    DEMO_DIFFICULTIES.some(
      (key) => Math.abs(difficultyAchieved[key] - difficultyTarget[key]) > 0.05
    )
  ) {
    const split = (values: Record<DemoDifficulty, number>) =>
      DEMO_DIFFICULTIES.map((key) => `${key} ${values[key]}%`).join(", ");
    warnings.push(
      `Difficulty target (${split(difficultyTarget)}) cannot be matched exactly with these question marks; closest achievable split generated (${split(difficultyAchieved)}). (Demo Mode)`
    );
  }
  const coAchieved: Record<string, number> = {};
  questions.forEach((q) => {
    const key = q.course_outcome_id as string;
    coAchieved[key] =
      (coAchieved[key] ?? 0) + ((q.marks as number) / maximumMarks) * 100;
  });
  Object.keys(coAchieved).forEach((key) => {
    coAchieved[key] = Math.round(coAchieved[key]);
  });

  const paper: DemoQuestionPaperBundle["paper"] = {
    id: paperId,
    staff_id: "demo-staff",
    subject_id: subjectId,
    template_id: null,
    exam_title:
      demoString(body.examTitle) ??
      demoString(body.exam_title) ??
      "Internal Assessment Test I (Demo)",
    exam_type: demoString(body.examType) ?? "Internal Assessment",
    department_id: departmentId,
    department_name: departmentName,
    faculty_display_name:
      demoString(body.facultyDisplayName) ?? "Dr. Meera Nair",
    internal_test_number: demoString(body.internalTestNumber) ?? "I",
    source_mode: demoString(body.sourceMode) ?? "notes",
    unit_source_selection: Array.isArray(body.unitSourceSelection)
      ? body.unitSourceSelection
      : [],
    year_label: demoString(body.yearLabel) ?? "III Year",
    semester_label: demoString(body.semesterLabel) ?? "Semester 5",
    exam_date:
      demoString(body.examDate) ??
      demoString(body.exam_date) ??
      demoCurrentDate(),
    duration_minutes: demoPositiveInt(body.durationMinutes) ?? 90,
    maximum_marks: maximumMarks,
    instructions:
      demoString(body.instructions) ?? "Answer all questions. Demo paper.",
    set_name: `Set ${String.fromCharCode(65 + setIndex)}`,
    status: "approved",
    difficulty_distribution: difficultyTarget,
    unit_distribution: unitDistribution,
    bloom_distribution:
      body.bloomDistribution && typeof body.bloomDistribution === "object"
        ? body.bloomDistribution
        : { L1: 30, L2: 40, L4: 30 },
    course_outcome_ids: effectiveCoRefs,
    co_selection: effectiveCoRefs,
    co_distribution: coDistribution,
    validation_report: {
      totalMarks: { requested: maximumMarks, achieved },
      sectionTotals,
      unitDistribution: { requested: unitDistribution, achieved: unitDistribution },
      difficultyDistribution: {
        requested: difficultyTarget,
        achieved: difficultyAchieved,
      },
      bloomDistribution: null,
      courseOutcomeDistribution: coDistribution
        ? { requested: coDistribution, achieved: coAchieved }
        : { requested: {}, achieved: coAchieved },
      courseOutcomeCoverage: {
        covered: coveredCos,
        missing: effectiveCoRefs.filter((ref) => !coveredCos.includes(ref)),
      },
      crossSetOverlap: computeCrossSetOverlap([
        {
          setName: `Set ${String.fromCharCode(65 + setIndex)}`,
          questions: questions.map((q) => ({
            questionBankId: q.question_bank_id as string,
            text: q.question_text as string,
          })),
        },
      ]),
      subtopicCoverage: buildSubtopicCoverage(
        questions.map((q) => ({
          unitId: q.unit_id as string,
          subtopic: q.subtopic as string,
          angle: q.question_angle as string,
          courseOutcomeId: q.course_outcome_id as string,
          bloomLevel: q.bloom_level as string,
        }))
      ),
      warnings,
    },
    created_at: generatedAt,
    updated_at: generatedAt,
    approved_at: generatedAt,
  };

  const answerKeys = questions.map((q) => ({
    id: `demo-ak-${q.question_number}`,
    question_paper_question_id: q.id,
    model_answer: "Demo model answer with the key points an examiner expects.",
    key_points: ["Definition", "Example", "Conclusion"],
    marks_breakdown: [{ label: "Content", marks: q.marks }],
    expected_diagram_or_formula: null,
    created_at: generatedAt,
    updated_at: generatedAt,
  }));

  return { paper, sections, questions, answerKeys };
}

let lastGeneratedPapers: DemoQuestionPaperBundle[] | null = null;

export function generateDemoQuestionPapers(
  body: DemoBody = {}
): DemoQuestionPaperBundle[] {
  const sets = Math.min(5, demoPositiveInt(body.numberOfSets) ?? 1);
  // One shared tracker for the whole run: Set B/C can never repeat
  // Set A by id, exact text or near-duplicate similarity.
  const sharedTracker = new CrossSetQuestionTracker();
  lastGeneratedPapers = Array.from({ length: sets }, (_, i) =>
    buildDemoQuestionPaper(body, i, sharedTracker)
  );
  const overlap = computeCrossSetOverlap(
    lastGeneratedPapers.map((bundle) => ({
      setName: String(bundle.paper.set_name),
      questions: bundle.questions.map((q) => ({
        questionBankId: q.question_bank_id as string,
        text: q.question_text as string,
      })),
    }))
  );
  if (!overlap.disjoint) {
    throw new Error(
      `${overlap.message} Demo generation was blocked and no repeated set was returned.`
    );
  }
  for (const bundle of lastGeneratedPapers) {
    (bundle.paper.validation_report as Record<string, unknown>).crossSetOverlap =
      overlap;
  }
  return lastGeneratedPapers;
}

export function demoQuestionPaperBundleById(
  id: string
): DemoQuestionPaperBundle {
  return (
    lastGeneratedPapers?.find((bundle) => bundle.paper.id === id) ??
    lastGeneratedPapers?.[0] ??
    seedPaperBundle
  );
}

export function demoGeneratedPaperBundles(): DemoQuestionPaperBundle[] | null {
  return lastGeneratedPapers;
}

const seedPaperBundle = buildDemoQuestionPaper();

export const paper = seedPaperBundle.paper;
export const paperSection = seedPaperBundle.sections[0];
export const paperSections = seedPaperBundle.sections;
export const paperQuestions = seedPaperBundle.questions;
export const answerKeys = seedPaperBundle.answerKeys;

export const adminUsers = [
  { ...DEMO_USERS.student, department: DEPT_NAME, createdAt: NOW },
  { ...DEMO_USERS.staff, department: DEPT_NAME, createdAt: NOW },
  { ...DEMO_USERS.admin, createdAt: NOW },
  {
    id: "demo-student-2",
    fullName: "Priya Reddy (Demo)",
    email: "priya@demo.edugen.ai",
    role: "student" as DemoRole,
    department: DEPT_NAME,
    year: 3,
    semester: 5,
    registerNumber: "DEMO-2026-002",
    employeeId: null,
    isActive: true,
    createdAt: NOW,
  },
];

export const onlineClasses = subjects.slice(0, 2).map((s, i) => ({
  id: `demo-class-${i + 1}`,
  subject_id: s.id,
  staff_id: "demo-staff",
  unit_id: `${s.id}-unit-1`,
  topic_id: null,
  title: `${s.subject_name} — Revision Session (Demo)`,
  description: "Demo online class entry.",
  class_date: "2026-12-18",
  start_time: "10:00",
  duration_minutes: 60,
  platform: "google_meet",
  meeting_url: "https://meet.google.com/",
  status: "scheduled",
  created_at: NOW,
  updated_at: NOW,
  subject_code: s.subject_code,
  subject_name: s.subject_name,
  staff_name: "Dr. Meera Nair",
}));

export const assignment = {
  id: "demo-assignment-1",
  staffId: "demo-staff",
  subjectId: "demo-sub-ml",
  assignmentName: "Unit 1 Practice Assignment (Demo)",
  purpose: "general",
  dueDate: "2026-12-22",
  instructions: "Demo assignment.",
  questionsPerStudent: 5,
  blueprint: [{ unitId: "demo-sub-ml-unit-1", questionType: "short_answer", marks: 5 }],
  studentMode: "enrolled",
  studentCount: 42,
  manualStudents: null,
  totalSlots: 42,
  succeededSlots: 42,
  failedSlots: 0,
  generationDurationMs: 1200,
  status: "published",
  sourceDocumentIds: ["demo-doc-1"],
  createdAt: NOW,
  updatedAt: NOW,
};

export const studyPlan = {
  id: "demo-plan-1",
  student_id: "demo-student",
  subject_id: "demo-sub-ml",
  quiz_id: "demo-quiz-1",
  title: "Deep Learning (AD3501) Revision Plan (Demo)",
  exam_date: "2026-12-24",
  available_days: 7,
  daily_hours: "2",
  preferred_start_time: "18:00",
  status: "active",
  ai_summary: "Demo plan balancing notes, practice questions and a quiz.",
  created_at: NOW,
  updated_at: NOW,
};

export const studyPlanItems = [1, 2, 3].map((day) => ({
  id: `demo-plan-item-${day}`,
  study_plan_id: studyPlan.id,
  day_number: day,
  period: "evening",
  unit_id: "demo-sub-ml-unit-1",
  topic_id: null,
  topic_label: [
      "Unit 1 — Deep Feedforward Networks",
      "Unit 1 — Overfitting, Validation Sets and Regularization",
      "Unit 1 — Stochastic Gradient Descent practice quiz",
    ][day - 1],
  activity: day === 3 ? "attempt_quiz" : "review_notes",
  description: "Demo study task.",
  priority: "medium",
  estimated_minutes: 45,
  display_order: day,
  is_completed: day === 1,
  completed_at: day === 1 ? NOW : null,
  created_at: NOW,
}));

export function readiness(subjectId: string) {
  const s = subjects.find((x) => x.id === subjectId) ?? subjects[0];
  return {
    subjectId: s.id,
    subjectCode: s.subject_code,
    subjectName: s.subject_name,
    unitsAndTopicsPercent: 90,
    courseOutcomesPercent: 80,
    materialsPercent: 85,
    questionBankPercent: 75,
    quizzesPercent: 70,
    questionPaperStatus: "ready",
    overallReadinessPercent: 82,
    statusLabel: "ready",
    weights: { unitsAndTopics: 20, courseOutcomes: 15, materials: 25, questionBank: 20, quizzes: 10, questionPaper: 10 },
    units: unitsFor(s.id).map((u) => ({
      unitId: u.id,
      unitNumber: u.unit_number,
      unitTitle: u.unit_title,
      topicCount: topicsFor(u.id).length,
      approvedMaterialCount: 2,
      approvedQuestionCount: 8,
      publishedQuizCount: 1,
      readinessPercent: 85,
    })),
    courseOutcomes: courseOutcomesFor(s.id).map((co) => ({
      courseOutcomeId: co.id,
      coCode: co.co_code,
      approvedQuestionCount: 6,
    })),
    missingItems: [],
  };
}


export const DEMO_MESSAGE =
  "Demo Mode: sample data only — nothing was saved to a server.";
