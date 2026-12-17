import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { demoResponse, resetDemoDocuments } from "../lib/demo.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { parseSyllabusText, detectSyllabusFromText } from "../lib/syllabus.ts";

const AD3501_SYLLABUS = `AD3501 - DEEP LEARNING
Department: Artificial Intelligence and Data Science (AIDS)
Year / Semester: III Year / V Semester
Regulation: Anna University Regulation 2021
Credits: 3

COURSE OUTCOMES
CO1: Explain deep network basics, optimization and regularization concepts.
CO2: Design and analyse convolutional neural networks for image tasks.
CO3: Apply recurrent neural networks and LSTM for sequence modelling.
CO4: Evaluate deep learning models using performance metrics and hyperparameter tuning.
CO5: Explain autoencoders and generative models including VAE and GAN.

UNIT I - DEEP NETWORKS BASICS (CO1)
Linear Algebra: Scalars, Vectors, Matrices and Tensors
Probability Distributions
Gradient-based Optimization
Machine Learning Basics: Capacity, Overfitting and Underfitting
Hyperparameters and Validation Sets
Estimators, Bias and Variance
Stochastic Gradient Descent
Challenges Motivating Deep Learning
Deep Feedforward Networks
Regularization and Optimization

UNIT II - CONVOLUTIONAL NEURAL NETWORKS (CO2)
Convolution Operation
Sparse Interactions, Parameter Sharing and Equivariance
Pooling
Convolution Variants: Strided, Tiled, Transposed and Dilated Convolutions
CNN Learning: Nonlinearity Functions
Loss Functions and Regularization
Optimizers and Gradient Computation

UNIT III - RECURRENT NEURAL NETWORKS (CO3)
Unfolding Computational Graphs
RNN Design Patterns: Acceptor, Encoder, Transducer
Gradient Computation in RNN
Sequence Modelling Conditioned on Contexts
Bidirectional RNN and Sequence-to-Sequence RNN
Deep Recurrent Networks and Recursive Neural Networks
Long-Term Dependencies and Vanishing Gradient Problem
Leaky Units: Skip Connections and Dropout
Gated Architecture: LSTM

UNIT IV - MODEL EVALUATION (CO4)
Performance Metrics: Accuracy, Precision, Recall, F1-Score, Confusion Matrix, ROC and AUC
Baseline Models
Hyperparameters: Manual Hyperparameter Tuning
Automatic Hyperparameter Tuning
Grid Search and Random Search
Debugging Strategies for Deep Learning Models

UNIT V - AUTOENCODERS AND GENERATIVE MODELS (CO5)
Autoencoders: Undercomplete Autoencoders
Regularized Autoencoders
Stochastic Encoders and Decoders
Learning with Autoencoders
Deep Generative Models
Variational Autoencoders (VAE)
Generative Adversarial Networks (GAN)`;

interface Doc {
  id: string;
  subjectId: string;
  documentType: string;
  originalFileName: string;
  processingStatus: string;
  isApproved: boolean;
  syllabusDetection?: {
    status: string;
    detectedUnitCount: number | null;
    detectedTopicCount: number | null;
    units: { unitNumber: number; title: string; topics: string[] }[];
    message: string;
  };
}

function listDocuments(subjectId: string): Doc[] {
  return (
    demoResponse(`/staff/subjects/${subjectId}/documents`) as {
      documents: Doc[];
    }
  ).documents;
}

test("AD3501 demo subject is Deep Learning with real units, topics and COs", () => {
  const subjects = (
    demoResponse("/staff/subjects") as {
      subjects: { id: string; subject_code: string; subject_name: string }[];
    }
  ).subjects;
  const ad3501 = subjects.find((s) => s.subject_code === "AD3501");
  assert.equal(ad3501?.subject_name, "Deep Learning");

  const units = (
    demoResponse("/staff/subjects/demo-sub-ml/units") as {
      units: { id: string; unit_number: number; unit_title: string }[];
    }
  ).units;
  assert.deepEqual(
    units.map((u) => u.unit_title),
    [
      "Deep Networks Basics",
      "Convolutional Neural Networks",
      "Recurrent Neural Networks",
      "Model Evaluation",
      "Autoencoders and Generative Models",
    ]
  );

  const unit2Topics = (
    demoResponse("/staff/units/demo-sub-ml-unit-2/topics") as {
      topics: { topic_name: string }[];
    }
  ).topics.map((t) => t.topic_name);
  assert.ok(unit2Topics.includes("Pooling"));
  assert.ok(
    unit2Topics.some((t) => t.includes("Transposed and Dilated Convolutions"))
  );

  const cos = (
    demoResponse("/staff/subjects/demo-sub-ml/course-outcomes") as {
      courseOutcomes: { co_code: string; description: string }[];
    }
  ).courseOutcomes;
  assert.deepEqual(
    cos.map((co) => co.co_code),
    ["CO1", "CO2", "CO3", "CO4", "CO5"]
  );
  assert.match(cos[1].description, /convolutional neural networks/i);
  assert.match(cos[4].description, /VAE and GAN/);
});

test("syllabus parser detects 5 units and topics from one document", () => {
  const units = parseSyllabusText(AD3501_SYLLABUS);
  assert.equal(units.length, 5);
  assert.equal(units[0].title, "Deep Networks Basics");
  assert.equal(units[0].courseOutcome, "CO1");
  assert.equal(units[4].title, "Autoencoders and Generative Models");
  assert.ok(units[2].topics.includes("Gated Architecture: LSTM"));
  const detection = detectSyllabusFromText(AD3501_SYLLABUS);
  assert.equal(detection.status, "detected");
  assert.equal(detection.detectedUnitCount, 5);
  assert.equal(detection.detectedTopicCount, 39);
  assert.match(detection.message, /detected 5 units and 39 topics/);
});

test("demo documents list only shows that subject's documents", () => {
  resetDemoDocuments();
  const dvDocs = listDocuments("demo-sub-dv");
  assert.ok(dvDocs.length > 0);
  assert.ok(dvDocs.every((d) => d.subjectId === "demo-sub-dv"));
  assert.ok(
    !dvDocs.some((d) => d.originalFileName.startsWith("AD3501")),
    "AD3301 page must not list AD3501 documents"
  );
  const dlDocs = listDocuments("demo-sub-ml");
  assert.ok(dlDocs.every((d) => d.subjectId === "demo-sub-ml"));
  assert.ok(
    dlDocs.some(
      (d) =>
        d.documentType === "syllabus" &&
        d.syllabusDetection?.detectedUnitCount === 5
    ),
    "seeded AD3501 syllabus document with detected units"
  );
});

test("demo document delete persists, upload adds, approval/reprocess reflect", () => {
  resetDemoDocuments();
  const before = listDocuments("demo-sub-ml");
  const target = before.find((d) => d.documentType === "staff_notes")!;
  const deleted = demoResponse(`/staff/documents/${target.id}`, {
    method: "DELETE",
  }) as { success: boolean; message: string };
  assert.equal(deleted.success, true);
  assert.match(deleted.message, /deleted successfully/);
  assert.ok(
    !listDocuments("demo-sub-ml").some((d) => d.id === target.id),
    "deleted document stays deleted on re-list"
  );

  const form = new FormData();
  form.append(
    "file",
    new File(["notes"], "AD3501-Unit-2-CNN-notes.pdf", {
      type: "application/pdf",
    })
  );
  form.append("documentType", "staff_notes");
  form.append("unitId", "demo-sub-ml-unit-2");
  const uploaded = demoResponse("/staff/subjects/demo-sub-ml/documents", {
    method: "POST",
    body: form,
  }) as { document: Doc };
  assert.ok(
    listDocuments("demo-sub-ml").some((d) => d.id === uploaded.document.id),
    "uploaded document appears in the list"
  );

  const unapproved = demoResponse(
    `/staff/documents/${uploaded.document.id}/approval`,
    { method: "PATCH", body: JSON.stringify({ isApproved: false }) }
  ) as { document: Doc };
  assert.equal(unapproved.document.isApproved, false);
  assert.equal(
    listDocuments("demo-sub-ml").find((d) => d.id === uploaded.document.id)
      ?.isApproved,
    false
  );

  const reprocessed = demoResponse(
    `/staff/documents/${uploaded.document.id}/reprocess`,
    { method: "POST" }
  ) as { document: Doc };
  assert.equal(reprocessed.document.processingStatus, "completed");
  resetDemoDocuments();
});

test("demo syllabus upload: TXT detects units, PDF shows processing state", () => {
  resetDemoDocuments();
  const txtForm = new FormData();
  txtForm.append(
    "file",
    new File([AD3501_SYLLABUS], "AD3501-Deep-Learning-Syllabus.txt", {
      type: "text/plain",
    })
  );
  txtForm.append("documentType", "syllabus");
  txtForm.append("syllabusText", AD3501_SYLLABUS);
  const txtUpload = demoResponse("/staff/subjects/demo-sub-ml/documents", {
    method: "POST",
    body: txtForm,
  }) as { document: Doc; message: string };
  assert.equal(txtUpload.document.syllabusDetection?.status, "detected");
  assert.equal(txtUpload.document.syllabusDetection?.detectedUnitCount, 5);
  assert.match(txtUpload.message, /detected 5 units/);
  assert.ok(
    listDocuments("demo-sub-ml").some((d) => d.id === txtUpload.document.id)
  );

  const pdfForm = new FormData();
  pdfForm.append(
    "file",
    new File(["%PDF"], "AD3501-Deep-Learning-Syllabus.pdf", {
      type: "application/pdf",
    })
  );
  pdfForm.append("documentType", "syllabus");
  const pdfUpload = demoResponse("/staff/subjects/demo-sub-ml/documents", {
    method: "POST",
    body: pdfForm,
  }) as { document: Doc; message: string };
  assert.equal(pdfUpload.document.syllabusDetection?.status, "processing");
  assert.equal(pdfUpload.document.processingStatus, "processing");
  assert.match(pdfUpload.message, /processing/);
  resetDemoDocuments();
});

test("demo question generation for AD3501 uses real Deep Learning topics and unit-CO mapping", () => {
  const generated = demoResponse("/staff/question-papers/generate", {
    method: "POST",
    body: JSON.stringify({
      maximumMarks: 100,
      subjectId: "demo-sub-ml",
      numberOfSets: 2,
      coPreset: "balanced_co1_co5",
    }),
  }) as { papers: { id: string }[] };
  assert.equal(generated.papers.length, 2);
  const detail = demoResponse(
    `/staff/question-papers/${generated.papers[0].id}`
  ) as {
    questions: {
      question_text: string;
      unit_id: string;
      subtopic: string;
      course_outcome_id: string;
    }[];
  };
  const text = detail.questions.map((q) => q.question_text).join("\n");
  assert.match(text, /Deep Networks Basics|Convolutional Neural Networks/);
  assert.doesNotMatch(text, /Foundations and Core Concepts|Key definitions/);
  assert.ok(
    detail.questions.some((q) =>
      /Pooling|Convolution|LSTM|Autoencoder|Overfitting|Feedforward/i.test(
        q.subtopic
      )
    ),
    "subtopics are real Deep Learning topics"
  );
  for (const q of detail.questions) {
    const unitNumber = Number(q.unit_id.match(/unit-(\d+)$/)?.[1]);
    assert.equal(
      q.course_outcome_id,
      `demo-sub-ml-co-${unitNumber}`,
      "CO maps one-to-one to the question's unit"
    );
  }
});

// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { buildAutoExamTitle, isCustomExamTitle } from "../lib/examTitle.ts";

test("exam title auto-fills from regulation + IAT + subject", () => {
  assert.equal(
    buildAutoExamTitle({
      regulation: "2021",
      internalTestNumber: "I",
      examType: "Internal Assessment Test",
      subjectCode: "AD3501",
      subjectName: "Deep Learning",
    }),
    "Internal Assessment Test I - AD3501 Deep Learning"
  );
  assert.equal(
    buildAutoExamTitle({
      regulation: "2021",
      internalTestNumber: "II",
      subjectCode: "AD3501",
      subjectName: "Deep Learning",
    }),
    "Internal Assessment Test II - AD3501 Deep Learning"
  );
  assert.equal(
    buildAutoExamTitle({ regulation: "custom", examType: "Model Examination", subjectCode: "CS3402", subjectName: "Database Management Systems" }),
    "Model Examination - CS3402 Database Management Systems"
  );
  assert.equal(buildAutoExamTitle({ regulation: "2021" }), "");
  assert.equal(isCustomExamTitle("My Custom Title", "Internal Assessment Test I - AD3501 Deep Learning"), true);
  assert.equal(isCustomExamTitle("Internal Assessment Test I - AD3501 Deep Learning", "Internal Assessment Test I - AD3501 Deep Learning"), false);
  assert.equal(isCustomExamTitle("", "Internal Assessment Test I - AD3501 Deep Learning"), false);
});
